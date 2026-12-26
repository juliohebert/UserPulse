/**
 * MCP-REMOTO-01A — ÚNICO ponto de composição do MCP remoto. Desligado por padrão: sem MCP_REMOTE_ENABLED=true nada é
 * registrado nem carregado. Deve ser chamado ANTES dos parsers de corpo e do catch-all da SPA.
 *
 * Proxy: `trust proxy` global não muda. Nas rotas MCP o Host precisa ser o do issuer e os cabeçalhos de
 * encaminhamento do cliente são descartados; o esquema https vem da configuração, nunca da requisição. Como não há
 * IP de cliente confiável, o limite pré-autenticação é UM SÓ para todos (restritivo).
 */
import { createHmac } from 'node:crypto'
import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import type { ServicoConexoesMcp } from './services/mcpConexoesService'
import { carregarConfigMcpProprio, type ConfigMcpProprio } from './services/mcpRemotoConfig'

const ROTAS_OAUTH = /^\/oidc\/(auth(\/[A-Za-z0-9_-]+)?|token|jwks|\.well-known\/openid-configuration)$/
const METADATA_AS = new Set([
  '/.well-known/oauth-authorization-server/oidc',
  '/.well-known/openid-configuration/oidc',
  '/oidc/.well-known/openid-configuration',
])
const PREFIXOS = /^\/(mcp|oidc|interaction)(\/|$)|^\/\.well-known\/(oauth-|openid-configuration)/

export function ehRotaMcpRemoto(caminho: string): boolean {
  return PREFIXOS.test(caminho)
}

async function criarRouterMcpRemoto(cfg: ConfigMcpProprio) {
  // Carregados só com a flag ligada: desligado, o boot não depende destes módulos.
  const [
    { createLocalJWKSet }, { default: prisma }, adapter, providerMod, grantService, piloto, interacao, fachada, repositorio,
    handlerMod, validador, rate, concorrencia, metadata, conexoesMod,
  ] = await Promise.all([
    import('jose'),
    import('./lib/prisma'),
    import('./services/mcpOidcPrismaAdapter'),
    import('./services/mcpOidcProviderLocal'),
    import('./services/mcpOidcGrantService'),
    import('./services/mcpRemotoElegibilidade'),
    import('./routes/mcpOidcInteracao'),
    import('./services/mcpReadFacade'),
    import('./services/mcpReadPrismaRepository'),
    import('./mcp/httpHandler'),
    import('./mcp/tokenValidator'),
    import('./mcp/rateLimiter'),
    import('./mcp/limitadorConcorrencia'),
    import('./mcp/metadataRecurso'),
    import('./services/mcpConexoesService'),
  ])

  const armazenamento = new adapter.ArmazenamentoOidc(prisma, cfg.chaveMestra)
  const provider = await providerMod.criarProviderOidcRemoto({
    issuer: cfg.issuer,
    recurso: cfg.recurso,
    cliente: { clientId: cfg.clientId, redirectUri: cfg.redirectUri },
    jwks: { keys: [cfg.jwkPrivada] },
    cookieKeys: [cfg.cookieKey],
    adapter: adapter.criarAdapterOidcPrisma(armazenamento),
  })
  // Seguro só porque os cabeçalhos x-forwarded-* são sobrescritos abaixo antes de chegar ao provider.
  provider.proxy = true

  const oidc = { provider, issuer: cfg.issuer, recurso: cfg.recurso, clientId: cfg.clientId }
  const handler = handlerMod.criarHandlerMcpHttp({
    // Único opt-in de nome de campanha (piloto remoto, aprovado pelo PO). Local/delegado seguem sem nome.
    facade: fachada.criarMcpReadFacade(new repositorio.McpReadPrismaRepository(), { cursorSecret: cfg.cursorSecret, incluirNomeCampanha: true }),
    validarToken: validador.criarValidadorToken({
      issuer: cfg.issuer,
      audience: cfg.recurso,
      chaves: createLocalJWKSet({ keys: [cfg.jwkPublica as never] }), // sem self-fetch
      exigirGrantId: true,
    }),
    vinculos: grantService.criarVinculoOidcProprio(oidc),
    revogacoes: grantService.criarRevogacaoOidcProprio(oidc, piloto.criarNegacaoPilotoMcp({
      tenantId: cfg.tenantId,
      carregarAdmin: piloto.carregadorAdminPilotoMcp(prisma),
    })),
    recursoUrl: cfg.recurso,
    authorizationServers: [cfg.issuer],
    scopesSuportados: [...providerMod.ESCOPOS_MCP_LEITURA],
    hostsPermitidos: [new URL(cfg.origem).hostname],
    originsPermitidas: [],
    limitePorPrincipal: rate.criarRateLimiter({ limite: 60, janelaMs: 60_000 }),
    limitePorOrigemRede: (() => {
      const global = rate.criarRateLimiter({ limite: 300, janelaMs: 60_000 })
      return { consumir: () => global.consumir('global') }
    })(),
    limitadorConcorrencia: concorrencia.criarLimitadorConcorrencia({ global: 5, porChave: 2 }),
    // Separação de domínio: mesmo rótulo de derivação de mcp/config.ts, sem nova variável.
    segredoPseudonimo: Uint8Array.from(createHmac('sha256', cfg.cursorSecret).update('userpulse-mcp-log-pseudonym-v1').digest()),
    onRequisicao: (e) => { if (e.status >= 400) console.warn('[mcp]', e.status, e.categoria, e.correlationId) },
    onErroInterno: (e) => console.error('[mcp]', e.etapa, e.tipo, e.correlationId),
  })

  const limiteOauth = rate.criarRateLimiter({ limite: 120, janelaMs: 60_000 })
  const oauth = provider.callback()
  const router = express.Router({ caseSensitive: true, strict: true })
  const metadataRecurso = new Set(metadata.caminhosMetadata(cfg.recurso))

  router.use((req, res, next) => {
    if (req.path === metadata.CAMINHO_MCP || metadataRecurso.has(req.path)) { void handler(req, res).catch(next); return }
    const retry = limiteOauth.consumir('global')
    if (retry !== null) { res.setHeader('retry-after', String(retry)); res.status(429).json({ erro: 'limite_excedido' }); return }
    if (METADATA_AS.has(req.path) || ROTAS_OAUTH.test(req.path)) {
      // Mesmo efeito de montar o provider em /oidc: req.url relativo, originalUrl completo.
      const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
      const relativo = METADATA_AS.has(req.path) ? '/.well-known/openid-configuration' : req.path.slice('/oidc'.length)
      req.url = `${relativo}${query}`
      req.originalUrl = `/oidc${relativo}${query}`
      void oauth(req, res)
      return
    }
    next()
  })
  router.use(interacao.criarRouterInteracaoOidc({
    provider,
    origemEsperada: cfg.origem,
    permitirOrigemHttps: true,
    csrfKey: cfg.csrfKey,
    elegivel: (admin) => admin.tenant_id === cfg.tenantId,
    telaHtml: { nomeCliente: conexoesMod.NOME_CLIENTE_MCP, origemRetorno: new URL(cfg.redirectUri).origin },
  }))
  router.use((_req, res) => { res.status(404).json({ erro: 'nao_encontrado' }) })
  const conexoes = conexoesMod.criarServicoConexoesMcp({
    armazenamento, oidc, tenantId: cfg.tenantId, carregarAdmin: piloto.carregadorAdminPilotoMcp(prisma),
    // Só valores públicos do cliente nativo; nunca chaves ou segredos.
    instrucoes: { url: cfg.recurso, client_id: cfg.clientId, porta: Number(new URL(cfg.redirectUri).port), redirect_uri: cfg.redirectUri },
  })
  return { router, conexoes }
}

