import prisma from './prisma'

/**
 * Resolução da aparência de um sistema pelo identificador público: sistema cadastrado → aparência específica
 * (tenant+sistema_id); sem cadastro → legado por (tenant+sistema texto); sem específica → default do tenant
 * (sistema_id null). Fonte ÚNICA usada por GET /api/widget/aparencia e pelo catálogo da Central (mesmo opt-in).
 */
export async function resolverAparenciaDoSistema(tenantId: string, identificador: string) {
  const sistemaConfig = await prisma.sistema.findFirst({ where: { tenant_id: tenantId, identificador } })
  const especifica = sistemaConfig
    ? await prisma.aparenciaWidget.findUnique({ where: { tenant_id_sistema_id: { tenant_id: tenantId, sistema_id: sistemaConfig.id } } })
    : await prisma.aparenciaWidget.findUnique({ where: { tenant_id_sistema: { tenant_id: tenantId, sistema: identificador } } })
  const aparencia = especifica ?? await prisma.aparenciaWidget.findFirst({ where: { tenant_id: tenantId, sistema_id: null } })
  return { sistemaConfig, aparencia }
}
