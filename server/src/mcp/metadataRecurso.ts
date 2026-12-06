/**
 * OAuth 2.0 Protected Resource Metadata (RFC 9728) para o recurso MCP.
 * Para um recurso `https://host/mcp`, a URL canônica é
 * `https://host/.well-known/oauth-protected-resource/mcp`; o caminho sem sufixo
 * também é servido por compatibilidade com clientes que o consultam na raiz.
 */
const BASE = '/.well-known/oauth-protected-resource'

/** Único caminho atendido pelo handler MCP. */
export const CAMINHO_MCP = '/mcp'

/**
 * O recurso (audience) precisa apontar para o caminho que o handler realmente atende,
 * sem query nem fragmento; senão a descoberta OAuth anunciaria um recurso inexistente.
 */
export function validarRecursoMcp(recursoUrl: string, nome = 'recurso MCP'): void {
  let url: URL
  try { url = new URL(recursoUrl) } catch { throw new Error(`${nome} não é uma URL válida.`) }
  if (url.pathname !== CAMINHO_MCP || url.search || url.hash || recursoUrl.endsWith('?')) {
    throw new Error(`${nome} deve apontar para o caminho ${CAMINHO_MCP} (sem query nem fragmento), o único atendido pelo handler.`)
  }
}

function caminhoDoRecurso(recursoUrl: string): string {
  const p = new URL(recursoUrl).pathname.replace(/\/+$/, '')
  return p === '' ? '' : p
}

/** Caminhos servidos (sem query), do canônico para o de raiz. */
export function caminhosMetadata(recursoUrl: string): string[] {
  const sufixo = caminhoDoRecurso(recursoUrl)
  return sufixo ? [`${BASE}${sufixo}`, BASE] : [BASE]
}

/** URL anunciada no desafio WWW-Authenticate (a canônica). */
export function urlMetadata(recursoUrl: string): string {
  return new URL(caminhosMetadata(recursoUrl)[0], recursoUrl).toString()
}

export function documentoMetadata(o: { recursoUrl: string; authorizationServers: string[]; scopesSuportados: string[] }) {
  return {
    resource: o.recursoUrl,
    authorization_servers: o.authorizationServers,
    scopes_supported: o.scopesSuportados,
    bearer_methods_supported: ['header'],
  }
}
