import { createHash } from 'crypto'
import type { Prisma } from '@prisma/client'
import prisma from './prisma'
import { codificarCursor, depoisDoCursor, PAGINA_MAX } from './cursorPagina'
import { validarUrlExternaHttps } from './validacao'
import { porPosicao } from './centralOrdem'

/**
 * HELP-04 — catálogo da Central de Ajuda (DOCUMENTACAO | NOVIDADE). O catálogo é PÚBLICO por public_key: nunca colocar
 * informação privada, chaves ou links assinados. Texto simples (sem HTML). Nada aqui busca URL ou consulta rede.
 */
export const TIPOS = ['DOCUMENTACAO', 'NOVIDADE'] as const
export const STATUS = ['RASCUNHO', 'PUBLICADO', 'ARQUIVADO'] as const
export type TipoConteudo = (typeof TIPOS)[number]
export type StatusConteudo = (typeof STATUS)[number]
export type AcaoStatus = 'publicar' | 'arquivar'

const TITULO_MAX = 150
const RESUMO_MAX = 500
const CATEGORIA_MAX = 60

export const ehTipo = (v: unknown): v is TipoConteudo => typeof v === 'string' && (TIPOS as readonly string[]).includes(v)
export const ehStatus = (v: unknown): v is StatusConteudo => typeof v === 'string' && (STATUS as readonly string[]).includes(v)

