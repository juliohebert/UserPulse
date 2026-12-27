import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { ErroEdicaoConcorrente, proximoCarimbo, tokenDivergente } from './edicaoConcorrente'

// ─── Reordenação visual de prioridade ──────────────────────────────────────
// Campanha não tem um "pai" comum pra agrupar um reindex-por-posição dentro
// de um PUT único (diferente de TourPasso/EtapaJornada/CampanhaDestaqueItem),
// por isso é um endpoint dedicado. `prioridade` só importa comparada dentro
// do mesmo "grupo concorrente" (ver ranksFirst/competidores em
// testarElegibilidade acima), então reordenar opera por grupo, nunca pelo
// tenant inteiro — reindexar campanhas de grupos diferentes juntas não muda
// elegibilidade nenhuma, só confunde a UI. Corpo sempre traz a lista INTEIRA
// de ids do grupo na nova ordem (nunca um subconjunto), e `prioridade` é
// sempre derivada da posição no array — nunca aceita valor explícito do
// cliente. Primeiro id da lista = maior prioridade.
export interface RegraGrupoInput {
  modo_identificacao: string
  tela: string | null
  url_contem: string | null
  data_cy: string | null
}

export interface CampanhaGrupoInput {
  id: string
  sistema: string
  gatilho: string
  evento: string | null
  // Regra base (colunas legadas) — usada só como fallback quando `regras`
  // não veio carregada (chamada antiga / objeto sintético de teste).
  modo_identificacao: string
  tela: string | null
  url_contem: string | null
  data_cy: string | null
  // Todas as regras de exibição da campanha (múltiplas telas/URLs). Quando
  // presente, é a fonte de verdade da concorrência; ausente/vazia => cai na
  // regra base acima (1 chave, como antes).
  regras?: RegraGrupoInput[]
}

function parteGatilhoGrupo(c: Pick<CampanhaGrupoInput, 'gatilho' | 'evento'>): string {
  return c.gatilho === 'apos_evento' && c.evento ? `apos_evento:${c.evento}` : 'ao_abrir_tela'
}

// Chave de UMA regra de exibição, ou null quando a regra não define um alvo
// comparável (modo desconhecido, ou campo do modo vazio). sistema+gatilho
// entram na chave (vêm da campanha, não da regra).
function chaveDeRegra(sistema: string, gatilhoParte: string, r: RegraGrupoInput): string | null {
  if (r.modo_identificacao === 'sistema_tela') return `${sistema}::tela::${r.tela ?? ''}::${gatilhoParte}`
  if (r.modo_identificacao === 'url_contem') return r.url_contem ? `${sistema}::url::${r.url_contem}::${gatilhoParte}` : null
  if (r.modo_identificacao === 'data_cy') return r.data_cy ? `${sistema}::datacy::${r.data_cy}::${gatilhoParte}` : null
  return null
}

// Conjunto (deduplicado) de chaves de "quem compete com quem" — UMA por
// regra de exibição da campanha. Duas campanhas concorrem quando compartilham
// pelo menos uma chave. Considera sistema_tela, url_contem E data_cy (antes
// data_cy nunca formava grupo). Campanha sem `regras` carregada cai na regra
// base das colunas legadas, produzindo exatamente as mesmas chaves de antes
// para sistema_tela/url_contem (campanha antiga de 1 regra inalterada).
export function chavesGrupoConcorrente(c: CampanhaGrupoInput): string[] {
  const gatilhoParte = parteGatilhoGrupo(c)
  const regras: RegraGrupoInput[] = c.regras && c.regras.length > 0
    ? c.regras
    : [{ modo_identificacao: c.modo_identificacao, tela: c.tela, url_contem: c.url_contem, data_cy: c.data_cy }]
  const chaves = new Set<string>()
  for (const r of regras) {
    const k = chaveDeRegra(c.sistema, gatilhoParte, r)
    if (k) chaves.add(k)
  }
  return [...chaves]
}

