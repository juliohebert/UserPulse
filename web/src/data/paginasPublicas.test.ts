import { test } from 'node:test'
import assert from 'node:assert/strict'
import { APRESENTACAO, PAGINAS_PUBLICAS, PAGINAS_CONTEUDO, gerarHeadSite, gerarSitemap, paginasRelacionadas, urlCanonica } from './paginasPublicas'

test('head do site liga WebSite, Organization e SoftwareApplication por @id e usa o canonical no Open Graph', () => {
  const head = gerarHeadSite()
  const json = JSON.parse(head.match(/<script data-seo-site type="application\/ld\+json">(.*?)<\/script>/)![1])
  const [site, organizacao, software] = json['@graph']
  assert.deepEqual([site, organizacao, software].map(e => [e['@type'], e.name]),
    [['WebSite', 'UserPulse'], ['Organization', 'UserPulse'], ['SoftwareApplication', 'UserPulse']])
  assert.equal(site.publisher['@id'], organizacao['@id'])
  assert.equal(software.publisher['@id'], organizacao['@id'])
  assert.equal(site.about['@id'], software['@id'])
  assert.equal(site.url, 'https://userpulse.com.br/')
  assert.equal(organizacao.logo, 'https://userpulse.com.br/logo-userpulse.png')
  assert.equal(software.url, urlCanonica(APRESENTACAO))
  assert.equal(software.description, APRESENTACAO.descricao)
  // Nada que o produto não comprove.
  for (const campo of ['offers', 'aggregateRating', 'review', 'sameAs', 'address', 'legalName']) {
    assert.ok(!head.includes(`"${campo}"`), campo)
  }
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

test('páginas de conteúdo não são vazias nem repetem texto entre si', () => {
  for (const p of PAGINAS_CONTEUDO) assert.ok(p.secoes.length >= 3, p.caminho)
  const textos = PAGINAS_CONTEUDO.flatMap(p => [p.h1, p.intro, ...p.secoes.flatMap(s => [s.texto, ...(s.itens ?? [])])])
  assert.equal(new Set(textos).size, textos.length)
})

test('links contextuais apontam para outra página existente', () => {
  const caminhos = PAGINAS_CONTEUDO.map(p => p.caminho)
  for (const p of PAGINAS_CONTEUDO) {
    for (const { link } of p.secoes) {
      if (link) assert.ok(link.para !== p.caminho && caminhos.includes(link.para), `${p.caminho} → ${link.para}`)
    }
  }
})

test('campanhas, feedback e o artigo de coleta se interligam', () => {
  const caminhos = ['/produto/campanhas-in-app', '/produto/feedback', '/recursos/como-coletar-feedback-in-app']
  for (const caminho of caminhos) {
    const pagina = PAGINAS_CONTEUDO.find(p => p.caminho === caminho)!
    const vizinhas = paginasRelacionadas(pagina).map(p => p.caminho)
    for (const outra of caminhos.filter(c => c !== caminho)) assert.ok(vizinhas.includes(outra), `${caminho} → ${outra}`)
  }
})

test('cada intenção de busca tem o termo no título da sua URL', () => {
  const intencoes = {
    '/produto/campanhas-in-app': /campanhas in-app/i,
    '/produto/feedback': /campanhas de NPS in-app e feedback/i,
    '/recursos/como-coletar-feedback-in-app': /coletar feedback in-app/i,
    '/recursos/como-medir-satisfacao-no-software': /pesquisa de satisfação dentro do software/i,
  }
  for (const [caminho, termo] of Object.entries(intencoes)) {
    assert.match(PAGINAS_CONTEUDO.find(p => p.caminho === caminho)!.titulo, termo, caminho)
  }
})

test('conteúdo público não promete métricas que o produto não oferece aqui', () => {
  assert.doesNotMatch(JSON.stringify(PAGINAS_PUBLICAS), /\b(CSAT|CES)\b/)
})

test('sitemap lista exatamente as URLs canônicas públicas', () => {
  const locs = [...gerarSitemap().matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1])
  assert.deepEqual(locs, PAGINAS_PUBLICAS.map(urlCanonica))
  assert.ok(locs.every(u => u.startsWith('https://userpulse.com.br/')))
})

test('captura do exemplo NPS tem descrição acessível e se identifica como fictícia', () => {
  const pagina = PAGINAS_CONTEUDO.find(p => p.caminho === '/produto/feedback')!
  const imagem = pagina.secoes.find(s => s.titulo === 'Como calcular o NPS')?.imagem
  assert.ok(imagem)
  assert.equal(imagem.src, '/imagens/painel-nps-exemplo.webp')
  assert.match(imagem.alt, /25 promotores.*15 neutros.*10 detratores/)
  assert.match(imagem.legenda, /50 respostas fictícias/)
  assert.ok(imagem.largura > 0 && imagem.altura > 0)
})
