// PERFORMANCE-03 — filtro, ordenação e resumo da listagem paginada. Roda em Node sobre uma projeção leve
// porque o Prisma não ordena por soma de etapas nem reproduz o collator pt-BR numeric/base da tela: reduz
// payload, mas a leitura no banco continua proporcional ao total de jornadas do tenant.
export interface JornadaListagem {
  id: string
  titulo: string
  slug: string
  ativo: boolean
  atualizado_em: Date
  blocos: Array<{ _count: { etapas: number } }>
}

export interface FiltrosListagemJornadas {
  busca?: string; ativo?: string; etapas?: string; sortKey?: string; sortDirection?: string
}

const COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

export const totalEtapas = (j: Pick<JornadaListagem, 'blocos'>) => j.blocos.reduce((soma, b) => soma + b._count.etapas, 0)

const VALOR_ORDENACAO: Record<string, (j: JornadaListagem) => string | number> = {
  jornada: j => j.titulo,
  status: j => (j.ativo ? 'Ativa' : 'Inativa'),
  etapas: totalEtapas,
  atualizado: j => j.atualizado_em.getTime(),
}

// `jornadas` já vem do tenant, em criado_em desc (ordem padrão e desempate, pois o sort é estável).
export function filtrarEOrdenarJornadas(jornadas: JornadaListagem[], f: FiltrosListagemJornadas) {
  const termo = (f.busca ?? '').trim().toLowerCase()
  const filtradas = jornadas.filter(j => {
    if (f.ativo === 'true' && !j.ativo) return false
    if (f.ativo === 'false' && j.ativo) return false
    if (f.etapas === 'com' && totalEtapas(j) === 0) return false
    if (f.etapas === 'sem' && totalEtapas(j) > 0) return false
    if (termo && !`${j.titulo} ${j.slug}`.toLowerCase().includes(termo)) return false
    return true
  })
  const valor = Object.prototype.hasOwnProperty.call(VALOR_ORDENACAO, f.sortKey ?? '') ? VALOR_ORDENACAO[f.sortKey!] : null
  if (!valor) return filtradas
  const sentido = f.sortDirection === 'desc' ? -1 : 1
  return filtradas.sort((a, b) => {
    const va = valor(a)
    const vb = valor(b)
    return sentido * (typeof va === 'number' && typeof vb === 'number' ? va - vb : COLLATOR.compare(String(va), String(vb)))
  })
}

// Contagens do tenant inteiro (ignoram filtros).
export function resumirListagemJornadas(jornadas: JornadaListagem[]) {
  const ativas = jornadas.filter(j => j.ativo).length
  return {
    total: jornadas.length,
    ativas,
    inativas: jornadas.length - ativas,
    etapas: jornadas.reduce((soma, j) => soma + totalEtapas(j), 0),
  }
}