// `idsDoGrupo` é o subconjunto (calculado no fluxo abaixo via
// chaveGrupoConcorrente, tenant-scoped) que o corpo precisa bater
// exatamente — nunca o total de campanhas do tenant.
export function validarIdsReordenacao(idsBrutos: unknown, idsDoGrupo: string[]): { erro: string | null; ids: string[] } {
  if (!Array.isArray(idsBrutos) || idsBrutos.length === 0) {
    return { erro: 'Informe a lista de campanhas na nova ordem.', ids: [] }
  }
  const ids: string[] = []
  for (const idBruto of idsBrutos) {
    if (typeof idBruto !== 'string' || !idBruto.trim()) {
      return { erro: 'Lista de campanhas inválida.', ids: [] }
    }
    ids.push(idBruto)
  }
  if (new Set(ids).size !== ids.length) {
    return { erro: 'Lista de campanhas contém ids duplicados.', ids: [] }
  }
  const doGrupoSet = new Set(idsDoGrupo)
  if (ids.length !== idsDoGrupo.length || ids.some(id => !doGrupoSet.has(id))) {
    return { erro: 'A lista precisa conter exatamente todas as campanhas do grupo de prioridade selecionado.', ids: [] }
  }
  return { erro: null, ids }
}

export function calcularPrioridadesReordenadas(ids: string[]): Array<{ id: string; prioridade: number }> {
  const total = ids.length
  return ids.map((id, i) => ({ id, prioridade: total - i }))
}

const SELECT_GRUPO_CONCORRENTE = {
  id: true, sistema: true, tela: true, modo_identificacao: true, url_contem: true, data_cy: true, gatilho: true, evento: true,
  atualizado_em: true,
  regras: { select: { modo_identificacao: true, tela: true, url_contem: true, data_cy: true } },
} as const

// SEC-002 — a reordenação é serializada por linha: trava, em ordem de id, as campanhas do tenant nos
// sistemas dos ids pedidos. Ordem única de aquisição = sem deadlock entre reordenações; outros tenants e
// sistemas não são tocados. NO KEY UPDATE é o mesmo lock que o UPDATE já tomava e não bloqueia a
// inserção de eventos/feedbacks (FK) pelo widget. Campanha criada ou movida para o grupo depois da
// leitura não é travada: fica como se tivesse sido criada após a reordenação.
function travarCampanhas(tx: Prisma.TransactionClient, tenantId: string, ids: string[]) {
  return tx.$queryRaw`
    SELECT id FROM campanhas
    WHERE tenant_id = ${tenantId}
      AND sistema IN (SELECT sistema FROM campanhas WHERE tenant_id = ${tenantId} AND id IN (${Prisma.join(ids)}))
    ORDER BY id
    FOR NO KEY UPDATE`
}

// ReadCommitted explícito: cada leitura feita depois do lock precisa ver o que foi confirmado enquanto
// se esperava por ele. maxWait/timeout cobrem a fila de reordenações do mesmo grupo (os padrões do Prisma,
// 2s/5s, são curtos para isso). Estourou: erro, rollback e 500 — sem nova tentativa.
const OPCOES_TRANSACAO = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 15_000,
}

// O Prisma 5.22 não propagava certos erros de COMMIT em transação interativa; o 6.19.3 propaga
// (prismaCommit.pgitest.ts). A conferência do desfecho pelo id da transação fica como segunda barreira.
async function exigirCommit(xid: string): Promise<void> {
  const [{ status }] = await prisma.$queryRaw<Array<{ status: string | null }>>`SELECT txid_status(${xid}::bigint) AS status`
  if (status !== 'committed') throw new Error(`Reordenação não confirmada pelo banco (transação ${status}).`)
}

export interface VersaoCampanha {
  id: string
  atualizado_em: Date
  prioridade: number
}

