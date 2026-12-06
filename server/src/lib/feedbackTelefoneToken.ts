import { createHmac, timingSafeEqual } from 'node:crypto'

// Token de autorização do PATCH /api/widget/feedback/:id/telefone (SAAS-006).
//
// Problema (SAAS-004/A2): o UUID do feedback era a única credencial para
// gravar o telefone. Aqui o servidor emite, SOMENTE na criação válida do
// feedback, um token HMAC curto que prova que quem chama é quem acabou de criar
// aquele feedback. Stateless (sem coluna/migration); o "uso único" é garantido
// pelo controller com UPDATE condicional (telefone_contato IS NULL).
//
// Formato: base64url(JSON{v,p,fid,tid,exp}) + '.' + base64url(HMAC-SHA256)
//   v   versão do formato
//   p   finalidade — fixa 'feedback_telefone'; um token só serve para isso
//   fid feedback_id ao qual está vinculado
//   tid tenant_id dono do feedback (conferido pelo controller contra o banco)
//   exp expiração (epoch s), no máximo 15 min após a emissão
// A assinatura cobre um rótulo de domínio + o payload: o mesmo segredo nunca
// produz uma assinatura válida para outro uso.

export const FINALIDADE_TELEFONE = 'feedback_telefone'
export const VALIDADE_MAXIMA_SEGUNDOS = 15 * 60
const ROTULO = 'userpulse-widget-feedback-telefone-v1\n'
const TOLERANCIA_RELOGIO_S = 5
const TAMANHO_MINIMO_SEGREDO = 32

/**
 * Segredo DEDICADO (WIDGET_FEEDBACK_TOKEN_SECRET). Nunca derivado de
 * ADMIN_JWT_SECRET: se for igual a ele, é tratado como ausente. Sem segredo
 * válido o recurso falha FECHADO (nenhum token emitido, PATCH sempre recusado)
 * — o servidor continua subindo e recebendo feedbacks.
 */
export function obterSegredoTokenTelefone(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const bruto = env.WIDGET_FEEDBACK_TOKEN_SECRET
  if (typeof bruto !== 'string' || bruto.length < TAMANHO_MINIMO_SEGREDO) return null
  if (env.ADMIN_JWT_SECRET && bruto === env.ADMIN_JWT_SECRET) return null
  return Buffer.from(bruto, 'utf8')
}

function assinar(segredo: Buffer, payloadB64: string): Buffer {
  return createHmac('sha256', segredo).update(ROTULO).update(payloadB64).digest()
}

export interface TokenTelefoneEmitido { token: string; expira_em: string }

export function emitirTokenTelefone(
  entrada: { feedbackId: string; tenantId: string; agora?: Date; validadeSegundos?: number },
  segredo: Buffer | null = obterSegredoTokenTelefone(),
): TokenTelefoneEmitido | null {
  if (!segredo || !entrada.feedbackId || !entrada.tenantId) return null
  const validade = Math.min(Math.max(1, Math.trunc(entrada.validadeSegundos ?? VALIDADE_MAXIMA_SEGUNDOS)), VALIDADE_MAXIMA_SEGUNDOS)
  const agoraS = Math.floor((entrada.agora ?? new Date()).getTime() / 1000)
  const exp = agoraS + validade
  const payloadB64 = Buffer.from(JSON.stringify({ v: 1, p: FINALIDADE_TELEFONE, fid: entrada.feedbackId, tid: entrada.tenantId, exp })).toString('base64url')
  const token = `${payloadB64}.${assinar(segredo, payloadB64).toString('base64url')}`
  return { token, expira_em: new Date(exp * 1000).toISOString() }
}

export type ResultadoToken = { ok: true; tenantId: string } | { ok: false }

/**
 * Valida assinatura, finalidade, expiração e vínculo ao feedback. Nunca lança e
 * nunca diz POR QUE falhou (quem chama responde sempre o mesmo 403 genérico).
 */
export function verificarTokenTelefone(
  token: unknown,
  feedbackId: string,
  opcoes: { agora?: Date; segredo?: Buffer | null } = {},
): ResultadoToken {
  const negado: ResultadoToken = { ok: false }
  try {
    const segredo = opcoes.segredo === undefined ? obterSegredoTokenTelefone() : opcoes.segredo
    if (!segredo || typeof token !== 'string' || token.length > 1024 || !feedbackId) return negado
    const partes = token.split('.')
    if (partes.length !== 2 || !partes[0] || !partes[1]) return negado
    const [payloadB64, assinaturaB64] = partes

    const esperada = assinar(segredo, payloadB64)
    const recebida = Buffer.from(assinaturaB64, 'base64url')
    if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return negado

    const p = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>
    if (p.v !== 1 || p.p !== FINALIDADE_TELEFONE) return negado
    if (typeof p.fid !== 'string' || p.fid !== feedbackId) return negado
    if (typeof p.tid !== 'string' || !p.tid) return negado
    if (typeof p.exp !== 'number' || !Number.isFinite(p.exp)) return negado
    const agoraS = Math.floor((opcoes.agora ?? new Date()).getTime() / 1000)
    if (agoraS > p.exp + 0) return negado // expirado
    if (p.exp - agoraS > VALIDADE_MAXIMA_SEGUNDOS + TOLERANCIA_RELOGIO_S) return negado // validade além do máximo
    return { ok: true, tenantId: p.tid }
  } catch {
    return negado
  }
}
