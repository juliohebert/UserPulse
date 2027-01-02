import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codificarCursorPasta, decodificarCursorPasta, filtroBusca, lerBusca, lerPasta, listarPastasAdmin, listarPastasPublicas, projetarPublico, proximoStatus, validarConteudo, vinculoItens, vinculoPastasAdmin } from './conteudoAjuda'
import prisma from './prisma'
import { buscarConteudosAjuda } from '../controllers/widget/ajuda'
import { codificarCursor, decodificarCursor } from './cursorPagina'

// HELP-04 — regras de negócio do catálogo (sem banco/HTTP; tenancy/paginação/publicação reais: conteudoAjuda.pgitest.test.ts).

const base = { titulo: ' Como emitir ', resumo: 'Passo a passo.', url: 'https://docs.exemplo.com/a' }

test('DOCUMENTACAO exige URL https; NOVIDADE aceita sem URL mas rejeita URL inválida', () => {
  assert.deepEqual(validarConteudo('DOCUMENTACAO', base), { dados: { titulo: 'Como emitir', resumo: 'Passo a passo.', categoria: null, url: 'https://docs.exemplo.com/a' } })
  assert.ok('erro' in validarConteudo('DOCUMENTACAO', { ...base, url: undefined }))
  for (const url of ['http://x.com', 'javascript:alert(1)', 'https://u:p@x.com', 'https://x.com/a b', '/relativa']) assert.ok('erro' in validarConteudo('DOCUMENTACAO', { ...base, url }), url)
  assert.ok('dados' in validarConteudo('NOVIDADE', { ...base, url: undefined }))
  assert.ok('erro' in validarConteudo('NOVIDADE', { ...base, url: 'http://x.com' }))
})

test('texto simples: sem HTML, sem controle, limites; título/resumo obrigatórios', () => {
  for (const c of [{ titulo: '<b>x</b>' }, { resumo: 'a <script>' }, { titulo: 'a\nb' }, { categoria: '<i>' }, { titulo: 'x'.repeat(151) }, { resumo: 'x'.repeat(501) }, { titulo: '  ' }, { resumo: undefined }]) {
    assert.ok('erro' in validarConteudo('DOCUMENTACAO', { ...base, ...c }), JSON.stringify(c).slice(0, 40))
  }
  assert.ok('dados' in validarConteudo('DOCUMENTACAO', { ...base, resumo: 'linha 1\nlinha 2' }), 'quebra de linha no resumo é permitida')
})

test('atualização parcial preserva o que não veio; null explícito limpa categoria/url de NOVIDADE', () => {
  const atual = { titulo: 'T', resumo: 'R', categoria: 'Cat', url: 'https://x.com/a' }
  assert.deepEqual(validarConteudo('NOVIDADE', { titulo: 'Novo' }, atual), { dados: { ...atual, titulo: 'Novo' } })
  assert.deepEqual(validarConteudo('NOVIDADE', { categoria: null, url: null }, atual), { dados: { ...atual, categoria: null, url: null } })
  assert.ok('erro' in validarConteudo('DOCUMENTACAO', { url: null }, atual), 'documentação não pode perder a URL')
})

test('estados: publicar de RASCUNHO/ARQUIVADO, arquivar de RASCUNHO/PUBLICADO; repetir é recusado', () => {
  assert.equal(proximoStatus('RASCUNHO', 'publicar'), 'PUBLICADO')
  assert.equal(proximoStatus('ARQUIVADO', 'publicar'), 'PUBLICADO')
  assert.equal(proximoStatus('PUBLICADO', 'publicar'), null)
  assert.equal(proximoStatus('PUBLICADO', 'arquivar'), 'ARQUIVADO')
  assert.equal(proximoStatus('RASCUNHO', 'arquivar'), 'ARQUIVADO')
  assert.equal(proximoStatus('ARQUIVADO', 'arquivar'), null)
})