// Fluxo transacional da reordenação (REF-009, ARQ-002/M7d): carrega as campanhas do tenant, confere que
// os ids formam exatamente um grupo de prioridade e grava — leitura, validação e escrita na mesma transação. Devolve a
// mensagem de rejeição (nada é gravado) ou, no sucesso, a versão gravada de cada campanha; erros do banco sobem para o
// chamador. CONS-02: com `versoesEsperadas`, qualquer carimbo divergente lança ErroEdicaoConcorrente (nada é gravado).
// Autorização, estado do tenant e forma do corpo HTTP são responsabilidade do controller.
export async function reordenarPrioridadesDoGrupo(
  tenantId: string,
  idsSolicitados: string[],
  versoesEsperadas?: Map<string, Date> | null,
): Promise<string | VersaoCampanha[]> {
  const resultado = await prisma.$transaction(async tx => {
    await travarCampanhas(tx, tenantId, idsSolicitados)

    const campanhasSolicitadas = await tx.campanha.findMany({
      where: { id: { in: idsSolicitados }, tenant_id: tenantId },
      select: SELECT_GRUPO_CONCORRENTE,
    })
    if (campanhasSolicitadas.length !== idsSolicitados.length) {
      return 'Lista de campanhas inválida.'
    }

    // CONS-02: depois do ownership e antes das regras de grupo; as linhas estão travadas.
    const versaoAtual = new Map(campanhasSolicitadas.map(c => [c.id, c.atualizado_em]))
    if (versoesEsperadas && campanhasSolicitadas.some(c => tokenDivergente(versoesEsperadas.get(c.id) ?? null, c.atualizado_em))) {
      throw new ErroEdicaoConcorrente()
    }

    // Múltiplas telas/URLs: as campanhas submetidas precisam compartilhar
    // PELO MENOS uma chave de grupo (uma regra de exibição equivalente no
    // mesmo sistema/gatilho). Antes exigia UMA chave única e igual pra todas.
    const conjuntos = campanhasSolicitadas.map(c => new Set(chavesGrupoConcorrente(c)))
    const chavesComuns = [...conjuntos[0]].filter(k => conjuntos.every(s => s.has(k))).sort()
    if (chavesComuns.length === 0) {
      return 'As campanhas informadas não formam um grupo de prioridade válido.'
    }

    const candidatosDoGrupo = await tx.campanha.findMany({
      where: { tenant_id: tenantId, sistema: campanhasSolicitadas[0].sistema },
      select: SELECT_GRUPO_CONCORRENTE,
    })

    // A lista submetida tem que ser EXATAMENTE o grupo definido por alguma
    // das chaves comuns (o front sempre envia um grupo inteiro de
    // agruparCampanhasConcorrentes). Testa cada chave comum; a primeira cujo
    // grupo bate exatamente vale.
    let ids: string[] | null = null
    for (const chave of chavesComuns) {
      const idsDoGrupo = candidatosDoGrupo.filter(c => chavesGrupoConcorrente(c).includes(chave)).map(c => c.id)
      const r = validarIdsReordenacao(idsSolicitados, idsDoGrupo)
      if (!r.erro) { ids = r.ids; break }
    }
    if (!ids) {
      return 'A lista precisa conter exatamente todas as campanhas do grupo de prioridade selecionado.'
    }

    const versoes: VersaoCampanha[] = []
    for (const { id, prioridade } of calcularPrioridadesReordenadas(ids)) {
      // Carimbo explícito e crescente em todas do grupo, mesmo com a prioridade inalterada.
      const atualizado_em = proximoCarimbo(versaoAtual.get(id)!)
      await tx.campanha.update({ where: { id }, data: { prioridade, atualizado_em } })
      versoes.push({ id, atualizado_em, prioridade })
    }

    const [{ xid }] = await tx.$queryRaw<Array<{ xid: string }>>`SELECT txid_current()::text AS xid`
    return { xid, versoes }
  }, OPCOES_TRANSACAO)

  if (typeof resultado === 'string') return resultado
  await exigirCommit(resultado.xid)
  return resultado.versoes
}
