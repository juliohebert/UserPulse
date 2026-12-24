/**
 * REG-04 — enqueue transacional da régua pós-feedback. Serviço separado, chamado uma única vez de `registrarFeedback`
 * (widget.ts) com o MESMO `tx` que grava o Feedback. Só escreve em `regua_feedback_entregas`: nada de provider, rede,
 * entrega ou cron aqui (entrega/claim/lease = REG-05).
 *
 * Garantias:
 * - Flag `REGUA_FEEDBACK_ENABLED` desligada (padrão): retorna ANTES de qualquer consulta (zero consultas extras; só a leitura da env).
 * - Elegibilidade barata em memória primeiro (NPS com nota, usuário+sistema reais do feedback PERSISTIDO, não SUPER_USUARIO);
 *   só então UMA consulta indexada (campanha_id, status) de regras ATIVAS IN_APP do tenant da campanha.
 * - Regra escolhida pelo helper puro REG-02 (`selecionarRegra`); snapshot na entrega; datas a partir de `feedback.criado_em`.
 * - Idempotência: `createMany({ skipDuplicates })` + unique(feedback_id) → no máximo 1 entrega por feedback, mesmo concorrente.
 * - Atomicidade: com a flag ligada, uma falha inesperada aqui PROPAGA e faz rollback do tx inteiro (feedback incluso).
 *   É deliberado: não se esconde erro nem se grava feedback sem decisão da régua. Com a flag desligada nada disso ocorre.
 * - EMAIL/WHATSAPP nunca são enfileirados (sem capacidade real): a consulta já filtra canal IN_APP.
 */
import type { Prisma } from '@prisma/client'
import { calcularJanelaEntrega, reguaFeedbackHabilitada, selecionarRegra, type RegraParaSelecao } from './reguaFeedback'

export const PERFIL_SUPER_USUARIO = 'SUPER_USUARIO' // contexto.usuario_tipo das contas internas (mesmo valor do dashboard)

export interface FeedbackPersistidoParaRegua {
  id: string
  campanha_id: string
  tipo_avaliacao: string
  nota: number | null
  observacao: string | null
  usuario_id: string | null
  sistema: string | null
  contexto: unknown
  criado_em: Date
}

function ehSuperUsuario(contexto: unknown): boolean {
  return typeof contexto === 'object' && contexto !== null && !Array.isArray(contexto) && (contexto as Record<string, unknown>).usuario_tipo === PERFIL_SUPER_USUARIO
}

/** Retorna true se criou a entrega (false: flag off, inelegível, sem regra aplicável ou já enfileirada). */
export async function enfileirarReguaPosFeedback(
  tx: Pick<Prisma.TransactionClient, 'reguaFeedbackRegra' | 'reguaFeedbackEntrega'>,
  tenantId: string,
  feedback: FeedbackPersistidoParaRegua,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (!reguaFeedbackHabilitada(env)) return false
  if (feedback.tipo_avaliacao !== 'nps' || feedback.nota === null || !feedback.usuario_id?.trim() || !feedback.sistema?.trim() || ehSuperUsuario(feedback.contexto)) return false

  // Mesma consulta indexada (campanha_id, status); `campanha.tenant_id` (join por PK) protege contra tenant_id denormalizado incoerente.
  // Custo proporcional ao nº de regras ATIVAS IN_APP da campanha (não é O(1)); sem quota até decisão do PO.
  const regras = await tx.reguaFeedbackRegra.findMany({
    where: { tenant_id: tenantId, campanha_id: feedback.campanha_id, status: 'ATIVA', canal: 'IN_APP', campanha: { tenant_id: tenantId } },
    select: { id: true, status: true, canal: true, nota_min: true, nota_max: true, publico: true, prioridade: true, criado_em: true, versao: true, mensagem: true, atraso_minutos: true, validade_horas: true, max_tentativas: true },
  })
  const candidatas = regras.map(r => ({ ...r, status: r.status as RegraParaSelecao['status'], canal: r.canal as RegraParaSelecao['canal'], publico: r.publico as RegraParaSelecao['publico'], notaMin: r.nota_min, notaMax: r.nota_max, criadoEm: r.criado_em }))
  const regra = selecionarRegra(candidatas, { tipoAvaliacao: feedback.tipo_avaliacao, nota: feedback.nota, observacao: feedback.observacao, usuarioId: feedback.usuario_id, sistema: feedback.sistema })
  if (!regra) return false

  const { disponivelEm, expiraEm } = calcularJanelaEntrega(feedback.criado_em, { atrasoMinutos: regra.atraso_minutos, validadeHoras: regra.validade_horas })
  const { count } = await tx.reguaFeedbackEntrega.createMany({
    data: [{
      regra_id: regra.id, tenant_id: tenantId, feedback_id: feedback.id, usuario_id: feedback.usuario_id, sistema: feedback.sistema,
      regra_versao: regra.versao, canal: regra.canal, publico: regra.publico, mensagem: regra.mensagem, max_tentativas: regra.max_tentativas,
      disponivel_em: disponivelEm, expira_em: expiraEm,
    }],
    skipDuplicates: true,
  })
  return count === 1
}
