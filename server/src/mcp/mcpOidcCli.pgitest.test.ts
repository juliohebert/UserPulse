/**
 * MCP-REMOTO-01D — QA OPT-IN com o Claude Code REAL fazendo o OAuth (`claude mcp login --no-browser`). NÃO entra no
 * `npm test`, não chama modelo e não entrega token algum ao cliente. APAGA mcp_oidc_artefatos: só banco local
 * exclusivo, já migrado. Exige Linux com `script` (util-linux), que dá ao CLI o terminal pedido na etapa de colar.
 *   MCP_QA_CLI=1 REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/mcp_p07d_descartavel npx tsx --test src/mcp/mcpOidcCli.pgitest.test.ts
 *
 * Prova o CLIENTE em HTTP loopback. NÃO prova TLS, proxy nem a composição remota (mcpRemotoMontagem): o provider é o
 * local, com o redirect do CLI imposto AQUI do mesmo modo que o modo remoto (URI exata).
 * O CLI, HOME e configuração são temporários; nenhuma credencial do usuário é lida. Nenhuma mensagem deste arquivo
 * inclui URL de autorização, state, code, token ou saída do CLI: só booleanos, nomes de escopo/método e status.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import type { Server } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { criarHandlerMcpHttp } from './httpHandler'
import { criarLimitadorConcorrencia } from './limitadorConcorrencia'
import { caminhosMetadata } from './metadataRecurso'
import { criarRateLimiter } from './rateLimiter'
import { criarValidadorToken } from './tokenValidator'

const url = process.env.REF009_PG_URL
const ligado = process.env.MCP_QA_CLI === '1' && Boolean(url)
if (ligado) {
  const u = new URL(url!)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/mcp_p07d_descartavel') throw new Error('REF009_PG_URL precisa apontar para o banco local exclusivo "mcp_p07d_descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex') // segredo sintético só deste processo
}

const ESC = ['userpulse:connection:read', 'userpulse:campaigns:read', 'userpulse:campaigns:metrics:read']
const TOOLS = ['consultar_conexao', 'consultar_indicadores_campanha', 'listar_campanhas']
const CLIENT = 'cli-qa-01d'
const NOME = 'userpulse-qa'
const ADMINS = ['aQaA1', 'aQaB1']
const TENANTS = ['tQaA', 'tQaB']
const CA1 = '00000000-0000-4000-8000-0000000009a1'
const CB1 = '00000000-0000-4000-8000-0000000009b1'

const portaLivre = () => new Promise<number>((ok, falhar) => {
  const s = createServer()
  s.on('error', falhar)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)) })
})
const esperar = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))
async function ate(condicao: () => boolean, ms: number): Promise<boolean> {
  for (const fim = Date.now() + ms; Date.now() < fim; await esperar(200)) if (condicao()) return true
  return condicao()
}
const aspas = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

describe('MCP-REMOTO-01D: Claude Code real autentica por OAuth PKCE', { skip: !ligado && 'MCP_QA_CLI=1 e REF009_PG_URL não definidos' }, () => {
  let db: any; let servidor: Server; let dir = ''
  let ORIGEM = ''; let ISSUER = ''; let RECURSO = ''; let REDIRECT = ''; let porta = 0
  let cookie = ''; let servicoConexoes: any
  const vivos = new Set<ChildProcess>()
  // Observação passiva no servidor. O token fica só em memória, nunca é impresso.
  const mcp: Array<{ metodos: string[]; bearer: string; status: number }> = []
  const trocas: Array<{ grantType: string; comVerifier: boolean; comSegredo: boolean; status: number }> = []

  /** Copia o corpo conforme o dono da requisição o lê, sem consumir o stream. */
  function observarCorpo(req: any, res: any, fim: (texto: string) => void) {
    const partes: Buffer[] = []
    const emit = req.emit.bind(req)
    req.emit = (evento: string, ...args: any[]) => { if (evento === 'data') partes.push(Buffer.from(args[0])); return emit(evento, ...args) }
    res.on('finish', () => fim(Buffer.concat(partes).toString('utf8')))
  }

  const ambiente = (): NodeJS.ProcessEnv => ({
    PATH: process.env.PATH ?? '', HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: join(dir, 'claude'),
    XDG_CONFIG_HOME: join(dir, 'xdg'), XDG_CACHE_HOME: join(dir, 'cache'), XDG_DATA_HOME: join(dir, 'data'),
    TERM: 'xterm', LANG: 'C.UTF-8', SHELL: '/bin/sh', NO_PROXY: '127.0.0.1,localhost',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
  })

  /** Processo próprio (grupo próprio); `tty` usa `script` para o CLI enxergar um terminal. */
  function iniciar(args: string[], tty = false) {
    const bin = process.env.MCP_PILOTO_CLAUDE_BIN || 'claude'
    const [cmd, argv] = tty
      ? ['script', ['-qfec', `stty cols 2000 2>/dev/null; exec ${[bin, ...args].map(aspas).join(' ')}`, '/dev/null']]
      : [bin, args]
    const p = spawn(cmd as string, argv as string[], { cwd: dir, env: ambiente(), detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const estado = { saida: '', codigo: undefined as number | null | undefined }
    vivos.add(p)
    p.stdout!.on('data', (d) => { estado.saida += d.toString() })
    p.stderr!.on('data', (d) => { estado.saida += d.toString() })
    p.stdin!.on('error', () => undefined)
    p.on('error', () => { estado.codigo = null; vivos.delete(p) })
    p.on('close', (c) => { estado.codigo = c; vivos.delete(p) })
    return { p, estado }
  }
  function matar(p: ChildProcess) { try { if (p.pid) process.kill(-p.pid, 'SIGKILL') } catch { /* já encerrado */ } }
  async function rodar(args: string[], ms = 60_000) {
    const { p, estado } = iniciar(args)
    p.stdin!.end()
    if (!(await ate(() => estado.codigo !== undefined, ms))) matar(p)
    return estado
  }

  before(async () => {
    const { default: express } = await import('express')
    const { PrismaClient } = await import('@prisma/client')
    const { signSessionToken } = await import('../lib/auth')
    const { ArmazenamentoOidc, criarAdapterOidcPrisma } = await import('../services/mcpOidcPrismaAdapter')
    const { criarProviderOidcLocal } = await import('../services/mcpOidcProviderLocal')
    const { criarRouterInteracaoOidc } = await import('../routes/mcpOidcInteracao')
    const { criarRevogacaoOidcProprio, criarVinculoOidcProprio } = await import('../services/mcpOidcGrantService')
    const { carregadorAdminPilotoMcp, criarNegacaoPilotoMcp } = await import('../services/mcpRemotoElegibilidade')
    const { criarServicoConexoesMcp } = await import('../services/mcpConexoesService')
    const { criarMcpReadFacade } = await import('../services/mcpReadFacade')
    const { McpReadPrismaRepository } = await import('../services/mcpReadPrismaRepository')

    db = new PrismaClient({ datasources: { db: { url } } })
    await db.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
    await db.campanha.deleteMany({ where: { id: { in: [CA1, CB1] } } })
    await db.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await db.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) await db.tenant.create({ data: { id: t, nome: t, slug: t.toLowerCase(), status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
    for (const [i, id] of ADMINS.entries()) await db.adminUser.create({ data: { id, nome: id, email: `${id}@example.invalid`, password_hash: 'SINTETICO_NAO_E_SENHA', role: 'ADMIN', tenant_id: TENANTS[i] } })
    for (const [i, id] of [CA1, CB1].entries()) await db.campanha.create({ data: { id, tenant_id: TENANTS[i], slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
    cookie = `up_admin_session=${signSessionToken({ sub: 'aQaA1', email: 'aQaA1@example.invalid', role: 'ADMIN' })}`

    const app = express()
    servidor = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
    ORIGEM = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`; ISSUER = `${ORIGEM}/oidc`; RECURSO = `${ORIGEM}/mcp`
    porta = await portaLivre()
    REDIRECT = `http://localhost:${porta}/callback`

    const par: any = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const priv: any = { ...par.privateKey.export({ format: 'jwk' }), kid: 'k-qa', use: 'sig', alg: 'RS256' }
    const pub: any = { ...par.publicKey.export({ format: 'jwk' }), kid: 'k-qa', use: 'sig', alg: 'RS256' }
    const mestra = randomBytes(32)
    const armazenamento = new ArmazenamentoOidc(db, mestra)
    const provider = await criarProviderOidcLocal({
      issuer: ISSUER, recurso: RECURSO, cliente: { clientId: CLIENT, redirectUri: `${ORIGEM}/nao-usado` },
      jwks: { keys: [priv] }, cookieKeys: [randomBytes(32).toString('hex')], adapter: criarAdapterOidcPrisma(armazenamento),
    })
    // Só neste harness: o factory local exige redirect na origem do issuer; o CLI escuta em outra porta. URI exata.
    provider.Client.prototype.redirectUriAllowed = (uri: string) => uri === REDIRECT

    const oidc = { provider, issuer: ISSUER, recurso: RECURSO, clientId: CLIENT }
    const carregarAdmin = carregadorAdminPilotoMcp(db)
    servicoConexoes = criarServicoConexoesMcp({ armazenamento, oidc, tenantId: 'tQaA', carregarAdmin })
    const handler = criarHandlerMcpHttp({
      facade: criarMcpReadFacade(new McpReadPrismaRepository(db), { cursorSecret: Uint8Array.from(randomBytes(32)), incluirNomeCampanha: true }),
      validarToken: criarValidadorToken({ issuer: ISSUER, audience: RECURSO, chaves: pub, exigirGrantId: true }),
      vinculos: criarVinculoOidcProprio({ issuer: ISSUER }),
      revogacoes: criarRevogacaoOidcProprio(oidc, criarNegacaoPilotoMcp({ tenantId: 'tQaA', carregarAdmin })),
      recursoUrl: RECURSO, authorizationServers: [ISSUER], scopesSuportados: ESC,
      segredoPseudonimo: Uint8Array.from(randomBytes(32)), hostsPermitidos: ['127.0.0.1', 'localhost'], originsPermitidas: [],
      limitadorConcorrencia: criarLimitadorConcorrencia({ global: 16, porChave: 8 }),
      limitePorPrincipal: criarRateLimiter({ limite: 1000, janelaMs: 60_000 }), limitePorOrigemRede: criarRateLimiter({ limite: 10_000, janelaMs: 60_000 }),
    })

    const oauth = provider.callback()
    app.use((req: any, res: any, next: any) => {
      if (req.path === '/mcp') {
        const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
        observarCorpo(req, res, (texto) => {
          let metodos: string[] = []
          try { metodos = [JSON.parse(texto)].flat().map((m: any) => String(m?.method ?? '')) } catch { /* sem corpo */ }
          mcp.push({ metodos, bearer, status: res.statusCode })
        })
      }
      if (req.path === '/oidc/token') {
        observarCorpo(req, res, (texto) => {
          const f = new URLSearchParams(texto)
          trocas.push({ grantType: String(f.get('grant_type')), comVerifier: Boolean(f.get('code_verifier')), comSegredo: f.has('client_secret') || Boolean(req.headers.authorization), status: res.statusCode })
        })
      }
      if (req.path === '/mcp' || caminhosMetadata(RECURSO).includes(req.path)) { void handler(req, res).catch(next); return }
      // Mesmo efeito da montagem remota para a descoberta do AS com issuer em /oidc (RFC 8414).
      if (req.path === '/.well-known/oauth-authorization-server/oidc' || req.path === '/.well-known/openid-configuration/oidc') {
        req.url = '/.well-known/openid-configuration'; req.originalUrl = `/oidc${req.url}`
        void oauth(req, res); return
      }
      next()
    })
    app.use('/oidc', oauth)
    app.use(criarRouterInteracaoOidc({
      provider, origemEsperada: ORIGEM, csrfKey: randomBytes(32), elegivel: (a) => a.tenant_id === 'tQaA',
      telaHtml: { nomeCliente: 'Claude Code', origemRetorno: new URL(REDIRECT).origin },
    }))
    dir = await mkdtemp(join(tmpdir(), 'up-qa-cli-'))
  })

  after(async () => {
    for (const p of vivos) matar(p)
    if (dir) await rm(dir, { recursive: true, force: true })
    servidor?.closeAllConnections()
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()))
    if (db) {
      await db.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
      await db.campanha.deleteMany({ where: { id: { in: [CA1, CB1] } } })
      await db.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
      await db.tenant.deleteMany({ where: { id: { in: TENANTS } } })
      await db.$disconnect()
    }
  })

  /** Navegador sintético: sessão UserPulse do harness + tela de consentimento real (formulário com CSRF). */
  async function consentir(autorizacao: string): Promise<string> {
    const jar = new Map<string, string>([cookie.split('=') as [string, string]])
    const pedir = async (alvo: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
      const r = await fetch(alvo, { redirect: 'manual', ...init, headers: { accept: 'text/html', ...init.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
      for (const c of ((r.headers as any).getSetCookie() as string[])) {
        const par = c.split(';')[0]; const i = par.indexOf('=')
        if (par.slice(i + 1)) jar.set(par.slice(0, i), par.slice(i + 1)); else jar.delete(par.slice(0, i))
      }
      return r
    }
    const seguir = async (inicio: string) => {
      let atual = inicio
      for (let i = 0; i < 12; i++) {
        const r = await pedir(atual)
        if (r.status < 300 || r.status >= 400) return { resposta: r, callback: undefined }
        atual = new URL(r.headers.get('location')!, atual).href
        if (atual.startsWith(`${REDIRECT}?`)) return { resposta: undefined, callback: atual }
      }
      throw new Error('redirects demais')
    }
    const tela = await seguir(autorizacao)
    assert.ok(tela.resposta?.status === 200, `tela de consentimento: status ${tela.resposta?.status}; erro no callback=${tela.callback ? new URL(tela.callback).searchParams.get('error') : 'nenhum'}`)
    const html = await tela.resposta.text()
    const csrf = /name="csrf" value="([a-f0-9]{64})"/.exec(html)?.[1]
    const acao = /action="([^"]+)"/.exec(html)?.[1]
    assert.ok(csrf && acao, 'formulário de consentimento com CSRF')
    const r = await pedir(`${ORIGEM}${acao}`, {
      method: 'POST', body: new URLSearchParams({ csrf, consentimento: 'sim' }).toString(),
      headers: { origin: ORIGEM, 'content-type': 'application/x-www-form-urlencoded' },
    })
    assert.equal(r.status, 303)
    const fim = await seguir(new URL(r.headers.get('location')!, ORIGEM).href)
    assert.ok(fim.callback && new URL(fim.callback).searchParams.has('code'), 'callback com code')
    return fim.callback
  }

  /** Chamada do HARNESS com o token que o próprio CLI obteve e enviou (nunca o caminho inverso). */
  async function rpc(token: string, method: string, params: unknown = {}) {
    const r = await fetch(RECURSO, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const texto = await r.text()
    const bruto = r.headers.get('content-type')?.includes('text/event-stream') ? (texto.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() ?? '') : texto
    let json: any = null; try { json = JSON.parse(bruto) } catch { /* não JSON */ }
    return { status: r.status, json }
  }

  test('add + login --no-browser + consentimento + callback; somente leitura; revogação', { timeout: 420_000 }, async (t) => {
    const versao = await rodar(['--version'])
    assert.equal(versao.codigo, 0, 'CLI não encontrado (defina MCP_PILOTO_CLAUDE_BIN)')
    t.diagnostic(`claude ${/\d+\.\d+\.\d+/.exec(versao.saida)?.[0] ?? 'versão desconhecida'}`)

    const add = await rodar(['mcp', 'add', '--transport', 'http', '--client-id', CLIENT, '--callback-port', String(porta), NOME, RECURSO])
    assert.equal(add.codigo, 0, '`claude mcp add` falhou')

    const login = iniciar(['mcp', 'login', NOME, '--no-browser'], true)
    const escapado = ISSUER.replace(/\./g, '\\.')
    const acharUrl = () => [...login.estado.saida.matchAll(new RegExp(`${escapado}/auth\\?[^\\s\\x1b\\x07"'<>]+`, 'g'))]
      .map((m) => m[0]).sort((a, b) => b.length - a.length)[0]
    await ate(() => Boolean(acharUrl()) || login.estado.codigo !== undefined, 90_000)
    await esperar(1_000) // termina de receber a linha
    const autorizacao = acharUrl()
    assert.ok(autorizacao, `login não imprimiu a URL de autorização (encerrou=${login.estado.codigo !== undefined}, chamadas ao /mcp=${mcp.length})`)

    const q = new URL(autorizacao).searchParams
    const pedido = {
      pkceS256: q.get('code_challenge_method') === 'S256' && Boolean(q.get('code_challenge')),
      clientId: q.get('client_id') === CLIENT,
      redirectExato: q.get('redirect_uri') === REDIRECT,
      redirect127: q.get('redirect_uri') === `http://127.0.0.1:${porta}/callback`,
      state: Boolean(q.get('state')),
      resource: q.get('resource') === RECURSO ? 'exato' : q.has('resource') ? 'diferente' : 'ausente',
    }
    t.diagnostic(`pedido do CLI: ${JSON.stringify(pedido)} escopos=${q.get('scope') ?? '(nenhum)'} prompt=${q.get('prompt') ?? '(nenhum)'}`)
    assert.ok(pedido.pkceS256 && pedido.clientId && pedido.redirectExato && pedido.state, JSON.stringify(pedido))

    const callback = await consentir(autorizacao)
    // Fluxo --no-browser: colar a URL final no prompt. Se o CLI não sair, entrega ao listener local, se houver.
    login.p.stdin!.write(`${callback}\r`)
    let via = 'colado no terminal'
    if (!(await ate(() => login.estado.codigo !== undefined, 20_000))) {
      via = 'listener local'
      await fetch(callback).catch(() => undefined)
      await ate(() => login.estado.codigo !== undefined, 30_000)
    }
    const codigo = login.estado.codigo
    if (codigo === undefined) matar(login.p)
    t.diagnostic(`callback entregue por: ${via}; exit=${codigo}`)
    assert.equal(codigo, 0, '`claude mcp login` não concluiu')
    assert.ok(trocas.some((x) => x.grantType === 'authorization_code' && x.comVerifier && !x.comSegredo && x.status === 200), `troca do code feita pelo CLI: ${JSON.stringify(trocas)}`)

    // Handshake autenticado do cliente real, sem modelo.
    const antes = mcp.length
    const get = await rodar(['mcp', 'get', NOME])
    assert.equal(get.codigo, 0, '`claude mcp get` falhou')
    const doCliente = mcp.slice(antes).filter((x) => x.bearer && x.status === 200)
    const metodos = [...new Set(doCliente.flatMap((x) => x.metodos))]
    t.diagnostic(`métodos autenticados do CLI: ${metodos.join(', ')}`)
    // Protocolo novo negocia por server/discover; o anterior, por initialize. Em ambos, o cliente precisa listar tools.
    assert.ok(metodos.includes('server/discover') || metodos.includes('initialize'), 'CLI não negociou o protocolo autenticado')
    assert.ok(metodos.includes('tools/list'), 'CLI não fez tools/list autenticado')

    // Alcance do token que o CLI obteve: 3 tools somente leitura, identidade e isolamento de tenant.
    const token = doCliente[0].bearer
    // O CLI pede offline_access: isso não pode virar escopo concedido nem refresh token.
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    assert.deepEqual(String(claims.scope).split(' ').sort(), [...ESC].sort())
    assert.equal(await db.mcpOidcArtefato.count({ where: { model_nome: 'RefreshToken' } }), 0)
    const lista = await rpc(token, 'tools/list')
    const tools: any[] = lista.json?.result?.tools ?? []
    assert.deepEqual(tools.map((x) => x.name).sort(), TOOLS)
    assert.ok(tools.every((x) => x.annotations?.readOnlyHint === true), 'todas readOnlyHint')
    const conexao = await rpc(token, 'tools/call', { name: 'consultar_conexao', arguments: {} })
    assert.ok(conexao.status === 200 && conexao.json?.result && conexao.json.result.isError !== true, 'consultar_conexao')
    const campanhas = await rpc(token, 'tools/call', { name: 'listar_campanhas', arguments: {} })
    assert.deepEqual((campanhas.json?.result?.structuredContent?.items ?? []).map((i: any) => i.campaign_id), [CA1])

    // Revogação pelo dono (serviço da 01B): o mesmo token deixa de valer e o CLI deixa de conectar.
    const { itens } = await servicoConexoes.listar('aQaA1')
    assert.equal(itens.length, 1)
    assert.equal(await servicoConexoes.revogar('aQaA1', itens[0].id), 'revogado')
    assert.equal((await rpc(token, 'tools/list')).status, 401)
    const depois = mcp.length
    await rodar(['mcp', 'get', NOME])
    assert.ok(!mcp.slice(depois).some((x) => x.status === 200 && x.bearer === token), 'token revogado não foi aceito')
    assert.ok(mcp.slice(depois).some((x) => x.status === 401), 'CLI recebeu 401 após a revogação')
    await rodar(['mcp', 'logout', NOME])
  })
})
