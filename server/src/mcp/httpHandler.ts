import { createHmac, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createMcpHandler, type AuthInfo } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { contextoMcpDeClaimsOAuthValidadas, McpReadError, type ContextoMcpValidado } from '../services/mcpReadFacade'
import { criarServidorMcp, type McpReadFacade, type EventoToolLog } from './tools'
import { ChavesIndisponiveisError, TokenInvalidoError, type ValidadorToken } from './tokenValidator'
import type { LimitadorConcorrencia } from './limitadorConcorrencia'
import type { RevogacaoStore, VinculoIdentidadeStore } from './identidade'
import type { RateLimiter } from './rateLimiter'
import { CAMINHO_MCP, caminhosMetadata, documentoMetadata, urlMetadata, validarRecursoMcp } from './metadataRecurso'
import { exigirInteiroPositivo } from './validacaoLimites'

export interface EventoRequisicaoLog {
  correlationId: string
  status: number
  categoria: 'ok' | 'nao_autenticado' | 'escopo_insuficiente' | 'host_invalido' | 'origem_invalida'
    | 'metodo_invalido' | 'limite_excedido' | 'vinculo_ausente' | 'revogado' | 'identidade_indisponivel' | 'erro_interno'
    | 'erro_requisicao'
  /** Pseudônimo estável; nunca token, e-mail ou ID real. */
  principal?: string
}

export interface OpcoesHandlerMcp {
  facade: McpReadFacade
  validarToken: ValidadorToken
  vinculos: VinculoIdentidadeStore
  revogacoes: RevogacaoStore
  /** URL pública de /mcp (identificador do recurso); usada no metadata e no desafio WWW-Authenticate. */
  recursoUrl: string
  authorizationServers: string[]
  scopesSuportados: string[]
  hostsPermitidos: string[]
  originsPermitidas: string[]
  limitePorPrincipal: RateLimiter
  limitePorOrigemRede: RateLimiter
  /** Limite de execuções simultâneas por principal/global (contenção de consultas lentas). OBRIGATÓRIO: não existe modo ilimitado. */
  limitadorConcorrencia: LimitadorConcorrencia
  timeoutToolMs?: number
  /** Segredo (≥32 bytes) para pseudonimizar principal em logs/limites. Obrigatório: sem ele o handler não é criado. */
  segredoPseudonimo: Uint8Array
  /** Escopo mínimo para qualquer chamada. */
  escopoMinimo?: string
  onRequisicao?: (e: EventoRequisicaoLog) => void
  onTool?: (e: EventoToolLog & { correlationId: string }) => void
  /** Erro interno inesperado: só categoria e nome da classe do erro. */
  onErroInterno?: (e: {
    correlationId: string
    etapa: 'validacao_token' | 'chaves' | 'revogacao' | 'vinculo' | 'transporte'
    /** Só o NOME da classe do erro; nunca mensagem, token, subject ou dados pessoais. */
    tipo: string
    causa?: 'timeout' | 'rede' | 'resposta_invalida'
  }) => void
  maxBodyBytes?: number
}


// Contexto validado viaja por referência (Symbol não sobrevive a clone):
// chave = o próprio objeto AuthInfo entregue ao SDK.
const contextoPorAuth = new WeakMap<object, { contexto: ContextoMcpValidado; correlationId: string; principal: string }>()

/**
 * Pseudônimo (NÃO anonimização) para correlação em logs e chave de limites:
 * HMAC-SHA256 com segredo do servidor, truncado. Sem o segredo não é possível
 * testar candidatos; ainda é dado pessoal pseudonimizado — reter o mínimo.
 */
function pseudonimo(segredo: Uint8Array, issuer: string, sub: string): string {
  return `p_${createHmac('sha256', segredo).update(`${issuer}\n${sub}`).digest('hex').slice(0, 24)}`
}

function hostnameDe(valor: string | undefined): string | null {
  if (!valor) return null
  try { return new URL(`http://${valor}`).hostname.replace(/^\[(.*)\]$/, '[$1]') } catch { return null }
}

