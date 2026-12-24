import prisma from '../lib/prisma'
import type { McpVinculoRepository, ResultadoCriacaoVinculo, ResultadoRevogacaoVinculo } from './mcpVinculoService'

/**
 * Persistência do vínculo/revogação MCP (MCP-P04), sobre as 2 tabelas do P03.
 * Sem schema novo. Tenant sempre derivado de AdminUser no banco. Não importa nada de src/mcp.
 */
export class McpVinculoPrismaRepository implements McpVinculoRepository {
  constructor(private readonly db: typeof prisma = prisma) {}

  async criarVinculoProprio(a: { adminUserId: string; issuer: string; subject: string; consentimentoEm: Date }): Promise<ResultadoCriacaoVinculo> {
    // Piloto (P02): só ADMIN ativo vincula; EDITOR/VIEWER/SUPER_ADMIN não. A sessão virá de middleware futuro (não montado).
    const admin = await this.db.adminUser.findUnique({ where: { id: a.adminUserId }, select: { ativo: true, role: true } })
    if (!admin || !admin.ativo || admin.role !== 'ADMIN') return 'admin_invalido'
    // Subject já revogado (por operador/outro fluxo) nunca é revinculado.
    const revogado = await this.db.mcpRevogacao.findFirst({ where: { escopo: 'SUBJECT', issuer: a.issuer, subject: a.subject }, select: { id: true } })
    if (revogado) return 'revogado'
    try {
      await this.db.mcpVinculoIdentidade.create({
        data: {
          admin_user_id: a.adminUserId, aprovado_por_admin_user_id: a.adminUserId, issuer: a.issuer, subject: a.subject,
          status: 'ATIVO', consentimento_em: a.consentimentoEm,
        },
      })
      return 'criado'
    } catch (e) {
      // (issuer, subject) é único em todos os status: vínculo existente ou revogado → conflito (sem reativar).
      if ((e as { code?: string })?.code === 'P2002') return 'conflito'
      throw e
    }
  }

  async revogarVinculo(a: { atorAdminUserId: string; vinculoId: string; motivo: string; agora: Date }): Promise<ResultadoRevogacaoVinculo> {
    return this.db.$transaction(async (tx) => {
      const ator = await tx.adminUser.findUnique({ where: { id: a.atorAdminUserId }, select: { ativo: true, role: true, tenant_id: true } })
      const v = await tx.mcpVinculoIdentidade.findUnique({
        where: { id: a.vinculoId },
        select: { id: true, issuer: true, subject: true, admin_user_id: true, adminUser: { select: { tenant_id: true } } },
      })
      // Outro tenant e inexistente respondem igual (sem vazar existência).
      if (!ator || !ator.ativo || !v || v.adminUser.tenant_id !== ator.tenant_id) return 'nao_encontrado'
      if (v.admin_user_id !== a.atorAdminUserId && ator.role !== 'ADMIN') return 'proibido'

      // Condicional e atômico: só uma transação concorrente vê count === 1.
      const { count } = await tx.mcpVinculoIdentidade.updateMany({
        where: { id: v.id, status: 'ATIVO' },
        data: { status: 'REVOGADO', revogado_em: a.agora, revogado_motivo: a.motivo },
      })
      // Revogação SUBJECT idempotente (ON CONFLICT DO NOTHING pelo único (issuer, subject)).
      await tx.mcpRevogacao.createMany({
        data: [{ escopo: 'SUBJECT', issuer: v.issuer, subject: v.subject, admin_user_id: a.atorAdminUserId, motivo: a.motivo }],
        skipDuplicates: true,
      })
      return count === 1 ? 'revogado' : 'ja_revogado'
    })
  }
}
