/**
 * REG-06A — confiança para o e-mail da régua: o backend do host (credencial por sistema) atesta contato/consentimento e
 * recebe uma comprovação curta de uso único, que o feedback consome. Nada aqui envia; o envio (REG-06B) só pode usar o
 * endereço devolvido por `contatoElegivel`, chamado no momento do envio.
 */
import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from './prisma'

export const COMPROVACAO_VALIDADE_MS = 10 * 60_000
const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/

export function reguaEmailHabilitado(env: Record<string, string | undefined> = process.env): boolean {
  return env.REGUA_FEEDBACK_EMAIL_ENABLED === 'true'
}

const UUID_REGEX = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const SHA256_REGEX = /^[0-9a-f]{64}$/

/** As duas ausentes = sem restrição. Alguma definida (mesmo vazia): exige `Sistema.id` e hash válidos, senão canal fechado. */
export function pilotoValido(env: Record<string, string | undefined> = process.env): boolean {
  const { REGUA_EMAIL_PILOT_SISTEMA_ID: sistema, REGUA_EMAIL_PILOT_EMAIL_HASH: email } = env
  if (sistema === undefined && email === undefined) return true
  return UUID_REGEX.test(sistema ?? '') && SHA256_REGEX.test(email ?? '')
}

export function sistemaNoPiloto(sistemaId: string, env: Record<string, string | undefined> = process.env): boolean {
  const piloto = env.REGUA_EMAIL_PILOT_SISTEMA_ID
  return pilotoValido(env) && (piloto === undefined || piloto === sistemaId)
}

/** Recebe `hashEmail(endereço)`. */
export function destinatarioNoPiloto(emailHash: string, env: Record<string, string | undefined> = process.env): boolean {
  const piloto = env.REGUA_EMAIL_PILOT_EMAIL_HASH
  return pilotoValido(env) && (piloto === undefined || piloto === emailHash)
}

export const novoSegredo = () => crypto.randomBytes(32).toString('base64url')
export const hashSegredo = (v: string) => crypto.createHash('sha256').update(v).digest('hex')
export const normalizarEmail = (email: string) => email.trim().toLowerCase()
export const hashEmail = (email: string) => hashSegredo(normalizarEmail(email))

/** Opt-out do destinatário (REG-06B): idempotente, sem flag e sem caminho de volta. */
export async function registrarOptout(tenantId: string, emailHash: string): Promise<void> {
  await prisma.reguaSupressao.createMany({ data: [{ tenant_id: tenantId, email_hash: emailHash }], skipDuplicates: true })
}

/** Consome a comprovação para ESTE feedback. Outra identidade, versão ou chave anterior, expirada ou reuso = false. */
export async function vincularComprovacao(
  db: Pick<Prisma.TransactionClient, 'reguaComprovacao'>,
  tenantId: string,
  feedback: { id: string; tipo_avaliacao: string; usuario_id: string | null; sistema: string | null },
  token: unknown,
  env: Record<string, string | undefined> = process.env,
  agora: Date = new Date(),
): Promise<boolean> {
  if (!reguaEmailHabilitado(env) || typeof token !== 'string' || !TOKEN_REGEX.test(token)) return false
  if (feedback.tipo_avaliacao !== 'nps' || !feedback.usuario_id || !feedback.sistema) return false
  const token_hash = hashSegredo(token)
  const prova = await db.reguaComprovacao.findFirst({
    where: { token_hash, contato: { tenant_id: tenantId, usuario_id: feedback.usuario_id, sistema: { identificador: feedback.sistema, ativo: true } } },
    select: { versao: true, chave_id: true, contato: { select: { sistema_id: true, versao: true, sistema: { select: { credencialIntegracao: { select: { chave_id: true } } } } } } },
  })
  if (!prova || !sistemaNoPiloto(prova.contato.sistema_id, env) || prova.versao !== prova.contato.versao || prova.chave_id !== prova.contato.sistema.credencialIntegracao?.chave_id) return false
  // Só condições escalares no UPDATE: é ele que garante o uso único entre envios concorrentes. Revogação ou troca que
  // chegue depois da leitura acima é barrada em contatoElegivel.
  const { count } = await db.reguaComprovacao.updateMany({
    where: { token_hash, feedback_id: null, expira_em: { gt: agora } },
    data: { feedback_id: feedback.id, email_pendente_em: agora },
  })
  return count === 1
}

