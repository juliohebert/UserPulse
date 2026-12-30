import { CampanhaStatus, Prisma } from '@prisma/client'
import { chavesGrupoConcorrente } from './campanhaReordenacao'

// PERFORMANCE-02 — filtro, ordenação e resumo da listagem paginada. Roda em Node sobre uma projeção leve
// porque SQL não reproduz o collator pt-BR numeric/base nem o status temporal da tela: reduz payload,
// mas a leitura no banco continua proporcional ao total de campanhas do tenant.
export const SELECT_CAMPANHA_LISTAGEM = {
  id: true, nome_interno: true, titulo: true, tipo: true, sistema: true, tela: true,
  status: true, data_inicio: true, data_fim: true,
  gatilho: true, evento: true, modo_identificacao: true, url_contem: true, data_cy: true,
  regras: { select: { modo_identificacao: true, tela: true, url_contem: true, data_cy: true }, orderBy: { ordem: 'asc' } },
  _count: { select: { feedbacks: true } },
} satisfies Prisma.CampanhaSelect

export type CampanhaListagem = Prisma.CampanhaGetPayload<{ select: typeof SELECT_CAMPANHA_LISTAGEM }>

export interface FiltrosListagemCampanhas {
  busca?: string; status?: string; tipo?: string; sistema?: string; respostas?: string
  sortKey?: string; sortDirection?: string
}

// Espelho de getStatus (web/.../campanhaForm.utils.ts) e STATUS_LABEL (web/.../campanhaStatusCopy.ts).
export function statusTemporalCampanha(
  c: { status: CampanhaStatus; data_inicio: Date | null; data_fim: Date | null },
  agora: Date
) {
  if (c.status === 'RASCUNHO') return 'rascunho'
  if (c.status === 'INATIVA') return 'inativa'
  if (c.data_inicio && c.data_inicio > agora) return 'agendada'
  if (c.data_fim && c.data_fim < agora) return 'encerrada'
  return 'ativa'
}

const ROTULO_STATUS = {
  rascunho: 'Rascunho', agendada: 'Agendada', ativa: 'Ativa', inativa: 'Desativada', encerrada: 'Encerrada',
} as const

const COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

const VALOR_ORDENACAO: Record<string, (c: CampanhaListagem, agora: Date) => string | number> = {
  campanha: c => c.nome_interno,
  tipo: c => c.tipo,
  sistema: c => `${c.sistema} ${c.tela}`,
  status: (c, agora) => ROTULO_STATUS[statusTemporalCampanha(c, agora)],
  respostas: c => c._count.feedbacks,
}

// `campanhas` já vem do tenant, em criado_em desc (ordem padrão e desempate, pois o sort é estável).
export function filtrarEOrdenarCampanhas(campanhas: CampanhaListagem[], f: FiltrosListagemCampanhas, agora: Date) {
  const termo = (f.busca ?? '').trim().toLowerCase()
  const filtradas = campanhas.filter(c => {
    if (termo && !`${c.nome_interno} ${c.titulo}`.toLowerCase().includes(termo)) return false
    if (f.status && f.status !== 'todas' && statusTemporalCampanha(c, agora) !== f.status) return false
    if (f.tipo && c.tipo !== f.tipo) return false
    if (f.sistema && c.sistema !== f.sistema) return false
    if (f.respostas === 'com' && c._count.feedbacks === 0) return false
    if (f.respostas === 'sem' && c._count.feedbacks > 0) return false
    return true
  })
  const valor = Object.prototype.hasOwnProperty.call(VALOR_ORDENACAO, f.sortKey ?? '') ? VALOR_ORDENACAO[f.sortKey!] : null
  if (!valor) return filtradas
  const sentido = f.sortDirection === 'desc' ? -1 : 1
  return filtradas.sort((a, b) => {
    const va = valor(a, agora)
    const vb = valor(b, agora)
    return sentido * (typeof va === 'number' && typeof vb === 'number' ? va - vb : COLLATOR.compare(String(va), String(vb)))
  })
}

// Contagens do tenant inteiro (ignoram filtros) e se há o que reordenar: 2+ ativas na mesma chave.
export function resumirListagemCampanhas(campanhas: CampanhaListagem[], agora: Date) {
  const ativas = campanhas.filter(c => statusTemporalCampanha(c, agora) === 'ativa')
  const chaves = new Set<string>()
  const temConcorrentes = ativas.some(c => chavesGrupoConcorrente(c).some(k => chaves.has(k) || !chaves.add(k)))
  return {
    total: campanhas.length,
    ativas: ativas.length,
    respostas: campanhas.reduce((soma, c) => soma + c._count.feedbacks, 0),
    tem_concorrentes: temConcorrentes,
  }
}
