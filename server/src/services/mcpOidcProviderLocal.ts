/**
 * MCP-P07c — fábrica do Provider OIDC (oidc-provider v9) do próprio UserPulse, SOMENTE LOCAL/loopback.
 * Não é importada por index.ts nem montada em app/runtime; é chamada explicitamente por harness/teste.
 * Um único cliente estático, authorization_code + PKCE S256, sem refresh, DCR, client_credentials, introspecção
 * nem devInteractions. Access token JWT (RFC 9068) com audience exata = recurso MCP e `grant_id` (extraTokenClaims).
 * Chaves de assinatura (JWKS) e de cookie são INJETADAS e independentes de ADMIN_JWT_SECRET. Nada lê env aqui.
 *
 * Login = sessão UserPulse (requireAdminAuth, na rota de interação); consentimento é sempre explícito: o login é
 * forçado a cada autorização e `loadExistingGrant` só aceita o consentimento da interação em curso (nenhum grant ou
 * sessão OAuth antiga é reaproveitado). O grant vivo do provider é a única fonte de consentimento (P07d o consultará).
 */

export const ESCOPOS_MCP_LEITURA = Object.freeze(['userpulse:connection:read', 'userpulse:campaigns:read', 'userpulse:campaigns:metrics:read'])
export const TTL_ACCESS_TOKEN_S = 300

export interface ConfigProviderOidcLocal {
  /** Ex.: http://127.0.0.1:PORTA/oidc (loopback obrigatório). */
  issuer: string
  /** Exatamente `<origem do issuer>/mcp`. */
  recurso: string
  cliente: { clientId: string; redirectUri: string }
  /** Chaves privadas RS256 (JWK com kid), distintas da sessão. */
  jwks: { keys: Array<Record<string, unknown>> }
  /** Chaves de cookie do provider (≥ 32 caracteres cada), distintas de ADMIN_JWT_SECRET. */
  cookieKeys: string[]
  /** Factory do adapter P07b (`criarAdapterOidcPrisma`). */
  adapter: (model: string) => unknown
  /** Opcional (harness/teste): recebe só etapa/error/error_description dos erros do provider. Nunca token, cookie ou parâmetros. */
  diagnostico?: (d: { etapa: string; error: string; error_description?: string }) => void
}

const HOSTS_LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
const ehLoopbackHttp = (u: URL) => u.protocol === 'http:' && HOSTS_LOOPBACK.has(u.hostname)

/** Valida a configuração (falha fechada: nada fora de loopback é aceito). Exportada para teste sem carregar o provider. */
export function validarConfigProviderOidcLocal(cfg: ConfigProviderOidcLocal): void {
  let issuer: URL; let redirect: URL; let recurso: URL
  try { issuer = new URL(cfg.issuer); redirect = new URL(cfg.cliente.redirectUri); recurso = new URL(cfg.recurso) } catch { throw new Error('URLs inválidas na configuração OIDC local') }
  if (!ehLoopbackHttp(issuer) || issuer.search || issuer.hash || issuer.pathname.endsWith('/')) throw new Error('issuer OIDC local deve ser http em loopback, sem barra final/query (produção não habilitada)')
  if (!ehLoopbackHttp(redirect) || redirect.origin !== issuer.origin || redirect.search || redirect.hash) throw new Error('redirect_uri deve ser loopback exato, mesma origem do issuer, sem query/fragmento')
  if (recurso.href !== `${issuer.origin}/mcp` || cfg.recurso !== `${issuer.origin}/mcp`) throw new Error('recurso deve ser exatamente <origem>/mcp')
  if (!cfg.cliente.clientId || !/^[A-Za-z0-9._-]{3,64}$/.test(cfg.cliente.clientId)) throw new Error('client_id inválido')
  if (!Array.isArray(cfg.jwks?.keys) || cfg.jwks.keys.length === 0 || cfg.jwks.keys.some((k) => !k.kid || !k.d || k.kty !== 'RSA')) throw new Error('jwks deve conter chaves RSA privadas com kid')
  if (!Array.isArray(cfg.cookieKeys) || cfg.cookieKeys.length === 0 || cfg.cookieKeys.some((k) => typeof k !== 'string' || k.length < 32)) throw new Error('cookieKeys: ao menos 1 chave de 32+ caracteres')
  if (typeof cfg.adapter !== 'function') throw new Error('adapter obrigatório (P07b)')
}

