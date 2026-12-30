import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PAGINAS_PUBLICAS, PAGINAS_CONTEUDO, gerarSitemap, urlCanonica } from './paginasPublicas'

test('cada página pública tem caminho, título e descrição próprios', () => {
  for (const campo of ['caminho', 'titulo', 'descricao'] as const) {
    assert.equal(new Set(PAGINAS_PUBLICAS.map(p => p[campo])).size, PAGINAS_PUBLICAS.length, campo)
  }
})

test('páginas de produto e artigos usam slug aceito pela entrega do servidor', () => {
  for (const p of PAGINAS_CONTEUDO) assert.match(p.slug, /^[a-z0-9-]+$/)
})

test('páginas relacionadas apontam para páginas existentes', () => {
  const caminhos = PAGINAS_CONTEUDO.map(p => p.caminho)
  for (const r of PAGINAS_CONTEUDO.flatMap(p => p.relacionadas ?? [])) assert.ok(caminhos.includes(r), r)
})

test('sitemap lista exatamente as URLs canônicas públicas', () => {
  const locs = [...gerarSitemap().matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1])
  assert.deepEqual(locs, PAGINAS_PUBLICAS.map(urlCanonica))
  assert.ok(locs.every(u => u.startsWith('https://userpulse.com.br/')))
})
