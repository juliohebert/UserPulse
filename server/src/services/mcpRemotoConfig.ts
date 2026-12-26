/**
 * MCP-REMOTO-01A — configuração do modo remoto com OAuth PRÓPRIO. Desligado sem MCP_REMOTE_ENABLED=true; ligado com
 * qualquer item ausente/inseguro lança (a montagem responde 503 só nas rotas MCP). Mensagens nunca incluem valores.
 */
import { createHash, createPrivateKey } from 'node:crypto'
import { validarConfigProviderOidcRemoto } from './mcpOidcProviderLocal'

export interface ConfigMcpProprio {
  issuer: string
  recurso: string
  origem: string
  host: string
  clientId: string
  redirectUri: string
  tenantId: string
  jwkPrivada: Record<string, unknown>
  jwkPublica: Record<string, unknown>
  cookieKey: string
  csrfKey: Uint8Array
  chaveMestra: Uint8Array
  cursorSecret: Uint8Array
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function carregarConfigMcpProprio(env: NodeJS.ProcessEnv = process.env): { habilitado: false } | ({ habilitado: true } & ConfigMcpProprio) {
  if (env.MCP_REMOTE_ENABLED !== 'true') return { habilitado: false }
  const exigir = (nome: string) => {
    const v = env[nome]
    if (!v || v !== v.trim()) throw new Error(`${nome} é obrigatório (sem espaços nas pontas) quando MCP_REMOTE_ENABLED=true.`)
    return v
  }
  const chaves = new Set<string>()
  const chave32 = (nome: string) => {
    const v = exigir(nome).toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(v)) throw new Error(`${nome} deve ter exatamente 32 bytes em hexadecimal.`)
    if (chaves.has(v)) throw new Error(`${nome} deve ser diferente das demais chaves MCP.`)
    chaves.add(v)
    return Buffer.from(v, 'hex')
  }

  const issuer = exigir('MCP_OAUTH_ISSUER')
  const recurso = exigir('MCP_OAUTH_AUDIENCE')
  const clientId = exigir('MCP_OAUTH_CLIENT_ID')
  const redirectUri = exigir('MCP_OAUTH_REDIRECT_URI')
  const tenantId = exigir('MCP_PILOT_TENANT_ID')
  if (!UUID.test(tenantId)) throw new Error('MCP_PILOT_TENANT_ID deve ser um único UUID de tenant.')

  let jwk: Record<string, unknown>
  try {
    jwk = JSON.parse(exigir('MCP_OIDC_SIGNING_JWK')) as Record<string, unknown>
    const chave = createPrivateKey({ key: jwk as never, format: 'jwk' })
    if (chave.asymmetricKeyType !== 'rsa' || (chave.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error()
  } catch { throw new Error('MCP_OIDC_SIGNING_JWK deve ser uma JWK RSA privada (>= 2048 bits) em JSON.') }
  const kid = typeof jwk.kid === 'string' && jwk.kid ? jwk.kid : createHash('sha256').update(String(jwk.n)).digest('hex').slice(0, 16)
  const jwkPrivada = { ...jwk, kid, alg: 'RS256', use: 'sig' }
  const jwkPublica = { kty: 'RSA', n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' }

  const cookieKey = chave32('MCP_OIDC_COOKIE_KEY').toString('hex')
  const csrfKey = Uint8Array.from(chave32('MCP_OIDC_CSRF_KEY'))
  const chaveMestra = Uint8Array.from(chave32('MCP_OIDC_MASTER_KEY'))
  const cursorSecret = Uint8Array.from(chave32('MCP_CURSOR_SECRET'))

  validarConfigProviderOidcRemoto({
    issuer, recurso, cliente: { clientId, redirectUri }, jwks: { keys: [jwkPrivada] }, cookieKeys: [cookieKey], adapter: () => ({}),
  })
  const url = new URL(issuer)
  return { habilitado: true, issuer, recurso, origem: url.origin, host: url.host, clientId, redirectUri, tenantId, jwkPrivada, jwkPublica, cookieKey, csrfKey, chaveMestra, cursorSecret }
}