/** oidc-provider é ESM: tenta require (Node 22.12+) e cai para import() dinâmico preservado no CJS. */
export async function carregarOidcProvider(): Promise<any> {
  try { return require('oidc-provider') } catch { /* ESM puro em Node < 22.12 */ }
  return (new Function('s', 'return import(s)') as (s: string) => Promise<any>)('oidc-provider')
}

export const TTL_ACCESS_TOKEN_REMOTO_S = 3600

/**
 * Modo remoto (MCP-REMOTO-01A): issuer/recurso HTTPS na mesma origem e redirect de cliente nativo em loopback com
 * porta FIXA (o CLI escuta localmente). Falha fechada; nada de curinga, query ou fragmento.
 */
export function validarConfigProviderOidcRemoto(cfg: ConfigProviderOidcLocal): void {
  let issuer: URL; let redirect: URL
  try { issuer = new URL(cfg.issuer); redirect = new URL(cfg.cliente.redirectUri) } catch { throw new Error('URLs inválidas na configuração OIDC remota') }
  if (issuer.protocol !== 'https:' || HOSTS_LOOPBACK.has(issuer.hostname) || cfg.issuer !== `${issuer.origin}/oidc`) throw new Error('issuer remoto deve ser exatamente https://<host público>/oidc')
  if (cfg.recurso !== `${issuer.origin}/mcp`) throw new Error('recurso deve ser exatamente <origem>/mcp')
  if (!ehLoopbackHttp(redirect) || !redirect.port || redirect.href !== cfg.cliente.redirectUri || redirect.username || redirect.password
    || redirect.search || redirect.hash || /[?#*]/.test(cfg.cliente.redirectUri)) throw new Error('redirect_uri deve ser http em loopback, com porta fixa, sem query/fragmento/curinga')
  if (!cfg.cliente.clientId || !/^[A-Za-z0-9._-]{3,64}$/.test(cfg.cliente.clientId)) throw new Error('client_id inválido')
  if (!Array.isArray(cfg.jwks?.keys) || cfg.jwks.keys.length === 0 || cfg.jwks.keys.some((k) => !k.kid || !k.d || k.kty !== 'RSA')) throw new Error('jwks deve conter chaves RSA privadas com kid')
  if (!Array.isArray(cfg.cookieKeys) || cfg.cookieKeys.length === 0 || cfg.cookieKeys.some((k) => typeof k !== 'string' || k.length < 32)) throw new Error('cookieKeys: ao menos 1 chave de 32+ caracteres')
  if (typeof cfg.adapter !== 'function') throw new Error('adapter obrigatório (P07b)')
}

export async function criarProviderOidcLocal(cfg: ConfigProviderOidcLocal): Promise<any> {
  validarConfigProviderOidcLocal(cfg)
  return construirProvider(cfg, TTL_ACCESS_TOKEN_S, {})
}

export async function criarProviderOidcRemoto(cfg: ConfigProviderOidcLocal): Promise<any> {
  validarConfigProviderOidcRemoto(cfg)
  const provider = await construirProvider(cfg, TTL_ACCESS_TOKEN_REMOTO_S, {
    rpInitiatedLogout: { enabled: false },
    pushedAuthorizationRequests: { enabled: false },
    dPoP: { enabled: false },
  })
  // Para cliente `native` em loopback a biblioteca IGNORA a porta do redirect. Aqui a URI é exata.
  provider.Client.prototype.redirectUriAllowed = (uri: string) => uri === cfg.cliente.redirectUri
  return provider
}

async function construirProvider(cfg: ConfigProviderOidcLocal, ttlAccessToken: number, featuresExtras: Record<string, unknown>): Promise<any> {
  const mod = await carregarOidcProvider()
  const Provider = mod.default ?? mod.Provider
  const { Check } = mod.interactionPolicy
  const policy = mod.interactionPolicy.base()
  // Login SEMPRE: cada autorização é re-vinculada à sessão UserPulse atual (nenhuma sessão OAuth antiga vale sozinha).
  // Só pede login enquanto a interação em curso ainda NÃO trouxe um resultado de login (após o retorno do /resume o
  // resultado existe; sem esta condição o login seria pedido para sempre, em laço).
  policy.get('login').checks.unshift(new Check('userpulse_sessao', 'sessão UserPulse revalidada a cada autorização', (ctx: any) => (ctx.oidc.result?.login ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT)))
  const recurso = cfg.recurso
  const escopos = ESCOPOS_MCP_LEITURA.join(' ')

  const provider = new Provider(cfg.issuer, {
    adapter: cfg.adapter,
    // Erro do provider em JSON mínimo (sem HTML, sem stack, sem parâmetros da requisição).
    renderError: async (ctx: any, out: { error?: string; error_description?: string }) => {
      ctx.type = 'application/json'
      ctx.body = { error: out.error, error_description: out.error_description }
    },
    jwks: cfg.jwks,
    cookies: { keys: cfg.cookieKeys },
    clients: [{
      client_id: cfg.cliente.clientId, token_endpoint_auth_method: 'none', application_type: 'native',
      redirect_uris: [cfg.cliente.redirectUri], response_types: ['code'], grant_types: ['authorization_code'],
      // SEM `scope` na metadata: v9 valida client.scope contra os escopos globais do AS (openid etc.), e os nossos são
      // escopos de RECURSO. A allowlist exata fica em getResourceServerInfo + checagem de escopo no router de interação.
    }],
    pkce: { required: () => true }, // S256 é o único método suportado pela biblioteca (plain não existe no v9)
    issueRefreshToken: async () => false,
    findAccount: async (_ctx: unknown, sub: string) => ({ accountId: sub, claims: async () => ({ sub }) }),
    loadExistingGrant: async (ctx: any) => {
      const grantId = ctx.oidc.result?.consent?.grantId // só o consentimento da interação em curso
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined
    },
    extraTokenClaims: async (_ctx: unknown, token: any) => (token?.grantId ? { grant_id: token.grantId } : undefined),
    interactions: { policy, url: (_ctx: unknown, interaction: { uid: string }) => `/interaction/${interaction.uid}` },
    ttl: { AccessToken: ttlAccessToken,AuthorizationCode: 60, Grant: 86_400, Session: 3_600, Interaction: 600 },
    features: {
      ...featuresExtras,
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => recurso,
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx: unknown, indicador: string) => {
          if (indicador !== recurso) throw new mod.errors.InvalidTarget()
          return { scope: escopos, audience: recurso, accessTokenFormat: 'jwt', accessTokenTTL: ttlAccessToken, jwt: { sign: { alg: 'RS256' } } }
        },
      },
    },
  })
  if (cfg.diagnostico) {
    const emitir = (etapa: string, err: any) => {
      try { cfg.diagnostico!({ etapa, error: String(err?.error ?? 'server_error'), error_description: err?.error_description ? String(err.error_description) : undefined }) } catch { /* diagnóstico nunca afeta o fluxo */ }
    }
    for (const evento of ['authorization.error', 'grant.error', 'server_error']) {
      provider.on(evento, (ctx: any, err: any) => emitir(`${evento}:${ctx?.oidc?.route ?? 'sem_rota'}`, err))
    }
  }
  return provider
}
