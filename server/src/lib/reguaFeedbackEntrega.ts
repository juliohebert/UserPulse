/**
 * REG-05a — claim/ack/resposta da entrega in-app. Tudo escopado por tenant + sistema + usuário. Só DB: sem rede/provider/cron.
 * - claim: uma reserva por identidade (lock advisory não bloqueante + checagem de lease ativo, na mesma transação) e
 *   UPDATE atômico (`FOR UPDATE SKIP LOCKED`) com token opaco aleatório; só o SHA-256 é gravado. Consultar NÃO conta exibição.
 * - ack: só com lease vigente e entrega ainda entregável (regra ATIVA, validade, tentativas); incrementa a tentativa 1x por
 *   claim e guarda o hash em `claim_acks` (máx 3). Repetir o ack de um token já confirmado é idempotente.
 * - resposta: só com o token de uma exibição CONFIRMADA (`claim_acks`), até `expira_em` (mesmo com regra pausada/novo claim); 1x.
 *   Token apenas reservado nunca responde. A5 adiado: nada aqui prova identidade; só devolve a mensagem estática da regra.
 */
import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from './prisma'
import { NAMESPACE_REGUA_IDENTIDADE, tentarBloquearPorChave } from './bloqueioIdempotencia'
import { aceitaResposta, proximaDisponibilidade, situacaoEntrega, validarRespostaComplementar, type PublicoRegua, type StatusRegra } from './reguaFeedback'

export const LEASE_EXIBICAO_SEGUNDOS = 120
const MAX_CANDIDATOS = 3
const MAX_ACKS_GUARDADOS = 3
const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/

export interface IdentidadeRegua { tenantId: string; sistema: string; usuarioId: string }
export interface EntregaReivindicada { mensagem: string; token: string; claimExpiraEm: Date }
export type ResultadoRegua = 'ok' | 'indisponivel' | 'invalido'

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')
const tokenBemFormado = (token: unknown): token is string => typeof token === 'string' && TOKEN_REGEX.test(token)
type Tx = Prisma.TransactionClient

interface LinhaClaim {
  id: string; feedback_id: string; publico: string; mensagem: string; estado: string
  tentativas: number; max_tentativas: number; disponivel_em: Date; expira_em: Date
}

/** Observação posterior não vazia do MESMO usuário/campanha/sistema (tenant via campanha), só para o candidato SEM_OBSERVACAO. */
export async function observacaoPosterior(tx: Tx, feedbackId: string, id: IdentidadeRegua): Promise<boolean | null> {
  const original = await tx.feedback.findFirst({
    where: { id: feedbackId, usuario_id: id.usuarioId, sistema: id.sistema, campanha: { tenant_id: id.tenantId } },
    select: { campanha_id: true, criado_em: true },
  })
  if (!original) return null // feedback inexistente/de outra identidade: falha fechada (a entrega é CANCELADA, não entrega)
  const posterior = await tx.feedback.findFirst({
    where: {
      campanha_id: original.campanha_id, campanha: { tenant_id: id.tenantId }, usuario_id: id.usuarioId, sistema: id.sistema,
      criado_em: { gt: original.criado_em }, AND: [{ observacao: { not: null } }, { observacao: { not: '' } }],
    },
    select: { id: true },
  })
  return posterior !== null
}

export async function reivindicarEntrega(id: IdentidadeRegua, agora: Date = new Date()): Promise<EntregaReivindicada | null> {
  return prisma.$transaction(async (tx) => {
    if (!(await tentarBloquearPorChave(tx, `${NAMESPACE_REGUA_IDENTIDADE}${JSON.stringify([id.tenantId, id.sistema, id.usuarioId])}`))) return null
    for (let i = 0; i < MAX_CANDIDATOS; i++) {
      const token = crypto.randomBytes(32).toString('base64url')
      const hash = hashToken(token)
      const claimExpiraEm = new Date(agora.getTime() + LEASE_EXIBICAO_SEGUNDOS * 1000)
      const [e] = await tx.$queryRaw<LinhaClaim[]>`
        UPDATE regua_feedback_entregas SET claim_hash = ${hash}, claim_expira_em = ${claimExpiraEm}
        WHERE id = (
          SELECT e.id FROM regua_feedback_entregas e
          WHERE e.tenant_id = ${id.tenantId} AND e.sistema = ${id.sistema} AND e.usuario_id = ${id.usuarioId} AND e.canal = 'IN_APP'
            AND e.estado IN ('PENDENTE', 'ENTREGUE') AND e.disponivel_em <= ${agora} AND e.expira_em > ${agora}
            AND e.tentativas < e.max_tentativas
            AND NOT EXISTS (SELECT 1 FROM regua_feedback_entregas x WHERE x.tenant_id = e.tenant_id AND x.sistema = e.sistema AND x.usuario_id = e.usuario_id
              AND x.canal = 'IN_APP' AND x.estado IN ('PENDENTE', 'ENTREGUE') AND x.expira_em > ${agora} AND x.claim_expira_em > ${agora})
            AND EXISTS (SELECT 1 FROM regua_feedback_regras r WHERE r.id = e.regra_id AND r.tenant_id = e.tenant_id AND r.status = 'ATIVA')
          ORDER BY e.disponivel_em, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED)
        RETURNING id, feedback_id, publico, mensagem, estado, tentativas, max_tentativas, disponivel_em, expira_em`
      if (!e) return null
      const posterior = e.publico === 'SEM_OBSERVACAO' ? await observacaoPosterior(tx, e.feedback_id, id) : false
      const situacao = posterior === null ? null : situacaoEntrega(
        { estado: e.estado as 'PENDENTE' | 'ENTREGUE', publico: e.publico as PublicoRegua, tentativas: e.tentativas, maxTentativas: e.max_tentativas, disponivelEm: e.disponivel_em, expiraEm: e.expira_em },
        { agora, regraStatus: 'ATIVA', observacaoPosterior: posterior },
      )
      if (situacao === 'ENTREGAVEL') return { mensagem: e.mensagem, token, claimExpiraEm }
      await tx.reguaFeedbackEntrega.updateMany({
        where: { id: e.id, claim_hash: hash },
        data: { claim_hash: null, claim_expira_em: null, ...(situacao === 'CANCELAR_COM_OBSERVACAO' || situacao === null ? { estado: 'CANCELADO' } : {}) },
      })
    }
    return null
  })
}

