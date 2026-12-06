import { createRemoteJWKSet } from 'jose'
import type { ConfigMcpRemoto } from './config'
import { criarValidadorToken } from './tokenValidator'

/**
 * Fonte de chaves JWKS remota. Preparação técnica: a URL já foi validada por
 * config.ts (https; http só em loopback fora de produção). Não confia em `jku`
 * do token: só a URL configurada é consultada. Timeout e cooldown limitam o
 * custo de um atacante enviar `kid` desconhecido.
 */
export function criarFonteChavesRemota(jwksUri: string, opcoes: { timeoutMs?: number; cooldownMs?: number; cacheMaxAgeMs?: number } = {}) {
  return createRemoteJWKSet(new URL(jwksUri), {
    timeoutDuration: opcoes.timeoutMs ?? 3000,
    cooldownDuration: opcoes.cooldownMs ?? 30_000,
    cacheMaxAge: opcoes.cacheMaxAgeMs ?? 10 * 60_000,
  })
}

/** Liga a configuração validada ao validador de tokens (única forma suportada de montar o validador em produção). */
export function criarValidadorTokenDeConfig(config: ConfigMcpRemoto) {
  return criarValidadorToken({ issuer: config.issuer, audience: config.audience, chaves: criarFonteChavesRemota(config.jwksUri) })
}
