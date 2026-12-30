import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { getSessionSecret } from './auth'
import {
  decidirAcessoPublico, motivoBloqueioEscrita, motivoBloqueioOperacionalInadimplencia, motivoBloqueioOperacionalTrial,
  motivoRecursoNaoPermitido,
} from './tenantGuards'
import { possuiNivelMinimo } from './permissoesModulo'
import { podeEscreverConteudo } from '../middleware/requireEscritaTenant'
import type { AdminAuthPayload } from '../middleware/requireAdminAuth'

// SEC-PREVIEW-01A — autorização temporária e sem persistência de prévia/gravador de Tour e prévia de Jornada.
// JWT assinado com o segredo de sessão, SEM `sub` (nunca vale como sessão do painel), audiência própria por uso e
// claims em schema estrito. Assinado, NÃO cifrado: nada de segredo no payload. Credencial ao portador.
// Contrato: docs/integracoes/contratos-widget.md.

export const AUDIENCIA_TOUR = 'userpulse:tour-autorizacao:v1'
export const AUDIENCIA_GRAVADOR_SESSAO = 'userpulse:gravador-sessao:v1'
export const AUDIENCIA_JORNADA = 'userpulse:jornada-preview:v2'

export const TTL_LANCAMENTO_S = 10 * 60
export const TTL_GRAVADOR_SESSAO_S = 2 * 60 * 60

export const PASSOS_MAX = 100
export const RASCUNHO_MAX_BYTES = 32 * 1024
export const TOKEN_MAX_CARACTERES = 64 * 1024
export const ORIENTACAO_FLUXO_GRANDE =
  `Fluxo grande demais para autorizar (máximo ${PASSOS_MAX} passos e ${RASCUNHO_MAX_BYTES / 1024} KiB). Divida em Tours menores ou encurte títulos e descrições.`
const URL_MAX = 2048

const textoOpcional = z.string().nullable().optional()
export const passoSchema = z.strictObject({
  titulo: z.string(),
  descricao: textoOpcional,
  seletor_tipo: textoOpcional,
  seletor: textoOpcional,
  tooltip_posicao: textoOpcional,
  acao_ao_avancar: textoOpcional,
  modo_avanco_interacao: textoOpcional,
  seletor_confirmacao: textoOpcional,
  secao: textoOpcional,
  navegacao: z.union([
    z.strictObject({ v: z.literal(1), rota: z.string().max(200).nullable() }),
    z.strictObject({ v: z.literal(2), origem: z.string().max(200).nullable(), rota: z.string().max(200).nullable() }),
  ]).nullable().optional(),
  politica_alvo: z.literal(1).nullable().optional(),
})

const tituloRascunho = z.string().max(200)
const descricaoRascunho = z.string().max(2000)
const prioridadeRascunho = z.number().int().min(-1_000_000).max(1_000_000)
const destino = { sistema_id: z.string().min(1).max(100), url: z.string().min(1).max(URL_MAX) }

export const pedidoTourSchema = z.strictObject({
  modo: z.enum(['previa', 'gravador']),
  ...destino,
  titulo: tituloRascunho.optional(),
  descricao: descricaoRascunho.optional(),
  prioridade: prioridadeRascunho.optional(),
  tour_existente: z.boolean().optional(),
  // A contagem é conferida no controller, para responder 413 com orientação.
  passos: z.array(passoSchema).optional(),
})
export const pedidoJornadaSchema = z.strictObject(destino)
export const resgateSchema = z.strictObject({ public_key: z.string().min(1).max(200), token: z.string().min(1).max(TOKEN_MAX_CARACTERES) })

const vinculo = {
  v: z.literal(1),
  tenant_id: z.string().min(1),
  public_key: z.string().min(1),
  admin_user_id: z.string().min(1),
  sistema_id: z.string().min(1),
  origin: z.string().min(1).max(URL_MAX),
}
// TOUR-RET01: ID da entrega temporária. Opcional: token sem ele segue só com copiar/colar.
const entrega = { entrega_id: z.uuid().optional() }
const registrados = { iat: z.number().int(), exp: z.number().int() }

const tourSchema = z.strictObject({
  ...vinculo,
  ...entrega,
  ...registrados,
  aud: z.literal(AUDIENCIA_TOUR),
  modo: z.enum(['previa', 'gravador']),
  rascunho: z.strictObject({
    titulo: tituloRascunho,
    descricao: descricaoRascunho,
    prioridade: prioridadeRascunho,
    tour_existente: z.boolean(),
    passos: z.array(z.strictObject({ ordem: z.number().int(), ...passoSchema.shape })).max(PASSOS_MAX),
  }),
})
const sessaoSchema = z.strictObject({ ...vinculo, ...entrega, ...registrados, aud: z.literal(AUDIENCIA_GRAVADOR_SESSAO), modo: z.literal('gravador') })
const jornadaSchema = z.strictObject({ ...vinculo, ...registrados, aud: z.literal(AUDIENCIA_JORNADA), modo: z.literal('previa'), jornada_id: z.string().min(1) })

export type ClaimsTour = z.infer<typeof tourSchema>
export type ClaimsGravadorSessao = z.infer<typeof sessaoSchema>
export type ClaimsJornada = z.infer<typeof jornadaSchema>

export interface TokenEmitido { token: string; expira_em: string }

function assinar(claims: object, audiencia: string, ttl: number): TokenEmitido {
  const token = jwt.sign({ ...claims, aud: audiencia }, getSessionSecret(), { algorithm: 'HS256', expiresIn: ttl })
  const { exp } = jwt.decode(token) as { exp: number }
  return { token, expira_em: new Date(exp * 1000).toISOString() }
}

