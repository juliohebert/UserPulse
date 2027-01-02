// Apoio de TESTE: emula, sobre fixtures em memória, as 3 consultas SQL de verificarHistoricoPorRegraEmLote.
// Não valida o SQL em si (isso é prova em PostgreSQL).
type Linha = { criado_em: Date; contexto: unknown }
export type LerHistorico = (
  modelo: 'eventoCampanha' | 'feedback' | 'confirmacaoLeitura',
  where: { campanha_id: string; usuario_id: string; tipo_evento?: string; tipo_avaliacao?: string },
) => Linha[]

export const ehConsultaEmLote = (strings: TemplateStringsArray) => strings.join('?').includes('GROUP BY')

export function emularHistoricoEmLote(strings: TemplateStringsArray, values: any[], ler: LerHistorico) {
  const sql = strings.join('?')
  const saida = new Map<string, { campanha_id: string; tipo: string; regra: string | null; criado_em: Date }>()
  const somar = (campanha_id: string, tipo: string, linhas: Linha[]) => {
    for (const l of linhas) {
      const v = (l.contexto as { __up_regra?: unknown } | null)?.__up_regra
      const regra = typeof v === 'string' && v ? v : null
      const k = JSON.stringify([campanha_id, tipo, regra])
      const atual = saida.get(k)
      if (!atual || atual.criado_em < l.criado_em) saida.set(k, { campanha_id, tipo, regra, criado_em: l.criado_em })
    }
  }
  if (sql.includes('FROM eventos_campanha')) {
    const [usuario_id, ids, ids24h] = values as [string, string[], string[]]
    for (const [tipo_evento, alvo] of [['visualizacao', ids], ['fechamento_manual', ids24h]] as const) {
      for (const id of alvo) somar(id, tipo_evento, ler('eventoCampanha', { campanha_id: id, usuario_id, tipo_evento }))
    }
  } else if (sql.includes('FROM feedbacks')) {
    const [ids, tipos, usuario_id] = values as [string[], string[], string]
    ids.forEach((id, i) => somar(id, tipos[i], ler('feedback', { campanha_id: id, usuario_id, tipo_avaliacao: tipos[i] })))
  } else {
    const [usuario_id, ids] = values as [string, string[]]
    for (const id of ids) somar(id, 'confirmacao', ler('confirmacaoLeitura', { campanha_id: id, usuario_id }))
  }
  return [...saida.values()]
}
