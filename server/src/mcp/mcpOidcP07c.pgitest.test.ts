/**
 * MCP-P07c — fluxo OAuth do próprio UserPulse, LOCAL: oidc-provider real + adapter P07b + login por sessão UserPulse
 * (requireAdminAuth real, cookie assinado pelo helper existente) + consentimento explícito. Harness HTTP em 127.0.0.1,
 * porta efêmera, fechado ao final. NÃO monta nada em index/app e NÃO entra no `npm test`.
 * ATENÇÃO: apaga TODA a tabela mcp_oidc_artefatos. Exige banco local exclusivo, descartável, já migrado, de nome exato:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/mcp_p07c_descartavel npx tsx --test src/mcp/mcpOidcP07c.pgitest.test.ts
 * Fica em src/mcp/ (usa o validador de token do módulo). Tudo sintético; sem IdP externo; P07d (grant vivo no handler) NÃO está aqui.
 */
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { criarValidadorToken } from './tokenValidator'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/mcp_p07c_descartavel') throw new Error('REF009_PG_URL precisa apontar para o banco local exclusivo "mcp_p07c_descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex') // segredo sintético só deste processo de teste
}

const ESC = ['userpulse:connection:read', 'userpulse:campaigns:read', 'userpulse:campaigns:metrics:read']
const CLIENT = 'cli-p07c'
const ADMINS = ['aP7a1', 'aP7a2', 'aP7b1', 'aP7ed', 'aP7tmp', 'aP7ina', 'aP7cus']
const TENANTS = ['tP7a', 'tP7b']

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

