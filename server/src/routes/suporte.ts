import express, { Router, type Express, type NextFunction, type Request, type Response } from 'express'
import * as suporte from '../controllers/suporte'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { requireSuperAdmin } from '../middleware/requireSuperAdmin'
import { exigirOrigem, exigirSenhaAtualizada } from '../middleware/suporteGuards'

// UX-SUP-01A — só painel autenticado. Sem CORS, sem flag e sem requireAcessoOperacional. Nunca montar estas rotas em
// routes/widget.ts ou routes/onboardingWidget.ts.
const PREFIXOS = ['/api/suporte', '/api/admin/suporte']

// Antes do express.json() global: o handler padrão registraria o trecho do corpo inválido no log.
export function montarParserSuporte(app: Express): void {
  app.use(PREFIXOS, express.json({ limit: '64kb' }), (err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.status === 413) res.status(413).json({ erro: 'Conteúdo grande demais.' })
    else res.status(400).json({ erro: 'Não foi possível ler os dados enviados.' })
  })
}

const naoEncontrado = (_req: Request, res: Response) => { res.status(404).json({ erro: 'Não encontrado.' }) }

function routerCliente() {
  const router = Router()
  router.use(exigirSenhaAtualizada, exigirOrigem)
  router.get('/', suporte.listar)
  router.post('/', suporte.criar)
  router.get('/:id', suporte.detalhar)
  router.post('/:id/mensagens', suporte.responder)
  router.use(naoEncontrado)
  return router
}

function routerAtendente() {
  const router = Router()
  router.use(exigirSenhaAtualizada, exigirOrigem)
  router.get('/', suporte.listarFila)
  router.get('/:id', suporte.detalharFila)
  router.post('/:id/mensagens', suporte.responderFila)
  router.patch('/:id', suporte.atualizarFila)
  router.use(naoEncontrado)
  return router
}

export function montarSuporte(app: Express): void {
  app.use('/api/suporte', requireAdminAuth, routerCliente())
  app.use('/api/admin/suporte', requireAdminAuth, requireSuperAdmin, routerAtendente())
}