test('projeção pública: legado com URL inválida — DOCUMENTACAO some, NOVIDADE perde só a URL; só campos públicos', () => {
  const item = { id: 'i', tipo: 'DOCUMENTACAO', titulo: 'T', resumo: 'R', categoria: null, url: 'https://x.com', publicado_em: new Date(0) }
  assert.deepEqual(Object.keys(projetarPublico(item)!).sort(), ['categoria', 'id', 'publicado_em', 'resumo', 'tipo', 'titulo', 'url'])
  assert.equal(projetarPublico({ ...item, url: 'http://x.com' }), null)
  assert.equal(projetarPublico({ ...item, url: null }), null)
  assert.equal(projetarPublico({ ...item, tipo: 'NOVIDADE', url: 'javascript:1' })!.url, null)
})

test('cursor: ida e volta; malformado vira inválido', () => {
  const d = new Date('2026-06-01T12:00:00.000Z')
  assert.deepEqual(decodificarCursor(codificarCursor(d, 'abc')), { data: d, id: 'abc' })
  assert.equal(decodificarCursor(undefined), null)
  for (const ruim of ['x', 'e30', 123, 'a'.repeat(201)]) assert.equal(decodificarCursor(ruim), 'invalido')
})

// Pastas por categoria: filtro exato, cursor vinculado e agrupamento no banco (Prisma simulado).
test('pasta: parâmetros mutuamente exclusivos e cursor vinculado ao filtro', () => {
  assert.deepEqual(lerPasta({}), { pastas: false, categoria: undefined })
  assert.deepEqual(lerPasta({ categoria: 'Agenda' }), { pastas: false, categoria: 'Agenda' })
  assert.deepEqual(lerPasta({ sem_categoria: 'true' }), { pastas: false, categoria: null })
  for (const ruim of [{ categoria: '' }, { categoria: ['a'] }, { categoria: 'x'.repeat(61) }, { pastas: '1' }, { pastas: 'true', categoria: 'a' }]) assert.equal(lerPasta(ruim), null, JSON.stringify(ruim))
  assert.equal(vinculoItens(''), undefined, 'sem pasta o formato antigo do cursor é mantido')
  assert.equal(new Set([vinculoItens('', 'Agenda'), vinculoItens('', 'agenda'), vinculoItens('', null)]).size, 3)
  const cursor = codificarCursorPasta('Ç'.repeat(60), 'DOCUMENTACAO')
  assert.deepEqual(decodificarCursorPasta(cursor, 'DOCUMENTACAO'), { nome: 'Ç'.repeat(60) })
  assert.equal(decodificarCursorPasta(cursor, 'NOVIDADE'), 'invalido')
})

test('pastas públicas: agrupa no escopo visível, pagina por nome e não informa total', async () => {
  const p = prisma as any
  const original = p.conteudoAjuda.groupBy
  const contar = p.conteudoAjuda.count
  const consultas: any[] = []
  const ordemOriginal = p.centralPastaOrdem
  Object.defineProperty(p, 'centralPastaOrdem', { value: { findMany: async () => [] }, configurable: true, writable: true })
  p.conteudoAjuda.count = async () => { throw new Error('sem categoria só é contada no fim') }
  p.conteudoAjuda.groupBy = async (args: any) => {
    consultas.push(args)
    return Array.from({ length: 51 }, (_, i) => ({ categoria: `c${String(i).padStart(2, '0')}`, _count: { _all: 2 } }))
  }
  try {
    const primeira = await listarPastasPublicas('t1', 's1', 'DOCUMENTACAO', null)
    assert.equal(primeira.pastas.length, 50)
    assert.deepEqual(primeira.pastas[0], { categoria: 'c00' })
    const depois = decodificarCursorPasta(primeira.proximo_cursor, 'DOCUMENTACAO') as { nome: string }
    assert.equal(depois.nome, 'c49')
    await listarPastasPublicas('t1', 's1', 'DOCUMENTACAO', depois)
    const { where } = consultas[1]
    assert.deepEqual([where.tenant_id, where.sistema_id, where.tipo, where.status, where.oculto_na_central], ['t1', 's1', 'DOCUMENTACAO', 'PUBLICADO', false])
    assert.deepEqual(where.AND, [{ categoria: { not: null } }, { categoria: { not: '' } }, { categoria: { gt: 'c49' } }])
  } finally { p.conteudoAjuda.groupBy = original; p.conteudoAjuda.count = contar; Object.defineProperty(p, 'centralPastaOrdem', { value: ordemOriginal, configurable: true, writable: true }) }
})

