import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projetarPublico, proximoStatus, validarConteudo } from './conteudoAjuda'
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
