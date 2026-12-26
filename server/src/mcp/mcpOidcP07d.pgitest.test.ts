/**
 * MCP-P07d — OAuth PRÓPRIO local, ponta a ponta: P07c real (login por sessão UserPulse + consentimento + JWT RFC 9068)
 * + handler MCP HTTP em loopback com validador em modo próprio (grant_id obrigatório) + Grant vivo consultado a CADA chamada.
 * Duas instâncias Prisma/Provider (A emite e revoga; B é a "réplica" que atende o MCP). NÃO entra no `npm test`.
 * ATENÇÃO: apaga toda a tabela mcp_oidc_artefatos. Exige banco local exclusivo, já migrado, de nome exato:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/mcp_p07d_descartavel npx tsx --test src/mcp/mcpOidcP07d.pgitest.test.ts
 * Tudo sintético; sem IdP externo; sem ChatGPT/Claude (cliente real = P07e).
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { SignJWT, generateKeyPair } from 'jose'
import { criarHandlerMcpHttp } from './httpHandler'
import { criarLimitadorConcorrencia } from './limitadorConcorrencia'
import { criarRateLimiter } from './rateLimiter'
import { criarValidadorToken } from './tokenValidator'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/mcp_p07d_descartavel') throw new Error('REF009_PG_URL precisa apontar para o banco local exclusivo "mcp_p07d_descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex') // segredo sintético só deste processo
}

const ESC = ['userpulse:connection:read', 'userpulse:campaigns:read', 'userpulse:campaigns:metrics:read']
const CLIENT = 'cli-p07d'
const ADMINS = ['aP7dA1', 'aP7dA2', 'aP7dB1']
const TENANTS = ['tP7dA', 'tP7dB']
const CA1 = '00000000-0000-4000-8000-0000000007a1'
const CA2 = '00000000-0000-4000-8000-0000000007a2'
const CB1 = '00000000-0000-4000-8000-0000000007b1'
const CAMPANHAS = [CA1, CA2, CB1]

class Jar {
  m = new Map<string, string>()
  absorver(r: Response) {
    for (const c of (r.headers as any).getSetCookie?.() ?? []) {
      const [par, ...attrs] = String(c).split(';'); const i = par.indexOf('=')
      const n = par.slice(0, i).trim(); const v = par.slice(i + 1).trim()
      if (v === '' || attrs.some((a) => /^\s*max-age=0/i.test(a))) this.m.delete(n); else this.m.set(n, v)
    }
  }
  header() { return [...this.m].map(([k, v]) => `${k}=${v}`).join('; ') }
}

describe('MCP-P07d: grant vivo + revogação imediata do OAuth próprio', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let pA: any; let pB: any; let providerA: any; let providerB: any; let servidor: Server
  let ORIGEM = ''; let ISSUER = ''; let RECURSO = ''; let REDIRECT = ''
  let cookieDe: (id: string) => string
  let cfgA: any // serviço de revogação na instância A
  let chaveMestra: Buffer
  let privJwk: any
  let falhaStore = false
  /** Checagem do piloto remoto (REMOTO-01A): ausente por padrão, ligada só no teste dela. */
  let negarPiloto: ((grant: any, subject: string) => Promise<boolean>) | undefined
  const diags: unknown[] = []
  const eventosTool: Array<{ tool: string; resultado: string }> = [] // eventos reais do handler (hook onTool)
  const grants = () => pA.mcpOidcArtefato.count({ where: { model_nome: 'Grant' } })

  async function req(jar: Jar, alvo: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const r = await fetch(alvo, { redirect: 'manual', ...init, headers: { ...(init.headers ?? {}), cookie: jar.header() } })
    jar.absorver(r); return r
  }
  async function percorrer(jar: Jar, inicio: string, headers: Record<string, string> = {}) {
    let atual = inicio
    for (let i = 0; i < 12; i++) {
      const r = await req(jar, atual, { headers })
      if (r.status >= 300 && r.status < 400) {
        const loc = new URL(r.headers.get('location')!, atual).href
        if (loc.startsWith(REDIRECT)) return { redirect: new URL(loc), resposta: undefined as Response | undefined }
        atual = loc; continue
      }
      return { redirect: undefined as URL | undefined, resposta: r }
    }
    throw new Error('redirects demais')
  }
  const pkce = () => { const v = randomBytes(32).toString('base64url'); return { v, c: createHash('sha256').update(v).digest('base64url') } }
  const urlAuth = (c: string, scope = ESC.join(' ')) => `${ISSUER}/auth?${new URLSearchParams({
    client_id: CLIENT, response_type: 'code', redirect_uri: REDIRECT, scope, state: 's', code_challenge: c, code_challenge_method: 'S256', resource: RECURSO,
  })}`
  const novoJar = (id: string) => { const j = new Jar(); j.m.set('up_admin_session', cookieDe(id)); return j }
  /** Fluxo P07c completo (login pela sessão UserPulse + consentimento explícito + troca do code). Devolve o JWT. */
  async function autorizar(adminId: string, scope = ESC.join(' ')): Promise<string> {
    const jar = novoJar(adminId); const pk = pkce()
    const r = await percorrer(jar, urlAuth(pk.c, scope))
    assert.ok(r.resposta?.status === 200, `consentimento: ${r.resposta?.status} diag=${JSON.stringify(diags.slice(-3))}`)
    const det: any = await r.resposta!.json()
    const c = await req(jar, `${ORIGEM}/interaction/${det.uid}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGEM }, body: JSON.stringify({ consentimento: true, csrf: det.csrf }) })
    assert.equal(c.status, 303)
    const fim = await percorrer(jar, new URL(c.headers.get('location')!, ORIGEM).href)
    const code = fim.redirect?.searchParams.get('code'); assert.ok(code, 'esperava code')
    const t = await fetch(`${ISSUER}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT, code_verifier: pk.v, client_id: CLIENT }) })
    assert.equal(t.status, 200)
    return ((await t.json()) as any).access_token
  }
  const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
  async function rpc(token: string, body: unknown) {
    const res = await fetch(`${ORIGEM}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    const texto = await res.text()
    const bruto = res.headers.get('content-type')?.includes('text/event-stream') ? (texto.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() ?? '') : texto
    let json: any = null; try { json = JSON.parse(bruto) } catch { /* não JSON */ }
    return { status: res.status, json }
  }
  const chamar = (token: string, name: string, args: unknown = {}) => rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const falhou = (r: { json: any }) => Boolean(r.json?.error) || r.json?.result?.isError === true
  const ids = (r: { json: any }): string[] => (r.json?.result?.structuredContent?.items ?? []).map((i: any) => i.campaign_id).sort()
  /** Token assinado pela chave REAL do provider (para forjar apenas claims de grant): prova que o grant vivo é quem decide. */
  const assinar = async (extra: Record<string, unknown>, sub: string) => {
    const { importJWK } = await import('jose'); const k = await importJWK(privJwk, 'RS256'); const agora = Math.floor(Date.now() / 1000)
    return new SignJWT({ scope: ESC.join(' '), client_id: CLIENT, ...extra }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'k-p07d' })
      .setIssuer(ISSUER).setAudience(RECURSO).setSubject(sub).setIssuedAt(agora).setExpirationTime(agora + 300).setJti(randomBytes(8).toString('hex')).sign(k)
  }

  before(async () => {
    const { default: express } = await import('express')
    const { PrismaClient } = await import('@prisma/client')
    const { signSessionToken } = await import('../lib/auth')
    const { ArmazenamentoOidc, criarAdapterOidcPrisma } = await import('../services/mcpOidcPrismaAdapter')
    const { criarProviderOidcLocal } = await import('../services/mcpOidcProviderLocal')
    const { criarRouterInteracaoOidc } = await import('../routes/mcpOidcInteracao')
    const { criarRevogacaoOidcProprio, criarVinculoOidcProprio } = await import('../services/mcpOidcGrantService')
    const { criarMcpReadFacade } = await import('../services/mcpReadFacade')
    const { McpReadPrismaRepository } = await import('../services/mcpReadPrismaRepository')

    pA = new PrismaClient({ datasources: { db: { url } } }); pB = new PrismaClient({ datasources: { db: { url } } })
    await pA.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
    await pA.campanha.deleteMany({ where: { id: { in: CAMPANHAS } } })
    await pA.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await pA.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) await pA.tenant.create({ data: { id: t, nome: t, slug: t.toLowerCase(), status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
    const adm = (id: string, tenant: string) => pA.adminUser.create({ data: { id, nome: id, email: `${id}@example.invalid`, password_hash: 'SINTETICO_NAO_E_SENHA', role: 'ADMIN', tenant_id: tenant } })
    await adm('aP7dA1', 'tP7dA'); await adm('aP7dA2', 'tP7dA'); await adm('aP7dB1', 'tP7dB')
    const camp = (id: string, tenant: string) => pA.campanha.create({ data: { id, tenant_id: tenant, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
    await camp(CA1, 'tP7dA'); await camp(CA2, 'tP7dA'); await camp(CB1, 'tP7dB')
    cookieDe = (id) => signSessionToken({ sub: id, email: `${id}@example.invalid`, role: 'ADMIN' })

    const app = express()
    servidor = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
    const porta = (servidor.address() as AddressInfo).port
    ORIGEM = `http://127.0.0.1:${porta}`; ISSUER = `${ORIGEM}/oidc`; RECURSO = `${ORIGEM}/mcp`; REDIRECT = `${ORIGEM}/cb`

    const par: any = generateKeyPairSync('rsa', { modulusLength: 2048 })
    privJwk = par.privateKey.export({ format: 'jwk' }); const pub: any = par.publicKey.export({ format: 'jwk' })
    Object.assign(privJwk, { kid: 'k-p07d', use: 'sig', alg: 'RS256' }); Object.assign(pub, { kid: 'k-p07d', use: 'sig', alg: 'RS256' })
    const mestra = randomBytes(32); chaveMestra = mestra; const cookieKeys = [randomBytes(32).toString('hex')]
    const montar = (db: any) => criarProviderOidcLocal({
      issuer: ISSUER, recurso: RECURSO, cliente: { clientId: CLIENT, redirectUri: REDIRECT }, jwks: { keys: [privJwk] }, cookieKeys,
      adapter: criarAdapterOidcPrisma(new ArmazenamentoOidc(db, mestra)), diagnostico: (d) => { diags.push(d) },
    })
    providerA = await montar(pA); providerB = await montar(pB)
    app.use('/oidc', providerA.callback())
    // telaHtml só atua com Accept text/html: os demais casos seguem exercitando o contrato JSON.
    app.use(criarRouterInteracaoOidc({ provider: providerA, origemEsperada: ORIGEM, csrfKey: randomBytes(32), telaHtml: { nomeCliente: 'Claude Code', origemRetorno: ORIGEM }, diagnostico: (d) => { diags.push(d) } }))

    cfgA = { provider: providerA, issuer: ISSUER, recurso: RECURSO, clientId: CLIENT }
    // A "réplica" B atende o MCP; o wrapper só permite simular falha do store (sem tocar na lógica real).
    const providerBFalivel = { Grant: { find: async (id: string) => { if (falhaStore) throw new Error('db fora'); return providerB.Grant.find(id) }, adapter: providerB.Grant.adapter } }
    const handler = criarHandlerMcpHttp({
      facade: criarMcpReadFacade(new McpReadPrismaRepository(pB), { cursorSecret: Uint8Array.from(Buffer.alloc(32, 7)), now: () => new Date() }),
      validarToken: criarValidadorToken({ issuer: ISSUER, audience: RECURSO, chaves: pub, exigirGrantId: true }),
      vinculos: criarVinculoOidcProprio({ issuer: ISSUER }),
      revogacoes: criarRevogacaoOidcProprio({ provider: providerBFalivel as any, issuer: ISSUER, recurso: RECURSO, clientId: CLIENT },
        async (grant, subject) => (negarPiloto ? negarPiloto(grant, subject) : false)),
      recursoUrl: RECURSO, segredoPseudonimo: Uint8Array.from(Buffer.alloc(32, 9)),
      limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }),
      authorizationServers: [ISSUER], scopesSuportados: ESC, hostsPermitidos: ['127.0.0.1', 'localhost'], originsPermitidas: [],
      limitePorPrincipal: criarRateLimiter({ limite: 1000, janelaMs: 60_000 }), limitePorOrigemRede: criarRateLimiter({ limite: 100_000, janelaMs: 60_000 }),
      onTool: (e) => eventosTool.push({ tool: e.tool, resultado: e.resultado }),
    })
    app.all('/mcp', (req, res) => { void handler(req, res) }) // app.all não remove o prefixo: o handler vê "/mcp"
  })
  after(async () => {
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()))
    await pA?.$disconnect(); await pB?.$disconnect()
  })

  test('JWT real da P07c atende o MCP; cada admin só vê o próprio tenant (DB a cada chamada)', async () => {
    const a1 = await autorizar('aP7dA1'); const b1 = await autorizar('aP7dB1')
    assert.equal(typeof claims(a1).grant_id, 'string')
    const ra = await chamar(a1, 'listar_campanhas'); assert.equal(ra.status, 200); assert.ok(!falhou(ra), JSON.stringify(ra.json).slice(0, 200))
    assert.deepEqual(ids(ra), [CA1, CA2].sort())
    assert.deepEqual(ids(await chamar(b1, 'listar_campanhas')), [CB1])
  })

  test('escopos: token só com connection:read lê a conexão mas não lista campanhas; escrita nunca é concedida', async () => {
    const t = await autorizar('aP7dA1', 'userpulse:connection:read')
    assert.deepEqual(claims(t).scope.split(' '), ['userpulse:connection:read'])
    assert.ok(!falhou(await chamar(t, 'consultar_conexao'))); assert.ok(falhou(await chamar(t, 'listar_campanhas')))
    const antes = await grants(); const pk = pkce()
    const r = await percorrer(novoJar('aP7dA1'), urlAuth(pk.c, `${ESC[0]} userpulse:campaigns:write`))
    assert.equal(r.redirect?.searchParams.get('code') ?? null, null); assert.equal(await grants(), antes)
  })

  test('token sem grant_id, forjado, de outro grant ou de grant inexistente → 401 (nunca 200)', async () => {
    const real = await autorizar('aP7dA1'); const outro = await autorizar('aP7dA2')
    const { privateKey } = await generateKeyPair('RS256'); const agora = Math.floor(Date.now() / 1000)
    const deOutraChave = await new SignJWT({ scope: ESC.join(' '), client_id: CLIENT, grant_id: claims(real).grant_id }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'k-p07d' })
      .setIssuer(ISSUER).setAudience(RECURSO).setSubject('aP7dA1').setIssuedAt(agora).setExpirationTime(agora + 300).sign(privateKey)
    for (const t of [await assinar({}, 'aP7dA1'), deOutraChave, await assinar({ grant_id: claims(outro).grant_id }, 'aP7dA1'), await assinar({ grant_id: 'inexistente' }, 'aP7dA1'),
      await assinar({ grant_id: claims(real).grant_id, scope: `${ESC.join(' ')} userpulse:campaigns:write` }, 'aP7dA1')]) {
      assert.equal((await chamar(t, 'listar_campanhas')).status, 401)
    }
    assert.equal((await chamar(real, 'listar_campanhas')).status, 200)
  })

  test('revogação IMEDIATA (instância A revoga, B atende): só o grant do dono cai; outros usuários/tenants intactos; owner rebaixado ainda revoga', async () => {
    const { revogarGrantOidcProprio } = await import('../services/mcpOidcGrantService')
    const a1 = await autorizar('aP7dA1'); const a2 = await autorizar('aP7dA2'); const b1 = await autorizar('aP7dB1')
    for (const t of [a1, a2, b1]) assert.equal((await chamar(t, 'listar_campanhas')).status, 200)
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA2' }, claims(a1).grant_id), 'nao_encontrado', 'não revoga grant de outro usuário')
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dB1' }, claims(a1).grant_id), 'nao_encontrado', 'nem de outro tenant')
    assert.equal((await chamar(a1, 'listar_campanhas')).status, 200)
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA1' }, claims(a1).grant_id), 'revogado')
    assert.equal((await chamar(a1, 'listar_campanhas')).status, 401, 'token ainda não expirado, mas grant destruído: 401 já na próxima chamada')
    assert.equal((await chamar(a2, 'listar_campanhas')).status, 200); assert.equal((await chamar(b1, 'listar_campanhas')).status, 200)
    assert.equal(await pA.mcpOidcArtefato.count({ where: { model_nome: 'Grant' } }) >= 2, true)
    await pA.adminUser.update({ where: { id: 'aP7dA2' }, data: { role: 'VIEWER' } }) // rebaixado depois de consentir
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA2' }, claims(a2).grant_id), 'revogado')
    assert.equal((await chamar(a2, 'listar_campanhas')).status, 401)
    await pA.adminUser.update({ where: { id: 'aP7dA2' }, data: { role: 'ADMIN' } })
  })

  test('reautorização cria OUTRO grant: o token antigo continua 401, o novo funciona', async () => {
    const { revogarGrantOidcProprio } = await import('../services/mcpOidcGrantService')
    const velho = await autorizar('aP7dA1')
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA1' }, claims(velho).grant_id), 'revogado')
    const novo = await autorizar('aP7dA1')
    assert.notEqual(claims(novo).grant_id, claims(velho).grant_id)
    assert.equal((await chamar(velho, 'listar_campanhas')).status, 401); assert.equal((await chamar(novo, 'listar_campanhas')).status, 200)
  })

  test('REMOTO-01A: iat real do Grant; tenant, ADMIN, atividade, senha e revogação valem a CADA chamada com o mesmo token', async () => {
    const { carregadorAdminPilotoMcp, criarNegacaoPilotoMcp } = await import('../services/mcpRemotoElegibilidade')
    const { revogarGrantOidcProprio } = await import('../services/mcpOidcGrantService')
    const status = async (t: string) => (await chamar(t, 'listar_campanhas')).status
    const admin = (data: object) => pA.adminUser.update({ where: { id: 'aP7dA1' }, data })
    const tenant = (data: object) => pA.tenant.update({ where: { id: 'tP7dA' }, data })
    negarPiloto = criarNegacaoPilotoMcp({ tenantId: 'tP7dA', carregarAdmin: carregadorAdminPilotoMcp(pB) })
    try {
      const a1 = await autorizar('aP7dA1'); const b1 = await autorizar('aP7dB1')
      const iat = (await providerB.Grant.find(claims(a1).grant_id)).iat
      assert.ok(Number.isInteger(iat) && Math.abs(iat - Date.now() / 1000) < 60, `iat do Grant persistido: ${iat}`)
      assert.equal(await status(a1), 200)
      assert.equal(await status(b1), 401, 'tenant fora do piloto')

      const mudancas: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
        ['rebaixado', () => admin({ role: 'VIEWER' }), () => admin({ role: 'ADMIN' })],
        ['inativo', () => admin({ ativo: false }), () => admin({ ativo: true })],
        ['senha temporária', () => admin({ senha_temporaria: true }), () => admin({ senha_temporaria: false })],
        ['sem permissão', () => admin({ permissoes_personalizadas: true }), () => admin({ permissoes_personalizadas: false })],
        ['trial vencido', () => tenant({ trial_fim: new Date(Date.now() - 60_000) }), () => tenant({ trial_fim: new Date(Date.now() + 86_400_000) })],
      ]
      for (const [nome, aplicar, desfazer] of mudancas) {
        await aplicar()
        assert.equal(await status(a1), 401, nome)
        await desfazer()
        assert.equal(await status(a1), 200, `${nome}: desfeito (bloqueio não é revogação)`)
      }

      await admin({ senha_alterada_em: new Date() }) // troca/reset
      assert.equal(await status(a1), 401, 'token anterior à troca de senha')
      await new Promise((ok) => setTimeout(ok, 1_100)) // iat tem precisão de segundos
      const novo = await autorizar('aP7dA1')
      assert.equal(await status(novo), 200)
      assert.equal(await status(a1), 401, 'nova autorização não reativa o token antigo')

      assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA1' }, claims(novo).grant_id), 'revogado')
      assert.equal(await status(novo), 401)
    } finally {
      negarPiloto = undefined
      await admin({ role: 'ADMIN', ativo: true, senha_temporaria: false, permissoes_personalizadas: false, senha_alterada_em: null })
      await tenant({ trial_fim: new Date(Date.now() + 86_400_000) })
    }
  })

  test('REMOTO-01B: listagem por account_hash isola contas, pagina, omite expirado e a revogação pelo dono vale na chamada seguinte', async () => {
    const { ArmazenamentoOidc } = await import('../services/mcpOidcPrismaAdapter')
    const { criarServicoConexoesMcp } = await import('../services/mcpConexoesService')
    const { carregadorAdminPilotoMcp } = await import('../services/mcpRemotoElegibilidade')
    await pA.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
    const servico = criarServicoConexoesMcp({ armazenamento: new ArmazenamentoOidc(pB, chaveMestra), oidc: cfgA, tenantId: 'tP7dA', carregarAdmin: carregadorAdminPilotoMcp(pB) })
    const t1 = await autorizar('aP7dA1'); const t2 = await autorizar('aP7dA1'); const alheio = await autorizar('aP7dA2'); await autorizar('aP7dB1')
    assert.equal(await pA.mcpOidcArtefato.count({ where: { model_nome: 'Grant', account_hash: null } }), 0)
    assert.equal(await pA.mcpOidcArtefato.count({ where: { model_nome: { not: 'Grant' }, account_hash: { not: null } } }), 0)

    const p1 = await servico.listar('aP7dA1', { limite: 1 }); const p2 = await servico.listar('aP7dA1', { limite: 1, cursor: p1.proximo_cursor! })
    assert.deepEqual([...p1.itens, ...p2.itens].map((i) => i.id).sort(), [claims(t1).grant_id, claims(t2).grant_id].sort())
    assert.equal(p2.proximo_cursor, null)
    assert.deepEqual((await servico.listar('aP7dB1')).itens, [], 'fora do tenant piloto')

    assert.equal(await servico.revogar('aP7dA1', claims(alheio).grant_id), 'nao_encontrado')
    await pA.adminUser.update({ where: { id: 'aP7dA1' }, data: { role: 'VIEWER' } })
    try {
      assert.equal((await servico.listar('aP7dA1')).itens[0].estado, 'bloqueada')
      assert.equal(await servico.revogar('aP7dA1', claims(t1).grant_id), 'revogado')
    } finally { await pA.adminUser.update({ where: { id: 'aP7dA1' }, data: { role: 'ADMIN' } }) }
    assert.equal((await chamar(t1, 'listar_campanhas')).status, 401)
    assert.equal((await chamar(t2, 'listar_campanhas')).status, 200)
    assert.equal((await chamar(alheio, 'listar_campanhas')).status, 200)

    // Expira os Grants restantes (criado_em recua junto por causa do CHECK).
    await pA.$executeRaw`UPDATE "mcp_oidc_artefatos" SET "expira_em" = timezone('UTC', now()) - interval '1 minute', "criado_em" = timezone('UTC', now()) - interval '2 minutes' WHERE "model_nome" = 'Grant'`
    assert.deepEqual((await servico.listar('aP7dA1')).itens, [])
    assert.equal(await servico.revogar('aP7dA1', claims(t2).grant_id), 'nao_encontrado')
  })

  // P07e — OPCIONAL (MCP_PILOTO_CLAUDE=1; binário em MCP_PILOTO_CLAUDE_BIN, padrão `claude`): Claude Code REAL (subprocesso)
  // consumindo este MCP local com o JWT emitido pelo fluxo OAuth real P07c/d. IMPORTANTE: a autenticação OAuth (cookie
  // sintético assinado, consentimento, PKCE, troca do code) é feita pelo HARNESS; o Claude NÃO faz OAuth interativo — recebe
  // só o token temporário (300 s) por config 0600 em diretório temporário, sem configuração global. Uma única chamada Claude.
  test('P07e: Claude Code real lista só as campanhas do tenant A com token do provider; após revogar o grant o MESMO token dá 401', {
    skip: process.env.MCP_PILOTO_CLAUDE !== '1' && 'MCP_PILOTO_CLAUDE=1 não definido',
  }, async () => {
    assert.ok(ORIGEM.startsWith('http://127.0.0.1:'), 'somente loopback')
    const { revogarGrantOidcProprio } = await import('../services/mcpOidcGrantService')
    const token = await autorizar('aP7dA1', 'userpulse:connection:read userpulse:campaigns:read')
    const bin = process.env.MCP_PILOTO_CLAUDE_BIN || 'claude'
    const dir = await mkdtemp(join(tmpdir(), 'up-claude-'))
    const cfg = join(dir, 'mcp.json')
    let stderrComTexto = false; let falhaSpawn = false; let saidaNaoJson = false; let saida = '' // diagnóstico só por flags: nunca texto do CLI
    try {
      await writeFile(cfg, JSON.stringify({ mcpServers: { userpulse_piloto: { type: 'http', url: RECURSO, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 })
      await chmod(cfg, 0o600)
      const antes = eventosTool.length
      const prompt = 'Chame a ferramenta mcp__userpulse_piloto__listar_campanhas uma única vez e responda somente com os campaign_id retornados, um por linha.'
      const args = ['--print', prompt, '--no-session-persistence', '--restricted', '--strict-mcp-config', '--mcp-config', cfg, '--tools', '',
        '--allowedTools', 'mcp__userpulse_piloto__listar_campanhas', '--output-format', 'json']
      const codigo = await new Promise<number | null>((ok) => {
        const p = spawn(bin, args, { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 })
        p.stdout.on('data', (d) => { saida += d.toString() })
        p.stderr.on('data', () => { stderrComTexto = true })
        p.on('error', () => { falhaSpawn = true; ok(null) })
        p.on('close', (c) => ok(c))
      })
      const novos = eventosTool.slice(antes)
      let texto = ''
      try { texto = String(JSON.parse(saida)?.result ?? '') } catch { saidaNaoJson = true }
      const ok = codigo === 0 && novos.some((e) => e.tool === 'listar_campanhas' && e.resultado === 'ok')
        && texto.includes(CA1) && texto.includes(CA2) && !texto.includes(CB1)
      if (!ok) assert.fail(`Claude CLI: exit=${codigo}, eventos onTool=${JSON.stringify(novos)}, ids tenantA=${texto.includes(CA1) && texto.includes(CA2)}, vazou tenantB=${texto.includes(CB1)}, falhaSpawn=${falhaSpawn}, stderrComTexto=${stderrComTexto}, saidaNaoJson=${saidaNaoJson}`)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    // revoga o grant do dono e prova, por HTTP direto (sem nova chamada Claude), que o MESMO token não vale mais
    assert.equal(await revogarGrantOidcProprio(cfgA, { adminId: 'aP7dA1' }, claims(token).grant_id), 'revogado')
    assert.equal((await chamar(token, 'listar_campanhas')).status, 401)
  })

  test('REMOTO-01C: tela + formulário emitem code; negar, origem/CSRF/valor inválidos, repetição, troca de sessão e senha temporária não criam grant', async () => {
    const HTML = { accept: 'text/html' }
    const abrir = async (adminId = 'aP7dA1') => {
      const jar = novoJar(adminId); const pk = pkce()
      const r = await percorrer(jar, urlAuth(pk.c), HTML)
      assert.equal(r.resposta?.status, 200)
      assert.match(r.resposta!.headers.get('content-type')!, /text\/html/)
      const html = await r.resposta!.text()
      return { jar, pk, html, csrf: /name="csrf" value="([a-f0-9]{64})"/.exec(html)![1], acao: `${ORIGEM}${/action="([^"]+)"/.exec(html)![1]}` }
    }
    const enviar = (t: { jar: Jar; acao: string }, campos: Record<string, string>, origem: string | null = ORIGEM) => req(t.jar, t.acao, {
      method: 'POST', body: new URLSearchParams(campos).toString(),
      headers: { ...HTML, 'content-type': 'application/x-www-form-urlencoded', ...(origem ? { origin: origem } : {}) },
    })
    const seguir = async (t: { jar: Jar }, r: Response) => {
      assert.equal(r.status, 303)
      return (await percorrer(t.jar, new URL(r.headers.get('location')!, ORIGEM).href, HTML)).redirect!
    }

    const antes = await grants()
    const tela = await abrir()
    assert.match(tela.html, /pode conter dados pessoais/)
    assert.equal((await enviar(tela, { csrf: tela.csrf, consentimento: 'sim' }, 'https://evil.example.com')).status, 403)
    assert.equal((await enviar(tela, { csrf: tela.csrf, consentimento: 'sim' }, null)).status, 403)
    assert.equal((await enviar(tela, { csrf: '0'.repeat(64), consentimento: 'sim' })).status, 403)
    assert.equal((await enviar(tela, { csrf: tela.csrf, consentimento: 'true' })).status, 400)
    const negado = await enviar(tela, { csrf: tela.csrf, consentimento: 'nao' })
    assert.equal((await enviar(tela, { csrf: tela.csrf, consentimento: 'sim' })).status, 409)
    assert.equal((await seguir(tela, negado)).searchParams.get('error'), 'access_denied')
    assert.equal(await grants(), antes)

    const trocada = await abrir()
    trocada.jar.m.set('up_admin_session', cookieDe('aP7dA2'))
    const recusa = await enviar(trocada, { csrf: trocada.csrf, consentimento: 'sim' })
    assert.equal(recusa.status, 403); assert.match(await recusa.text(), /A sessão mudou/)

    await pA.adminUser.update({ where: { id: 'aP7dA1' }, data: { senha_temporaria: true } })
    try {
      const r = await percorrer(novoJar('aP7dA1'), urlAuth(pkce().c), HTML)
      assert.equal(r.resposta?.status, 403); assert.equal(r.redirect, undefined)
    } finally { await pA.adminUser.update({ where: { id: 'aP7dA1' }, data: { senha_temporaria: false } }) }
    assert.equal(await grants(), antes)

    // Escopo ou redirect extras no formulário são ignorados: vale o pedido original e o callback registrado.
    const ok = await abrir()
    const destino = await seguir(ok, await enviar(ok, { csrf: ok.csrf, consentimento: 'sim', scope: 'userpulse:campaigns:write', redirect_uri: 'https://evil.example.com/cb' }))
    assert.ok(destino.href.startsWith(REDIRECT))
    const t = await fetch(`${ISSUER}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: destino.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: ok.pk.v, client_id: CLIENT }) })
    assert.equal(t.status, 200)
    assert.deepEqual(claims(((await t.json()) as any).access_token).scope.split(' ').sort(), [...ESC].sort())
  })

  test('falha do store de grant → 503 (fail-closed, sem dados); volta ao normal quando o store volta', async () => {
    const t = await autorizar('aP7dA1')
    falhaStore = true
    try { const r = await chamar(t, 'listar_campanhas'); assert.equal(r.status, 503); assert.ok(!JSON.stringify(r.json).includes(CA1)) } finally { falhaStore = false }
    assert.equal((await chamar(t, 'listar_campanhas')).status, 200)
  })
})
