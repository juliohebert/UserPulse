import prisma from '../lib/prisma'
import type { RevogacaoStore, VinculoIdentidadeStore } from '../mcp/identidade'

/**
 * Adapters Prisma das portas de identidade/revogação do MCP remoto (MCP-P03).
 * Somente leitura: não há API de escrita (vínculo/revogação são criados fora do
 * app nesta fase). Nunca importado pelo transporte MCP nem montado em index.ts.
 * Erros de banco PROPAGAM de propósito: o handler converte em 503 (falha fechada).
 */
export class VinculoIdentidadePrismaStore implements VinculoIdentidadeStore {
  constructor(private readonly db: typeof prisma = prisma) {}

  async resolver(issuer: string, subject: string): Promise<string | null> {
    if (!issuer || !subject) return null
    const v = await this.db.mcpVinculoIdentidade.findUnique({
      where: { issuer_subject: { issuer, subject } },
      select: { admin_user_id: true, status: true },
    })
    // Só ATIVO resolve. Se o AdminUser está inativo/tenant bloqueado, quem nega é a fachada (lê do banco).
    return v && v.status === 'ATIVO' ? v.admin_user_id : null
  }
}

export class RevogacaoPrismaStore implements RevogacaoStore {
  constructor(private readonly db: typeof prisma = prisma) {}

  async estaRevogado(args: { issuer: string; subject: string; jti: string | null; clientId: string }): Promise<boolean> {
    const { issuer, subject, jti, clientId } = args
    if (!issuer || !subject || !clientId) return true // alvo ausente nunca é tratado como "não revogado"
    const [revogacao, vinculo] = await Promise.all([
      this.db.mcpRevogacao.findFirst({
        where: {
          issuer,
          OR: [
            { escopo: 'SUBJECT', subject },
            { escopo: 'CLIENT', client_id: clientId },
            ...(jti ? [{ escopo: 'JTI', jti }] : []),
          ],
        },
        select: { id: true },
      }),
      this.db.mcpVinculoIdentidade.findUnique({
        where: { issuer_subject: { issuer, subject } },
        select: { status: true },
      }),
    ])
    return revogacao !== null || vinculo?.status === 'REVOGADO'
  }
}
