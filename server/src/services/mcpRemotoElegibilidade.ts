/**
 * MCP-REMOTO-01A — elegibilidade do piloto remoto, reavaliada a CADA chamada: tenant da allowlist, ADMIN ativo sem
 * senha temporária, acesso operacional, CAMPANHAS:VISUALIZAR e Grant posterior à última troca/reset de senha.
 * A revogação por senha é derivada de `senha_alterada_em` (nenhuma escrita no fluxo de auth, nenhum schema novo).
 */
import type { PrismaClient } from '@prisma/client'
import { possuiNivelMinimo } from '../lib/permissoesModulo'
import { motivoBloqueioOperacionalInadimplencia, motivoBloqueioOperacionalTrial } from '../lib/tenantGuards'
import type { GrantLike } from './mcpOidcGrantService'

export interface AdminPilotoMcp {
  ativo: boolean
  role: string
  tenant_id: string
  senha_temporaria: boolean
  senha_alterada_em: Date | null
  permissoes_personalizadas: boolean
  permissoes: Array<{ modulo: string; nivel: string }>
  tenant: Parameters<typeof motivoBloqueioOperacionalTrial>[0]
}

/** Projeção mínima do AdminUser, lida a cada chamada. O cliente Prisma vem do chamador (app ou teste PG). */
export function carregadorAdminPilotoMcp(db: Pick<PrismaClient, 'adminUser'>) {
  return (id: string): Promise<AdminPilotoMcp | null> => db.adminUser.findUnique({
    where: { id },
    select: {
      ativo: true, role: true, tenant_id: true, senha_temporaria: true, senha_alterada_em: true,
      permissoes_personalizadas: true,
      permissoes: { select: { modulo: true, nivel: true } },
      tenant: { select: { status: true, trial_fim: true, licenca_fim: true, cancelamento_confirmado_em: true } },
    },
  })
}

export function adminElegivelMcp(admin: Omit<AdminPilotoMcp, 'senha_alterada_em'> | null,tenantPiloto: string): boolean {
  if (!admin || !tenantPiloto || admin.tenant_id !== tenantPiloto) return false
  if (!admin.ativo || admin.role !== 'ADMIN' || admin.senha_temporaria) return false
  if (motivoBloqueioOperacionalTrial(admin.tenant) || motivoBloqueioOperacionalInadimplencia(admin.tenant)) return false
  return possuiNivelMinimo(admin as unknown as Parameters<typeof possuiNivelMinimo>[0], 'CAMPANHAS', 'VISUALIZAR')
}

/** Falha fechada: sem `iat`, ou emitido até o segundo da troca, o Grant não vale. */
export function grantAnteriorATrocaDeSenha(iat: number | undefined, senhaAlteradaEm: Date | null): boolean {
  if (typeof iat !== 'number') return true
  return senhaAlteradaEm !== null && senhaAlteradaEm.getTime() >= iat * 1000
}

/**
 * Checagem do piloto sobre o Grant JÁ validado pela P07d (uma única leitura do Grant). Lê o AdminUser a cada chamada,
 * sem cache. Erro de banco propaga (503).
 */
export function criarNegacaoPilotoMcp(deps: {
  carregarAdmin: (adminUserId: string) => Promise<AdminPilotoMcp | null>
  tenantId: string
}) {
  return async (grant: GrantLike, subject: string): Promise<boolean> => {
    const admin = await deps.carregarAdmin(subject)
    if (!admin || !adminElegivelMcp(admin, deps.tenantId)) return true
    return grantAnteriorATrocaDeSenha(grant.iat, admin.senha_alterada_em)
  }
}
