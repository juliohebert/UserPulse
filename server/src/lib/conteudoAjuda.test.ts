import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filtroBusca, lerBusca, projetarPublico, proximoStatus, validarConteudo } from './conteudoAjuda'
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