export async function confirmarExibicao(id: IdentidadeRegua, token: unknown, agora: Date = new Date()): Promise<ResultadoRegua> {
  if (!tokenBemFormado(token)) return 'indisponivel'
  const hash = hashToken(token)
  return prisma.$transaction(async (tx) => {
    const [e] = await tx.$queryRaw<Array<{
      id: string; estado: string; publico: string; tentativas: number; max_tentativas: number; disponivel_em: Date; expira_em: Date
      claim_expira_em: Date | null; claim_acks: string[] | null; primeira_entrega_em: Date | null; regra_status: string | null
    }>>`
      SELECT e.id, e.estado, e.publico, e.tentativas, e.max_tentativas, e.disponivel_em, e.expira_em, e.claim_expira_em, e.claim_acks, e.primeira_entrega_em,
        (SELECT r.status FROM regua_feedback_regras r WHERE r.id = e.regra_id AND r.tenant_id = e.tenant_id) AS regra_status
      FROM regua_feedback_entregas e
      WHERE e.tenant_id = ${id.tenantId} AND e.sistema = ${id.sistema} AND e.usuario_id = ${id.usuarioId} AND e.canal = 'IN_APP' AND (e.claim_hash = ${hash} OR ${hash} = ANY(e.claim_acks))
      FOR UPDATE OF e`
    if (!e) return 'indisponivel'
    const acks = e.claim_acks ?? []
    if (acks.includes(hash)) return 'ok'
    if (!e.claim_expira_em || e.claim_expira_em.getTime() <= agora.getTime()) return 'indisponivel'
    const situacao = situacaoEntrega(
      { estado: e.estado as 'PENDENTE' | 'ENTREGUE', publico: e.publico as PublicoRegua, tentativas: e.tentativas, maxTentativas: e.max_tentativas, disponivelEm: e.disponivel_em, expiraEm: e.expira_em },
      { agora, regraStatus: (e.regra_status ?? 'PAUSADA') as StatusRegra, observacaoPosterior: false },
    )
    if (situacao !== 'ENTREGAVEL') return 'indisponivel'
    const proxima = proximaDisponibilidade({ tentativas: e.tentativas, maxTentativas: e.max_tentativas, expiraEm: e.expira_em }, agora)
    await tx.reguaFeedbackEntrega.update({
      where: { id: e.id },
      data: {
        estado: 'ENTREGUE', tentativas: { increment: 1 }, ultima_tentativa_em: agora, primeira_entrega_em: e.primeira_entrega_em ?? agora,
        claim_acks: { set: [...acks, hash].slice(-MAX_ACKS_GUARDADOS) }, ...(proxima ? { disponivel_em: proxima } : {}),
      },
    })
    return 'ok'
  })
}

export async function responderEntrega(id: IdentidadeRegua, token: unknown, texto: unknown, agora: Date = new Date()): Promise<ResultadoRegua> {
  const resposta = validarRespostaComplementar(texto)
  if (!resposta) return 'invalido'
  if (!tokenBemFormado(token)) return 'indisponivel'
  const hash = hashToken(token)
  const e = await prisma.reguaFeedbackEntrega.findFirst({
    where: { tenant_id: id.tenantId, sistema: id.sistema, usuario_id: id.usuarioId, canal: 'IN_APP', claim_acks: { has: hash } },
    select: { id: true, estado: true, expira_em: true },
  })
  if (!e || !aceitaResposta({ estado: e.estado as 'ENTREGUE', expiraEm: e.expira_em }, agora)) return 'indisponivel'
  const { count } = await prisma.reguaFeedbackEntrega.updateMany({
    where: { id: e.id, canal: 'IN_APP', claim_acks: { has: hash }, estado: 'ENTREGUE', expira_em: { gt: agora } },
    data: { estado: 'RESPONDIDO', respondido_em: agora, resposta_texto: resposta, claim_hash: null, claim_expira_em: null, claim_acks: { set: [] } },
  })
  return count === 1 ? 'ok' : 'indisponivel'
}
