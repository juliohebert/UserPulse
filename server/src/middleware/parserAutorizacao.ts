import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import { ORIENTACAO_FLUXO_GRANDE } from '../lib/autorizacaoPrevia'

// SEC-PREVIEW-01A — parser das rotas que recebem credencial, rascunho ou URL de destino. O erro padrão do Express
// loga a pilha do parser, que pode conter trecho do corpo: aqui a resposta é genérica e sem log. no-store sempre.
const json = express.json()

function corpoSemLog(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store')
  json(req, res, (err?: unknown) => {
    if (!err) return next()
    const status = (err as { status?: number }).status ?? 400
    res.status(status).json({ erro: status === 413 ? ORIENTACAO_FLUXO_GRANDE : 'Corpo da requisição inválido.' })
  })
}

/** Montar ANTES do express.json() global. CORS aberto só no resgate público; emissão mantém o CORS admin. */
export function montarParserAutorizacao(app: Express, corsPublico: RequestHandler, corsAdmin: RequestHandler): void {
  app.use('/api/widget/autorizacao', corsPublico, corpoSemLog)
  app.use('/api/integracao', corpoSemLog) // REG-06A: corpo com e-mail; servidor-servidor, sem CORS
  app.use('/api/regua-email', corpoSemLog) // REG-06B: token e texto livre do destinatário; same-origin
  app.use('/api/tours/autorizacao', corsAdmin, corpoSemLog)
  app.use(/^\/api\/jornadas\/[^/]+\/autorizacao-previa/i, corsAdmin, corpoSemLog)
}
