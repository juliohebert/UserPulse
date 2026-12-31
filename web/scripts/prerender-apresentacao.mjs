// Gera o HTML de cada página pública (src/data/paginasPublicas.ts) a partir do próprio componente, e o
// sitemap.xml, para o crawler receber conteúdo e head sem executar JS. O cliente continua usando createRoot,
// que substitui este HTML ao montar.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// É parte do build de produção, com ou sem NODE_ENV no ambiente. Definido antes de carregar React e Vite,
// por isso os imports abaixo são dinâmicos.
process.env.NODE_ENV = 'production'
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { StaticRouter, Routes, Route } = await import('react-router-dom')
const { createServer } = await import('vite')

const web = fileURLToPath(new URL('..', import.meta.url))

const vite = await createServer({
  root: web,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
  // Mesma condição que o Node usa: sem ela o Vite escolhe a variante CommonJS do router e os imports nomeados falham.
  ssr: { resolve: { externalConditions: ['node', 'module-sync'] } },
})
try {
  const { PAGINAS_PUBLICAS, APRESENTACAO, ORIGEM_PUBLICA, urlCanonica, gerarSitemap, gerarHeadSite, atributoHtml: atributo } =await vite.ssrLoadModule('/src/data/paginasPublicas.ts')
  // As páginas leem só o hostname fora de efeitos (URL do loader no snippet de exemplo).
  globalThis.window = { location: { hostname: new URL(ORIGEM_PUBLICA).hostname } }
  const { ApresentacaoPage } = await vite.ssrLoadModule('/src/pages/Apresentacao.tsx')
  const { ProdutoPage } = await vite.ssrLoadModule('/src/pages/Produto.tsx')
  const rotas = createElement(Routes, null,
    createElement(Route, { path: 'apresentacao', element: createElement(ApresentacaoPage) }),
    createElement(Route, { path: 'produto/:slug', element: createElement(ProdutoPage) }),
    createElement(Route, { path: 'recursos/:slug', element: createElement(ProdutoPage) }))

  const casca = readFileSync(`${web}dist/index.html`, 'utf8')
  for (const secao of ['produto', 'recursos']) mkdirSync(`${web}dist/${secao}`, { recursive: true })

  for (const pagina of PAGINAS_PUBLICAS) {
    let html = casca
    const trocar = (de, para) => {
      if (!html.includes(de)) throw new Error(`[prerender] trecho ausente em dist/index.html: ${de}`)
      html = html.replace(de, () => para)
    }
    const corpo = renderToStaticMarkup(createElement(StaticRouter, { location: pagina.caminho }, rotas))
    trocar('<title>UserPulse</title>', `<title>${atributo(pagina.titulo)}</title>
    <meta name="description" content="${atributo(pagina.descricao)}" />
    <link rel="canonical" href="${urlCanonica(pagina)}" />${pagina.caminho === APRESENTACAO.caminho ? `\n    ${gerarHeadSite()}` : ''}`)
    trocar('<div id="root"></div>', `<div id="root">${corpo}</div>`)
    writeFileSync(`${web}dist${pagina.caminho}.html`, html)
  }
  writeFileSync(`${web}dist/sitemap.xml`, gerarSitemap())
} finally {
  await vite.close()
}
