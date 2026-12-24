import { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { centralAjudaHabilitada, validarOptInCentral } from '../lib/centralAjuda'

/**
 * HELP-06 — configuração admin da Central. `status` só informa se o rollout GLOBAL está ligado (booleano, sem expor
 * nenhum valor de ambiente). `definirOptIn` liga/desliga o opt-in de UM sistema do tenant da sessão (ação explícita; nada
 * é ativado automaticamente e a flag global continua mandando).
 */
export function status(_req: Request, res: Response) {
  res.json({ global_habilitada: centralAjudaHabilitada() })
}

export async function definirOptIn(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })

    const sistema = await prisma.sistema.findFirst({ where: { id: String(req.params.id), tenant_id: tenantId }, select: { id: true, ativo: true } })
    if (!sistema) return res.status(404).json({ erro: 'Sistema não encontrado.' })
    const r = validarOptInCentral(req.body, sistema.ativo)
    if ('erro' in r) return res.status(400).json({ erro: r.erro })

    // Ligar exige ativo:true NA condição do UPDATE (o sistema pode ter sido desativado depois da leitura).
    const { count } = await prisma.sistema.updateMany({ where: { id: sistema.id, tenant_id: tenantId, ...(r.valor ? { ativo: true } : {}) }, data: { central_ajuda: r.valor } })
    if (!count) return res.status(409).json({ erro: 'O sistema mudou (removido ou inativo); recarregue e tente novamente.' })
    res.json({ id: sistema.id, central_ajuda: r.valor })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao configurar a Central de Ajuda.' })
  }
}
