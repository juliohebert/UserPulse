import prisma from '../lib/prisma'
import type { EstadoVinculo, EstadoVinculoStore } from './mcpVinculoService'

const HEX64 = /^[0-9a-f]{64}$/
export const LIMITE_PADRAO_LIMPEZA = 200
export const LIMITE_MAX_LIMPEZA = 1000

/**
 * EstadoVinculoStore real (MCP-P05): PostgreSQL compartilhado entre réplicas. Só hashes chegam aqui
 * (o serviço já hasheia state e sessão); valores que não sejam sha256 hex são recusados para impedir
 * que um state/sessão/cookie bruto seja persistido por engano. Erros de banco PROPAGAM (falha fechada).
 * Não importa nada de src/mcp e não está montado em rota.
 */
export class EstadoVinculoPrismaStore implements EstadoVinculoStore {
  constructor(private readonly db: typeof prisma = prisma) {}

  async salvar(hashEstado: string, estado: EstadoVinculo): Promise<void> {
    if (!HEX64.test(hashEstado) || !HEX64.test(estado.sessaoId) || !(estado.expiraEm instanceof Date) || Number.isNaN(estado.expiraEm.getTime())) {
      throw new Error('estado de vínculo inválido: esperado hash sha256 e expiração válida')
    }
    await this.db.mcpEstadoVinculo.create({
      data: { estado_hash: hashEstado, admin_user_id: estado.adminUserId, sessao_hash: estado.sessaoId, expira_em: estado.expiraEm },
    })
  }

  /** DELETE ... RETURNING parametrizado: uso único atômico, 1 vencedor entre réplicas. A expiração é checada pelo serviço (relógio injetável). */
  async consumir(hashEstado: string): Promise<EstadoVinculo | null> {
    if (!HEX64.test(hashEstado)) return null
    const linhas = await this.db.$queryRaw<Array<{ admin_user_id: string; sessao_hash: string; expira_em: Date }>>`
      DELETE FROM "mcp_estados_vinculo" WHERE "estado_hash" = ${hashEstado}
      RETURNING "admin_user_id", "sessao_hash", "expira_em"`
    const l = linhas[0]
    return l ? { adminUserId: l.admin_user_id, sessaoId: l.sessao_hash, expiraEm: l.expira_em } : null
  }

  /**
   * Limpeza EXPLÍCITA e limitada (não faz parte da porta; ninguém a chama automaticamente — sem cron no app).
   * Remove no máximo `limite` linhas JÁ expiradas; a condição de expiração é reafirmada no DELETE, então
   * um state ativo nunca é removido. Retorna quantas linhas apagou.
   */
  async limparExpirados(agora: Date, limite: number = LIMITE_PADRAO_LIMPEZA): Promise<number> {
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > LIMITE_MAX_LIMPEZA) throw new Error(`limite deve ser inteiro de 1 a ${LIMITE_MAX_LIMPEZA}`)
    if (!(agora instanceof Date) || Number.isNaN(agora.getTime())) throw new Error('agora inválido')
    const candidatos = await this.db.mcpEstadoVinculo.findMany({
      where: { expira_em: { lte: agora } }, orderBy: { expira_em: 'asc' }, take: limite, select: { estado_hash: true },
    })
    if (candidatos.length === 0) return 0
    const r = await this.db.mcpEstadoVinculo.deleteMany({
      where: { estado_hash: { in: candidatos.map((c) => c.estado_hash) }, expira_em: { lte: agora } },
    })
    return r.count
  }
}
