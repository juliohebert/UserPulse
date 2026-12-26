/**
 * MCP-REMOTO-01A — prova HTTP da montagem com chaves sintéticas, em loopback. Nenhum caminho exercitado aqui consulta
 * o banco; DATABASE_URL aponta para um endereço inalcançável para nunca usar o de um .env.
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import express from 'express'
import { SignJWT, importJWK } from 'jose'
import { montarMcpRemoto } from './mcpRemotoMontagem'

process.env.DATABASE_URL = 'postgresql://sintetico:sintetico@127.0.0.1:1/inexistente'

const HOST = 'app.example.com'
const ORIGEM = `https://${HOST}`
const REDIRECT = 'http://localhost:8765/callback'
const chavePrivada = () => generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }) as Record<string, unknown>
const JWK = { ...chavePrivada(), kid: 'k-sintetica' }
const hex = () => randomBytes(32).toString('hex')
const ENV: NodeJS.ProcessEnv = {
  MCP_REMOTE_ENABLED: 'true',
  MCP_OAUTH_ISSUER: `${ORIGEM}/oidc`,
  MCP_OAUTH_AUDIENCE: `${ORIGEM}/mcp`,
  MCP_OAUTH_CLIENT_ID: 'claude-code-piloto',
  MCP_OAUTH_REDIRECT_URI: REDIRECT,
  MCP_PILOT_TENANT_ID: '11111111-1111-4111-8111-111111111111',
  MCP_OIDC_SIGNING_JWK: JSON.stringify(JWK),
  MCP_OIDC_COOKIE_KEY: hex(), MCP_OIDC_CSRF_KEY: hex(), MCP_OIDC_MASTER_KEY: hex(), MCP_CURSOR_SECRET: hex(),
}

const servidores: Server[] = []
after(async () => { for (const s of servidores) await new Promise<void>((ok) => s.close(() => ok())) })

async function subir(env: NodeJS.ProcessEnv) {
  const app = express()
  montarMcpRemoto(app, env)
  app.use((_req, res) => { res.status(200).send('app') }) // representa as demais rotas/SPA
  const servidor = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
  servidores.push(servidor)
  const porta = (servidor.address() as AddressInfo).port
  // node:http permite definir o Host (fetch não permite).
  return (caminho: string, o: { metodo?: string; host?: string; headers?: Record<string, string>; corpo?: string } = {}) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; texto: string }>((ok, falhar) => {
      const r = request({ host: '127.0.0.1', port: porta, path: caminho, method: o.metodo ?? 'GET', headers: { host: o.host ?? HOST, ...o.headers } }, (res) => {
        let texto = ''
        res.on('data', (d) => { texto += d })
        res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, texto }))
      })
      r.on('error', falhar)
      r.end(o.corpo)
    })
}

const ROTAS = ['/mcp', '/oidc/auth', '/interaction/x', '/.well-known/oauth-protected-resource/mcp']

test('desligada: nenhuma rota MCP é interceptada', async () => {
  const pedir = await subir({ ...ENV, MCP_REMOTE_ENABLED: undefined })
  for (const rota of ROTAS) assert.equal((await pedir(rota)).texto, 'app', rota)
})

test('configuração inválida: 503 genérico só no MCP, app segue, log sem segredos', async (t) => {
  const logs: string[] = []
  t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
  const env = { ...ENV, MCP_PILOT_TENANT_ID: 'nao-e-uuid' }
  const pedir = await subir(env)
  for (const rota of ROTAS) {
    const r = await pedir(rota)
    assert.equal(r.status, 503, rota)
    assert.deepEqual(JSON.parse(r.texto), { erro: 'indisponivel' })
  }
  assert.equal((await pedir('/api/qualquer')).texto, 'app')
  assert.equal(logs.length, 1)
  for (const segredo of [String(JWK.d), env.MCP_OIDC_MASTER_KEY!, env.MCP_OIDC_COOKIE_KEY!, env.MCP_CURSOR_SECRET!]) assert.ok(!logs[0].includes(segredo))
})

describe('ligada', () => {
  let pedir: Awaited<ReturnType<typeof subir>>
  const cliente = async () => (pedir ??= await subir(ENV))
  const mcp = async (authorization?: string) => (await cliente())('/mcp', {
    metodo: 'POST', headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
    corpo: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const autorizar = async (extra: Record<string, string>) => (await cliente())(`/oidc/auth?${new URLSearchParams({
    client_id: 'claude-code-piloto', response_type: 'code', scope: 'userpulse:connection:read', state: 's', resource: `${ORIGEM}/mcp`, ...extra,
  })}`)

  test('metadata do recurso e do servidor de autorização usam a origem https configurada', async () => {
    const p = await cliente()
    const recurso = JSON.parse((await p('/.well-known/oauth-protected-resource/mcp')).texto)
    assert.equal(recurso.resource, `${ORIGEM}/mcp`)
    assert.deepEqual(recurso.authorization_servers, [`${ORIGEM}/oidc`])
    // Cabeçalhos de encaminhamento do cliente não alteram a descoberta.
    for (const rota of ['/.well-known/oauth-authorization-server/oidc', '/oidc/.well-known/openid-configuration']) {
      const r = await p(rota, { headers: { 'x-forwarded-host': 'evil.example.com', 'x-forwarded-proto': 'http' } })
      assert.equal(r.status, 200, rota)
      const as = JSON.parse(r.texto)
      assert.equal(as.issuer, `${ORIGEM}/oidc`)
      assert.equal(as.authorization_endpoint, `${ORIGEM}/oidc/auth`)
      assert.equal(as.token_endpoint, `${ORIGEM}/oidc/token`)
      assert.deepEqual(as.code_challenge_methods_supported, ['S256'])
      assert.equal(as.registration_endpoint, undefined)
      assert.equal(as.pushed_authorization_request_endpoint, undefined)
    }
  })

  test('Host diferente é recusado; rotas fora da allowlist são 404; demais rotas não são tocadas', async () => {
    const p = await cliente()
    assert.equal((await p('/oidc/.well-known/openid-configuration', { host: 'evil.example.com' })).status, 403)
    for (const rota of ['/oidc/reg', '/oidc/me', '/oidc/session/end', '/.well-known/openid-configuration']) assert.equal((await p(rota)).status, 404, rota)
    assert.equal((await p('/api/qualquer')).texto, 'app')
  })

  test('redirect diferente (inclusive só a porta) não redireciona; o exato exige PKCE', async () => {
    for (const redirect_uri of ['http://localhost:9999/callback', 'http://127.0.0.1:8765/callback', 'https://evil.example.com/cb']) {
      const r = await autorizar({ redirect_uri })
      assert.equal(r.status, 400, redirect_uri)
      assert.equal(r.headers.location, undefined)
    }
    const semPkce = await autorizar({ redirect_uri: REDIRECT })
    const destino = new URL(semPkce.headers.location!)
    assert.equal(`${destino.origin}${destino.pathname}`, REDIRECT)
    assert.equal(destino.searchParams.get('error'), 'invalid_request')
  })

  test('interação sem sessão: navegação vai ao login com retorno montado no servidor; sem text/html segue JSON', async () => {
    const p = await cliente()
    const navegador = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }
    const r = await p('/interaction/Abc_123-x?retorno=https://evil.example.com', { headers: navegador })
    assert.equal(r.status, 303)
    assert.equal(r.headers.location, '/login?retorno=%2Finteraction%2FAbc_123-x')
    for (const rota of ['/interaction/%2F%2Fevil.example.com', `/interaction/${'a'.repeat(65)}`, '/interaction/a.b']) {
      const invalida = await p(rota, { headers: navegador })
      assert.equal(invalida.status, 401, rota)
      assert.equal(invalida.headers.location, undefined, rota)
      assert.equal(invalida.headers['x-frame-options'], 'DENY')
      assert.match(String(invalida.headers['content-security-policy']), /default-src 'none'.*form-action 'self' http:\/\/localhost:8765$/)
    }
    const json = await p('/interaction/abc')
    assert.equal(json.status, 401)
    assert.deepEqual(JSON.parse(json.texto), { erro: 'Não autenticado.' })
  })

  test('sem token, token malformado, chave alheia e audience errada → 401', async () => {
    const sem = await mcp()
    assert.equal(sem.status, 401)
    assert.match(String(sem.headers['www-authenticate']), /resource_metadata="https:\/\/app\.example\.com\/\.well-known\/oauth-protected-resource\/mcp"/)
    const assinar = async (jwk: Record<string, unknown>, aud: string) => new SignJWT({ scope: 'userpulse:connection:read', client_id: 'claude-code-piloto', grant_id: 'g' })
      .setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'k-sintetica' }).setIssuer(`${ORIGEM}/oidc`).setAudience(aud).setSubject('a1')
      .setIssuedAt().setExpirationTime('5m').sign(await importJWK(jwk as never, 'RS256'))
    for (const token of ['nao.e.jwt', await assinar(chavePrivada(), `${ORIGEM}/mcp`), await assinar(JWK, `${ORIGEM}/outro`)]) {
      assert.equal((await mcp(`Bearer ${token}`)).status, 401)
    }
  })
})