test('pastas públicas com ordem: posicionadas primeiro ("Sem categoria" inclusive), restante por nome; cursor segue', async () => {
  const p = prisma as any
  const originais = [p.conteudoAjuda.groupBy, p.conteudoAjuda.count, p.centralPastaOrdem]
  const trocarOrdem = (value: unknown) => Object.defineProperty(p, 'centralPastaOrdem', { value, configurable: true, writable: true })
  trocarOrdem({ findMany: async () => [{ categoria: '', posicao: 1 }, { categoria: 'c59', posicao: 2 }] })
  p.conteudoAjuda.groupBy = async () => Array.from({ length: 60 }, (_, i) => ({ categoria: `c${String(i).padStart(2, '0')}` }))
  p.conteudoAjuda.count = async () => 3
  try {
    const primeira = await listarPastasPublicas('t1', 's1', 'DOCUMENTACAO', null)
    assert.deepEqual(primeira.pastas.slice(0, 3), [{ categoria: null }, { categoria: 'c59' }, { categoria: 'c00' }])
    const resto = await listarPastasPublicas('t1', 's1', 'DOCUMENTACAO', decodificarCursorPasta(primeira.proximo_cursor, 'DOCUMENTACAO') as { nome: string })
    assert.deepEqual(resto.pastas.map((x) => x.categoria), Array.from({ length: 11 }, (_, i) => `c${48 + i}`))
    assert.equal(resto.proximo_cursor, null)
  } finally { [p.conteudoAjuda.groupBy, p.conteudoAjuda.count] = originais; trocarOrdem(originais[2]) }
})

test('pastas: "Sem categoria" (null e vazio) entra uma vez, no fim, sem estourar 50', async () => {
  const p = prisma as any
  const originais = [p.conteudoAjuda.groupBy, p.conteudoAjuda.count]
  let nomeadas = 0, semCategoria = 3
  const contagens: any[] = []
  p.conteudoAjuda.groupBy = async ({ where }: any) => Array.from({ length: where.AND[2] ? 0 : nomeadas }, (_, i) => ({ categoria: `c${String(i).padStart(2, '0')}`, _count: { _all: 1 } }))
  p.conteudoAjuda.count = async (args: any) => { contagens.push(args.where); return semCategoria }
  const filtros = { sistemaId: 's1', tipo: 'DOCUMENTACAO' as const }
  const listar = (depois: { nome: string } | null = null) => listarPastasAdmin('t1', filtros, depois)
  try {
    nomeadas = 49
    const junto = await listar()
    assert.equal(junto.pastas.length, 50)
    assert.deepEqual([junto.pastas[49], junto.proximo_cursor], [{ categoria: null, total: 3 }, null])
    assert.deepEqual([contagens[0].tenant_id, contagens[0].OR], ['t1', [{ categoria: null }, { categoria: '' }]])

    nomeadas = 50
    const cheia = await listar()
    assert.equal(cheia.pastas.length, 50)
    const resto = await listar(decodificarCursorPasta(cheia.proximo_cursor, vinculoPastasAdmin(filtros)) as { nome: string })
    assert.deepEqual(resto, { pastas: [{ categoria: null, total: 3 }], proximo_cursor: null })

    semCategoria = 0
    assert.equal((await listar()).proximo_cursor, null)
  } finally { [p.conteudoAjuda.groupBy, p.conteudoAjuda.count] = originais }
})

// UX-HELP-01 — busca do catálogo público (Prisma simulado, sem banco; busca real: conteudoAjuda.pgitest.test.ts).