interface ProvaContato {
  versao: number; chave_id: string
  contato: {
    tenant_id: string; usuario_id: string; versao: number; chave_id: string | null; email: string | null
    consentimento_versao: string | null; consentido_em: Date | null; revogado_em: Date | null
    sistema: { identificador: string; ativo: boolean; credencialIntegracao: { chave_id: string } | null }
  }
}
interface FeedbackDaProva { usuario_id: string | null; sistema: string | null; campanha: { tenant_id: string; sistema: string } }

/**
 * Endereço que a comprovação AINDA atesta para este feedback: mesmo tenant+sistema+usuário, versão e credencial vigentes,
 * consentimento não revogado. Não consulta opt-out, flag nem piloto (quem chama decide).
 */
export function emailAtestado(tenantId: string, prova: ProvaContato, feedback: FeedbackDaProva): string | null {
  const { contato } = prova
  const chave = contato.sistema.credencialIntegracao?.chave_id
  const mesmaIdentidade = contato.tenant_id === tenantId && feedback.campanha.tenant_id === tenantId
    && feedback.usuario_id === contato.usuario_id && feedback.sistema === contato.sistema.identificador && contato.sistema.ativo
    && feedback.campanha.sistema === contato.sistema.identificador
  const atestadoVigente = prova.versao === contato.versao && !!chave && prova.chave_id === chave && contato.chave_id === chave
  const { email, consentido_em, consentimento_versao, revogado_em } = contato
  if (!mesmaIdentidade || !atestadoVigente || !email || !consentimento_versao || !consentido_em) return null
  return revogado_em && consentido_em <= revogado_em ? null : email
}

/** Estado ATUAL, a chamar em cada tentativa de envio: versão, consentimento, credencial, sistema e opt-out. */
export async function contatoElegivel(
  tenantId: string,
  feedbackId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{
  contatoId: string; email: string; emailHash: string; sistemaNome: string; sistemaIdentificador: string; campanhaTitulo: string
  campanhaPergunta: string | null; tipoAvaliacao: string; nota: number | null
} | null> {
  if (!reguaEmailHabilitado(env)) return null
  const c = await prisma.reguaComprovacao.findUnique({
    where: { feedback_id: feedbackId },
    include: {
      feedback: { select: { usuario_id: true, sistema: true, tipo_avaliacao: true, nota: true, campanha: { select: { tenant_id: true, sistema: true, titulo: true, pergunta_feedback: true } } } },
      contato: { include: { sistema: { include: { credencialIntegracao: true } } } },
    },
  })
  if (!c?.feedback) return null
  const { contato, feedback } = c
  const email = emailAtestado(tenantId, c, feedback)
  if (!email || !sistemaNoPiloto(contato.sistema_id, env)) return null
  const emailHash = hashEmail(email)
  if (!destinatarioNoPiloto(emailHash, env)) return null
  const suprimido = await prisma.reguaSupressao.findFirst({ where: { tenant_id: tenantId, email_hash: emailHash } })
  // Contexto do e-mail e da página: nome de exibição, textos públicos e nota original (nunca nome_interno nem dado do navegador).
  return suprimido ? null : {
    contatoId: contato.id, email, emailHash, sistemaNome: contato.sistema.nome, sistemaIdentificador: contato.sistema.identificador, campanhaTitulo: feedback.campanha.titulo,
    campanhaPergunta: feedback.campanha.pergunta_feedback, tipoAvaliacao: feedback.tipo_avaliacao, nota: feedback.nota,
  }
}
