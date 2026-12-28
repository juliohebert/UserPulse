import { createHash } from 'crypto'
import prisma from './prisma'
import { codificarCursor, depoisDoCursor, PAGINA_MAX } from './cursorPagina'
import { validarUrlExternaHttps } from './validacao'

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

/** Catálogo público: só PUBLICADO, escopo tenant+sistema+tipo, cursor (publicado_em,id) desc, página ≤ 50 (+1 sonda). */
export async function listarCatalogoPublico(tenantId: string, sistemaId: string, tipo: TipoConteudo, cursor: { data: Date; id: string } | null, busca = '') {
  const linhas = await prisma.conteudoAjuda.findMany({
    where: { tenant_id: tenantId, sistema_id: sistemaId, tipo, status: 'PUBLICADO', oculto_na_central: false, publicado_em: { not: null }, ...depoisDoCursor('publicado_em', cursor), ...filtroBusca(busca) },
    select: SELECAO_PUBLICA,
    orderBy: [{ publicado_em: 'desc' }, { id: 'desc' }],
    take: PAGINA_MAX + 1,
  })
  const pagina = linhas.slice(0, PAGINA_MAX)
  const ultimo = pagina[pagina.length - 1]
  const proximo = linhas.length > PAGINA_MAX && ultimo?.publicado_em ? codificarCursor(ultimo.publicado_em, ultimo.id, vinculoBusca(busca)) : null
  return { itens: pagina.flatMap((c) => { const p = projetarPublico(c); return p ? [p] : [] }), proximo_cursor: proximo }
}

/** Lista admin do tenant, SEMPRE por sistema (opcionalmente tipo/status), cursor (criado_em,id) desc, página ≤ 50. */
export async function listarAdmin(tenantId: string, filtros: { sistemaId: string; tipo?: TipoConteudo; status?: StatusConteudo }, cursor: { data: Date; id: string } | null) {
  const linhas = await prisma.conteudoAjuda.findMany({
    where: {
      tenant_id: tenantId,
      sistema_id: filtros.sistemaId,
      ...(filtros.tipo ? { tipo: filtros.tipo } : {}),
      ...(filtros.status ? { status: filtros.status } : {}),
      ...depoisDoCursor('criado_em', cursor),
    },
    orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
    take: PAGINA_MAX + 1,
  })
  const itens = linhas.slice(0, PAGINA_MAX)
  const ultimo = itens[itens.length - 1]
  return { itens, proximo_cursor: linhas.length > PAGINA_MAX && ultimo ? codificarCursor(ultimo.criado_em, ultimo.id) : null }
}