type SemRegistrados<T> = Omit<T, 'aud' | 'iat' | 'exp'>
export const assinarTour = (c: SemRegistrados<ClaimsTour>) => assinar(c, AUDIENCIA_TOUR, TTL_LANCAMENTO_S)
export const assinarGravadorSessao = (c: SemRegistrados<ClaimsGravadorSessao>) => assinar(c, AUDIENCIA_GRAVADOR_SESSAO, TTL_GRAVADOR_SESSAO_S)
export const assinarJornada = (c: SemRegistrados<ClaimsJornada>) => assinar(c, AUDIENCIA_JORNADA, TTL_LANCAMENTO_S)

// Nunca lança nem diz por que recusou.
function verificar<T extends { iat: number; exp: number }>(token: string, audiencia: string, ttl: number, schema: z.ZodType<T>): T | null {
  if (token.length > TOKEN_MAX_CARACTERES) return null
  try {
    const r = schema.safeParse(jwt.verify(token, getSessionSecret(), { algorithms: ['HS256'], audience: audiencia }))
    return r.success && r.data.exp - r.data.iat <= ttl ? r.data : null
  } catch {
    return null
  }
}

export const verificarTour = (t: string): ClaimsTour | null => verificar<ClaimsTour>(t, AUDIENCIA_TOUR, TTL_LANCAMENTO_S, tourSchema)
export const verificarGravadorSessao = (t: string): ClaimsGravadorSessao | null =>
  verificar<ClaimsGravadorSessao>(t, AUDIENCIA_GRAVADOR_SESSAO, TTL_GRAVADOR_SESSAO_S, sessaoSchema)
export const verificarJornada = (t: string): ClaimsJornada | null => verificar<ClaimsJornada>(t, AUDIENCIA_JORNADA, TTL_LANCAMENTO_S, jornadaSchema)

// ─── Origem de destino ──────────────────────────────────────────────────────

const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]'])

function lerUrlHttp(valor: unknown): URL | null {
  if (typeof valor !== 'string' || valor.length > URL_MAX || /[\u0000-\u0020\u007f-\u009f\\]/.test(valor)) return null
  // Credenciais (mesmo vazias, "https://@host") são recusadas pela autoridade escrita.
  if (!/^https?:\/\/[^/?#@]+([/?#]|$)/i.test(valor)) return null
  try {
    const u = new URL(valor)
    return u.hostname && !u.username && !u.password ? u : null
  } catch {
    return null
  }
}

/**
 * Origem autorizada para o Sistema, ou null. Vale: origem exata da `url_base`; ou HTTPS na porta padrão com hostname
 * exato do catálogo `dominios`. HTTP só em host local E igual à `url_base`. Sem curinga nem subdomínio implícito.
 * Só sintaxe: nunca acessa a URL.
 */
export function origemAutorizada(url: unknown, sistema: { url_base: string | null; dominios: string[] }): string | null {
  const alvo = lerUrlHttp(url)
  if (!alvo) return null
  const igualBase = lerUrlHttp(sistema.url_base?.trim())?.origin === alvo.origin
  if (alvo.protocol === 'http:') return igualBase && HOSTS_LOCAIS.has(alvo.hostname) ? alvo.origin : null
  if (igualBase) return alvo.origin
  if (alvo.port || alvo.hostname.includes('*')) return null
  return sistema.dominios.some(d => d.trim().toLowerCase() === alvo.hostname) ? alvo.origin : null
}

// ─── Requerente ─────────────────────────────────────────────────────────────

export type UsoAutorizacao = 'tour' | 'jornada'
export type Requerente = Pick<AdminAuthPayload, 'role' | 'tenant' | 'permissoes_personalizadas' | 'permissoes' | 'senha_temporaria'>

/**
 * Regra ÚNICA usada na emissão e revalidada no consumo, só com guards já existentes.
 * Tour (prévia e gravador) = autoria: RBAC de escrita de conteúdo + bloqueio comercial de escrita + `permite_tours`.
 * Jornada = leitura: JORNADAS/VISUALIZAR (como as leituras atuais, não exige `permite_jornadas`).
 * Ambos: tenant atendível no runtime público e bloqueio operacional (SUPER_ADMIN isento, como no middleware).
 */
export function motivoRequerenteNegado(usuario: Requerente, uso: UsoAutorizacao): string | null {
  // Senha temporária não autoriza prévia: vale também no resgate público, onde o middleware do painel não roda.
  if (usuario.senha_temporaria) return 'Altere sua senha temporária antes de usar a prévia.'
  const permitido = uso === 'tour' ? podeEscreverConteudo(usuario, 'TOURS') : possuiNivelMinimo(usuario, 'JORNADAS', 'VISUALIZAR')
  if (!permitido) return 'Seu papel não tem permissão para esta ação.'
  if (!decidirAcessoPublico(usuario.tenant, false)) return 'Prévia indisponível para esta conta.'
  if (usuario.role !== 'SUPER_ADMIN') {
    const operacional = motivoBloqueioOperacionalTrial(usuario.tenant) ?? motivoBloqueioOperacionalInadimplencia(usuario.tenant)
    if (operacional) return operacional
  }
  if (uso === 'jornada') return null
  return motivoBloqueioEscrita(usuario.tenant) ?? motivoRecursoNaoPermitido(usuario.tenant.plano, 'permite_tours')
}
