/**
 * Portas de identidade/revogação. As implementações reais dependem de
 * decisões do PO (IdP, tabela de vínculo → migration) e NÃO existem nesta
 * fase; os testes usam implementações em memória com dados sintéticos.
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
  estaRevogado(args: { issuer: string; subject: string; jti: string | null; clientId: string }): Promise<boolean>
}