describe('MCP-P07c: login por sessão UserPulse + consentimento → code PKCE → JWT RFC 9068', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let provider: any; let servidor: Server
  let ORIGEM = ''; let ISSUER = ''; let RECURSO = ''; let REDIRECT = ''
  let validar: ReturnType<typeof criarValidadorToken>
  let cookieDe: (id: string, role?: string, email?: string) => string
  /** Diagnóstico sanitizado: só etapa/error/error_description (sem token, cookie ou parâmetros). */
  const diags: Array<{ etapa: string; error: string; error_description?: string }> = []

  const grants = () => prisma.mcpOidcArtefato.count({ where: { model_nome: 'Grant' } })
  async function req(jar: Jar, alvo: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const r = await fetch(alvo, { redirect: 'manual', ...init, headers: { ...(init.headers ?? {}), cookie: jar.header() } })
    jar.absorver(r)
    return r
  }
  async function percorrer(jar: Jar, inicio: string) {
    let atual = inicio
    for (let i = 0; i < 12; i++) {
      const r = await req(jar, atual)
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
  function urlAuth(o: { c?: string | null; method?: string; scope?: string; resource?: string | null; redirect?: string; prompt?: string } = {}) {
    const p = new URLSearchParams({ client_id: CLIENT, response_type: 'code', redirect_uri: o.redirect ?? REDIRECT, scope: o.scope ?? ESC.join(' '), state: 'st-p07c' })
    if (o.c !== null) p.set('code_challenge', o.c ?? 'x'.repeat(43))
    if (o.c !== null) p.set('code_challenge_method', o.method ?? 'S256')
    if (o.resource !== null) p.set('resource', o.resource ?? RECURSO)
    if (o.prompt) p.set('prompt', o.prompt)
    return `${ISSUER}/auth?${p}`
  }
  const novoJar = (adminId?: string, role = 'ADMIN') => { const j = new Jar(); if (adminId) j.m.set('up_admin_session', cookieDe(adminId, role)); return j }
  /** Chega até a tela de consentimento (JSON) usando a sessão do jar. */
  async function ateConsentimento(jar: Jar, pk: { c: string }, scope?: string) {
    const r = await percorrer(jar, urlAuth({ c: pk.c, scope }))
    const corpoErro = r.resposta && r.resposta.status !== 200 ? await r.resposta.clone().text().then((t) => t.slice(0, 300)).catch(() => '') : ''
    assert.ok(r.resposta && r.resposta.status === 200, `esperava consentimento, veio ${r.resposta?.status ?? 'redirect'} corpo=${corpoErro} diagnostico=${JSON.stringify(diags.slice(-5))}`)
    return (await r.resposta!.json()) as { uid: string; csrf: string; escopos_solicitados: string[] }
  }
  async function confirmar(jar: Jar, det: { uid: string; csrf: string }, corpo: Record<string, unknown>, headers: Record<string, string> = { origin: ORIGEM }) {
    const r = await req(jar, `${ORIGEM}/interaction/${det.uid}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(corpo) })
    if (r.status === 303) return percorrer(jar, new URL(r.headers.get('location')!, ORIGEM).href)
    return { redirect: undefined as URL | undefined, resposta: r }
  }
  const trocar = (code: string, verifier: string, extra: Record<string, string> = {}) => fetch(`${ISSUER}/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: CLIENT, ...extra }),
  })
  async function obterCode(jar: Jar) {
    const pk = pkce(); const det = await ateConsentimento(jar, pk)
    const r = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    assert.ok(r.redirect?.searchParams.get('code'), 'esperava code')
    return { code: r.redirect!.searchParams.get('code')!, pk, redirect: r.redirect! }
  }

  before(async () => {
    const { default: express } = await import('express')
    const { signSessionToken } = await import('../lib/auth')
    prisma = (await import('../lib/prisma')).default
    const { ArmazenamentoOidc, criarAdapterOidcPrisma } = await import('../services/mcpOidcPrismaAdapter')
    const { criarProviderOidcLocal } = await import('../services/mcpOidcProviderLocal')
    const { criarRouterInteracaoOidc } = await import('../routes/mcpOidcInteracao')

    await prisma.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
    await prisma.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) await prisma.tenant.create({ data: { id: t, nome: t, slug: t.toLowerCase(), status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
    const adm = (id: string, role: string, tenant: string, extra: Record<string, unknown> = {}) =>
      prisma.adminUser.create({ data: { id, nome: id, email: `${id}@example.invalid`, password_hash: 'SINTETICO_NAO_E_SENHA', role, tenant_id: tenant, ...extra } })
    await adm('aP7a1', 'ADMIN', 'tP7a'); await adm('aP7a2', 'ADMIN', 'tP7a'); await adm('aP7b1', 'ADMIN', 'tP7b')
    await adm('aP7ed', 'EDITOR', 'tP7a'); await adm('aP7tmp', 'ADMIN', 'tP7a', { senha_temporaria: true }); await adm('aP7ina', 'ADMIN', 'tP7a', { ativo: false })
    // ADMIN com permissões personalizadas e SEM acesso ao módulo Campanhas
    await adm('aP7cus', 'ADMIN', 'tP7a', { permissoes_personalizadas: true })
    await prisma.adminUserPermissao.create({ data: { admin_user_id: 'aP7cus', modulo: 'CAMPANHAS', nivel: 'NENHUM' } })
    cookieDe = (id, role = 'ADMIN', email = `${id}@example.invalid`) => signSessionToken({ sub: id, email, role })

    const app = express()
    servidor = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
    const porta = (servidor.address() as AddressInfo).port
    ORIGEM = `http://127.0.0.1:${porta}`; ISSUER = `${ORIGEM}/oidc`; RECURSO = `${ORIGEM}/mcp`; REDIRECT = `${ORIGEM}/cb`

    const par: any = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const priv: any = par.privateKey.export({ format: 'jwk' }); const pub: any = par.publicKey.export({ format: 'jwk' })
    Object.assign(priv, { kid: 'k-p07c', use: 'sig', alg: 'RS256' }); Object.assign(pub, { kid: 'k-p07c', use: 'sig', alg: 'RS256' })
    validar = criarValidadorToken({ issuer: ISSUER, audience: RECURSO, chaves: pub })

    provider = await criarProviderOidcLocal({
      issuer: ISSUER, recurso: RECURSO, cliente: { clientId: CLIENT, redirectUri: REDIRECT }, jwks: { keys: [priv] },
      cookieKeys: [randomBytes(32).toString('hex')], adapter: criarAdapterOidcPrisma(new ArmazenamentoOidc(prisma, randomBytes(32))),
      diagnostico: (d) => { diags.push(d) },
    })
    app.use('/oidc', provider.callback())
    app.use(criarRouterInteracaoOidc({ provider, origemEsperada: ORIGEM, csrfKey: randomBytes(32), diagnostico: (d) => { diags.push(d) } }))
  })
  after(async () => {
    await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()))
    await prisma?.$disconnect()
  })

  test('fluxo feliz: login pela sessão UserPulse + consentimento → code PKCE → JWT at+jwt validado pelo validador existente', async () => {
    const jar = novoJar('aP7a1')
    const { code, pk } = await obterCode(jar)
    const r = await trocar(code, pk.v); const corpo: any = await r.json()
    assert.equal(r.status, 200); assert.equal(corpo.token_type, 'Bearer'); assert.ok(!('refresh_token' in corpo), 'sem refresh token')
    const [h, p] = corpo.access_token.split('.').slice(0, 2).map((s: string) => JSON.parse(Buffer.from(s, 'base64url').toString()))
    assert.equal(h.typ, 'at+jwt')
    const tv = await validar(corpo.access_token)
    assert.equal(tv.subject, 'aP7a1'); assert.equal(tv.clientId, CLIENT); assert.ok(tv.jti); assert.ok(tv.expiraEm > tv.emitidoEm)
    assert.deepEqual([...tv.scopes].sort(), [...ESC].sort())
    assert.ok([].concat(p.aud).includes(RECURSO)); assert.equal(typeof p.grant_id, 'string')
    const g = await provider.Grant.find(p.grant_id)
    assert.equal(g.accountId, 'aP7a1'); assert.equal(g.clientId, CLIENT)
    // replay do mesmo code é negado
    const rep = await trocar(code, pk.v); assert.equal(rep.status, 400)
  })

  test('verificador errado → invalid_grant; client_credentials não existe', async () => {
    const { code } = await obterCode(novoJar('aP7a1'))
    const r = await trocar(code, pkce().v)
    assert.equal(r.status, 400); assert.equal(((await r.json()) as any).error, 'invalid_grant')
    const cc = await fetch(`${ISSUER}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT }) })
    assert.ok(cc.status >= 400)
  })

  test('sem sessão UserPulse, EDITOR, senha temporária e usuário inativo: nenhum consentimento nem grant', async () => {
    const antes = await grants()
    for (const [jar, esperado] of [[novoJar(), 401], [novoJar('aP7ed', 'EDITOR'), 403], [novoJar('aP7tmp'), 403], [novoJar('aP7ina'), 401], [novoJar('aP7cus'), 403]] as const) {
      const r = await percorrer(jar, urlAuth({ c: pkce().c }))
      assert.equal(r.resposta?.status, esperado); assert.equal(r.redirect, undefined)
    }
    assert.equal(await grants(), antes)
  })

  test('outro tenant/admin: token com o próprio sub; troca de usuário na mesma sessão OAuth NÃO reaproveita o login anterior', async () => {
    const b = await obterCode(novoJar('aP7b1'))
    assert.equal((await validar(((await (await trocar(b.code, b.pk.v)).json()) as any).access_token)).subject, 'aP7b1')
    const jar = novoJar('aP7a1'); await obterCode(jar) // jar passa a ter sessão OAuth do admin A
    jar.m.set('up_admin_session', cookieDe('aP7a2')) // outro admin (mesmo tenant) no mesmo navegador
    const antes = await grants()
    const r = await percorrer(jar, urlAuth({ c: pkce().c }))
    assert.equal(r.redirect?.searchParams.get('error'), 'access_denied', `diag=${JSON.stringify(diags.slice(-3))}`)
    assert.equal(r.redirect?.searchParams.get('code') ?? null, null); assert.equal(await grants(), antes)
    // nova sessão OIDC (outro "navegador") autentica o admin novo com o sub dele
    const o = await obterCode(novoJar('aP7a2'))
    assert.equal((await validar(((await (await trocar(o.code, o.pk.v)).json()) as any).access_token)).subject, 'aP7a2')
  })

  test('prompt=none e downscope offline_access: sem code/grant em none; offline_access some e não gera refresh nem escopo no JWT', async () => {
    const jar = novoJar('aP7a1'); const g0 = await grants()
    const n = await percorrer(jar, urlAuth({ c: pkce().c, prompt: 'none' }))
    assert.ok(['login_required', 'interaction_required'].includes(n.redirect?.searchParams.get('error') ?? ''), `diag=${JSON.stringify(diags.slice(-3))}`)
    assert.equal(n.redirect?.searchParams.get('code') ?? null, null); assert.equal(await grants(), g0)
    // v9 (scopes.js) remove offline_access quando o cliente não tem refresh_token: sobra só a leitura, com consentimento explícito
    const pk = pkce(); const det: any = await ateConsentimento(jar, { c: pk.c }, `${ESC.join(' ')} offline_access`)
    assert.ok(!det.escopos_solicitados.includes('offline_access')); assert.deepEqual([...det.escopos_solicitados].sort(), [...ESC].sort())
    const f = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    const corpo: any = await (await trocar(f.redirect!.searchParams.get('code')!, pk.v)).json()
    assert.ok(!('refresh_token' in corpo))
    const tv = await validar(corpo.access_token)
    assert.deepEqual([...tv.scopes].sort(), [...ESC].sort()); assert.ok(!tv.scopes.includes('offline_access'))
  })

  test('2 POSTs simultâneos de consentimento: uma decisão, um único grant', async () => {
    const jar = novoJar('aP7a1'); const det = await ateConsentimento(jar, pkce())
    const antes = await grants()
    const disparar = () => fetch(`${ORIGEM}/interaction/${det.uid}/confirm`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', origin: ORIGEM, cookie: jar.header() }, body: JSON.stringify({ consentimento: true, csrf: det.csrf }) })
    const rs = await Promise.all(Array.from({ length: 6 }, disparar))
    assert.equal(rs.filter((r) => r.status === 303).length, 1, `statuses=${rs.map((r) => r.status)} diag=${JSON.stringify(diags.slice(-3))}`)
    assert.ok(rs.filter((r) => r.status !== 303).every((r) => r.status === 409 || r.status === 400))
    assert.equal(await grants(), antes + 1)
  })

  test('prompt=none com sessão OAuth antiga: login_required, sem code', async () => {
    const jar = novoJar('aP7a1'); await obterCode(jar)
    const r = await percorrer(jar, urlAuth({ c: pkce().c, prompt: 'none' }))
    // v9 devolve interaction_required (login forçado pela policy) ou login_required: ambos negam, sem code
    assert.ok(['login_required', 'interaction_required'].includes(r.redirect?.searchParams.get('error') ?? ''), `diag=${JSON.stringify(diags.slice(-3))}`)
    assert.equal(r.redirect?.searchParams.get('code'), null)
  })

  test('troca de admin entre a tela de consentimento e a confirmação → negado, sem grant', async () => {
    const jar = novoJar('aP7a1'); const det = await ateConsentimento(jar, pkce())
    const antes = await grants()
    jar.m.set('up_admin_session', cookieDe('aP7a2'))
    const r = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    assert.equal(r.resposta?.status, 403); assert.equal(r.redirect, undefined); assert.equal(await grants(), antes)
  })

  test('mesmo admin com OUTRO cookie de sessão entre login e consentimento → negado; consentimento repetido não gera 2º grant', async () => {
    const jar = novoJar('aP7a1'); const det = await ateConsentimento(jar, pkce())
    const antes = await grants()
    const cookieOriginal = jar.m.get('up_admin_session')!
    jar.m.set('up_admin_session', cookieDe('aP7a1', 'ADMIN', 'outra-sessao@example.invalid'))
    assert.notEqual(jar.m.get('up_admin_session'), cookieOriginal, 'precondição: cookie diferente')
    const r = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    assert.equal(r.resposta?.status, 403); assert.equal(r.redirect, undefined); assert.equal(await grants(), antes)
    // volta ao cookie original: confirma uma vez e a repetição na mesma interação é recusada sem novo grant
    jar.m.set('up_admin_session', cookieOriginal)
    const ok = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    assert.ok(ok.redirect?.searchParams.get('code'))
    const depois = await grants()
    const rep = await confirmar(jar, det, { consentimento: true, csrf: det.csrf })
    assert.ok(rep.resposta && rep.resposta.status >= 400); assert.equal(rep.redirect, undefined); assert.equal(await grants(), depois)
  })

  test('CSRF não hex/Unicode/tamanho errado é recusado antes da comparação', async () => {
    const jar = novoJar('aP7a1'); const det = await ateConsentimento(jar, pkce())
    for (const csrf of ['é'.repeat(64), det.csrf.toUpperCase(), det.csrf.slice(0, 63), `${det.csrf}0`]) {
      assert.equal((await confirmar(jar, det, { consentimento: true, csrf })).resposta?.status, 403)
    }
  })

  test('confirmação: origem, CSRF e consentimento booleano; negação explícita → access_denied sem grant; válido ainda funciona', async () => {
    const jar = novoJar('aP7a1'); const pk = pkce(); const det = await ateConsentimento(jar, pk)
    const antes = await grants()
    const ok = { consentimento: true, csrf: det.csrf }
    assert.equal((await confirmar(jar, det, ok, {})).resposta?.status, 403, 'sem Origin')
    assert.equal((await confirmar(jar, det, ok, { origin: 'http://127.0.0.1:1' })).resposta?.status, 403, 'Origin diferente')
    assert.equal((await confirmar(jar, det, { consentimento: true })).resposta?.status, 403, 'sem csrf')
    assert.equal((await confirmar(jar, det, { consentimento: true, csrf: 'x'.repeat(64) })).resposta?.status, 403, 'csrf errado')
    assert.equal((await confirmar(jar, det, { csrf: det.csrf })).resposta?.status, 400, 'consentimento ausente')
    assert.equal((await confirmar(jar, det, { consentimento: 'true', csrf: det.csrf })).resposta?.status, 400, 'consentimento não booleano')
    assert.equal(await grants(), antes)
    const negado = await confirmar(jar, det, { consentimento: false, csrf: det.csrf })
    assert.equal(negado.redirect?.searchParams.get('error'), 'access_denied'); assert.equal(negado.redirect?.searchParams.get('code'), null)
    assert.equal(await grants(), antes, 'negar não cria grant')
  })

  test('escopo de escrita/extra é negado e nunca vira token', async () => {
    const jar = novoJar('aP7a1'); const antes = await grants()
    for (const scope of [`${ESC.join(' ')} userpulse:campaigns:write`, 'userpulse:campaigns:write', `${ESC[0]} openid`]) {
      const r = await percorrer(jar, urlAuth({ c: pkce().c, scope }))
      assert.ok(r.redirect?.searchParams.get('error') || (r.resposta && r.resposta.status >= 400), `scope=${scope} diag=${JSON.stringify(diags.slice(-3))}`)
      assert.equal(r.redirect?.searchParams.get('code') ?? null, null)
    }
    assert.equal(await grants(), antes, 'nenhum grant para escopo fora da allowlist')
  })

  test('redirect inválido, PKCE ausente/plain e resource errado são recusados', async () => {
    const jar = novoJar('aP7a1')
    const evil = await req(jar, urlAuth({ c: pkce().c, redirect: `${ORIGEM}/evil` }))
    assert.equal(evil.status, 400, 'redirect não registrado: erro direto, sem redirecionar')
    assert.equal(((await evil.json()) as any).error, 'invalid_redirect_uri', `causa real do 400: ${JSON.stringify(diags.slice(-3))}`)
    for (const o of [{ c: null }, { c: pkce().c, method: 'plain' }, { c: pkce().c, resource: `${ORIGEM}/outro` }] as const) {
      const r = await percorrer(jar, urlAuth(o as any))
      assert.ok(r.redirect?.searchParams.get('error') || r.resposta?.status === 400, JSON.stringify(o))
      assert.equal(r.redirect?.searchParams.get('code') ?? null, null)
    }
  })
})
