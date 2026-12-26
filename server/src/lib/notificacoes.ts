import type { ModuloPainel } from '@prisma/client'
import { possuiNivelMinimo, type SujeitoPermissao } from './permissoesModulo'
import { PAGINA_MAX } from './cursorPagina'

// Domínio puro da caixa de notificações (NOT-02) — sem Prisma/IO. O módulo RBAC
// é SEMPRE derivado do tipo aqui; o cliente nunca informa módulo/tenant/destino.
export const TIPOS_NOTIFICACAO = {
  CAMPANHA_A_VENCER: { modulo: 'CAMPANHAS' as ModuloPainel, rotaRef: (id: string) => `/campanhas/${id}/dashboard` },
  FEEDBACK_DETRATOR_RESUMO: { modulo: 'CAMPANHAS' as ModuloPainel, rotaRef: (id: string) => `/campanhas/${id}/dashboard` },
} as const

export type TipoNotificacao = keyof typeof TIPOS_NOTIFICACAO

export const ASSUNTO_MAX = 120
export const RESUMO_MAX = 240
export const LIMITE_PADRAO = 20

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function tipoValido(tipo: unknown): tipo is TipoNotificacao {
  return typeof tipo === 'string' && Object.prototype.hasOwnProperty.call(TIPOS_NOTIFICACAO, tipo)
}

export function moduloDoTipo(tipo: TipoNotificacao): ModuloPainel {
  return TIPOS_NOTIFICACAO[tipo].modulo
}

/** Tipos que o usuário pode ver (VISUALIZAR no módulo do tipo). SUPER_ADMIN não tem bypass fora do próprio tenant: o
 *  tenant vem sempre de req.adminUser; aqui só o RBAC por módulo. */
export function tiposVisiveis(sujeito: SujeitoPermissao): TipoNotificacao[] {
  return (Object.keys(TIPOS_NOTIFICACAO) as TipoNotificacao[]).filter(t => possuiNivelMinimo(sujeito, moduloDoTipo(t), 'VISUALIZAR'))
}

export type PreferenciasNotificacao = Record<TipoNotificacao, boolean>

/** Flag de rollout (padrão OFF): rotas respondem 404 sem ela. */
export function notificacoesHabilitadas(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NOTIFICACOES_ENABLED === 'true'
}

/** Lê o JSON salvo de forma defensiva: ausente/inválido → tipo habilitado. */
export function lerPreferencias(json: unknown): PreferenciasNotificacao {
  const obj = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
  const out = {} as PreferenciasNotificacao
  for (const t of Object.keys(TIPOS_NOTIFICACAO) as TipoNotificacao[]) out[t] = obj[t] !== false
  return out
}

/** PUT = substituição completa: exatamente os tipos da allowlist, todos booleans, sem chaves extras/faltando. */
export function validarPreferencias(body: unknown): PreferenciasNotificacao | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'preferências inválidas'
  const obj = body as Record<string, unknown>
  const tipos = Object.keys(TIPOS_NOTIFICACAO) as TipoNotificacao[]
  const chaves = Object.keys(obj)
  if (chaves.length !== tipos.length || chaves.some(k => !tipoValido(k))) return 'preferências inválidas'
  const novo = {} as PreferenciasNotificacao
  for (const t of tipos) {
    if (typeof obj[t] !== 'boolean') return 'preferências inválidas'
    novo[t] = obj[t] as boolean
  }
  return novo
}

/** Tipos efetivos do usuário: RBAC por módulo E preferência própria. */
export function tiposAtivos(sujeito: SujeitoPermissao, prefsJson: unknown): TipoNotificacao[] {
  const prefs = lerPreferencias(prefsJson)
  return tiposVisiveis(sujeito).filter(t => prefs[t])
}

/** Chave determinística: um evento por tipo+referência+dia (UTC) — base da agregação/dedup. */
export function chaveDedup(tipo: TipoNotificacao, refId: string, janela: Date): string {
  return `${tipo}:${refId}:${janela.toISOString().slice(0, 10)}`
}

// Texto simples: sem HTML, URL ou e-mail (PII). Validação de saída segura, não sanitização.
function textoSeguro(valor: unknown, max: number): string | null {
  if (typeof valor !== 'string') return null
  const v = valor.trim()
  if (!v || v.length > max) return null
  if (/[<>]/.test(v) || /https?:\/\/|www\./i.test(v) || /\S+@\S+/.test(v)) return null
  return v
}

export interface NotificacaoNovaEntrada { tipo: unknown; assunto: unknown; resumo: unknown; ref_id: unknown; contagem?: unknown }
export interface NotificacaoNova { tipo: TipoNotificacao; assunto: string; resumo: string; ref_id: string; contagem: number }

/** Valida a entrada de um PRODUTOR interno. Devolve motivo (string) ou o objeto normalizado. */
export function validarNotificacaoNova(e: NotificacaoNovaEntrada): NotificacaoNova | string {
  if (!tipoValido(e.tipo)) return 'tipo inválido'
  const assunto = textoSeguro(e.assunto, ASSUNTO_MAX)
  if (!assunto) return 'assunto inválido'
  const resumo = textoSeguro(e.resumo, RESUMO_MAX)
  if (!resumo) return 'resumo inválido'
  if (typeof e.ref_id !== 'string' || !UUID.test(e.ref_id)) return 'ref_id inválido'
  const contagem = e.contagem === undefined ? 1 : e.contagem
  if (typeof contagem !== 'number' || !Number.isInteger(contagem) || contagem < 1 || contagem > 1_000_000) return 'contagem inválida'
  return { tipo: e.tipo, assunto, resumo, ref_id: e.ref_id, contagem }
}

/** Destino tipado derivado (rota interna fixa por tipo) — nunca URL armazenada nem vinda do cliente. */
export function destinoDaNotificacao(tipo: string, refId: string | null): { rota: string } | null {
  if (!tipoValido(tipo) || !refId || !UUID.test(refId)) return null
  return { rota: TIPOS_NOTIFICACAO[tipo].rotaRef(refId) }
}

/** Corte efetivo de leitura em massa: o maior entre `lidas_ate` e a criação do usuário (histórico anterior não é "novo"). */
export function corteEfetivo(lidasAte: Date | null, usuarioCriadoEm: Date): Date {
  return lidasAte && lidasAte > usuarioCriadoEm ? lidasAte : usuarioCriadoEm
}

/** Não lida = posterior ao corte E sem leitura individual. */
export function estaNaoLida(criadoEm: Date, corte: Date, temLeituraIndividual: boolean): boolean {
  return criadoEm > corte && !temLeituraIndividual
}

/** "Marcar todas": o corte só avança (nunca regride) e nunca passa do agora do servidor. */
export function proximoLidasAte(atual: Date | null, agora: Date): Date {
  return atual && atual > agora ? atual : agora
}

/** Limite de página: default 20, máximo PAGINA_MAX (50); inválido → 'invalido' (400). */
export function limitePagina(valor: unknown): number | 'invalido' {
  if (valor === undefined || valor === '') return LIMITE_PADRAO
  const n = typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : NaN
  if (!Number.isInteger(n) || n < 1) return 'invalido'
  return Math.min(n, PAGINA_MAX)
}
