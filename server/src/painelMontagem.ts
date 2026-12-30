import express, { type Express } from 'express'
import path from 'path'

/** Entrega do build do painel. Montar depois de todas as rotas de API e do widget. */
export function montarPainelWeb(app: Express, webDist: string): void {
  // HTML pré-renderizado no build (web/scripts/prerender-apresentacao.mjs).
  // Sem HTML gerado (slug inexistente), segue para o fallback da SPA, com noindex.
  app.get(['/apresentacao', '/:secao(produto|recursos)/:slug([a-z0-9-]+)'], (req, res, next) => {
    const { secao, slug } = req.params as { secao?: string; slug?: string }
    res.sendFile(path.join(webDist, slug ? `${secao}/${slug}.html` : 'apresentacao.html'), err => {
      if (err && !res.headersSent) next()
    })
  })

  // O arquivo pedido pelo nome duplicaria a página, e a SPA não tem rota para ele.
  app.get(['/apresentacao.html', '/:secao(produto|recursos)/:slug([a-z0-9-]+).html'], (req, res) => {
    res.redirect(301, req.path.slice(0, -'.html'.length))
  })

  // O index.html pedido pelo nome é cópia da casca da SPA; a raiz continua sem o header.
  app.get('/index.html', (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex')
    next()
  })

  // Assets estáticos do frontend (CSS, JS bundles, favicons, robots.txt, sitemap.xml…)
  app.use(express.static(webDist))

  // SPA catch-all — todas as rotas não-API retornam index.html. Só a raiz fica indexável: ela leva o visitante
  // à apresentação; o restante é tela de acesso, painel autenticado ou endereço inexistente.
  app.get('*', (req, res) => {
    if (req.path !== '/') res.setHeader('X-Robots-Tag', 'noindex')
    res.sendFile(path.join(webDist, 'index.html'))
  })
}
