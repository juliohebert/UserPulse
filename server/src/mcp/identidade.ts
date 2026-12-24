/**
 * Portas de identidade/revogação. O handler depende só destas interfaces.
 * Adapters Prisma (somente leitura, MCP-P03) ficam fora de src/mcp, em
 * src/services/mcpIdentidadePrismaStores.ts, e importam estes tipos via
 * `import type`. Não há API de escrita nem montagem no app; os testes do
 * handler usam implementações em memória com dados sintéticos.
 */
export interface VinculoIdentidadeStore {
  /**
   * Resolve (issuer, subject) validados → AdminUser.id. Retorna null se não
   * houver vínculo aprovado ativo. Nunca vincula por e-mail/domínio.
   */
  resolver(issuer: string, subject: string): Promise<string | null>
}

export interface RevogacaoStore {
  /** true se o grant/token (issuer+sub, jti ou client) foi revogado. */
  estaRevogado(args: {
    issuer: string; subject: string; jti: string | null; clientId: string
    /** Só no modo próprio (P07d): Grant vivo e escopos do token. Ausentes no modo legado (contrato inalterado). */
    grantId?: string; scopes?: string[]
  }): Promise<boolean>
}