const temHtml = (s: string) => /<[^>]*>|&[#a-z0-9]+;/i.test(s) || /[<>]/.test(s)
const temControle = (s: string, permitirQuebra: boolean) => (permitirQuebra ? /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/ : /[\u0000-\u001f\u007f-\u009f]/).test(s)

function textoSimples(v: unknown, campo: string, max: number, obrigatorio: boolean, quebra = false): { erro?: string; valor?: string | null } {
  if (v === undefined || v === null || v === '') return obrigatorio ? { erro: `${campo} é obrigatório.` } : { valor: null }
  if (typeof v !== 'string') return { erro: `${campo} deve ser texto.` }
  const t = v.trim()
  if (!t) return obrigatorio ? { erro: `${campo} é obrigatório.` } : { valor: null }
  if (t.length > max) return { erro: `${campo} deve ter no máximo ${max} caracteres.` }
  if (temControle(t, quebra)) return { erro: `${campo} não pode conter caracteres de controle.` }
  if (temHtml(t)) return { erro: `${campo} deve ser texto simples (sem HTML).` }
  return { valor: t }
}

export type DadosConteudo = { titulo: string; resumo: string; categoria: string | null; url: string | null }

/** URL de DOCUMENTACAO: obrigatória e https (HELP-02); de NOVIDADE: opcional, mas se vier precisa ser https válida. */
export function validarUrlConteudo(tipo: TipoConteudo, valor: unknown): { erro?: string; valor?: string | null } {
  if (valor === undefined || valor === null || (typeof valor === 'string' && valor.trim() === '')) {
    return tipo === 'DOCUMENTACAO' ? { erro: 'url é obrigatória para documentação.' } : { valor: null }
  }
  const erro = validarUrlExternaHttps(valor)
  return erro ? { erro: `url: ${erro}` } : { valor: (valor as string).trim() }
}

/**
 * Valida o conteúdo editável. Criação: título/resumo obrigatórios. Atualização: `atual` fornece o que não veio no corpo
 * (campos ausentes preservados; null explícito limpa categoria/url). Tipo e sistema NÃO mudam depois de criados.
 */
export function validarConteudo(tipo: TipoConteudo, corpo: Record<string, unknown>, atual?: DadosConteudo): { erro: string } | { dados: DadosConteudo } {
  const pegar = (k: keyof DadosConteudo) => (k in corpo ? corpo[k] : atual?.[k])
  const titulo = textoSimples(pegar('titulo'), 'titulo', TITULO_MAX, true); if (titulo.erro) return { erro: titulo.erro }
  const resumo = textoSimples(pegar('resumo'), 'resumo', RESUMO_MAX, true, true); if (resumo.erro) return { erro: resumo.erro }
  const categoria = textoSimples(pegar('categoria'), 'categoria', CATEGORIA_MAX, false); if (categoria.erro) return { erro: categoria.erro }
  const url = validarUrlConteudo(tipo, pegar('url')); if (url.erro) return { erro: url.erro }
  return { dados: { titulo: titulo.valor!, resumo: resumo.valor!, categoria: categoria.valor ?? null, url: url.valor ?? null } }
}

/** Máquina de estados explícita (sem agendamento): publicar = RASCUNHO|ARQUIVADO→PUBLICADO; arquivar = RASCUNHO|PUBLICADO→ARQUIVADO. */
export function proximoStatus(atual: StatusConteudo, acao: AcaoStatus): StatusConteudo | null {
  if (acao === 'publicar') return atual === 'PUBLICADO' ? null : 'PUBLICADO'
  return atual === 'ARQUIVADO' ? null : 'ARQUIVADO'
}

/** Item do catálogo público: só campos públicos. DOCUMENTACAO com URL inválida (legado) fica de fora; NOVIDADE perde só a URL. */
export function projetarPublico(c: { id: string; tipo: string; titulo: string; resumo: string; categoria: string | null; url: string | null; publicado_em: Date | null }) {
  const urlValida = c.url !== null && validarUrlExternaHttps(c.url) === null
  if (c.tipo === 'DOCUMENTACAO' && !urlValida) return null
  return { id: c.id, tipo: c.tipo, titulo: c.titulo, resumo: c.resumo, categoria: c.categoria, url: urlValida ? c.url!.trim() : null, publicado_em: c.publicado_em }
}

const SELECAO_PUBLICA = { id: true, tipo: true, titulo: true, resumo: true, categoria: true, url: true, publicado_em: true } as const

export const BUSCA_MAX = 100

/** Parâmetro `busca` do catálogo público: ausente/vazio = '' (sem filtro); repetido, longo ou com controle = null. */
export function lerBusca(v: unknown): string | null {
  if (v === undefined) return ''
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > BUSCA_MAX || temControle(t, false) ? null : t
}

export const vinculoBusca = (busca: string): string | undefined =>
  busca ? createHash('sha256').update(busca).digest('hex').slice(0, 16) : undefined

/**
 * Sem diferenciar maiúsculas (como a busca de Jornadas; acentos contam). `%`, `_` e `\` são literais: o Prisma não os
 * escapa em `contains`. Fica em AND para não sobrescrever o OR do cursor.
 */
export const contemLiteral = (busca: string) => ({ contains: busca.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const })

export function filtroBusca(busca: string) {
  if (!busca) return {}
  const contem = contemLiteral(busca)
  return { AND: [{ OR: [{ titulo: contem }, { resumo: contem }, { categoria: contem }] }] }
}

/**
 * Pastas = categorias do catálogo INTEIRO (agrupadas no banco; caixa diferente = pasta diferente).
 * `categoria`: undefined = sem filtro; null = "Sem categoria".
 */
export type FiltroPasta = { pastas: boolean; categoria: string | null | undefined }

/** Query `pastas=true` | `categoria=<exata>` | `sem_categoria=true` (mutuamente exclusivos); inválido = null. */
export function lerPasta(q: Record<string, unknown>): FiltroPasta | null {
  const { pastas, categoria, sem_categoria } = q
  if ([pastas, categoria, sem_categoria].filter((v) => v !== undefined).length > 1) return null
  if (pastas !== undefined) return pastas === 'true' ? { pastas: true, categoria: undefined } : null
  if (sem_categoria !== undefined) return sem_categoria === 'true' ? { pastas: false, categoria: null } : null
  if (categoria === undefined) return { pastas: false, categoria: undefined }
  if (typeof categoria !== 'string' || !categoria || categoria.length > CATEGORIA_MAX || temControle(categoria, false)) return null
  return { pastas: false, categoria }
}

/** Vínculo do cursor de itens: sem filtro de pasta mantém o formato anterior (só a busca). */
export const vinculoItens = (busca: string, categoria?: string | null): string | undefined =>
  categoria === undefined ? vinculoBusca(busca) : createHash('sha256').update(JSON.stringify([busca, categoria])).digest('hex').slice(0, 16)

// Fica em AND (junto da busca) para não sobrescrever o OR do cursor.
function filtroItens(busca: string, categoria?: string | null) {
  const e: Prisma.ConteudoAjudaWhereInput[] = [...(filtroBusca(busca).AND ?? [])]
  if (categoria !== undefined) e.push(categoria === null ? { OR: [{ categoria: null }, { categoria: '' }] } : { categoria })
  return e.length ? { AND: e } : {}
}

// Cursor de pastas: último nome da página + vínculo do filtro. Formato próprio: não serve como cursor de itens.
export function codificarCursorPasta(nome: string, vinculo: string): string {
  return Buffer.from(JSON.stringify(['pasta', nome, vinculo])).toString('base64url')
}
export function decodificarCursorPasta(valor: unknown, vinculo: string): { nome: string } | null | 'invalido' {
  if (valor === undefined || valor === '') return null
  if (typeof valor !== 'string' || valor.length > 600) return 'invalido'
  try {
    const [marca, nome, v] = JSON.parse(Buffer.from(valor, 'base64url').toString('utf8'))
    return marca === 'pasta' && typeof nome === 'string' && v === vinculo ? { nome } : 'invalido'
  } catch { return 'invalido' }
}

const escopoPublico = (tenantId: string, sistemaId: string, tipo: TipoConteudo) =>
  ({ tenant_id: tenantId, sistema_id: sistemaId, tipo, status: 'PUBLICADO', oculto_na_central: false, publicado_em: { not: null } })
type FiltrosAdmin = { sistemaId: string; tipo?: TipoConteudo; status?: StatusConteudo }
const escopoAdmin = (tenantId: string, filtros: FiltrosAdmin) => ({
  tenant_id: tenantId,
  sistema_id: filtros.sistemaId,
  ...(filtros.tipo ? { tipo: filtros.tipo } : {}),
  ...(filtros.status ? { status: filtros.status } : {}),
})

/**
 * Uma página (≤ 50) de pastas em ordem de nome, "Sem categoria" por último. null e '' são a mesma pasta: ficam fora do
 * agrupamento e são contados juntos, uma única vez, depois da última categoria nomeada.
 */
async function agruparPastas(where: Prisma.ConteudoAjudaWhereInput, depois: { nome: string } | null, vinculo: string) {
  const linhas = await prisma.conteudoAjuda.groupBy({
    by: ['categoria'],
    where: { ...where, AND: [{ categoria: { not: null } }, { categoria: { not: '' } }, ...(depois ? [{ categoria: { gt: depois.nome } }] : [])] },
    _count: { _all: true },
    orderBy: { categoria: 'asc' },
    take: PAGINA_MAX + 1,
  })
  const pastas: { categoria: string | null; total: number }[] = linhas.slice(0, PAGINA_MAX).map((l) => ({ categoria: l.categoria, total: l._count._all }))
  let haMais = linhas.length > PAGINA_MAX
  if (!haMais) {
    const semCategoria = await prisma.conteudoAjuda.count({ where: { ...where, OR: [{ categoria: null }, { categoria: '' }] } })
    if (semCategoria > 0) {
      // Página já cheia: "Sem categoria" vai sozinha na próxima.
      if (pastas.length < PAGINA_MAX) pastas.push({ categoria: null, total: semCategoria })
      else haMais = true
    }
  }
  const ultimo = pastas[pastas.length - 1]
  return { pastas, proximo_cursor: haMais && ultimo && ultimo.categoria !== null ? codificarCursorPasta(ultimo.categoria, vinculo) : null }
}

/**
 * Pastas públicas. Sem total: a projeção ainda descarta URL legada inválida, então a contagem não seria exata
 * (o filtro https só evita pasta formada apenas por links claramente inválidos).
 */
export async function listarPastasPublicas(tenantId: string, sistemaId: string, tipo: TipoConteudo, depois: { nome: string } | null) {
  const where = {
    ...escopoPublico(tenantId, sistemaId, tipo),
    ...(tipo === 'DOCUMENTACAO' ? { url: { startsWith: 'https://', mode: 'insensitive' as const } } : {}),
  }
  const ordem = await prisma.centralPastaOrdem.findMany({ where: { tenant_id: tenantId, sistema_id: sistemaId, tipo }, select: { categoria: true, posicao: true } })
  if (ordem.length) return pastasOrdenadas(where, new Map(ordem.map((o) => [o.categoria, o.posicao])), depois, tipo)
  const { pastas, proximo_cursor } = await agruparPastas(where, depois, tipo)
  return { pastas: pastas.map((p) => ({ categoria: p.categoria })), proximo_cursor }
}

/**
 * Com ordem configurada a página é cortada sobre a lista completa de NOMES de categoria (agrupada no banco). O cursor
 * guarda o último nome ('' = Sem categoria); se ele sumiu entre páginas, segue pela posição (ou pelo nome).
 */
async function pastasOrdenadas(where: Prisma.ConteudoAjudaWhereInput, posicoes: Map<string, number>, depois: { nome: string } | null, vinculo: string) {
  const linhas = await prisma.conteudoAjuda.groupBy({
    by: ['categoria'],
    where: { ...where, AND: [{ categoria: { not: null } }, { categoria: { not: '' } }] },
    orderBy: { categoria: 'asc' },
  })
  const semCategoria = await prisma.conteudoAjuda.count({ where: { ...where, OR: [{ categoria: null }, { categoria: '' }] } })
  const nomes = porPosicao([...linhas.map((l) => l.categoria!), ...(semCategoria > 0 ? [''] : [])], (n) => posicoes.get(n))

  let inicio = 0
  if (depois) {
    const i = nomes.indexOf(depois.nome)
    if (i >= 0) inicio = i + 1
    else {
      const p = posicoes.get(depois.nome)
      const seguinte = nomes.findIndex((n) => {
        const q = posicoes.get(n)
        return p !== undefined ? q === undefined || q > p : q === undefined && (n === '' || n.localeCompare(depois.nome) > 0)
      })
      inicio = seguinte < 0 ? nomes.length : seguinte
    }
  }
  const pagina = nomes.slice(inicio, inicio + PAGINA_MAX)
  return {
    pastas: pagina.map((n) => ({ categoria: n || null })),
    proximo_cursor: inicio + PAGINA_MAX < nomes.length ? codificarCursorPasta(pagina[pagina.length - 1], vinculo) : null,
  }
}

export const vinculoPastasAdmin = (filtros: FiltrosAdmin) => `${filtros.tipo ?? ''}|${filtros.status ?? ''}`

/** Pastas do admin: mesmos filtros da lista (tipo/status), total exato. */
export const listarPastasAdmin = (tenantId: string, filtros: FiltrosAdmin, depois: { nome: string } | null) =>
  agruparPastas(escopoAdmin(tenantId, filtros), depois, vinculoPastasAdmin(filtros))

/** Keyset de (ordem_central asc nulls last, publicado_em desc, id desc). */
function depoisDaPosicao(cursor: { data: Date; id: string; ordem?: number } | null) {
  if (!cursor) return {}
  const desempate = depoisDoCursor('publicado_em', cursor)
  return cursor.ordem === undefined
    ? { ordem_central: null, ...desempate }
    : { OR: [{ ordem_central: { gt: cursor.ordem } }, { ordem_central: null }, { ordem_central: cursor.ordem, ...desempate }] }
}

/**
 * Catálogo público: só PUBLICADO, escopo tenant+sistema+tipo, página ≤ 50 (+1 sonda). A posição manual vale para
 * novidades e para os itens de uma pasta; lista plana e busca de documentação misturam pastas e seguem por data.
 */
export async function listarCatalogoPublico(tenantId: string, sistemaId: string, tipo: TipoConteudo, cursor: { data: Date; id: string; ordem?: number } | null, busca = '', categoria?: string | null) {
  const manual = tipo === 'NOVIDADE' || (categoria !== undefined && !busca)
  const linhas = await prisma.conteudoAjuda.findMany({
    where: { ...escopoPublico(tenantId, sistemaId, tipo), ...(manual ? depoisDaPosicao(cursor) : depoisDoCursor('publicado_em', cursor)), ...filtroItens(busca, categoria) },
    select: { ...SELECAO_PUBLICA, ordem_central: true },
    orderBy: [...(manual ? [{ ordem_central: { sort: 'asc' as const, nulls: 'last' as const } }] : []), { publicado_em: 'desc' }, { id: 'desc' }],
    take: PAGINA_MAX + 1,
  })
  const pagina = linhas.slice(0, PAGINA_MAX)
  const ultimo = pagina[pagina.length - 1]
  const proximo = linhas.length > PAGINA_MAX && ultimo?.publicado_em ? codificarCursor(ultimo.publicado_em, ultimo.id, vinculoItens(busca, categoria), manual ? ultimo.ordem_central : null) : null
  return { itens: pagina.flatMap((c) => { const p = projetarPublico(c); return p ? [p] : [] }), proximo_cursor: proximo }
}

/** Lista admin do tenant, SEMPRE por sistema (opcionalmente tipo/status), cursor (criado_em,id) desc, página ≤ 50. */
export async function listarAdmin(tenantId: string, filtros: { sistemaId: string; tipo?: TipoConteudo; status?: StatusConteudo }, cursor: { data: Date; id: string } | null, categoria?: string | null) {
  const linhas = await prisma.conteudoAjuda.findMany({
    where: { ...escopoAdmin(tenantId, filtros), ...depoisDoCursor('criado_em', cursor), ...filtroItens('', categoria) },
    orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
    take: PAGINA_MAX + 1,
  })
  const itens = linhas.slice(0, PAGINA_MAX)
  const ultimo = itens[itens.length - 1]
  return { itens, proximo_cursor: linhas.length > PAGINA_MAX && ultimo ? codificarCursor(ultimo.criado_em, ultimo.id, categoria === undefined ? undefined : vinculoItens('', categoria)) : null }
}
