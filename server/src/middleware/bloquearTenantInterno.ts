import { Request, Response, NextFunction } from 'express'
import prisma from '../lib/prisma'

// SELF-05A — o tenant DEDICADO de onboarding interno nunca é cobrado nem editado comercialmente. Guards de regra de negócio,
// aplicados ANTES de qualquer operação (DB de escrita ou chamada externa/Asaas). Falham fechados.
export const MENSAGEM_TENANT_INTERNO = 'Operação indisponível para o cliente interno do UserPulse.'

// Regra pura: só um boolean EXATAMENTE false libera (undefined/ausente = fail closed).
export function tenantInternoBloqueado(tenant: { onboarding_interno?: boolean } | null | undefined): boolean {
  return tenant?.onboarding_interno !== false
}

// Self-service /api/billing/*: o tenant vem de req.adminUser (já carregado por requireAdminAuth — sem query extra).
export function bloquearBillingTenantInterno(req: Request, res: Response, next: NextFunction): void {
  if (tenantInternoBloqueado(req.adminUser?.tenant as { onboarding_interno?: boolean } | undefined)) {
    res.status(403).json({ erro: MENSAGEM_TENANT_INTERNO })
    return
  }
  next()
}

// Admin /api/admin/tenants/:id/asaas/*: busca SÓ a marca do tenant alvo. Tenant inexistente segue (o controller responde 404);
// erro de leitura = bloqueia (fail closed).
export async function bloquearAsaasTenantInterno(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const alvo = await prisma.tenant.findUnique({ where: { id: String(req.params.id) }, select: { onboarding_interno: true } })
    if (alvo && alvo.onboarding_interno !== false) { res.status(403).json({ erro: MENSAGEM_TENANT_INTERNO }); return }
    next()
  } catch {
    res.status(403).json({ erro: MENSAGEM_TENANT_INTERNO })
  }
}
