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
  /** Categoria da falha (sem detalhes do provedor): serve só a diagnóstico/alertas. */
  readonly causa: 'timeout' | 'rede' | 'resposta_invalida'
  constructor(causa: ChavesIndisponiveisError['causa'] = 'resposta_invalida') {
    super('Chaves de verificação indisponíveis.'); this.name = 'ChavesIndisponiveisError'; this.causa = causa
  }
}

export interface TokenValidado {
  issuer: string
  subject: string
  scopes: string[]
  jti: string | null
  clientId: string
  expiraEm: number // epoch segundos
  emitidoEm: number
  /** Só no modo próprio (opt-in `exigirGrantId`): id do Grant vivo que autoriza este token. Ausente no modo legado. */
  grantId?: string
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
  /**
   * Opt-in do OAuth próprio (P07d): exige o claim `grant_id` (string 1–128, já dentro de JWT assinado e validado) e o
   * devolve em `grantId`, para o handler consultar o Grant vivo a cada chamada. Sem opt-in nada muda (modo legado).
   */
  exigirGrantId?: boolean
}

function ehJwk(v: unknown): v is JWK {
  return typeof v === 'object' && v !== null && typeof (v as JWK).kty === 'string'
}

/**
 * Erros de CONFIGURAÇÃO da fonte de chaves aparecem na criação (no boot), não por requisição.
 * Aceita: função de resolução (JWKS remoto/local), chave pública (CryptoKey/KeyObject) ou JWK pública.
 * Recusa: string, segredo simétrico (HMAC nunca é permitido) e chave privada.
 */
function prepararFonteChaves(chaves: FonteChaves): { fonte: FonteChaves; estatica: boolean } {
  if (typeof chaves === 'function') {
    // Qualquer falha NÃO-JOSE dentro do provedor de chaves (rede, DNS, JWK malformada) é
    // indisponibilidade do provedor — nunca "token inválido".
    const resolver = chaves as JWTVerifyGetKey
    const envolvida: JWTVerifyGetKey = async (header, token) => {
      try { return await resolver(header, token) } catch (error) {
        if (error instanceof errors.JWKSTimeout) throw new ChavesIndisponiveisError('timeout')
        if (error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys) throw error
        if (error instanceof errors.JWKSInvalid) throw new ChavesIndisponiveisError('resposta_invalida')
        if (error instanceof errors.JOSEError) {
          throw error.code === 'ERR_JOSE_GENERIC' ? new ChavesIndisponiveisError('resposta_invalida') : error
        }
        throw new ChavesIndisponiveisError(error instanceof TypeError ? 'rede' : 'resposta_invalida')
      }
    }
    return { fonte: envolvida, estatica: false }
  }
  const tipo = (chaves as { type?: string } | null)?.type
  const publicaOk = typeof chaves === 'object' && chaves !== null && !(chaves instanceof Uint8Array)
    && (tipo === 'public' || (ehJwk(chaves) && !('d' in chaves) && !('k' in chaves)))
  if (!publicaOk) throw new Error('Fonte de chaves inválida: use JWKS, chave pública ou JWK pública (sem segredo simétrico/privada).')
  return { fonte: chaves, estatica: true }
}

/**
 * Só erros da biblioteca JOSE descrevem token ruim. Com chave estática validada na criação, um
 * TypeError residual é incompatibilidade alg×chave dirigida pelo token (401). Com JWKS, erro não-JOSE
 * é inesperado: propaga sem alteração (o handler responde 500 genérico), nunca vira 401.
 */
function classificarErroVerificacao(error: unknown, chaveEstatica: boolean): Error {
  if (error instanceof TokenInvalidoError || error instanceof ChavesIndisponiveisError) return error
  if (error instanceof errors.JWTExpired) return new TokenInvalidoError('expirado')
  if (error instanceof errors.JWTClaimValidationFailed) {
    return new TokenInvalidoError(error.claim === 'aud' ? 'audience' : error.claim === 'iss' ? 'issuer' : 'invalido')
  }
  if (error instanceof errors.JOSEError) return new TokenInvalidoError('invalido')
  if (chaveEstatica && error instanceof TypeError) return new TokenInvalidoError('invalido')
  return error instanceof Error ? error : new Error('erro desconhecido')
}

/**
 * Valida um access token JWT (RFC 9068) assinado com algoritmo assimétrico.
 * Nunca aceita HMAC nem "none"; exige typ at+jwt, iss, aud, exp, iat, sub.
 * Não decide autorização: só devolve claims já verificadas.
 */
export function criarValidadorToken(opcoes: OpcoesValidadorToken) {
  const chaves = prepararFonteChaves(opcoes.chaves)
  const vidaMax = opcoes.vidaMaximaSegundos ?? 3600
  const tolerancia = opcoes.toleranciaRelogioSegundos ?? 5
  return async function validar(token: string): Promise<TokenValidado> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 8192) throw new TokenInvalidoError('invalido')
    let payload: Record<string, unknown>
    try {
      const verificar = jwtVerify as unknown as (
        t: string, k: FonteChaves, o: Record<string, unknown>,
      ) => Promise<{ payload: Record<string, unknown> }>
      ;({ payload } = await verificar(token, chaves.fonte, {
        issuer: opcoes.issuer,
        audience: opcoes.audience,
        algorithms: ['RS256', 'PS256', 'ES256', 'EdDSA'],
        typ: 'at+jwt',
        requiredClaims: ['sub', 'exp', 'iat', 'iss', 'aud', 'client_id'],
        clockTolerance: tolerancia,
      }))
    } catch (error) {
      throw classificarErroVerificacao(error, chaves.estatica)
    }
    {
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
      let grantId: string | undefined
      if (opcoes.exigirGrantId) {
        const g = payload.grant_id
        if (typeof g !== 'string' || g.length === 0 || g.length > 128) throw new TokenInvalidoError('invalido')
        grantId = g
      }
      return {
        issuer: opcoes.issuer,
        subject: sub,
        scopes,
        jti: typeof payload.jti === 'string' ? payload.jti : null,
        clientId,
        expiraEm: exp,
        emitidoEm: iat,
        ...(grantId !== undefined ? { grantId } : {}),
      }
    }
  }
}

export type ValidadorToken = ReturnType<typeof criarValidadorToken>
