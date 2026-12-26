import { chaveDedup, validarNotificacaoNova, type TipoNotificacao } from './notificacoes'
import { motivoBloqueioEscrita } from './tenantGuards'

// Regras puras dos produtores de notificação (NOT-03) — sem Prisma/IO. O scheduler só orquestra.
export const LOTE_CAMPANHAS = 200
export const HORAS_VENCIMENTO = 72
export const DIAS_RECUPERACAO_DETRATOR = 2
export const NPS_DETRATOR_MAX = 6

const HORA_MS = 60 * 60 * 1000
const DIA_MS = 24 * HORA_MS

/** Ambas estritamente 'true' (default OFF). */
export function produtoresHabilitados(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NOTIFICACOES_ENABLED === 'true' && env.NOTIFICACOES_PRODUTORES_ENABLED === 'true'
}

/** Mesmo critério de escrita do painel: trial/licença válidos (ou tolerância); suspenso/cancelado/vencido ficam de fora. */
export function tenantElegivel(tenant: Parameters<typeof motivoBloqueioEscrita>[0], agora: Date): boolean {
  return motivoBloqueioEscrita(tenant, agora) === null
}

/** Vencimento: agora < data_fim <= agora+72h. */
export function janelaVencimento(agora: Date): { de: Date; ate: Date } {
  return { de: agora, ate: new Date(agora.getTime() + HORAS_VENCIMENTO * HORA_MS) }
}

export interface DiaUtcFechado { inicio: Date; fim: Date; rotulo: string }

/** Até 2 dias UTC já fechados (anteontem, ontem), do mais antigo ao mais novo; nunca o dia corrente nem histórico. */
export function diasFechadosRecuperacao(agora: Date): DiaUtcFechado[] {
  const hoje = Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate())
  const dias: DiaUtcFechado[] = []
  for (let i = DIAS_RECUPERACAO_DETRATOR; i >= 1; i--) {
    const inicio = new Date(hoje - i * DIA_MS)
    dias.push({ inicio, fim: new Date(inicio.getTime() + DIA_MS), rotulo: inicio.toISOString().slice(0, 10) })
  }
  return dias
}

/** Detrator roda no máx. uma passagem bem-sucedida por dia UTC (em memória; o banco garante a idempotência). */
export function diaUtc(agora: Date): string {
  return agora.toISOString().slice(0, 10)
}

export interface LinhaNotificacao {
  tenant_id: string; tipo: TipoNotificacao; chave_dedup: string; assunto: string; resumo: string; ref_id: string; contagem: number
}

function montar(tipo: TipoNotificacao, tenantId: string, refId: string, janela: Date, assunto: string, resumo: string, contagem: number): LinhaNotificacao | null {
  const v = validarNotificacaoNova({ tipo, assunto, resumo, ref_id: refId, contagem })
  if (typeof v === 'string') return null
  return { tenant_id: tenantId, tipo: v.tipo, chave_dedup: chaveDedup(tipo, refId, janela), assunto: v.assunto, resumo: v.resumo, ref_id: v.ref_id, contagem: v.contagem }
}

/** Uma por campanha + dia UTC do vencimento (prorrogar para outro dia gera nova). Textos fixos, sem dados pessoais. */
export function notificacaoVencimento(c: { id: string; tenant_id: string; data_fim: Date }): LinhaNotificacao | null {
  return montar('CAMPANHA_A_VENCER', c.tenant_id, c.id, c.data_fim,
    'Campanha prestes a vencer', 'Uma campanha ativa termina em até 72 horas. Revise ou prorrogue o período.', 1)
}

/** Resumo agregado por campanha + dia UTC fechado. Só a contagem — sem texto/identificação de quem respondeu. */
export function notificacaoDetratores(c: { id: string; tenant_id: string }, dia: DiaUtcFechado, total: number): LinhaNotificacao | null {
  if (!Number.isInteger(total) || total < 1) return null
  const plural = total === 1 ? '1 avaliação de detrator' : `${total} avaliações de detratores`
  return montar('FEEDBACK_DETRATOR_RESUMO', c.tenant_id, c.id, dia.inicio,
    'Feedback de detratores', `${plural} (NPS de 0 a 6) em ${dia.rotulo}.`, total)
}
