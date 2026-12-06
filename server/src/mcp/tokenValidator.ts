import { jwtVerify, errors, type JWTVerifyGetKey, type CryptoKey, type KeyObject, type JWK } from 'jose'

export type FonteChaves = JWTVerifyGetKey | CryptoKey | KeyObject | JWK | Uint8Array

export class TokenInvalidoError extends Error {
  readonly motivo: 'invalido' | 'expirado' | 'audience' | 'issuer'
  constructor(motivo: TokenInvalidoError['motivo']) {
    super('Token inválido.') // mensagem genérica: nunca ecoar detalhes ao cliente
    this.name = 'TokenInvalidoError'
    this.motivo = motivo
  }
}

/** Falha de infraestrutura ao obter chaves (JWKS fora do ar/timeout): falha fechada, mas distinguível de token ruim (503, não 401). */
export class ChavesIndisponiveisError extends Error {
  constructor() { super('Chaves de verificação indisponíveis.'); this.name = 'ChavesIndisponiveisError' }
}

export interface TokenValidado {
  issuer: string
  subject: string
  scopes: string[]
  jti: string | null
  clientId: string
  expiraEm: number // epoch segundos
  emitidoEm: number
}

export interface OpcoesValidadorToken {
  issuer: string
  audience: string
  chaves: FonteChaves
  /** Vida máxima aceita (exp - iat), em segundos. Default 3600. */
  vidaMaximaSegundos?: number
  toleranciaRelogioSegundos?: number
  /** Relógio injetável (epoch ms) — testes. */
  agora?: () => number
}

/**
 * Valida um access token JWT (RFC 9068) assinado com algoritmo assimétrico.
 * Nunca aceita HMAC nem "none"; exige typ at+jwt, iss, aud, exp, iat, sub.
 * Não decide autorização: só devolve claims já verificadas.
 */
export function criarValidadorToken(opcoes: OpcoesValidadorToken) {
  const vidaMax = opcoes.vidaMaximaSegundos ?? 3600
  const tolerancia = opcoes.toleranciaRelogioSegundos ?? 5
  return async function validar(token: string): Promise<TokenValidado> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 8192) throw new TokenInvalidoError('invalido')
    try {
      const verificar = jwtVerify as unknown as (
        t: string, k: FonteChaves, o: Record<string, unknown>,
      ) => Promise<{ payload: Record<string, unknown> }>
      const { payload } = await verificar(token, opcoes.chaves, {
        issuer: opcoes.issuer,
        audience: opcoes.audience,
        algorithms: ['RS256', 'PS256', 'ES256', 'EdDSA'],
        typ: 'at+jwt',
        requiredClaims: ['sub', 'exp', 'iat', 'iss', 'aud', 'client_id'],
        clockTolerance: tolerancia,
      })
      const sub = payload.sub
      const exp = payload.exp
      const iat = payload.iat
      if (typeof sub !== 'string' || !sub || typeof exp !== 'number' || typeof iat !== 'number') {
        throw new TokenInvalidoError('invalido')
      }
      const clientId = payload.client_id
      if (typeof clientId !== 'string' || !clientId.trim() || clientId.length > 256) throw new TokenInvalidoError('invalido')
      // iat no futuro (além da tolerância) e vida inválida/excessiva: perfil de token rejeitado.
      const agoraSeg = Math.floor((opcoes.agora ?? Date.now)() / 1000)
      if (iat > agoraSeg + tolerancia) throw new TokenInvalidoError('invalido')
      if (exp <= iat || exp - iat > vidaMax) throw new TokenInvalidoError('invalido')
      const scopeClaim = payload.scope
      const scopes = typeof scopeClaim === 'string' ? scopeClaim.split(' ').filter(Boolean) : []
      return {
        issuer: opcoes.issuer,
        subject: sub,
        scopes,
        jti: typeof payload.jti === 'string' ? payload.jti : null,
        clientId,
        expiraEm: exp,
        emitidoEm: iat,
      }
    } catch (error) {
      if (error instanceof TokenInvalidoError) throw error
      if (error instanceof errors.JWKSTimeout) throw new ChavesIndisponiveisError()
      if (error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys) throw new TokenInvalidoError('invalido')
      // Demais JOSEError genéricos de getKey (HTTP != 200, JWKS malformado) = problema do provedor de chaves.
      if (error instanceof errors.JOSEError && error.code === 'ERR_JOSE_GENERIC') throw new ChavesIndisponiveisError()
      if (error instanceof errors.JWTExpired) throw new TokenInvalidoError('expirado')
      if (error instanceof errors.JWTClaimValidationFailed) {
        throw new TokenInvalidoError(error.claim === 'aud' ? 'audience' : error.claim === 'iss' ? 'issuer' : 'invalido')
      }
      throw new TokenInvalidoError('invalido')
    }
  }
}

export type ValidadorToken = ReturnType<typeof criarValidadorToken>
