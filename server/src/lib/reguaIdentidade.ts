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

/** Ausente = sem restrição. Definida (mesmo vazia) e fora do formato de um `Sistema.id` = canal fechado. */
export function pilotoValido(env: Record<string, string | undefined> = process.env): boolean {
  const piloto = env.REGUA_EMAIL_PILOT_SISTEMA_ID
  return piloto === undefined || UUID_REGEX.test(piloto)
}

export function sistemaNoPiloto(sistemaId: string, env: Record<string, string | undefined> = process.env): boolean {
  const piloto = env.REGUA_EMAIL_PILOT_SISTEMA_ID
  return piloto === undefined || (pilotoValido(env) && piloto === sistemaId)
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

/** Estado ATUAL, a chamar em cada tentativa de envio: versão, consentimento, credencial, sistema e opt-out. */
export async function contatoElegivel(
  tenantId: string,
  feedbackId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ contatoId: string; email: string; emailHash: string } | null> {
  if (!reguaEmailHabilitado(env)) return null
  const c = await prisma.reguaComprovacao.findUnique({
    where: { feedback_id: feedbackId },
    include: {
      feedback: { select: { usuario_id: true, sistema: true, campanha: { select: { tenant_id: true, sistema: true } } } },
      contato: { include: { sistema: { include: { credencialIntegracao: true } } } },
    },
  })
  if (!c?.feedback) return null
  const { contato, feedback } = c
  const chave = contato.sistema.credencialIntegracao?.chave_id
  const mesmaIdentidade = contato.tenant_id === tenantId && feedback.campanha.tenant_id === tenantId
    && feedback.usuario_id === contato.usuario_id && feedback.sistema === contato.sistema.identificador && contato.sistema.ativo
    && feedback.campanha.sistema === contato.sistema.identificador
  const atestadoVigente = c.versao === contato.versao && !!chave && c.chave_id === chave && contato.chave_id === chave
  const { email, consentido_em, consentimento_versao, revogado_em } = contato
  if (!sistemaNoPiloto(contato.sistema_id, env) || !mesmaIdentidade || !atestadoVigente || !email || !consentimento_versao || !consentido_em) return null
  if (revogado_em && consentido_em <= revogado_em) return null
  const emailHash = hashEmail(email)
  const suprimido = await prisma.reguaSupressao.findFirst({ where: { tenant_id: tenantId, email_hash: emailHash } })
  return suprimido ? null : { contatoId: contato.id, email, emailHash }
}
