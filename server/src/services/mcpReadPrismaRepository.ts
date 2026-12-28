import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioOperacionalInadimplencia, motivoBloqueioOperacionalTrial } from '../lib/tenantGuards'
import type {
  AgregadoCampanhaMcp,
  AdminMcpAtual,
  CampanhaMcpIndicadoresConfig,
  CampanhaMcpLinha,
  CampanhaStatusMcp,
  McpReadRepository,
} from './mcpReadFacade'

// Contrato MCP: whitelist própria, não acompanha os módulos novos do painel.
const MODULOS_MCP = ['CAMPANHAS', 'TOURS', 'JORNADAS', 'CONFIGURACOES'] as const
type ModuloMcp = (typeof MODULOS_MCP)[number]

/**
 * Adapter interno do backend, nunca importado pelo transporte MCP.
 * Só este provedor possui consultas Prisma; handlers chamam a fachada e
 * recebem DTOs. Testes da fachada usam repositório fake e não executam este
 * adapter nem conectam ao PostgreSQL.
 */
export class McpReadPrismaRepository implements McpReadRepository {
  constructor(private readonly db: typeof prisma = prisma) {}

  async buscarAdminAtual(adminUserId: string): Promise<AdminMcpAtual | null> {
    const usuario = await this.db.adminUser.findUnique({
      where: { id: adminUserId },
      select: {
        id: true,
        ativo: true,
        role: true,
        tenant_id: true,
        permissoes_personalizadas: true,
        permissoes: { select: { modulo: true, nivel: true } },
        tenant: { select: { status: true, trial_fim: true, licenca_fim: true, cancelamento_confirmado_em: true } },
      },
    })
    if (!usuario) return null

    // Mantém a mesma política de requireAcessoOperacional. As funções são
    // somente cálculo de estado; o adapter não chama cliente/serviço Asaas.
    const acessoOperacional = usuario.role === 'SUPER_ADMIN'
      || (!motivoBloqueioOperacionalTrial(usuario.tenant) && !motivoBloqueioOperacionalInadimplencia(usuario.tenant))

    return {
      id: usuario.id,
      ativo: usuario.ativo,
      role: usuario.role,
      tenantId: usuario.tenant_id,
      permissoesPersonalizadas: usuario.permissoes_personalizadas,
      permissoes: usuario.permissoes.filter((p): p is typeof p & { modulo: ModuloMcp } =>
        (MODULOS_MCP as readonly string[]).includes(p.modulo)),
      acessoOperacional,
    }
  }

  async listarCampanhasTenant(args: {
    tenantId: string
    status?: CampanhaStatusMcp
    take: number
    depoisDe?: { criadoEm: Date; id: string }
    incluirNome?: true
  }): Promise<CampanhaMcpLinha[]> {
    const conditions: Prisma.CampanhaWhereInput[] = [{ tenant_id: args.tenantId }]
    if (args.status) conditions.push({ status: args.status })
    if (args.depoisDe) {
      conditions.push({
        OR: [
          { criado_em: { lt: args.depoisDe.criadoEm } },
          { criado_em: args.depoisDe.criadoEm, id: { lt: args.depoisDe.id } },
        ],
      })
    }
    return this.db.campanha.findMany({
      where: { AND: conditions },
      orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
      take: args.take,
      select: {
        id: true,
        ...(args.incluirNome ? { nome_interno: true } : {}),
        status: true,
        data_inicio: true,
        data_fim: true,
        feedback_habilitado: true,
        criado_em: true,
      },
    })
  }

  async buscarCampanhaTenant(campaignId: string, tenantId: string): Promise<CampanhaMcpIndicadoresConfig | null> {
    return this.db.campanha.findFirst({
      where: { id: campaignId, tenant_id: tenantId },
      select: { id: true, feedback_habilitado: true, tipo_avaliacao_feedback: true },
    })
  }

  async agregarIndicadoresCampanha(args: {
    campaignId: string
    tenantId: string
    inicio: Date
    fim: Date
    excluirSuperUsuario: true
  }): Promise<AgregadoCampanhaMcp> {
    // Child models inherit isolation through the parent relation. Each query
    // carries both campaign_id and campaign.tenant_id, even after the facade's
    // parent lookup, so an id never becomes a cross-tenant authority by itself.
    const baseScope = {
      campanha_id: args.campaignId,
      campanha: { is: { tenant_id: args.tenantId } },
      criado_em: { gte: args.inicio, lte: args.fim },
    }
    // Keep synchronized with semSuperUsuario/sqlSemSuperUsuario in
    // controllers/dashboard.ts: rows missing context/usuario_tipo remain in
    // aggregates; only the explicit internal-user marker is excluded.
    const semSuperUsuario = <T extends object>(where: T) => ({
      AND: [
        where,
        {
          OR: [
            { contexto: { equals: Prisma.DbNull } },
            { contexto: { path: ['usuario_tipo'], equals: Prisma.AnyNull } },
            { NOT: { contexto: { path: ['usuario_tipo'], equals: 'SUPER_USUARIO' } } },
          ],
        },
      ],
    })

    const [visualizacoes, cliquesCta, confirmacoesLeitura, respostasNps] = await Promise.all([
      this.db.eventoCampanha.count({ where: semSuperUsuario({ ...baseScope, tipo_evento: 'visualizacao' }) }),
      this.db.eventoCampanha.count({ where: semSuperUsuario({ ...baseScope, tipo_evento: 'clique_cta' }) }),
      this.db.confirmacaoLeitura.count({ where: semSuperUsuario(baseScope) }),
      this.db.feedback.groupBy({
        by: ['nota'],
        where: semSuperUsuario({ ...baseScope, tipo_avaliacao: 'nps', nota: { not: null } }),
        _count: { nota: true },
      }),
    ])

    return {
      visualizacoes,
      cliquesCta,
      confirmacoesLeitura,
      respostasNpsPorNota: Object.fromEntries(
        respostasNps.flatMap((row) => row.nota === null ? [] : [[row.nota, row._count.nota]]),
      ),
    }
  }
}