test('busca: normaliza, limita e recusa controle/repetição; curingas do LIKE são literais', () => {
  assert.equal(lerBusca(undefined), '')
  assert.equal(lerBusca('   '), '')
  assert.equal(lerBusca('  Nota '), 'Nota')
  for (const literal of ['invalida', 'null', 'x'.repeat(100)]) assert.equal(lerBusca(literal), literal)
  for (const ruim of [['a', 'b'], ['a'], { a: 1 }, 'x'.repeat(101), 'a\u0000b', 'a\nb', 'a\tb', 'a\u007fb']) assert.equal(lerBusca(ruim), null, JSON.stringify(ruim).slice(0, 40))
  assert.deepEqual(filtroBusca(''), {})
  const contem = { contains: '50\\% \\_a\\\\b', mode: 'insensitive' }
  assert.deepEqual(filtroBusca('50% _a\\b'), { AND: [{ OR: [{ titulo: contem }, { resumo: contem }, { categoria: contem }] }] })
})

test('público com busca: mantém o escopo, soma ao cursor e o cursor só vale para a mesma busca', async () => {
  const p = prisma as any
  const originais = { tenant: p.tenant.findUnique, sistema: p.sistema.findFirst, lista: p.conteudoAjuda.findMany, flag: process.env.CENTRAL_AJUDA_ENABLED }
  const consultas: any[] = []
  p.tenant.findUnique = async () => ({ id: 't1', status: 'ATIVO' })
  p.sistema.findFirst = async () => ({ id: 's1', ativo: true, central_ajuda: true })
  p.conteudoAjuda.findMany = async (args: any) => {
    consultas.push(args)
    return Array.from({ length: 51 }, (_, i) => ({ id: `i${i}`, tipo: 'NOVIDADE', titulo: 'T', resumo: 'R', categoria: null, url: null, publicado_em: new Date(1_000_000 - i) }))
  }
  process.env.CENTRAL_AJUDA_ENABLED = 'true'
  const pedir = async (extra: object) => {
    const r = { codigo: 200, corpo: undefined as any, status(c: number) { this.codigo = c; return this }, json(b: unknown) { this.corpo = b; return this } }
    await buscarConteudosAjuda({ query: { public_key: 'pk', sistema: 'SIS', tipo: 'NOVIDADE', ...extra } } as any, r as any)
    return r
  }
  try {
    const primeira = await pedir({ busca: ' guia ' })
    assert.equal(primeira.codigo, 200)
    const cursor = primeira.corpo.proximo_cursor as string
    assert.equal((await pedir({ busca: 'guia', cursor })).codigo, 200)
    const { where } = consultas[1]
    assert.deepEqual([where.tenant_id, where.sistema_id, where.tipo, where.status], ['t1', 's1', 'NOVIDADE', 'PUBLICADO'])
    assert.equal(where.OR.length, 2, 'condição do cursor preservada')
    assert.equal(where.oculto_na_central, false, 'oculto sai antes de buscar e paginar')
    assert.equal(where.AND[0].OR[0].titulo.contains, 'guia')
    assert.equal((await pedir({ busca: 'invalida' })).codigo, 200, 'o termo literal é uma busca comum')
    assert.equal(consultas.at(-1).where.AND[0].OR[0].titulo.contains, 'invalida')

    const antes = consultas.length
    for (const extra of [{ busca: 'outra', cursor }, { cursor }, { busca: 'x'.repeat(101) }, { busca: ['a', 'b'] }]) {
      assert.equal((await pedir(extra)).codigo, 400, JSON.stringify(extra).slice(0, 40))
    }
    assert.equal(consultas.length, antes, 'pedidos inválidos não consultam o catálogo')
    const semBusca = (await pedir({})).corpo.proximo_cursor as string
    assert.equal(consultas.at(-1).where.AND, undefined)
    assert.equal((await pedir({ busca: 'guia', cursor: semBusca })).codigo, 400)
  } finally {
    p.tenant.findUnique = originais.tenant; p.sistema.findFirst = originais.sistema; p.conteudoAjuda.findMany = originais.lista
    if (originais.flag === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = originais.flag
  }
})
