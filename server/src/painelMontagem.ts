import express, { type Express } from 'express'
import path from 'path'
import { ADMIN_SESSION_COOKIE } from './lib/auth'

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

  // Raiz do domínio próprio, sem cookie de sessão: o HTML da apresentação (canonical /apresentacao), onde a SPA já
  // levaria o visitante. Só a presença do cookie é consultada; a autorização continua na API. Precisa vir antes
  // do static, que responderia `/` com o index.html.
  app.get('/', (req, res, next) => {
    res.vary('Cookie')
    if (req.cookies?.[ADMIN_SESSION_COOKIE] !== undefined) {
      res.setHeader('Cache-Control', 'private, no-store')
      return next()
    }
    if (req.hostname !== 'userpulse.com.br') return next()
    res.sendFile(path.join(webDist, 'apresentacao.html'), err => {
      if (err && !res.headersSent) next()
    })
  })

  // Assets estáticos do frontend (CSS, JS bundles, favicons, robots.txt, sitemap.xml…)
  app.use(express.static(webDist))

  // SPA catch-all — todas as rotas não-API retornam index.html. Só a raiz fica indexável (tratada acima para o
  // visitante); o restante é tela de acesso, painel autenticado ou endereço inexistente.
  app.get('*', (req, res) => {
    if (req.path !== '/') res.setHeader('X-Robots-Tag', 'noindex')
    res.sendFile(path.join(webDist, 'index.html'))
  })
}
