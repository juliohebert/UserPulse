import { Request, Response, NextFunction } from 'express'
import { origemPermitida } from '../lib/onboardingInterno'

// UX-SUP-01A — guards das rotas de suporte, sempre depois de requireAdminAuth. O suporte fica FORA de
// requireAcessoOperacional (trial vencido/inadimplente precisa pedir ajuda), então não libera nenhum outro recurso.
export function exigirSenhaAtualizada(req: Request, res: Response, next: NextFunction): void {
  if (req.adminUser?.senha_temporaria !== false) {
    res.status(403).json({ erro: 'Troque sua senha temporária antes de usar o suporte.', codigo: 'SENHA_TEMPORARIA' })
    return
  }
  next()
}

/** Escrita autenticada por cookie exige Origin do próprio host (leituras passam). */
export function exigirOrigem(req: Request, res: Response, next: NextFunction): void {
  if (!origemPermitida(req.method, req.get('origin'), req.get('host'), process.env.NODE_ENV === 'production')) {
    res.status(403).json({ erro: 'Origem não permitida.' })
    return
  }
  next()
}