/** Guarda de Host + descarte de cabeçalhos de encaminhamento; o esquema vem só da configuração. */
export function fixarOrigemConfigurada(req: Pick<Request, 'headers'>, host: string): boolean {
  if (req.headers.host?.toLowerCase() !== host) return false
  for (const h of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-port']) delete req.headers[h]
  req.headers['x-forwarded-proto'] = 'https'
  return true
}

/** Devolve o serviço de conexões do painel; `null` com o MCP desligado ou mal configurado. */
export function montarMcpRemoto(app: Express, env: NodeJS.ProcessEnv = process.env): Promise<ServicoConexoesMcp | null> | null {
  if (env.MCP_REMOTE_ENABLED !== 'true') return null
  let cfg: ReturnType<typeof carregarConfigMcpProprio>
  try {
    cfg = carregarConfigMcpProprio(env)
  } catch (erro) {
    // Falha fechada SÓ do MCP: o app principal sobe. As mensagens do loader citam nomes de variáveis, nunca valores.
    console.error('[mcp] configuração inválida; MCP remoto indisponível:', erro instanceof Error ? erro.message : 'desconhecido')
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (!ehRotaMcpRemoto(req.path)) return next()
      res.setHeader('cache-control', 'no-store')
      res.status(503).json({ erro: 'indisponivel' })
    })
    return null
  }
  if (!cfg.habilitado) return null
  const montagem = criarRouterMcpRemoto(cfg).catch((erro: unknown) => {
    console.error('[mcp] montagem falhou:', erro instanceof Error ? erro.name : 'desconhecido')
    return null
  })
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!ehRotaMcpRemoto(req.path)) return next()
    if (!fixarOrigemConfigurada(req, cfg.host)) { res.status(403).json({ erro: 'host_invalido' }); return }
    res.setHeader('cache-control', 'no-store')
    void montagem.then((m) => {
      if (!m) { res.status(503).json({ erro: 'indisponivel' }); return }
      m.router(req, res, next)
    }).catch(next)
  })
  return montagem.then((m) => m?.conexoes ?? null)
}
