import { Request, Response, NextFunction } from 'express'
import prisma from '../lib/prisma'
import { getSessionSecret } from '../lib/auth'
import { tenantPublicoPermiteAcesso } from '../lib/tenantGuards'
import {
  contextoDocumentoConfere, HEADER_CONTEXTO_ONBOARDING, aplicarContextoOnboarding, derivarUsuarioOnboarding, escolherContextoOnboarding, onboardingInternoHabilitado,
  origemPermitida, sistemaOnboardingConfigurado,
} from '../lib/onboardingInterno'

// SELF-03A — contexto do onboarding interno. Roda DEPOIS de requireAdminAuth + requireAcessoOperacional (cookie existente).
// Falha fechada com 404 genérico (flag desligada, config ausente/inválida, tenant/sistema inexistente ou inativo).
// Tenant e sistema vêm do servidor; usuario_id é derivado de (tenant do admin + admin) — NADA disso é lido do cliente.
export async function onboardingContexto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!onboardingInternoHabilitado(process.env)) { res.status(404).json({ erro: 'Indisponível.' }); return }
    if (!origemPermitida(req.method, req.get('origin'), req.get('host'), process.env.NODE_ENV === 'production')) { res.status(403).json({ erro: 'Origem não permitida.' }); return }
    const admin = req.adminUser!
    // requireAcessoOperacional cobre trial vencido/inadimplência; suspenso/cancelado só bloqueia escrita lá — aqui bloqueia tudo.
    if (!tenantPublicoPermiteAcesso(admin.tenant)) { res.status(404).json({ erro: 'Indisponível.' }); return }
    // Bind do documento ao login atual: ausente/divergente = 409 ANTES de consultar qualquer contexto (aba antiga, cookie novo).
    if (!contextoDocumentoConfere(req.get(HEADER_CONTEXTO_ONBOARDING), admin.tenant_id, admin.id)) { res.status(409).json({ erro: 'Contexto inválido.', codigo: 'ONBOARDING_CONTEXTO_INVALIDO' }); return }
    const sistema = sistemaOnboardingConfigurado(process.env)
    if (!sistema) { res.status(404).json({ erro: 'Indisponível.' }); return }
    const tenants = await prisma.tenant.findMany({
      where: { onboarding_interno: true }, take: 2,
      select: { id: true, status: true, onboarding_interno: true, sistemas: { where: { identificador: sistema }, select: { identificador: true, ativo: true } } },
    })
    const ctx = escolherContextoOnboarding(tenants, sistema)
    if (!ctx) { res.status(404).json({ erro: 'Indisponível.' }); return }
    const usuarioId = derivarUsuarioOnboarding(getSessionSecret(), admin.tenant_id, admin.id)
    // Express 4: req.query é gravável; defineProperty mantém compatível com v5 (getter). O body só existe em POST.
    Object.defineProperty(req, 'query', { value: aplicarContextoOnboarding(req.query as Record<string, unknown>, ctx, usuarioId, admin.role), writable: true, configurable: true })
    req.body = req.method === 'GET' ? undefined : aplicarContextoOnboarding(req.body as Record<string, unknown>, ctx, usuarioId, admin.role)
    next()
  } catch (err) {
    console.error(err)
    res.status(404).json({ erro: 'Indisponível.' })
  }
}
