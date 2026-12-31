import { test } from 'node:test'
import assert from 'node:assert/strict'
import { APRESENTACAO, PAGINAS_PUBLICAS, PAGINAS_CONTEUDO, gerarHeadSite, gerarSitemap, urlCanonica } from './paginasPublicas'

test('head do site usa o nome UserPulse, a raiz no WebSite e o canonical da apresentação no Open Graph', () => {
  const head = gerarHeadSite()
  const json = JSON.parse(head.match(/<script data-seo-site type="application\/ld\+json">(.*?)<\/script>/)![1])
  assert.deepEqual(json, { '@context': 'https://schema.org', '@type': 'WebSite', name: 'UserPulse', url: 'https://userpulse.com.br/' })
  assert.ok(head.includes('property="og:site_name" content="UserPulse"'))
  assert.ok(head.includes(`property="og:url" content="${urlCanonica(APRESENTACAO)}"`))
  // Toda tag é marcada para a SPA conseguir removê-la.
  assert.equal(head.match(/<(meta|script) data-seo-site /g)!.length, head.match(/<(meta|script) /g)!.length)
})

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
