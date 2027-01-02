import prisma from './prisma'
import { avaliacaoComEscala } from './reguaFeedback'
import { emailAtestado, hashEmail } from './reguaIdentidade'

/**
 * REG-08 — resultados por régua (somente leitura). Tudo escopado por tenant_id + regra_id (índice `regra_id`), sem
 * carregar linhas no resumo, sem alterar Feedback/NPS e sem token/hash na saída. A origem (nota, respondente) só sai para
 * quem pode ler Campanhas. Regra pausada NÃO vira "cancelada": só o estado CANCELADO conta como cancelada.
 *
 * Métricas SOBREPOSTAS (não somam o total): `exibidas` é cumulativa (primeira_entrega_em, qualquer estado final, inclusive
 * respondidas); `esgotadas` é SUBCONJUNTO de `aguardando` (ainda aceitam resposta até a validade); `pendentes_esgotadas`
 * é SUBCONJUNTO de `pendentes` (só EMAIL: sem confirmação de envio e sem novas tentativas). Os grupos
 * `pendentes`, `aguardando`, `respondidas`, `canceladas` e `expiradas` são exclusivos entre si e somam `total`.
 */
const RESPOSTAS_POR_PAGINA = 50

export interface ResumoRegua {
  total: number; exibidas: number; respondidas: number; canceladas: number; expiradas: number
  pendentes: number; aguardando: number; esgotadas: number; pendentes_esgotadas: number
}

/** COUNT do PG chega como bigint; o painel só precisa de number seguro. */
function numerosDoResumo(linha: Record<keyof ResumoRegua, bigint | number | null | undefined>): ResumoRegua {
  const n = (v: bigint | number | null | undefined) => Number(v ?? 0)
  return {
    total: n(linha.total), exibidas: n(linha.exibidas), respondidas: n(linha.respondidas), canceladas: n(linha.canceladas),
    expiradas: n(linha.expiradas), pendentes: n(linha.pendentes), aguardando: n(linha.aguardando), esgotadas: n(linha.esgotadas),
    pendentes_esgotadas: n(linha.pendentes_esgotadas),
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
      COUNT(*) FILTER (WHERE estado = 'ENTREGUE' AND expira_em > ${agora} AND tentativas >= max_tentativas) AS esgotadas,
      COUNT(*) FILTER (WHERE canal = 'EMAIL' AND estado = 'PENDENTE' AND primeira_entrega_em IS NULL AND expira_em > ${agora} AND tentativas >= max_tentativas AND (claim_expira_em IS NULL OR claim_expira_em <= ${agora})) AS pendentes_esgotadas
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

export interface OrigemResposta {
  avaliacao: { nota: number; min: number; max: number } | null
  nome: string | null; identificador: string; email_envio: string | null
}

/**
 * Avaliação original das entregas da página (nº de consultas constante). Feedback que não bata com tenant+sistema+usuário
 * da entrega fica sem origem. `nome`/`identificador` são os informados pelo host no feedback; o e-mail só sai se a
 * comprovação ainda o atesta, o hash for o do envio e o endereço não tiver pedido saída.
 */
async function origemDasRespostas(tenantId: string, ids: string[]): Promise<Map<string, OrigemResposta>> {
  const linhas = await prisma.reguaFeedbackEntrega.findMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    select: {
      id: true, canal: true, usuario_id: true, sistema: true, email_hash: true,
      feedback: {
        select: {
          usuario_id: true, usuario_nome: true, sistema: true, nota: true, tipo_avaliacao: true,
          campanha: { select: { tenant_id: true, sistema: true } },
          reguaComprovacao: {
            select: {
              versao: true, chave_id: true,
              contato: {
                select: {
                  tenant_id: true, usuario_id: true, versao: true, chave_id: true, email: true,
                  consentimento_versao: true, consentido_em: true, revogado_em: true,
                  sistema: { select: { identificador: true, ativo: true, credencialIntegracao: { select: { chave_id: true } } } },
                },
              },
            },
          },
        },
      },
    },
  })
  const origens = new Map<string, OrigemResposta>()
  const enderecos: Array<{ id: string; email: string; hash: string }> = []
  for (const e of linhas) {
    const f = e.feedback
    if (f.campanha.tenant_id !== tenantId || f.usuario_id !== e.usuario_id || f.sistema !== e.sistema) continue
    // Nome com "@" é endereço não verificado informado pelo host: não vai como nome (a tela usa o ID).
    const nome = f.usuario_nome?.trim()
    origens.set(e.id, { avaliacao: avaliacaoComEscala(f.tipo_avaliacao, f.nota), nome: nome && !nome.includes('@') ? nome : null, identificador: e.usuario_id, email_envio: null })
    const email = e.canal === 'EMAIL' && f.reguaComprovacao ? emailAtestado(tenantId, f.reguaComprovacao, f) : null
    if (email && hashEmail(email) === e.email_hash) enderecos.push({ id: e.id, email, hash: e.email_hash })
  }
  if (enderecos.length) {
    const saidas = await prisma.reguaSupressao.findMany({ where: { tenant_id: tenantId, email_hash: { in: enderecos.map((x) => x.hash) } }, select: { email_hash: true } })
    const suprimidos = new Set(saidas.map((x) => x.email_hash))
    for (const x of enderecos) if (!suprimidos.has(x.hash)) origens.get(x.id)!.email_envio = x.email
  }
  return origens
}

/** Respostas (id, canal da entrega, mensagem snapshot, texto, data e, se `comOrigem`, a avaliação original); ordem estável (respondido_em, id) decrescente; página = 50 (+1 sonda). */
export async function listarRespostas(tenantId: string, regraId: string, cursor: { respondidoEm: Date; id: string } | null, comOrigem = false) {
  const linhas = await prisma.reguaFeedbackEntrega.findMany({
    where: {
      tenant_id: tenantId, regra_id: regraId, estado: 'RESPONDIDO', respondido_em: { not: null },
      ...(cursor ? { OR: [{ respondido_em: { lt: cursor.respondidoEm } }, { respondido_em: cursor.respondidoEm, id: { lt: cursor.id } }] } : {}),
    },
    select: { id: true, canal: true, mensagem: true, resposta_texto: true, respondido_em: true },
    orderBy: [{ respondido_em: 'desc' }, { id: 'desc' }],
    take: RESPOSTAS_POR_PAGINA + 1,
  })
  const itens = linhas.slice(0, RESPOSTAS_POR_PAGINA)
  const ultimo = itens[itens.length - 1]
  const proximoCursor = linhas.length > RESPOSTAS_POR_PAGINA && ultimo?.respondido_em ? codificarCursor(ultimo.respondido_em, ultimo.id) : null
  if (!comOrigem || !itens.length) return { itens, proximo_cursor: proximoCursor }
  const origens = await origemDasRespostas(tenantId, itens.map((i) => i.id))
  return { itens: itens.map((i) => ({ ...i, origem: origens.get(i.id) ?? null })), proximo_cursor: proximoCursor }
}
