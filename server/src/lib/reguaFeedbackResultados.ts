import prisma from './prisma'

/**
 * REG-08 — resultados por régua (somente leitura). Tudo escopado por tenant_id + regra_id (índice `regra_id`), sem
 * carregar linhas no resumo, sem tocar Feedback/NPS e sem PII/token/nota. Regra pausada NÃO vira "cancelada": só o
 * estado CANCELADO conta como cancelada.
 *
 * Métricas SOBREPOSTAS (não somam o total): `exibidas` é cumulativa (primeira_entrega_em, qualquer estado final, inclusive
 * respondidas); `esgotadas` é SUBCONJUNTO de `aguardando` (ainda aceitam resposta até a validade). Os grupos
 * `pendentes`, `aguardando`, `respondidas`, `canceladas` e `expiradas` são exclusivos entre si e somam `total`.
 */
const RESPOSTAS_POR_PAGINA = 50

export interface ResumoRegua {
  total: number; exibidas: number; respondidas: number; canceladas: number; expiradas: number
  pendentes: number; aguardando: number; esgotadas: number
}

/** COUNT do PG chega como bigint; o painel só precisa de number seguro. */
function numerosDoResumo(linha: Record<keyof ResumoRegua, bigint | number | null | undefined>): ResumoRegua {
  const n = (v: bigint | number | null | undefined) => Number(v ?? 0)
  return {
    total: n(linha.total), exibidas: n(linha.exibidas), respondidas: n(linha.respondidas), canceladas: n(linha.canceladas),
    expiradas: n(linha.expiradas), pendentes: n(linha.pendentes), aguardando: n(linha.aguardando), esgotadas: n(linha.esgotadas),
  }
}

/** UMA agregação parametrizada; "expirada" = EXPIRADO ou PENDENTE/ENTREGUE já vencida no MESMO `agora`. */
export async function resumirRegra(tenantId: string, regraId: string, agora: Date = new Date()): Promise<ResumoRegua> {
  const [linha] = await prisma.$queryRaw<Array<Record<keyof ResumoRegua, bigint>>>`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE primeira_entrega_em IS NOT NULL) AS exibidas,
      COUNT(*) FILTER (WHERE estado = 'RESPONDIDO') AS respondidas,
      COUNT(*) FILTER (WHERE estado = 'CANCELADO') AS canceladas,
      COUNT(*) FILTER (WHERE estado = 'EXPIRADO' OR (estado IN ('PENDENTE', 'ENTREGUE') AND expira_em <= ${agora})) AS expiradas,
      COUNT(*) FILTER (WHERE estado = 'PENDENTE' AND primeira_entrega_em IS NULL AND expira_em > ${agora}) AS pendentes,
      COUNT(*) FILTER (WHERE estado = 'ENTREGUE' AND expira_em > ${agora}) AS aguardando,
      COUNT(*) FILTER (WHERE estado = 'ENTREGUE' AND expira_em > ${agora} AND tentativas >= max_tentativas) AS esgotadas
    FROM regua_feedback_entregas
    WHERE tenant_id = ${tenantId} AND regra_id = ${regraId}`
  return numerosDoResumo(linha)
}

function codificarCursor(respondidoEm: Date, id: string): string {
  return Buffer.from(JSON.stringify([respondidoEm.toISOString(), id])).toString('base64url')
}

/** undefined/vazio → sem cursor (primeira página); texto malformado → 'invalido' (400, nunca 500). */
export function decodificarCursor(valor: unknown): { respondidoEm: Date; id: string } | null | 'invalido' {
  if (valor === undefined || valor === '') return null
  if (typeof valor !== 'string' || valor.length > 200) return 'invalido'
  try {
    const [iso, id] = JSON.parse(Buffer.from(valor, 'base64url').toString('utf8'))
    const data = new Date(iso)
    if (typeof iso !== 'string' || typeof id !== 'string' || !id || Number.isNaN(data.getTime()) || data.toISOString() !== iso) return 'invalido'
    return { respondidoEm: data, id }
  } catch { return 'invalido' }
}

/** Só respostas (id, mensagem snapshot, texto, data); ordem estável (respondido_em, id) decrescente; página = 50 (+1 sonda). */
export async function listarRespostas(tenantId: string, regraId: string, cursor: { respondidoEm: Date; id: string } | null) {
  const linhas = await prisma.reguaFeedbackEntrega.findMany({
    where: {
      tenant_id: tenantId, regra_id: regraId, estado: 'RESPONDIDO', respondido_em: { not: null },
      ...(cursor ? { OR: [{ respondido_em: { lt: cursor.respondidoEm } }, { respondido_em: cursor.respondidoEm, id: { lt: cursor.id } }] } : {}),
    },
    select: { id: true, mensagem: true, resposta_texto: true, respondido_em: true },
    orderBy: [{ respondido_em: 'desc' }, { id: 'desc' }],
    take: RESPOSTAS_POR_PAGINA + 1,
  })
  const itens = linhas.slice(0, RESPOSTAS_POR_PAGINA)
  const ultimo = itens[itens.length - 1]
  const proximoCursor = linhas.length > RESPOSTAS_POR_PAGINA && ultimo?.respondido_em ? codificarCursor(ultimo.respondido_em, ultimo.id) : null
  return { itens, proximo_cursor: proximoCursor }
}
