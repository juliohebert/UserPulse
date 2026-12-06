import { createHmac } from 'node:crypto'

/**
 * Configuração do MCP remoto. Falha fechada: sem MCP_REMOTE_ENABLED=true o
 * recurso fica desligado; habilitado com configuração incompleta/insegura
 * lança erro (nunca cai para um modo sem autenticação).
 *
 * Nesta fase o handler NÃO é montado em index.ts e só aceita bind em loopback.
 */
export interface ConfigMcpRemoto {
  habilitado: true
  issuer: string
  audience: string // identificador do recurso MCP (RFC 8707), ex.: https://mcp.exemplo/mcp
  jwksUri: string
  authorizationServers: string[]
  cursorSecret: Uint8Array
  /** Derivado (HMAC) de MCP_CURSOR_SECRET com rótulo próprio: separação de domínio, sem nova variável. */
  segredoPseudonimo: Uint8Array
  hostsPermitidos: string[]
  originsPermitidas: string[]
  scopesSuportados: string[]
}

export type ResultadoConfigMcp = { habilitado: false } | ConfigMcpRemoto

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function urlOuErro(valor: string | undefined, nome: string, permitirHttpLoopback: boolean): URL {
  if (!valor) throw new Error(`${nome} é obrigatório quando MCP_REMOTE_ENABLED=true.`)
  let url: URL
  try { url = new URL(valor) } catch { throw new Error(`${nome} não é uma URL válida.`) }
  const httpsOk = url.protocol === 'https:'
  const loopbackOk = permitirHttpLoopback && url.protocol === 'http:' && LOOPBACK.has(url.hostname)
  if (!httpsOk && !loopbackOk) throw new Error(`${nome} deve usar https (http só em loopback para testes locais).`)
  if (url.hash) throw new Error(`${nome} não pode conter fragmento.`)
  return url
}

export function carregarConfigMcpRemoto(env: NodeJS.ProcessEnv = process.env): ResultadoConfigMcp {
  if (env.MCP_REMOTE_ENABLED !== 'true') return { habilitado: false }
  const permitirHttpLoopback = env.NODE_ENV !== 'production'
  const issuer = urlOuErro(env.MCP_OAUTH_ISSUER, 'MCP_OAUTH_ISSUER', permitirHttpLoopback)
  const audience = urlOuErro(env.MCP_OAUTH_AUDIENCE, 'MCP_OAUTH_AUDIENCE', permitirHttpLoopback)
  const jwks = urlOuErro(env.MCP_OAUTH_JWKS_URI, 'MCP_OAUTH_JWKS_URI', permitirHttpLoopback)
  const cursorHex = env.MCP_CURSOR_SECRET ?? ''
  if (!/^[0-9a-fA-F]{64,}$/.test(cursorHex)) {
    throw new Error('MCP_CURSOR_SECRET deve ter pelo menos 32 bytes em hexadecimal (64 caracteres).')
  }
  const lista = (v: string | undefined, padrao: string[]) =>
    v ? v.split(',').map((s) => s.trim()).filter(Boolean) : padrao
  const hostsPermitidos = lista(env.MCP_ALLOWED_HOSTS, ['localhost', '127.0.0.1', '[::1]'])
  if (hostsPermitidos.includes('*')) throw new Error('MCP_ALLOWED_HOSTS não aceita curinga.')
  const originsPermitidas = lista(env.MCP_ALLOWED_ORIGINS, [])
  if (originsPermitidas.includes('*')) throw new Error('MCP_ALLOWED_ORIGINS não aceita curinga.')
  return {
    habilitado: true,
    issuer: issuer.toString(),
    audience: audience.toString(),
    jwksUri: jwks.toString(),
    authorizationServers: [issuer.toString()],
    cursorSecret: Uint8Array.from(Buffer.from(cursorHex, 'hex')),
    segredoPseudonimo: Uint8Array.from(createHmac('sha256', Buffer.from(cursorHex, 'hex')).update('userpulse-mcp-log-pseudonym-v1').digest()),
    hostsPermitidos,
    originsPermitidas,
    scopesSuportados: ['userpulse:connection:read', 'userpulse:campaigns:read', 'userpulse:campaigns:metrics:read'],
  }
}