export function criarHandlerMcpHttp(opcoes: OpcoesHandlerMcp) {
  // Falha fechada: sem stores reais de vínculo/revogação, validador e fachada, o handler não existe.
  if (!opcoes?.facade || typeof opcoes.validarToken !== 'function'
    || typeof opcoes.vinculos?.resolver !== 'function' || typeof opcoes.revogacoes?.estaRevogado !== 'function'
    || typeof opcoes.limitadorConcorrencia?.tentar !== 'function') {
    throw new Error('Handler MCP exige fachada, validador de token, stores de vínculo e revogação e limitador de concorrência.')
  }
  if (!(opcoes.segredoPseudonimo instanceof Uint8Array) || opcoes.segredoPseudonimo.byteLength < 32) {
    throw new Error('segredoPseudonimo deve ter pelo menos 32 bytes.')
  }
  validarRecursoMcp(opcoes.recursoUrl, 'recursoUrl') // coerência recurso × caminho atendido (falha na criação)
  if (opcoes.timeoutToolMs !== undefined) exigirInteiroPositivo(opcoes.timeoutToolMs, 'timeoutToolMs')
  if (opcoes.maxBodyBytes !== undefined) exigirInteiroPositivo(opcoes.maxBodyBytes, 'maxBodyBytes')
  const metadataUrl = urlMetadata(opcoes.recursoUrl)
  const caminhosDeMetadata = new Set(caminhosMetadata(opcoes.recursoUrl))
  const escopoMinimo = opcoes.escopoMinimo ?? 'userpulse:connection:read'
  const hosts = new Set(opcoes.hostsPermitidos.map((h) => h.toLowerCase()))
  const origins = new Set(opcoes.originsPermitidas.map((o) => o.toLowerCase()))

  const mcp = createMcpHandler((ctx) => {
    const reg = ctx.authInfo ? contextoPorAuth.get(ctx.authInfo) : undefined
    if (!reg) throw new McpReadError('UNAUTHENTICATED', 'Requisição MCP sem identidade validada.')
    return criarServidorMcp(opcoes.facade, reg.contexto, (e) => opcoes.onTool?.({ ...e, correlationId: reg.correlationId }),
      { timeoutMs: opcoes.timeoutToolMs, limitador: opcoes.limitadorConcorrencia, chaveConcorrencia: reg.principal })
  }, { legacy: 'stateless', responseMode: 'json', maxRequestBodySize: opcoes.maxBodyBytes ?? 64 * 1024, onerror: () => undefined })
  const node = toNodeHandler(mcp, { maxRequestBodySize: opcoes.maxBodyBytes ?? 64 * 1024 })

  function responder(res: ServerResponse, status: number, corpo: unknown, cabecalhos: Record<string, string> = {}) {
    const json = JSON.stringify(corpo)
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...cabecalhos })
    res.end(json)
  }

  function desafio(erro?: 'invalid_token' | 'insufficient_scope', escopo?: string): string {
    const partes = [`resource_metadata="${metadataUrl}"`]
    if (erro) partes.push(`error="${erro}"`)
    if (escopo) partes.push(`scope="${escopo}"`)
    return `Bearer ${partes.join(', ')}`
  }

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const correlationId = randomUUID()
    const log = (status: number, categoria: EventoRequisicaoLog['categoria'], principal?: string) =>
      opcoes.onRequisicao?.({ correlationId, status, categoria, ...(principal ? { principal } : {}) })
    const falha = (status: number, categoria: EventoRequisicaoLog['categoria'], codigo: string, extra: Record<string, string> = {}, principal?: string) => {
      log(status, categoria, principal)
      responder(res, status, { error: codigo }, { 'x-correlation-id': correlationId, ...extra })
    }

    // 1) Host e Origin (DNS rebinding) — antes de qualquer outra coisa.
    const hostname = hostnameDe(req.headers.host)
    if (!hostname || !hosts.has(hostname.toLowerCase())) return falha(403, 'host_invalido', 'forbidden')
    const origem = req.headers.origin
    if (typeof origem === 'string') {
      let ok = false
      try { ok = origins.has(new URL(origem).origin.toLowerCase()) } catch { ok = false }
      if (!ok) return falha(403, 'origem_invalida', 'forbidden')
    }

    const caminho = (req.url ?? '').split('?')[0]
    if (caminhosDeMetadata.has(caminho) && req.method === 'GET') {
      log(200, 'ok')
      return responder(res, 200, documentoMetadata(opcoes))
    }
    if (caminho !== CAMINHO_MCP) return falha(404, 'metodo_invalido', 'not_found')
    if (req.method !== 'POST') return falha(405, 'metodo_invalido', 'method_not_allowed', { allow: 'POST' })

    // 2) Limite pré-autenticação por origem de rede.
    const retryRede = opcoes.limitePorOrigemRede.consumir(req.socket.remoteAddress ?? 'desconhecido')
    if (retryRede !== null) return falha(429, 'limite_excedido', 'rate_limited', { 'retry-after': String(retryRede) })

    // 3) Token: somente Authorization: Bearer. Nunca cookie, query ou corpo.
    const auth = req.headers.authorization
    const m = typeof auth === 'string' ? /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(auth) : null
    if (!m) return falha(401, 'nao_autenticado', 'unauthorized', { 'www-authenticate': desafio() })
    let token
    try { token = await opcoes.validarToken(m[1]) } catch (error) {
      if (error instanceof ChavesIndisponiveisError) {
        opcoes.onErroInterno?.({ correlationId, etapa: 'chaves', tipo: error.name, causa: error.causa })
        return falha(503, 'identidade_indisponivel', 'service_unavailable', { 'retry-after': '5' })
      }
      // Falha esperada de autenticação = 401. Qualquer outra coisa é defeito interno: 500 genérico,
      // registrado só pelo NOME da classe (nunca a mensagem, que pode conter dados sensíveis).
      if (!(error instanceof TokenInvalidoError)) {
        opcoes.onErroInterno?.({ correlationId, etapa: 'validacao_token', tipo: error instanceof Error ? error.name : 'desconhecido' })
        return falha(500, 'erro_interno', 'internal_error')
      }
      return falha(401, 'nao_autenticado', 'unauthorized', { 'www-authenticate': desafio('invalid_token') })
    }
    const principal = pseudonimo(opcoes.segredoPseudonimo, token.issuer, token.subject)

    // 4) Escopo mínimo (a autorização fina por tool fica na fachada).
    if (!token.scopes.includes(escopoMinimo)) {
      return falha(403, 'escopo_insuficiente', 'insufficient_scope', { 'www-authenticate': desafio('insufficient_scope', escopoMinimo) }, principal)
    }

    // 4b) Limite por principal ANTES de consultar stores (revogação/vínculo/DB).
    const retry = opcoes.limitePorPrincipal.consumir(principal)
    if (retry !== null) return falha(429, 'limite_excedido', 'rate_limited', { 'retry-after': String(retry) }, principal)

    // 5) Revogação e vínculo de identidade (identidade externa → AdminUser).
    let adminUserId: string | null
    try {
      // Modo próprio (opt-in do validador): repassa grantId/escopos para checar o Grant vivo; legado = argumentos idênticos aos de antes.
      const consulta = token.grantId !== undefined
        ? { issuer: token.issuer, subject: token.subject, jti: token.jti, clientId: token.clientId, grantId: token.grantId, scopes: [...token.scopes] }
        : { issuer: token.issuer, subject: token.subject, jti: token.jti, clientId: token.clientId }
      if (await opcoes.revogacoes.estaRevogado(consulta)) {
        return falha(401, 'revogado', 'unauthorized', { 'www-authenticate': desafio('invalid_token') }, principal)
      }
    } catch (error) { // store de revogação indisponível: falha fechada, causa registrada só pelo nome da classe
      opcoes.onErroInterno?.({ correlationId, etapa: 'revogacao', tipo: error instanceof Error ? error.name : 'desconhecido' })
      return falha(503, 'identidade_indisponivel', 'service_unavailable', {}, principal)
    }
    try {
      adminUserId = await opcoes.vinculos.resolver(token.issuer, token.subject)
    } catch (error) {
      opcoes.onErroInterno?.({ correlationId, etapa: 'vinculo', tipo: error instanceof Error ? error.name : 'desconhecido' })
      return falha(503, 'identidade_indisponivel', 'service_unavailable', {}, principal)
    }
    if (!adminUserId) return falha(403, 'vinculo_ausente', 'forbidden', {}, principal)

    // 6) Transporte MCP. O resultado é registrado UMA vez, depois, com o status efetivo.
    try {
      const contexto = contextoMcpDeClaimsOAuthValidadas({ sub: adminUserId, scopes: token.scopes })
      const authInfo: AuthInfo = {
        token: 'redacted', // o bearer nunca é repassado adiante
        clientId: token.clientId,
        scopes: [...contexto.scopes],
        expiresAt: token.expiraEm,
        resource: new URL(opcoes.recursoUrl),
      }
      contextoPorAuth.set(authInfo, { contexto, correlationId, principal })
      res.setHeader('x-correlation-id', correlationId)
      res.setHeader('cache-control', 'no-store')
      ;(req as IncomingMessage & { auth?: AuthInfo }).auth = authInfo
      await node(req as never, res as never)
      log(res.statusCode, res.statusCode < 400 ? 'ok' : 'erro_requisicao', principal)
    } catch (error) {
      opcoes.onErroInterno?.({ correlationId, etapa: 'transporte', tipo: error instanceof Error ? error.name : 'desconhecido' })
      if (!res.headersSent) falha(500, 'erro_interno', 'internal_error', {}, principal)
      else { log(res.statusCode, 'erro_interno', principal); res.end() }
    }
  }
}
