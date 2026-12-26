import type { RevogacaoStore, VinculoIdentidadeStore } from '../mcp/identidade'

/**
 * MCP-P07d — Grant vivo e revogação imediata do OAuth PRÓPRIO (P07c), LOCAL. Fora de src/mcp (só `import type`).
 * Nada é montado em index/app. O Grant do oidc-provider (persistido cifrado pelo adapter P07b, sem cache) é a ÚNICA
 * fonte de consentimento: não há tabela de vínculo externo nem de consentimento.
 *
 * Modo próprio = opt-in explícito (`exigirGrantId` no validador + estes stores no handler). O modo legado/externo
 * (RevogacaoPrismaStore/VinculoIdentidadePrismaStore) continua intocado.
 */

/** Parte mínima do Provider usada aqui (v9: `Provider.Grant`). */
export interface ProviderGrantLike {
  Grant: {
    find(id: string): Promise<GrantLike | undefined>
    adapter: { destroy(id: string): Promise<void>; revokeByGrantId(grantId: string): Promise<void> }
  }
}
export interface GrantLike {
  accountId?: string
  clientId?: string
  /** Emissão do Grant (segundos), gravada pelo provider. */
  iat?: number
  getResourceScope(resource: string): string
}

export interface ConfigOidcProprio {
  provider: ProviderGrantLike
  /** Issuer EXATO do Provider próprio (único aceito). */
  issuer: string
  /** Recurso exato `<origem>/mcp` (aud e resource do grant). */
  recurso: string
  /** Único client_id estático. */
  clientId: string
}

function exigirConfig(c: ConfigOidcProprio): void {
  if (typeof c?.provider?.Grant?.find !== 'function' || !c.issuer || !c.recurso || !c.clientId) throw new Error('configuração OIDC próprio incompleta')
}

/**
 * RevogacaoStore do modo próprio. Consulta o Grant em TODA chamada (sem cache). `true` = negar (401): token sem grant,
 * grant ausente/expirado/revogado, issuer/client/subject diferentes, recurso sem escopo ou escopos fora do grant.
 * Falha de banco/integridade PROPAGA (o handler responde 503, fail-closed): nunca vira "não revogado".
 */
export function criarRevogacaoOidcProprio(
  config: ConfigOidcProprio,
  /** Checagem adicional sobre o Grant JÁ validado (sem segunda leitura). `true` = negar. */
  negarGrantValido?: (grant: GrantLike, subject: string) => Promise<boolean>,
): RevogacaoStore {
  exigirConfig(config)
  const { provider, issuer, recurso, clientId } = config
  return {
    async estaRevogado(a) {
      if (a.issuer !== issuer || a.clientId !== clientId) return true
      if (typeof a.grantId !== 'string' || !a.grantId || !Array.isArray(a.scopes) || a.scopes.length === 0) return true
      const grant = await provider.Grant.find(a.grantId) // erro de DB/integridade propaga → 503
      if (!grant) return true
      if (grant.accountId !== a.subject || grant.clientId !== clientId) return true
      const concedidos = new Set(grant.getResourceScope(recurso).split(' ').filter(Boolean)) // resource exato
      if (concedidos.size === 0) return true
      if (!a.scopes.every((s) => concedidos.has(s))) return true
      return negarGrantValido ? negarGrantValido(grant, a.subject) : false
    },
  }
}

/**
 * Resolução de identidade do modo próprio: só o issuer exato; `sub` do JWT já é o AdminUser.id (P07c). Não há vínculo
 * externo. Tenant, papel e atividade do AdminUser são reavaliados a cada chamada pela fachada existente (DB).
 */
export function criarVinculoOidcProprio(config: Pick<ConfigOidcProprio, 'issuer'>): VinculoIdentidadeStore {
  if (!config?.issuer) throw new Error('issuer obrigatório')
  return {
    async resolver(issuer, subject) {
      return issuer === config.issuer && typeof subject === 'string' && subject.length > 0 ? subject : null
    },
  }
}

export type ResultadoRevogacaoGrant = 'revogado' | 'nao_encontrado'
export const MAX_ID_GRANT = 128

/**
 * Revoga um Grant do PRÓPRIO ator (AdminUser da sessão UserPulse já validada pelo chamador) e do client estático.
 * Grant de outro usuário/tenant/client é indistinguível de inexistente. Ordem: destrói o Grant PRIMEIRO (a partir daí
 * todo token com esse grant_id dá 401) e só depois limpa AuthorizationCode/AccessToken. Ids de grant são aleatórios:
 * reautorizar cria outro grant e o token antigo não volta a valer. O owner revoga mesmo se depois foi rebaixado (a
 * decisão de elegibilidade do ator é do chamador/rota). Falha de infraestrutura propaga.
 */
export async function revogarGrantOidcProprio(
  config: ConfigOidcProprio,
  ator: { adminId: string },
  grantId: string,
): Promise<ResultadoRevogacaoGrant> {
  exigirConfig(config)
  if (typeof ator?.adminId !== 'string' || !ator.adminId || typeof grantId !== 'string' || !grantId || grantId.length > MAX_ID_GRANT) return 'nao_encontrado'
  const grant = await config.provider.Grant.find(grantId)
  if (!grant || grant.accountId !== ator.adminId || grant.clientId !== config.clientId) return 'nao_encontrado'
  await config.provider.Grant.adapter.destroy(grantId)
  await config.provider.Grant.adapter.revokeByGrantId(grantId)
  return 'revogado'
}
