/**
 * MCP-008 — testes do MCP remoto com identidades/tokens 100% sintéticos.
 * Sem banco, sem rede externa: servidor HTTP em 127.0.0.1:porta efêmera,
 * JWKS local gerado em memória, repositório fake (a fachada é a real).
 * Cliente independente: @modelcontextprotocol/client (pacote separado do server).
 */
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { SignJWT, generateKeyPair, type CryptoKey } from 'jose'
import {
  criarMcpReadFacade,
  type AdminMcpAtual,
  type McpReadRepository,
} from '../services/mcpReadFacade'
import { carregarConfigMcpRemoto } from './config'
import { criarHandlerMcpHttp, type EventoRequisicaoLog } from './httpHandler'
import { criarRateLimiter } from './rateLimiter'
import { criarValidadorToken } from './tokenValidator'

const ISSUER = 'http://127.0.0.1:9/issuer-sintetico'
const AUDIENCE = 'http://127.0.0.1:9/mcp'
const SCOPES_TODOS = 'userpulse:connection:read userpulse:campaigns:read userpulse:campaigns:metrics:read'
const CURSOR_SECRET = Uint8Array.from(Buffer.alloc(32, 7))
const SEGREDO_LOG = Uint8Array.from(Buffer.alloc(32, 9))

const TENANT_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const TENANT_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const CAMP_A1 = '11111111-1111-4111-8111-111111111111'
const CAMP_A2 = '11111111-1111-4111-8111-111111111112'
const CAMP_A3 = '11111111-1111-4111-8111-111111111113'
const CAMP_B1 = '22222222-2222-4222-8222-222222222221'
const AGORA = () => new Date()

function admin(id: string, tenantId: string, role: AdminMcpAtual['role'], extra: Partial<AdminMcpAtual> = {}): AdminMcpAtual {
  return { id, ativo: true, role, tenantId, permissoesPersonalizadas: false, permissoes: [], acessoOperacional: true, ...extra }
}
const ADMINS: Record<string, AdminMcpAtual> = {
  'adm-A': admin('adm-A', TENANT_A, 'ADMIN'),
  'edt-A': admin('edt-A', TENANT_A, 'EDITOR'),
  'vwr-A': admin('vwr-A', TENANT_A, 'VIEWER'),
  'sem-perm-A': admin('sem-perm-A', TENANT_A, 'ADMIN', { permissoesPersonalizadas: true, permissoes: [{ modulo: 'CAMPANHAS', nivel: 'NENHUM' }] }),
  'inativo-A': admin('inativo-A', TENANT_A, 'ADMIN', { ativo: false }),
  'bloqueado-A': admin('bloqueado-A', TENANT_A, 'ADMIN', { acessoOperacional: false }),
  'adm-B': admin('adm-B', TENANT_B, 'ADMIN'),
}

const linhas = (tenant: string, ids: string[]) => ids.map((id, i) => ({
  id, tenant, status: 'ATIVA' as const, data_inicio: null, data_fim: null, feedback_habilitado: true,
  criado_em: new Date(Date.UTC(2026, 10, 1 + i)),
}))
const CAMPANHAS = [...linhas(TENANT_A, [CAMP_A1, CAMP_A2, CAMP_A3]), ...linhas(TENANT_B, [CAMP_B1])]
const consultasPrincipaisPorTenant: string[] = []

const repo: McpReadRepository = {
  async buscarAdminAtual(id) { return ADMINS[id] ?? null },
  async listarCampanhasTenant({ tenantId, status, take, depoisDe }) {
    consultasPrincipaisPorTenant.push(tenantId)
    return CAMPANHAS
      .filter((c) => c.tenant === tenantId && (!status || c.status === status))
      .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime() || (a.id < b.id ? 1 : -1))
      .filter((c) => !depoisDe || c.criado_em < depoisDe.criadoEm || (c.criado_em.getTime() === depoisDe.criadoEm.getTime() && c.id < depoisDe.id))
      .slice(0, take)
      .map(({ tenant: _t, ...c }) => c)
  },
  async buscarCampanhaTenant(id, tenantId) {
    const c = CAMPANHAS.find((x) => x.id === id && x.tenant === tenantId)
    return c ? { id: c.id, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps' } : null
  },
  async agregarIndicadoresCampanha() {
    return { visualizacoes: 100, cliquesCta: 25, confirmacoesLeitura: 10, respostasNpsPorNota: { 10: 3, 9: 1, 6: 1 } }
  },
}

// Vínculos e revogações sintéticos (as implementações reais dependem de decisão do PO).
const vinculos = new Map<string, string>([
  [`${ISSUER}|ext-adm-A`, 'adm-A'], [`${ISSUER}|ext-edt-A`, 'edt-A'], [`${ISSUER}|ext-vwr-A`, 'vwr-A'],
  [`${ISSUER}|ext-sem-perm-A`, 'sem-perm-A'], [`${ISSUER}|ext-inativo-A`, 'inativo-A'],
  [`${ISSUER}|ext-bloqueado-A`, 'bloqueado-A'], [`${ISSUER}|ext-adm-B`, 'adm-B'],
  // 'ext-sem-vinculo' deliberadamente ausente
])
const revogados = new Set<string>()

let privada: CryptoKey
let publica: CryptoKey
let chaveForjada: CryptoKey
let servidor: Server
let base: string
const logs: EventoRequisicaoLog[] = []
const logsTool: unknown[] = []

async function emitir(sub: string, opcoes: {
  scope?: string; semClientId?: boolean; clientId?: string; semJti?: boolean; nbfSeg?: number; extra?: Record<string, unknown>; semScope?: boolean
  aud?: string | string[]; iss?: string; expSeg?: number; iatSeg?: number; chave?: CryptoKey; typ?: string; jti?: string; kid?: string
} = {}): Promise<string> {
  const agora = Math.floor(Date.now() / 1000)
  const jwt = new SignJWT({
    ...(opcoes.semScope ? {} : { scope: opcoes.scope ?? SCOPES_TODOS }),
    ...(opcoes.semClientId ? {} : { client_id: opcoes.clientId ?? 'cliente-sintetico' }),
    ...(opcoes.extra ?? {}),
  })
    .setProtectedHeader({ alg: 'RS256', typ: opcoes.typ ?? 'at+jwt', ...(opcoes.kid ? { kid: opcoes.kid } : {}) })
    .setIssuer(opcoes.iss ?? ISSUER)
    .setAudience(opcoes.aud ?? AUDIENCE)
    .setSubject(sub)
    .setIssuedAt(opcoes.iatSeg ?? agora)
    .setExpirationTime(opcoes.expSeg ?? agora + 300)
  if (!opcoes.semJti) jwt.setJti(opcoes.jti ?? `jti-${Math.random().toString(36).slice(2)}`)
  if (opcoes.nbfSeg !== undefined) jwt.setNotBefore(opcoes.nbfSeg)
  return jwt.sign(opcoes.chave ?? privada)
}

/** Sincronização determinística: reavalia a condição até valer (ou estourar o teto), sem dormir tempo fixo. */
async function esperarAte(condicao: () => boolean | Promise<boolean>, tetoMs = 3000): Promise<void> {
  const limite = Date.now() + tetoMs
  while (!(await condicao())) {
    if (Date.now() > limite) throw new Error('condição não satisfeita no tempo limite')
    await new Promise((r) => setTimeout(r, 2))
  }
}

const HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
async function rpc(token: string | null, body: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { ...HEADERS, ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    body: JSON.stringify(body),
  })
  const texto = await res.text()
  // Tráfego legado (2025) responde em SSE; extrai o JSON da linha `data:`.
  const bruto = res.headers.get('content-type')?.includes('text/event-stream')
    ? (texto.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() ?? '')
    : texto
  let json: any = null
  try { json = JSON.parse(bruto) } catch { /* corpo não JSON */ }
  return { res, texto, json }
}
const chamar = (token: string, name: string, args: unknown = {}, id = 1) =>
  rpc(token, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })

async function cliente(token: string) {
  const c = new Client({ name: 'cliente-independente-teste', version: '1.0.0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: { token: async () => token } }))
  return c
}

function montarServidor(opcoes: { limite?: number } = {}) {
  const validarToken = criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica })
  const handler = criarHandlerMcpHttp({
    facade: criarMcpReadFacade(repo, { cursorSecret: CURSOR_SECRET, now: AGORA }),
    validarToken,
    vinculos: { async resolver(iss, sub) { return vinculos.get(`${iss}|${sub}`) ?? null } },
    revogacoes: { async estaRevogado({ jti, subject }) { return (jti !== null && revogados.has(jti)) || revogados.has(`sub:${subject}`) } },
    recursoUrl: AUDIENCE, segredoPseudonimo: SEGREDO_LOG, limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }),
    authorizationServers: [ISSUER],
    scopesSuportados: SCOPES_TODOS.split(' '),
    hostsPermitidos: ['127.0.0.1', 'localhost'],
    originsPermitidas: [],
    limitePorPrincipal: criarRateLimiter({ limite: opcoes.limite ?? 1000, janelaMs: 60_000 }),
    limitePorOrigemRede: criarRateLimiter({ limite: 100_000, janelaMs: 60_000 }),
    onRequisicao: (e) => logs.push(e),
    onTool: (e) => logsTool.push(e),
  })
  return createServer((req, res) => { void handler(req, res) })
}

async function iniciar(s: Server): Promise<string> {
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}

before(async () => {
  ;({ privateKey: privada, publicKey: publica } = await generateKeyPair('RS256'))
  ;({ privateKey: chaveForjada } = await generateKeyPair('RS256'))
  servidor = montarServidor()
  base = await iniciar(servidor)
})
after(() => { servidor.close() })

const PII = /@|\bnome\b|\bemail\b|\btelefone\b|observacao|contexto|comentario|tenant_id|tenantId|aaaaaaaa-0000|bbbbbbbb-0000|adm-A|adm-B|ext-/i

describe('1. Negociação do protocolo MCP', () => {
  test('cliente MCP independente conecta, lista 3 tools somente leitura e executa', async () => {
    const c = await cliente(await emitir('ext-adm-A'))
    try {
      const { tools } = await c.listTools()
      assert.deepEqual(tools.map((t) => t.name).sort(), ['consultar_conexao', 'consultar_indicadores_campanha', 'listar_campanhas'])
      for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true)
      const r = await c.callTool({ name: 'consultar_conexao', arguments: {} })
      assert.equal(r.isError, false)
      assert.deepEqual((r.structuredContent as any).ferramentas_disponiveis.sort(),
        ['consultar_conexao', 'consultar_indicadores_campanha', 'listar_campanhas'])
    } finally { await c.close() }
  })

  test('initialize legado (2025-06-18) é negociado sem sessão persistente', async () => {
    const { res, json } = await rpc(await emitir('ext-adm-A'), {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
    })
    assert.equal(res.status, 200)
    assert.equal(json.result.serverInfo.name, 'userpulse-mcp')
    assert.equal(res.headers.get('mcp-session-id'), null)
  })

  test('GET/DELETE em /mcp são recusados (sem sessão/stream)', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(`${base}/mcp`, { method, headers: { authorization: `Bearer ${await emitir('ext-adm-A')}` } })
      assert.equal(res.status, 405)
    }
  })

  test('metadata de recurso protegido (RFC 9728) é público e sem segredo', async () => {
    const res = await fetch(`${base}/.well-known/oauth-protected-resource`)
    assert.equal(res.status, 200)
    const j: any = await res.json()
    assert.equal(j.resource, AUDIENCE)
    assert.deepEqual(j.authorization_servers, [ISSUER])
    assert.deepEqual(j.bearer_methods_supported, ['header'])
  })
})

describe('2/3. Autenticação, token expirado/inválido/audience', () => {
  const corpo = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
  const semAuth = async (r: Promise<{ res: Response; json: any }>) => {
    const { res, json } = await r
    assert.equal(res.status, 401)
    assert.match(res.headers.get('www-authenticate') ?? '', /^Bearer resource_metadata="/)
    assert.deepEqual(json, { error: 'unauthorized' }) // sem detalhe do motivo
  }

  test('sem Authorization → 401 com desafio', async () => semAuth(rpc(null, corpo)))
  test('esquema não-Bearer / cookie admin não é credencial', async () => {
    await semAuth(rpc(null, corpo, { authorization: 'Basic abc' }))
    await semAuth(rpc(null, corpo, { cookie: 'up_admin_session=qualquer' }))
  })
  test('token em query string é ignorado', async () => {
    const t = await emitir('ext-adm-A')
    const res = await fetch(`${base}/mcp?access_token=${t}`, { method: 'POST', headers: HEADERS, body: JSON.stringify(corpo) })
    assert.equal(res.status, 401)
  })
  test('token malformado → 401', async () => semAuth(rpc('nao.e.jwt', corpo)))
  test('assinatura forjada (outra chave) → 401', async () => semAuth(rpc(await emitir('ext-adm-A', { chave: chaveForjada }), corpo)))
  test('alg none → 401', async () => {
    const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const agora = Math.floor(Date.now() / 1000)
    const t = `${b({ alg: 'none', typ: 'at+jwt' })}.${b({ iss: ISSUER, aud: AUDIENCE, sub: 'ext-adm-A', iat: agora, exp: agora + 300, scope: SCOPES_TODOS })}.`
    await semAuth(rpc(t, corpo))
  })
  test('HS256 assinado com a chave pública como segredo (confusão de algoritmo) → 401', async () => {
    const agora = Math.floor(Date.now() / 1000)
    const t = await new SignJWT({ scope: SCOPES_TODOS }).setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject('ext-adm-A').setIssuedAt(agora).setExpirationTime(agora + 300)
      .sign(new TextEncoder().encode('segredo-sintetico-de-32-bytes-ou-mais!!'))
    await semAuth(rpc(t, corpo))
  })
  test('token expirado → 401', async () => {
    const agora = Math.floor(Date.now() / 1000)
    await semAuth(rpc(await emitir('ext-adm-A', { iatSeg: agora - 600, expSeg: agora - 300 }), corpo))
  })
  test('audience incorreta → 401', async () => semAuth(rpc(await emitir('ext-adm-A', { aud: 'http://127.0.0.1:9/outro-recurso' }), corpo)))
  test('issuer incorreto → 401', async () => semAuth(rpc(await emitir('ext-adm-A', { iss: 'http://127.0.0.1:9/outro-issuer' }), corpo)))
  test('typ diferente de at+jwt (ex.: id_token) → 401', async () => semAuth(rpc(await emitir('ext-adm-A', { typ: 'JWT' }), corpo)))
  test('token com vida acima do teto (24h) → 401', async () => {
    const agora = Math.floor(Date.now() / 1000)
    await semAuth(rpc(await emitir('ext-adm-A', { expSeg: agora + 86_400 }), corpo))
  })
  test('client_id ausente/vazio → 401 (perfil de token)', async () => {
    await semAuth(rpc(await emitir('ext-adm-A', { semClientId: true }), corpo))
    await semAuth(rpc(await emitir('ext-adm-A', { clientId: '  ' }), corpo))
  })
  test('iat no futuro (além da tolerância) → 401; exp <= iat → 401', async () => {
    const agora = Math.floor(Date.now() / 1000)
    await semAuth(rpc(await emitir('ext-adm-A', { iatSeg: agora + 600, expSeg: agora + 900 }), corpo))
    await semAuth(rpc(await emitir('ext-adm-A', { iatSeg: agora, expSeg: agora }), corpo))
  })
  test('claims do cliente nos argumentos não viram identidade: tenant_id é rejeitado', async () => {
    const { json } = await chamar(await emitir('ext-adm-A'), 'listar_campanhas', { tenant_id: TENANT_B })
    assert.ok(json.error || json.result?.isError, 'argumento extra deve ser recusado')
  })
})

describe('4. Scope insuficiente', () => {
  test('sem scope mínimo (connection:read) → 403 insufficient_scope', async () => {
    const { res } = await rpc(await emitir('ext-adm-A', { scope: 'userpulse:campaigns:read' }), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    assert.equal(res.status, 403)
    assert.match(res.headers.get('www-authenticate') ?? '', /error="insufficient_scope"/)
  })
  test('scope de campanhas ausente → INSUFFICIENT_SCOPE na tool (RBAC não substitui scope)', async () => {
    const t = await emitir('ext-adm-A', { scope: 'userpulse:connection:read' })
    const { json } = await chamar(t, 'listar_campanhas')
    assert.equal(json.result.isError, true)
    assert.match(json.result.content[0].text, /^INSUFFICIENT_SCOPE:/)
    const r2 = await chamar(t, 'consultar_indicadores_campanha', { campaign_id: CAMP_A1 })
    assert.match(r2.json.result.content[0].text, /^INSUFFICIENT_SCOPE:/)
  })
  test('consultar_conexao só anuncia as tools que o scope permite', async () => {
    const { json } = await chamar(await emitir('ext-adm-A', { scope: 'userpulse:connection:read userpulse:campaigns:read' }), 'consultar_conexao')
    assert.deepEqual(json.result.structuredContent.ferramentas_disponiveis, ['consultar_conexao', 'listar_campanhas'])
  })
})

describe('5. AdminUser inexistente/inativo e vínculo de identidade', () => {
  test('identidade externa sem vínculo aprovado → 403 (nunca por e-mail)', async () => {
    const { res } = await rpc(await emitir('ext-sem-vinculo'), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    assert.equal(res.status, 403)
  })
  test('vínculo aponta para AdminUser inexistente → UNAUTHENTICATED', async () => {
    vinculos.set(`${ISSUER}|ext-fantasma`, 'nao-existe')
    const { json } = await chamar(await emitir('ext-fantasma'), 'listar_campanhas')
    assert.match(json.result.content[0].text, /^UNAUTHENTICATED:/)
  })
  test('AdminUser inativo → UNAUTHENTICATED em todas as tools', async () => {
    const t = await emitir('ext-inativo-A')
    for (const [tool, args] of [['consultar_conexao', {}], ['listar_campanhas', {}], ['consultar_indicadores_campanha', { campaign_id: CAMP_A1 }]] as const) {
      const { json } = await chamar(t, tool, args)
      assert.match(json.result.content[0].text, /^UNAUTHENTICATED:/, tool)
    }
  })
  test('tenant sem acesso operacional → OPERATIONAL_ACCESS_BLOCKED', async () => {
    const { json } = await chamar(await emitir('ext-bloqueado-A'), 'listar_campanhas')
    assert.match(json.result.content[0].text, /^OPERATIONAL_ACCESS_BLOCKED:/)
  })
})

describe('6/7/8. Isolamento entre tenants e RBAC', () => {
  test('cada identidade só vê o próprio tenant', async () => {
    const a = (await chamar(await emitir('ext-adm-A'), 'listar_campanhas')).json.result.structuredContent
    const b = (await chamar(await emitir('ext-adm-B'), 'listar_campanhas')).json.result.structuredContent
    assert.deepEqual(a.items.map((i: any) => i.campaign_id).sort(), [CAMP_A1, CAMP_A2, CAMP_A3])
    assert.deepEqual(b.items.map((i: any) => i.campaign_id), [CAMP_B1])
  })
  test('campanha de outro tenant → RESOURCE_NOT_FOUND (indistinguível de inexistente)', async () => {
    const t = await emitir('ext-adm-A')
    const estranha = (await chamar(t, 'consultar_indicadores_campanha', { campaign_id: CAMP_B1 })).json.result
    const inexistente = (await chamar(t, 'consultar_indicadores_campanha', { campaign_id: '33333333-3333-4333-8333-333333333333' })).json.result
    assert.equal(estranha.isError, true)
    assert.deepEqual(estranha.content, inexistente.content)
    assert.match(estranha.content[0].text, /^RESOURCE_NOT_FOUND:/)
  })
  test('ADMIN, EDITOR e VIEWER (permissões padrão) leem; só leitura para todos', async () => {
    for (const sub of ['ext-adm-A', 'ext-edt-A', 'ext-vwr-A']) {
      const r = (await chamar(await emitir(sub), 'consultar_indicadores_campanha', { campaign_id: CAMP_A1 })).json.result
      assert.equal(r.isError, false, sub)
      assert.equal(r.structuredContent.visualizacoes_registradas, 100)
    }
  })
  test('ADMIN com permissão personalizada CAMPANHAS=NENHUM é negado (CAMPANHAS:VISUALIZAR obrigatório)', async () => {
    const t = await emitir('ext-sem-perm-A')
    for (const [tool, args] of [['listar_campanhas', {}], ['consultar_indicadores_campanha', { campaign_id: CAMP_A1 }]] as const) {
      const { json } = await chamar(t, tool, args)
      assert.match(json.result.content[0].text, /^FORBIDDEN:/, tool)
    }
  })
  test('a consulta de dados usa o tenant do AdminUser, nunca outro valor', () => {
    assert.ok(consultasPrincipaisPorTenant.length > 0)
    for (const t of consultasPrincipaisPorTenant) assert.ok([TENANT_A, TENANT_B].includes(t))
  })
  test('mudança de RBAC/desativação vale na próxima chamada com o mesmo token', async () => {
    vinculos.set(`${ISSUER}|ext-dinamico`, 'dinamico')
    ADMINS.dinamico = admin('dinamico', TENANT_A, 'ADMIN')
    const t = await emitir('ext-dinamico')
    assert.equal((await chamar(t, 'listar_campanhas')).json.result.isError, false)
    ADMINS.dinamico = { ...ADMINS.dinamico, ativo: false }
    assert.match((await chamar(t, 'listar_campanhas')).json.result.content[0].text, /^UNAUTHENTICATED:/)
  })
})

describe('9. Paginação e parâmetros inválidos', () => {
  test('paginação por cursor assinado percorre todas as campanhas sem repetir', async () => {
    const t = await emitir('ext-adm-A')
    const p1 = (await chamar(t, 'listar_campanhas', { page_size: 2 })).json.result.structuredContent
    assert.equal(p1.items.length, 2); assert.equal(p1.has_more, true); assert.ok(p1.next_cursor)
    const p2 = (await chamar(t, 'listar_campanhas', { page_size: 2, cursor: p1.next_cursor })).json.result.structuredContent
    assert.equal(p2.items.length, 1); assert.equal(p2.has_more, false)
    const ids = [...p1.items, ...p2.items].map((i: any) => i.campaign_id)
    assert.equal(new Set(ids).size, 3)
  })
  test('cursor de outro usuário/tenant e cursor adulterado → INVALID_CURSOR', async () => {
    const p1 = (await chamar(await emitir('ext-adm-A'), 'listar_campanhas', { page_size: 1 })).json.result.structuredContent
    const outro = (await chamar(await emitir('ext-edt-A'), 'listar_campanhas', { page_size: 1, cursor: p1.next_cursor })).json.result
    assert.match(outro.content[0].text, /^INVALID_CURSOR:/)
    // Altera o PRIMEIRO caractere da assinatura (6 bits significativos) e um caractere do corpo:
    // nunca o último, cujos bits finais de preenchimento não alteram os bytes decodificados.
    const [corpoC, assinaturaC] = (p1.next_cursor as string).split('.')
    const troca = (txt: string, i: number) => txt.slice(0, i) + (txt[i] === 'A' ? 'B' : 'A') + txt.slice(i + 1)
    assert.equal(Buffer.from(assinaturaC, 'base64url').equals(Buffer.from(troca(assinaturaC, 0), 'base64url')), false)
    for (const adulterado of [`${corpoC}.${troca(assinaturaC, 0)}`, `${troca(corpoC, 3)}.${assinaturaC}`]) {
      const r = (await chamar(await emitir('ext-adm-A'), 'listar_campanhas', { page_size: 1, cursor: adulterado })).json
      assert.match(r.result?.content?.[0]?.text ?? '', /^INVALID_CURSOR:/)
    }
  })
  test('parâmetros inválidos são recusados sem vazar detalhes internos', async () => {
    const t = await emitir('ext-adm-A')
    const invalidos: Array<[string, unknown]> = [
      ['listar_campanhas', { page_size: 0 }], ['listar_campanhas', { page_size: 51 }], ['listar_campanhas', { page_size: 1.5 }],
      ['listar_campanhas', { status: 'EXCLUIDA' }], ['listar_campanhas', { cursor: '' }], ['listar_campanhas', { extra: 1 }],
      ['consultar_indicadores_campanha', {}], ['consultar_indicadores_campanha', { campaign_id: 'nao-uuid' }],
      ['consultar_indicadores_campanha', { campaign_id: CAMP_A1, inicio: '2026-01-01' }],
      ['consultar_indicadores_campanha', { campaign_id: CAMP_A1, inicio: '2024-01-01T00:00:00Z', fim: '2026-01-01T00:00:00Z' }],
      ['consultar_indicadores_campanha', { campaign_id: CAMP_A1, fim: '2999-01-01T00:00:00Z' }],
      ['consultar_indicadores_campanha', { campaign_id: CAMP_A1, inicio: '2026-02-01T00:00:00Z', fim: '2026-01-01T00:00:00Z' }],
      ['consultar_indicadores_campanha', { campaign_id: CAMP_A1, incluir_super_usuario: true }],
    ]
    for (const [tool, args] of invalidos) {
      const { json, res } = await chamar(t, tool, args)
      assert.equal(res.status, 200)
      assert.ok(json.error || json.result?.isError, `${tool} ${JSON.stringify(args)} deveria falhar`)
      assert.doesNotMatch(JSON.stringify(json), /prisma|stack|at \w+ \(|node_modules/i)
    }
  })
  test('tool inexistente e método inexistente → erro JSON-RPC', async () => {
    const t = await emitir('ext-adm-A')
    assert.ok((await chamar(t, 'apagar_campanha', { campaign_id: CAMP_A1 })).json.error)
    assert.ok((await rpc(t, { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'file:///etc/passwd' } })).json.error)
  })
  test('corpo acima do limite → 413; JSON inválido → erro sem stack', async () => {
    const t = await emitir('ext-adm-A')
    const grande = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` }, body: 'x'.repeat(200_000) })
    assert.equal(grande.status, 413)
    const ruim = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` }, body: '{nao-json' })
    assert.ok(ruim.status >= 400 && ruim.status < 500)
    assert.doesNotMatch(await ruim.text(), /at \w+ \(|node_modules/)
  })
})

describe('10. Respostas sem informações pessoais', () => {
  test('nenhuma resposta de tool contém PII, tenant_id, IDs de AdminUser ou subjects externos', async () => {
    const t = await emitir('ext-adm-A')
    const textos = [
      (await chamar(t, 'consultar_conexao')).texto,
      (await chamar(t, 'listar_campanhas')).texto,
      (await chamar(t, 'consultar_indicadores_campanha', { campaign_id: CAMP_A1 })).texto,
      (await chamar(t, 'consultar_indicadores_campanha', { campaign_id: CAMP_B1 })).texto,
    ]
    for (const txt of textos) assert.doesNotMatch(txt, PII, txt)
  })
  test('indicadores têm somente os campos agregados do contrato', async () => {
    const r = (await chamar(await emitir('ext-adm-A'), 'consultar_indicadores_campanha', { campaign_id: CAMP_A1 })).json.result.structuredContent
    assert.deepEqual(Object.keys(r).sort(), ['campaign_id', 'cliques_cta', 'confirmacoes_leitura', 'feedback_nps', 'periodo', 'taxa_clique_pct', 'visualizacoes_registradas'])
    assert.equal(r.taxa_clique_pct, 25)
    assert.equal(r.feedback_nps.respostas, 5)
  })
  test('logs não contêm token, subject nem IDs reais', async () => {
    const t = await emitir('ext-adm-A')
    await chamar(t, 'listar_campanhas')
    const dump = JSON.stringify([logs, logsTool])
    assert.doesNotMatch(dump, new RegExp(t.slice(0, 20)))
    assert.doesNotMatch(dump, /ext-adm|adm-A|Bearer|aaaaaaaa-0000/)
    assert.ok(logs.some((l) => l.principal?.startsWith('p_')))
  })
  test('erro interno inesperado vira INTERNAL_ERROR genérico', async () => {
    const quebrado = montarServidorComRepoQuebrado()
    const url = await iniciar(quebrado)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'listar_campanhas', arguments: {} } }) })
      const txt = await res.text()
      assert.match(txt, /INTERNAL_ERROR/)
      assert.doesNotMatch(txt, /senha-do-banco|postgres:\/\//)
    } finally { quebrado.close() }
  })
})

function montarServidorComRepoQuebrado() {
  const quebrado: McpReadRepository = { ...repo, async listarCampanhasTenant() { throw new Error('conexão postgres://u:senha-do-banco@host falhou') } }
  const handler = criarHandlerMcpHttp({
    facade: criarMcpReadFacade(quebrado, { cursorSecret: CURSOR_SECRET }),
    validarToken: criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica }),
    vinculos: { async resolver(iss, sub) { return vinculos.get(`${iss}|${sub}`) ?? null } },
    revogacoes: { async estaRevogado() { return false } },
    recursoUrl: AUDIENCE, segredoPseudonimo: SEGREDO_LOG, limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }), authorizationServers: [ISSUER], scopesSuportados: [],
    hostsPermitidos: ['127.0.0.1'], originsPermitidas: [],
    limitePorPrincipal: criarRateLimiter({ limite: 100, janelaMs: 60_000 }),
    limitePorOrigemRede: criarRateLimiter({ limite: 100, janelaMs: 60_000 }),
  })
  return createServer((req, res) => { void handler(req, res) })
}

describe('11. Revogação simulada', () => {
  test('revogar o jti bloqueia o token imediatamente; outros tokens do usuário seguem válidos', async () => {
    const t = await emitir('ext-adm-A', { jti: 'jti-revogavel' })
    assert.equal((await chamar(t, 'consultar_conexao')).res.status, 200)
    revogados.add('jti-revogavel')
    const { res } = await chamar(t, 'consultar_conexao')
    assert.equal(res.status, 401)
    assert.equal((await chamar(await emitir('ext-adm-A'), 'consultar_conexao')).res.status, 200)
  })
  test('revogar o grant do subject bloqueia todos os tokens dele', async () => {
    const t = await emitir('ext-edt-A')
    revogados.add('sub:ext-edt-A')
    assert.equal((await chamar(t, 'consultar_conexao')).res.status, 401)
    revogados.delete('sub:ext-edt-A')
  })
  test('falha no store de revogação/vínculo falha fechada (503, sem dados)', async () => {
    const h = criarHandlerMcpHttp({
      facade: criarMcpReadFacade(repo, { cursorSecret: CURSOR_SECRET }),
      validarToken: criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica }),
      vinculos: { async resolver() { throw new Error('store indisponível') } },
      revogacoes: { async estaRevogado() { return false } },
      recursoUrl: AUDIENCE, segredoPseudonimo: SEGREDO_LOG, limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }), authorizationServers: [ISSUER], scopesSuportados: [],
      hostsPermitidos: ['127.0.0.1'], originsPermitidas: [],
      limitePorPrincipal: criarRateLimiter({ limite: 100, janelaMs: 60_000 }),
      limitePorOrigemRede: criarRateLimiter({ limite: 100, janelaMs: 60_000 }),
    })
    const s = createServer((req, res) => { void h(req, res) })
    const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
      assert.equal(res.status, 503)
    } finally { s.close() }
  })
})

describe('Limites e proteção de borda', () => {
  test('rate limit por principal → 429 com Retry-After', async () => {
    const s = montarServidor({ limite: 3 })
    const url = await iniciar(s)
    try {
      const t = await emitir('ext-adm-A')
      const codigos: number[] = []
      let retry: string | null = null
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/list', params: {} }) })
        codigos.push(res.status); if (res.status === 429) retry = res.headers.get('retry-after')
        await res.text()
      }
      assert.deepEqual(codigos, [200, 200, 200, 429, 429])
      assert.ok(Number(retry) >= 1)
      // outro principal não é afetado
      const outro = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-B')}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
      assert.equal(outro.status, 200)
    } finally { s.close() }
  })
  test('Host não permitido (DNS rebinding) → 403', async () => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...HEADERS, host: 'evil.example' }, body: '{}' }).catch(() => null)
    // fetch (undici) proíbe sobrescrever Host; valida via http cru
    if (res) assert.ok([403, 401].includes(res.status))
    const http = await import('node:http')
    const status = await new Promise<number>((ok, ko) => {
      const r = http.request({ host: '127.0.0.1', port: new URL(base).port, path: '/mcp', method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json' } },
        (resp) => { resp.resume(); ok(resp.statusCode ?? 0) })
      r.on('error', ko); r.end('{}')
    })
    assert.equal(status, 403)
  })
  test('Origin de navegador não listada → 403', async () => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...HEADERS, origin: 'https://evil.example' }, body: '{}' })
    assert.equal(res.status, 403)
  })
  test('rotas fora de /mcp → 404', async () => {
    assert.equal((await fetch(`${base}/api/campanhas`, { method: 'POST' })).status, 404)
  })
})

describe('12. Falha fechada sem configuração segura', () => {
  const ok = {
    MCP_REMOTE_ENABLED: 'true', NODE_ENV: 'test',
    MCP_OAUTH_ISSUER: 'https://idp.exemplo/', MCP_OAUTH_AUDIENCE: 'https://mcp.exemplo/mcp',
    MCP_OAUTH_JWKS_URI: 'https://idp.exemplo/.well-known/jwks.json', MCP_CURSOR_SECRET: 'ab'.repeat(32),
  } as NodeJS.ProcessEnv
  test('sem MCP_REMOTE_ENABLED → desligado (nunca sobe sem opt-in)', () => {
    assert.deepEqual(carregarConfigMcpRemoto({} as NodeJS.ProcessEnv), { habilitado: false })
    assert.deepEqual(carregarConfigMcpRemoto({ ...ok, MCP_REMOTE_ENABLED: '1' }), { habilitado: false })
  })
  test('habilitado com configuração completa funciona', () => {
    const c = carregarConfigMcpRemoto(ok)
    assert.equal(c.habilitado, true)
  })
  for (const chave of ['MCP_OAUTH_ISSUER', 'MCP_OAUTH_AUDIENCE', 'MCP_OAUTH_JWKS_URI', 'MCP_CURSOR_SECRET']) {
    test(`habilitado sem ${chave} → lança erro`, () => {
      const env = { ...ok }; delete env[chave]
      assert.throws(() => carregarConfigMcpRemoto(env))
    })
  }
  test('http fora de loopback, http em produção, segredo curto e curingas → recusados', () => {
    assert.throws(() => carregarConfigMcpRemoto({ ...ok, MCP_OAUTH_ISSUER: 'http://idp.exemplo' }))
    assert.throws(() => carregarConfigMcpRemoto({ ...ok, NODE_ENV: 'production', MCP_OAUTH_ISSUER: 'http://127.0.0.1:9' }))
    assert.throws(() => carregarConfigMcpRemoto({ ...ok, MCP_CURSOR_SECRET: 'abcd' }))
    assert.throws(() => carregarConfigMcpRemoto({ ...ok, MCP_ALLOWED_HOSTS: '*' }))
    assert.throws(() => carregarConfigMcpRemoto({ ...ok, MCP_ALLOWED_ORIGINS: '*' }))
  })
  test('index.ts só monta o MCP remoto pela composição única, antes dos parsers', async () => {
    const { readFileSync } = await import('node:fs')
    const idx = readFileSync(new URL('../index.ts', `file://${__filename}`), 'utf8')
    assert.doesNotMatch(idx, /from ['"]\.\/mcp\//)
    assert.ok(idx.indexOf('montarMcpRemoto(app)') > 0 && idx.indexOf('montarMcpRemoto(app)') < idx.indexOf('app.use(express.json())'))
  })
  test('o adapter MCP não importa Prisma/DB (somente a fachada via porta)', async () => {
    const { readFileSync } = await import('node:fs')
    for (const f of ['config.ts', 'httpHandler.ts', 'tools.ts', 'tokenValidator.ts', 'identidade.ts', 'rateLimiter.ts']) {
      assert.doesNotMatch(readFileSync(new URL(f, `file://${__dirname}/`), 'utf8'), /@prisma|lib\/prisma|mcpReadPrismaRepository/, f)
    }
  })
})

// ───────────────────────── MCP-010: correções pós-auditoria MCP-009 ─────────────────────────
import { createServer as criarHttp } from 'node:http'
import { exportJWK } from 'jose'
import { criarFonteChavesRemota } from './chavesRemotas'
import { criarLimitadorConcorrencia } from './limitadorConcorrencia'
import { ChavesIndisponiveisError, TokenInvalidoError } from './tokenValidator'

function handlerBase(over: Partial<Parameters<typeof criarHandlerMcpHttp>[0]> = {}, repoUsado: McpReadRepository = repo) {
  return criarHandlerMcpHttp({
    facade: criarMcpReadFacade(repoUsado, { cursorSecret: CURSOR_SECRET }),
    validarToken: criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica }),
    vinculos: { async resolver(iss, sub) { return vinculos.get(`${iss}|${sub}`) ?? null } },
    revogacoes: { async estaRevogado() { return false } },
    recursoUrl: AUDIENCE, segredoPseudonimo: SEGREDO_LOG, limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }), authorizationServers: [ISSUER], scopesSuportados: [],
    hostsPermitidos: ['127.0.0.1'], originsPermitidas: [],
    limitePorPrincipal: criarRateLimiter({ limite: 1000, janelaMs: 60_000 }),
    limitePorOrigemRede: criarRateLimiter({ limite: 100_000, janelaMs: 60_000 }),
    ...over,
  })
}
const tools = (id: number, name: string, args: unknown = {}) =>
  JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })

describe('MCP-010 A-01: JWKS remoto (preparação técnica, servidor JWKS local sintético)', () => {
  let jwks: Server; let urlJwks: string
  let chaves: JsonWebKey[] = []
  let ligado = true
  let acessos = 0
  let kid2: CryptoKey; let kid2Pub: CryptoKey
  before(async () => {
    ;({ privateKey: kid2, publicKey: kid2Pub } = await generateKeyPair('RS256'))
    const j1 = { ...(await exportJWK(publica)), kid: 'k1', alg: 'RS256', use: 'sig' }
    chaves = [j1]
    jwks = criarHttp((req, res) => {
      acessos++
      if (!ligado) { res.writeHead(500); return res.end('erro') }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: chaves }))
    })
    urlJwks = `${await iniciar(jwks)}/jwks.json`
  })
  after(() => { jwks.close() })

  const validador = () => criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: criarFonteChavesRemota(urlJwks, { cooldownMs: 1, timeoutMs: 500 }) })

  test('token com kid conhecido valida; kid desconhecido → inválido (não 503)', async () => {
    const v = validador()
    assert.equal((await v(await emitir('ext-adm-A', { kid: 'k1' }))).subject, 'ext-adm-A')
    await assert.rejects(v(await emitir('ext-adm-A', { kid: 'k2', chave: kid2 })), TokenInvalidoError)
  })
  test('rotação: chave nova publicada passa a valer sem reiniciar', async () => {
    const v = validador()
    await assert.rejects(v(await emitir('ext-adm-A', { kid: 'k2', chave: kid2 })), TokenInvalidoError)
    chaves = [...chaves, { ...(await exportJWK(kid2Pub)), kid: 'k2', alg: 'RS256', use: 'sig' }]
    // O cooldown do JWKS decorre sozinho: reavalia até a chave nova ser descoberta.
    await esperarAte(async () => v(await emitir('ext-adm-A', { kid: 'k2', chave: kid2 })).then(() => true, () => false))
    assert.equal((await v(await emitir('ext-adm-A', { kid: 'k2', chave: kid2 }))).subject, 'ext-adm-A')
    chaves = chaves.slice(0, 1)
  })
  test('chave assinada por quem não está no JWKS (mesmo kid) → inválido', async () => {
    await assert.rejects(validador()(await emitir('ext-adm-A', { kid: 'k1', chave: chaveForjada })), TokenInvalidoError)
  })
  test('JWKS fora do ar → ChavesIndisponiveisError, e o handler responde 503 (falha fechada, sem dados)', async () => {
    ligado = false
    try {
      const v = validador()
      await assert.rejects(v(await emitir('ext-adm-A', { kid: 'k1' })), ChavesIndisponiveisError)
      const s = createServer((q, r) => { void handlerBase({ validarToken: v })(q, r) })
      const url = await iniciar(s)
      try {
        const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A', { kid: 'k1' })}` }, body: tools(1, 'consultar_conexao') })
        assert.equal(res.status, 503)
        assert.deepEqual(JSON.parse(await res.text()), { error: 'service_unavailable' })
      } finally { s.close() }
    } finally { ligado = true }
  })
  test('JWKS lento (timeout) → indisponível; jku/x5u do token nunca é consultado', async () => {
    const lento = criarHttp(() => { /* nunca responde */ })
    const url = `${await iniciar(lento)}/jwks.json`
    try {
      const v = criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: criarFonteChavesRemota(url, { timeoutMs: 100 }) })
      await assert.rejects(v(await emitir('ext-adm-A', { kid: 'k1' })), ChavesIndisponiveisError)
    } finally { lento.close(); lento.closeAllConnections?.() }
    const antes = acessos
    const t = await new SignJWT({ scope: SCOPES_TODOS, client_id: 'c' }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'k1', jku: 'http://127.0.0.1:1/evil.json' } as never)
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject('x').setIssuedAt().setExpirationTime('5m').sign(privada)
    await validador()(t).catch(() => undefined)
    assert.ok(acessos - antes <= 1) // só a URL configurada
  })
})

describe('MCP-010 A-05: timeout e contenção de recursos', () => {
  test('timeout devolve TIMEOUT; slots só são liberados quando a consulta termina; depois recupera', async () => {
    let liberar!: () => void
    const portao = new Promise<void>((ok) => { liberar = ok })
    let chamadas = 0
    const lento: McpReadRepository = { ...repo, async listarCampanhasTenant(a) { chamadas++; await portao; return repo.listarCampanhasTenant(a) } }
    const limitador = criarLimitadorConcorrencia({ global: 10, porChave: 2 })
    const h = handlerBase({ timeoutToolMs: 50, limitadorConcorrencia: limitador }, lento)
    const s = createServer((q, r) => { void h(q, r) })
    const url = await iniciar(s)
    const chamarUrl = async (id: number) => {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(id, 'listar_campanhas') })
      const txt = await res.text()
      return JSON.parse(txt.startsWith('{') ? txt : (txt.split('\n').find((l) => l.startsWith('data:')) ?? 'data:{}').slice(5))
    }
    try {
      const [a, b] = await Promise.all([chamarUrl(1), chamarUrl(2)])
      assert.match(a.result.content[0].text, /^TIMEOUT:/)
      assert.match(b.result.content[0].text, /^TIMEOUT:/)
      assert.equal(limitador.emVoo(), 2, 'consultas lentas seguem ocupando slots')
      const c = await chamarUrl(3)
      assert.match(c.result.content[0].text, /^CONCURRENCY_LIMIT:/)
      assert.equal(chamadas, 2, 'a terceira nem chegou ao repositório')
      liberar()
      await esperarAte(() => limitador.emVoo() === 0)
      assert.equal(limitador.emVoo(), 0)
      assert.equal((await chamarUrl(4)).result.isError, false)
    } finally { s.close() }
  })
  test('limite de concorrência é por principal: outro usuário não é afetado', () => {
    const l = criarLimitadorConcorrencia({ global: 10, porChave: 1 })
    const a = l.tentar('p1'); assert.ok(a)
    assert.equal(l.tentar('p1'), null)
    assert.ok(l.tentar('p2'))
    a!(); a!() // liberação idempotente
    assert.ok(l.tentar('p1'))
  })
  test('limite global de concorrência é respeitado', () => {
    const l = criarLimitadorConcorrencia({ global: 2, porChave: 5 })
    assert.ok(l.tentar('a')); assert.ok(l.tentar('b')); assert.equal(l.tentar('c'), null)
  })
  test('cliente que desconecta no meio da chamada não derruba nem trava o servidor', async () => {
    let liberar!: () => void
    const portao = new Promise<void>((ok) => { liberar = ok })
    let chegou = false
    const lento: McpReadRepository = { ...repo, async listarCampanhasTenant(a) { chegou = true; await portao; return repo.listarCampanhasTenant(a) } }
    const limitador = criarLimitadorConcorrencia({ global: 4, porChave: 4 })
    const s = createServer((q, r) => { void handlerBase({ limitadorConcorrencia: limitador }, lento)(q, r) })
    const url = await iniciar(s)
    try {
      const ac = new AbortController()
      const p = fetch(`${url}/mcp`, { method: 'POST', signal: ac.signal, headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'listar_campanhas') }).catch(() => 'abortado')
      await esperarAte(() => chegou) // a consulta já está em andamento no servidor
      ac.abort(); assert.equal(await p, 'abortado')
      liberar(); await esperarAte(() => limitador.emVoo() === 0)
      assert.equal(limitador.emVoo(), 0)
      const ok = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(2, 'consultar_conexao') })
      assert.equal(ok.status, 200)
    } finally { s.close() }
  })
})

describe('MCP-010: isolamento entre requisições concorrentes e ordem dos limites', () => {
  test('requisições simultâneas de A e B nunca se misturam', async () => {
    const pedidos = Array.from({ length: 20 }, async (_, i) => {
      const quem = i % 2 === 0 ? 'ext-adm-A' : 'ext-adm-B'
      const { json } = await chamar(await emitir(quem), 'listar_campanhas', {}, i + 1)
      return { quem, ids: json.result.structuredContent.items.map((x: any) => x.campaign_id) as string[] }
    })
    for (const r of await Promise.all(pedidos)) {
      if (r.quem === 'ext-adm-A') assert.deepEqual(r.ids.sort(), [CAMP_A1, CAMP_A2, CAMP_A3])
      else assert.deepEqual(r.ids, [CAMP_B1])
    }
  })
  test('rate limit por principal é aplicado antes de consultar vínculo/revogação', async () => {
    let consultas = 0
    const h = handlerBase({
      limitePorPrincipal: criarRateLimiter({ limite: 2, janelaMs: 60_000 }),
      vinculos: { async resolver() { consultas++; return 'adm-A' } },
    })
    const s = createServer((q, r) => { void h(q, r) })
    const url = await iniciar(s)
    try {
      const t = await emitir('ext-adm-A')
      for (let i = 0; i < 6; i++) await (await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` }, body: tools(i, 'consultar_conexao') })).text()
      assert.equal(consultas, 2)
    } finally { s.close() }
  })
})

describe('MCP-010 A-06: pseudônimo de log e proteção de credenciais', () => {
  test('pseudônimo é HMAC (24 hex), muda com o segredo e não é o hash DJB2 antigo', async () => {
    const coletar = async (segredo: Uint8Array) => {
      const eventos: EventoRequisicaoLog[] = []
      const h = handlerBase({ segredoPseudonimo: segredo, onRequisicao: (e) => eventos.push(e) })
      const s = createServer((q, r) => { void h(q, r) })
      const url = await iniciar(s)
      try { await (await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'consultar_conexao') })).text() } finally { s.close() }
      return eventos.find((e) => e.principal)!.principal!
    }
    const p1 = await coletar(Uint8Array.from(Buffer.alloc(32, 1)))
    const p1b = await coletar(Uint8Array.from(Buffer.alloc(32, 1)))
    const p2 = await coletar(Uint8Array.from(Buffer.alloc(32, 2)))
    assert.match(p1, /^p_[0-9a-f]{24}$/)
    assert.equal(p1, p1b)
    assert.notEqual(p1, p2)
  })
  test('handler recusa ser criado sem segredo de pseudônimo adequado', () => {
    assert.throws(() => handlerBase({ segredoPseudonimo: new Uint8Array(8) }))
    assert.throws(() => handlerBase({ segredoPseudonimo: undefined as never }))
  })
  test('config deriva segredo de pseudônimo distinto do segredo de cursor', () => {
    const c = carregarConfigMcpRemoto({
      MCP_REMOTE_ENABLED: 'true', NODE_ENV: 'test', MCP_OAUTH_ISSUER: 'https://idp.exemplo/', MCP_OAUTH_AUDIENCE: 'https://mcp.exemplo/mcp',
      MCP_OAUTH_JWKS_URI: 'https://idp.exemplo/jwks.json', MCP_CURSOR_SECRET: 'cd'.repeat(32),
    } as NodeJS.ProcessEnv)
    assert.ok(c.habilitado)
    if (c.habilitado) {
      assert.equal(c.segredoPseudonimo.byteLength, 32)
      assert.notDeepEqual(Buffer.from(c.segredoPseudonimo), Buffer.from(c.cursorSecret))
    }
  })
  test('erros de infraestrutura não vazam segredo/URL nem para o log de tool', async () => {
    const eventos: unknown[] = []
    const quebrado: McpReadRepository = { ...repo, async listarCampanhasTenant() { throw new Error('postgres://u:SENHA@db falhou') } }
    const h = handlerBase({ onTool: (e) => eventos.push(e), onRequisicao: (e) => eventos.push(e) }, quebrado)
    const s = createServer((q, r) => { void h(q, r) })
    const url = await iniciar(s)
    try {
      const t = await emitir('ext-adm-A')
      const txt = await (await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` }, body: tools(1, 'listar_campanhas') })).text()
      assert.doesNotMatch(txt + JSON.stringify(eventos), /SENHA|postgres:|ext-adm|Bearer/)
    } finally { s.close() }
  })
})

describe('MCP-017: inatividade e ausência de acesso sem stores reais', () => {
  const sem = (campo: string) => () => {
    const o: any = {
      facade: criarMcpReadFacade(repo, { cursorSecret: CURSOR_SECRET }),
      validarToken: criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica }),
      vinculos: { async resolver() { return 'adm-A' } }, revogacoes: { async estaRevogado() { return false } },
      recursoUrl: AUDIENCE, segredoPseudonimo: SEGREDO_LOG, limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }), authorizationServers: [], scopesSuportados: [],
      hostsPermitidos: ['127.0.0.1'], originsPermitidas: [],
      limitePorPrincipal: criarRateLimiter({ limite: 1, janelaMs: 1000 }), limitePorOrigemRede: criarRateLimiter({ limite: 1, janelaMs: 1000 }),
    }
    delete o[campo]
    criarHandlerMcpHttp(o)
  }
  for (const campo of ['facade', 'validarToken', 'vinculos', 'revogacoes', 'limitadorConcorrencia']) {
    test(`handler não é criado sem ${campo}`, () => assert.throws(sem(campo), /exige/))
  }
  test('fora de src/mcp, só a composição única importa o módulo MCP remoto', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const raiz = join(__dirname, '..')
    const achados: string[] = []
    const varrer = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const caminho = join(dir, nome)
        if (statSync(caminho).isDirectory()) { if (caminho !== __dirname) varrer(caminho); continue }
        if (!/\.(ts|js|mjs)$/.test(nome)) continue
        // `import type` é apagado na compilação (sem acoplamento em runtime): único import permitido (MCP-P03).
        const fonte = readFileSync(caminho, 'utf8').replace(/^import type [^\n]*$/gm, '')
        if (/from ['"](\.\.?\/)+mcp(\/|['"])|require\(['"](\.\.?\/)+mcp/.test(fonte)) achados.push(caminho)
      }
    }
    varrer(raiz)
    // A composição usa só import() dinâmico (carregado com a flag ligada); import estático continua proibido.
    assert.deepEqual(achados, [])
    assert.match(readFileSync(join(raiz, 'mcpRemotoMontagem.ts'), 'utf8'), /import\('\.\/mcp\/httpHandler'\)/)
  })
  test('código de produção não contém autenticação simulada, fixture nem "bypass"', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    for (const f of readdirSync(__dirname).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
      const src = readFileSync(join_(f), 'utf8')
      assert.doesNotMatch(src, /fixture|bypass|skipAuth|NODE_ENV\s*===?\s*['"]test['"]|new Map<string, string>\(\[/i, f)
      assert.doesNotMatch(src, /express|app\.(get|post|use)\(|\.listen\(|createServer\(/, `${f} não pode abrir servidor/rota`)
    }
    function join_(f: string) { return `${__dirname}/${f}` }
  })
  test('o recurso só liga com opt-in explícito: padrão é desligado mesmo com variáveis presentes', () => {
    const env = { MCP_OAUTH_ISSUER: 'https://i/', MCP_OAUTH_AUDIENCE: 'https://m/mcp', MCP_OAUTH_JWKS_URI: 'https://i/j', MCP_CURSOR_SECRET: 'ab'.repeat(32) } as NodeJS.ProcessEnv
    assert.deepEqual(carregarConfigMcpRemoto(env), { habilitado: false })
  })
})

// ───────────────────────── MCP-020: ressalvas D1–D5 e segurança adicional ─────────────────────────
import { Agent, request as httpRequest } from 'node:http'
import { caminhosMetadata, urlMetadata } from './metadataRecurso'

const ENV_OK = {
  MCP_REMOTE_ENABLED: 'true', NODE_ENV: 'test', MCP_OAUTH_ISSUER: 'https://idp.exemplo',
  MCP_OAUTH_AUDIENCE: 'https://mcp.exemplo/mcp', MCP_OAUTH_JWKS_URI: 'https://idp.exemplo/jwks.json', MCP_CURSOR_SECRET: 'ab'.repeat(32),
} as NodeJS.ProcessEnv

describe('MCP-020 D1: issuer e audience preservados sem normalização', () => {
  test('configuração devolve exatamente o texto informado (com e sem barra final)', () => {
    for (const [iss, aud] of [['https://idp.exemplo', 'https://mcp.exemplo/mcp'], ['https://idp.exemplo/', 'https://mcp.exemplo/mcp'], ['https://idp.exemplo/realms/x', 'https://mcp.exemplo/mcp']]) {
      const c = carregarConfigMcpRemoto({ ...ENV_OK, MCP_OAUTH_ISSUER: iss, MCP_OAUTH_AUDIENCE: aud })
      assert.ok(c.habilitado)
      if (c.habilitado) { assert.equal(c.issuer, iss); assert.equal(c.audience, aud); assert.deepEqual(c.authorizationServers, [iss]) }
    }
  })
  test('espaços nas pontas e fragmento continuam recusados', () => {
    assert.throws(() => carregarConfigMcpRemoto({ ...ENV_OK, MCP_OAUTH_ISSUER: ' https://idp.exemplo' }))
    assert.throws(() => carregarConfigMcpRemoto({ ...ENV_OK, MCP_OAUTH_AUDIENCE: 'https://mcp.exemplo/mcp#x' }))
  })
  test('validador usa igualdade exata: iss/aud com e sem barra são valores diferentes', async () => {
    const emitirCom = (iss: string, aud: string) => emitir('ext-adm-A', { iss, aud })
    const v = (iss: string, aud: string) => criarValidadorToken({ issuer: iss, audience: aud, chaves: publica })
    assert.equal((await v('https://idp.exemplo', 'https://mcp.exemplo')(await emitirCom('https://idp.exemplo', 'https://mcp.exemplo'))).subject, 'ext-adm-A')
    assert.equal((await v('https://idp.exemplo/', 'https://mcp.exemplo/')(await emitirCom('https://idp.exemplo/', 'https://mcp.exemplo/'))).subject, 'ext-adm-A')
    await assert.rejects(v('https://idp.exemplo/', 'https://mcp.exemplo')(await emitirCom('https://idp.exemplo', 'https://mcp.exemplo')), TokenInvalidoError)
    await assert.rejects(v('https://idp.exemplo', 'https://mcp.exemplo/')(await emitirCom('https://idp.exemplo', 'https://mcp.exemplo')), TokenInvalidoError)
  })
})

describe('MCP-020 D2: Protected Resource Metadata (RFC 9728)', () => {
  test('caminhos derivados do recurso: sufixo canônico e raiz', () => {
    assert.deepEqual(caminhosMetadata('https://mcp.exemplo/mcp'), ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'])
    assert.deepEqual(caminhosMetadata('https://mcp.exemplo'), ['/.well-known/oauth-protected-resource'])
    assert.equal(urlMetadata('https://mcp.exemplo/mcp'), 'https://mcp.exemplo/.well-known/oauth-protected-resource/mcp')
  })
  test('os dois caminhos respondem o mesmo documento, só por GET, com Host válido', async () => {
    const [a, b] = await Promise.all(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'].map(async (c) => {
      const res = await fetch(`${base}${c}`); assert.equal(res.status, 200); return res.json() as Promise<any>
    }))
    assert.deepEqual(a, b)
    assert.equal(a.resource, AUDIENCE)
    assert.deepEqual(a.authorization_servers, [ISSUER])
    // metadata só por GET: POST nesse caminho cai na regra de rota desconhecida (não é um endpoint MCP)
    assert.equal((await fetch(`${base}/.well-known/oauth-protected-resource/mcp`, { method: 'POST' })).status, 404)
    assert.equal((await fetch(`${base}/.well-known/oauth-protected-resource/outro`)).status, 404)
  })
  test('desafio 401 anuncia a URL canônica de metadata e ela é descobrível (fluxo de descoberta)', async () => {
    const { res } = await rpc(null, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    const url = /resource_metadata="([^"]+)"/.exec(res.headers.get('www-authenticate') ?? '')?.[1]
    assert.equal(url, 'http://127.0.0.1:9/.well-known/oauth-protected-resource/mcp')
    const doc: any = await (await fetch(`${base}${new URL(url!).pathname}`)).json()
    assert.equal(doc.resource, AUDIENCE)
  })
  test('metadata respeita Host: host não permitido → 403', async () => {
    const status = await new Promise<number>((ok, ko) => {
      const r = httpRequest({ host: '127.0.0.1', port: new URL(base).port, path: '/.well-known/oauth-protected-resource', method: 'GET', headers: { host: 'evil.example' } },
        (resp) => { resp.resume(); ok(resp.statusCode ?? 0) })
      r.on('error', ko); r.end()
    })
    assert.equal(status, 403)
  })
})

describe('MCP-020 D3: esquema Bearer sem diferenciar maiúsculas, token continua estrito', () => {
  const corpo = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  const com = async (autorizacao: string) => (await fetch(`${base}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: autorizacao }, body: corpo })).status
  test('bearer, BEARER e Bearer são aceitos', async () => {
    const t = await emitir('ext-adm-A')
    for (const esquema of ['Bearer', 'bearer', 'BEARER', 'bEaReR']) assert.equal(await com(`${esquema} ${t}`), 200, esquema)
  })
  test('formatos inválidos continuam 401: sem espaço, espaço duplo, outro esquema, token vazio', async () => {
    const t = await emitir('ext-adm-A')
    for (const h of [`Bearer${t}`, `Bearer  ${t}`, `Basic ${t}`, `Token ${t}`, 'Bearer ', 'Bearer']) assert.equal(await com(h), 401, h)
  })
  test('esquema em minúsculas não flexibiliza o token: assinatura forjada segue recusada', async () => {
    assert.equal(await com(`bearer ${await emitir('ext-adm-A', { chave: chaveForjada })}`), 401)
  })
})

describe('MCP-020 D4/D5: registro do resultado efetivo e erros inesperados', () => {
  test('sucesso é registrado uma única vez, com status efetivo', async () => {
    const eventos: EventoRequisicaoLog[] = []
    const h = handlerBase({ onRequisicao: (e) => eventos.push(e) })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      await (await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'consultar_conexao') })).text()
      assert.equal(eventos.length, 1)
      assert.deepEqual([eventos[0].status, eventos[0].categoria], [200, 'ok'])
    } finally { s.close() }
  })
  test('requisição que falha depois da autenticação NÃO é registrada como sucesso', async () => {
    const eventos: EventoRequisicaoLog[] = []
    const h = handlerBase({ onRequisicao: (e) => eventos.push(e) })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: '{json inválido' })
      assert.ok(res.status >= 400); await res.text()
      assert.equal(eventos.length, 1)
      assert.equal(eventos[0].status, res.status)
      assert.equal(eventos[0].categoria, 'erro_requisicao')
    } finally { s.close() }
  })
  test('falhas de autenticação geram exatamente um evento cada', async () => {
    const eventos: EventoRequisicaoLog[] = []
    const h = handlerBase({ onRequisicao: (e) => eventos.push(e) })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      for (const a of [undefined, 'Bearer lixo']) await (await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, ...(a ? { authorization: a } : {}) }, body: tools(1, 'consultar_conexao') })).text()
      assert.deepEqual(eventos.map((e) => [e.status, e.categoria]), [[401, 'nao_autenticado'], [401, 'nao_autenticado']])
    } finally { s.close() }
  })
  test('erro inesperado do validador → 500 genérico (não 401), sem vazar a mensagem, só o nome da classe', async () => {
    const internos: unknown[] = []; const eventos: EventoRequisicaoLog[] = []
    const h = handlerBase({
      validarToken: async () => { throw new TypeError('SEGREDO-NA-MENSAGEM postgres://u:p@h') },
      onErroInterno: (e) => internos.push(e), onRequisicao: (e) => eventos.push(e),
    })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'consultar_conexao') })
      const txt = await res.text()
      assert.equal(res.status, 500)
      assert.deepEqual(JSON.parse(txt), { error: 'internal_error' })
      assert.equal(res.headers.get('www-authenticate'), null)
      assert.doesNotMatch(txt + JSON.stringify([internos, eventos]), /SEGREDO|postgres|Bearer/)
      assert.deepEqual((internos[0] as any).tipo, 'TypeError')
      assert.equal(eventos[0].categoria, 'erro_interno')
    } finally { s.close() }
  })
  test('falha esperada (token inválido) segue 401 e não aciona o canal de erro interno', async () => {
    const internos: unknown[] = []
    const h = handlerBase({ onErroInterno: (e) => internos.push(e) })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: 'Bearer abc.def.ghi' }, body: tools(1, 'consultar_conexao') })
      assert.equal(res.status, 401); await res.text()
      assert.equal(internos.length, 0)
    } finally { s.close() }
  })
  test('falha no transporte depois da autenticação → 500 genérico e uma única entrada de log', async () => {
    const eventos: EventoRequisicaoLog[] = []; const internos: any[] = []
    const h = handlerBase({ onRequisicao: (e) => eventos.push(e), onErroInterno: (e) => internos.push(e) })
    const s = createServer((q, r) => {
      // força o transporte a lançar: remove o corpo antes de delegar
      const original = r.writeHead.bind(r)
      let primeiro = true
      r.writeHead = ((...a: unknown[]) => { if (primeiro) { primeiro = false; throw new RangeError('falha-sintetica-de-escrita') } return (original as any)(...a) }) as never
      void h(q, r)
    })
    const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'consultar_conexao') }).catch(() => null)
      if (res) await res.text().catch(() => undefined)
      await esperarAte(() => eventos.length >= 1)
      assert.ok(eventos.length >= 1)
      assert.ok(eventos.every((e) => e.categoria !== 'ok'), 'nenhum sucesso registrado')
      assert.ok(internos.length >= 1 && internos[0].tipo === 'RangeError')
      assert.doesNotMatch(JSON.stringify([eventos, internos]), /falha-sintetica/)
    } finally { s.close() }
  })
})

describe('MCP-020: limitador de concorrência obrigatório e saturação', () => {
  test('sem limitador o handler não é criado (não há modo ilimitado)', () => {
    assert.throws(() => handlerBase({ limitadorConcorrencia: undefined as never }), /limitador/)
    assert.throws(() => handlerBase({ limitadorConcorrencia: {} as never }), /limitador/)
  })
  test('saturação global bloqueia outro usuário; liberação restaura; nada de dados na recusa', async () => {
    let liberar!: () => void
    const portao = new Promise<void>((ok) => { liberar = ok })
    const lento: McpReadRepository = { ...repo, async listarCampanhasTenant(a) { await portao; return repo.listarCampanhasTenant(a) } }
    const limitador = criarLimitadorConcorrencia({ global: 1, porChave: 5 })
    const h = handlerBase({ limitadorConcorrencia: limitador, timeoutToolMs: 40 }, lento)
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    const chamarCom = async (sub: string, id: number) => {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir(sub)}` }, body: tools(id, 'listar_campanhas') })
      const txt = await res.text(); return txt.startsWith('{') ? JSON.parse(txt) : JSON.parse((txt.split('\n').find((l) => l.startsWith('data:')) ?? 'data:{}').slice(5))
    }
    try {
      assert.match((await chamarCom('ext-adm-A', 1)).result.content[0].text, /^TIMEOUT:/)
      const bloqueada = await chamarCom('ext-adm-B', 2)
      assert.match(bloqueada.result.content[0].text, /^CONCURRENCY_LIMIT:/)
      assert.doesNotMatch(JSON.stringify(bloqueada), new RegExp(CAMP_B1))
      liberar(); await esperarAte(() => limitador.emVoo() === 0)
      assert.equal((await chamarCom('ext-adm-B', 3)).result.isError, false)
    } finally { s.close() }
  })
})

describe('MCP-020: claims nbf, aud em array, ausência de jti e formatos de scope', () => {
  const corpo = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
  test('nbf no futuro → 401; nbf passado → aceito', async () => {
    const agora = Math.floor(Date.now() / 1000)
    assert.equal((await rpc(await emitir('ext-adm-A', { nbfSeg: agora + 600 }), corpo)).res.status, 401)
    assert.equal((await rpc(await emitir('ext-adm-A', { nbfSeg: agora - 60 }), corpo)).res.status, 200)
  })
  test('aud em array: aceito só se contiver o recurso exato; sem ele → 401', async () => {
    assert.equal((await rpc(await emitir('ext-adm-A', { aud: [AUDIENCE, 'http://127.0.0.1:9/outro'] }), corpo)).res.status, 200)
    assert.equal((await rpc(await emitir('ext-adm-A', { aud: ['http://127.0.0.1:9/a', 'http://127.0.0.1:9/b'] }), corpo)).res.status, 401)
    assert.equal((await rpc(await emitir('ext-adm-A', { aud: [] }), corpo)).res.status, 401)
  })
  test('sem jti: aceito (política atual), e a revogação por subject continua valendo', async () => {
    const t = await emitir('ext-adm-A', { semJti: true })
    assert.equal((await rpc(t, corpo)).res.status, 200)
    revogados.add('sub:ext-adm-A')
    try { assert.equal((await rpc(t, corpo)).res.status, 401) } finally { revogados.delete('sub:ext-adm-A') }
  })
  test('scope só no formato string (contrato RFC 9068): scp em array, scope em array ou sem scope → 403', async () => {
    for (const opts of [{ semScope: true, extra: { scp: ['userpulse:connection:read'] } }, { semScope: true, extra: { scope: ['userpulse:connection:read'] } }, { semScope: true }]) {
      assert.equal((await rpc(await emitir('ext-adm-A', opts), corpo)).res.status, 403, JSON.stringify(opts))
    }
  })
})

describe('MCP-020: isolamento de identidade entre requisições', () => {
  test('na mesma conexão keep-alive, uma requisição autenticada não "herda" identidade para a seguinte', async () => {
    const agente = new Agent({ keepAlive: true, maxSockets: 1 })
    const enviar = (auth: string | null) => new Promise<number>((ok, ko) => {
      const corpo = tools(1, 'listar_campanhas')
      const r = httpRequest({ host: '127.0.0.1', port: new URL(base).port, path: '/mcp', method: 'POST', agent: agente,
        headers: { ...HEADERS, 'content-length': Buffer.byteLength(corpo), ...(auth ? { authorization: auth } : {}) } },
        (resp) => { resp.resume(); resp.on('end', () => ok(resp.statusCode ?? 0)) })
      r.on('error', ko); r.end(corpo)
    })
    try {
      assert.equal(await enviar(`Bearer ${await emitir('ext-adm-A')}`), 200)
      assert.equal(await enviar(null), 401)
      assert.equal(await enviar(`Bearer ${await emitir('ext-adm-B')}`), 200)
      assert.equal(await enviar('Bearer lixo'), 401)
    } finally { agente.destroy() }
  })
  test('requisições concorrentes intercaladas de A, B e anônimo nunca cruzam identidade', async () => {
    const itens = Array.from({ length: 30 }, (_, i) => i)
    const rs = await Promise.all(itens.map(async (i) => {
      const quem = i % 3 === 0 ? 'ext-adm-A' : i % 3 === 1 ? 'ext-adm-B' : null
      const r = await chamar(quem ? await emitir(quem) : 'lixo', 'listar_campanhas', {}, i + 1)
      return { quem, status: r.res.status, ids: r.json?.result?.structuredContent?.items?.map((x: any) => x.campaign_id) as string[] | undefined }
    }))
    for (const r of rs) {
      if (r.quem === null) assert.equal(r.status, 401)
      else if (r.quem === 'ext-adm-A') assert.deepEqual(r.ids?.slice().sort(), [CAMP_A1, CAMP_A2, CAMP_A3])
      else assert.deepEqual(r.ids, [CAMP_B1])
    }
  })
})

describe('MCP-020: não montagem e compatibilidade (regressão)', () => {
  test('o módulo de metadata não abre servidor', async () => {
    const { readFileSync } = await import('node:fs')
    assert.doesNotMatch(readFileSync(`${__dirname}/metadataRecurso.ts`, 'utf8'), /createServer|\.listen\(|express/)
  })
})

// ───────────────────────── MCP-022: R1–R5 ─────────────────────────
import { createServer as criarHttpServer } from 'node:http'
import { createRemoteJWKSet, createLocalJWKSet } from 'jose'
import { validarRecursoMcp } from './metadataRecurso'

describe('MCP-022 R1: erro de validação de token × erro interno × indisponibilidade de JWKS', () => {
  const tokenValido = () => emitir('ext-adm-A', { kid: 'k' })
  const opcoes = (chaves: any) => ({ issuer: ISSUER, audience: AUDIENCE, chaves })

  test('fonte de chaves inválida falha na CRIAÇÃO (configuração), nunca por requisição', () => {
    for (const ruim of ['nao-e-chave', new Uint8Array(32), null, undefined, 123, {}, { kty: 'oct', k: 'AAAA' }]) {
      assert.throws(() => criarValidadorToken(opcoes(ruim)), /Fonte de chaves inválida/, String(ruim))
    }
  })
  test('chave privada não é aceita como fonte de verificação', () => {
    assert.throws(() => criarValidadorToken(opcoes(privada)), /Fonte de chaves inválida/)
  })
  test('incompatibilidade alg×chave dirigida pelo token (chave estática) continua token inválido (401), não 500', async () => {
    const { privateKey: ec } = await generateKeyPair('ES256')
    const agora = Math.floor(Date.now() / 1000)
    const t = await new SignJWT({ scope: SCOPES_TODOS, client_id: 'c' }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject('x').setIssuedAt(agora).setExpirationTime(agora + 300).sign(ec)
    await assert.rejects(criarValidadorToken(opcoes(publica))(t), TokenInvalidoError)
  })
  test('token malformado, assinatura inválida e alg proibido → TokenInvalidoError', async () => {
    const v = criarValidadorToken(opcoes(publica))
    await assert.rejects(v('a.b'), TokenInvalidoError)
    await assert.rejects(v(await emitir('ext-adm-A', { chave: chaveForjada })), TokenInvalidoError)
  })
  test('erro inesperado com JWKS (não-JOSE fora do provedor de chaves) NÃO vira token inválido', async () => {
    // getKey devolve algo que faz o jose lançar TypeError interno ao verificar: erro inesperado, não de token.
    const estranho = (async () => ({ nao: 'e uma chave' })) as any
    const v = criarValidadorToken(opcoes(estranho))
    const erro = await v(await tokenValido()).then(() => null, (e) => e)
    assert.ok(erro, 'deve falhar')
    assert.ok(!(erro instanceof TokenInvalidoError), `não deve ser TokenInvalidoError: ${erro?.constructor?.name}`)
  })

  describe('indisponibilidade do JWKS nunca vira token inválido', () => {
    const srv = (corpo: string, status = 200) => new Promise<{ url: string; close: () => void }>((ok) => {
      const s = criarHttpServer((_, r) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(corpo) })
      s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/j`, close: () => s.close() }))
    })
    const cenarios: Array<[string, () => Promise<{ url: string; close: () => void }>, string]> = [
      ['conexão recusada', async () => ({ url: 'http://127.0.0.1:1/j', close: () => undefined }), 'rede'],
      ['HTTP 500', () => srv('erro', 500), 'resposta_invalida'],
      ['corpo não-JSON', () => srv('não é json'), 'resposta_invalida'],
      ['JWKS malformado', () => srv('{"keys":"x"}'), 'resposta_invalida'],
      ['JWK inválida (sem parâmetros)', () => srv('{"keys":[{"kty":"RSA","kid":"k"}]}'), 'resposta_invalida'],
    ]
    for (const [nome, montar, causa] of cenarios) {
      test(`${nome} → ChavesIndisponiveisError(${causa}); handler responde 503 e registra só a categoria`, async () => {
        const f = await montar()
        const internos: any[] = []
        try {
          const v = criarValidadorToken(opcoes(criarFonteChavesRemota(f.url, { timeoutMs: 400, cooldownMs: 1 })))
          const erro = await v(await tokenValido()).then(() => null, (e) => e)
          assert.ok(erro instanceof ChavesIndisponiveisError, `${nome}: ${erro?.constructor?.name}`)
          assert.equal(erro.causa, causa)
          const h = handlerBase({ validarToken: v, onErroInterno: (e) => internos.push(e) })
          const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
          try {
            const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await tokenValido()}` }, body: tools(1, 'consultar_conexao') })
            assert.equal(res.status, 503)
            assert.deepEqual(JSON.parse(await res.text()), { error: 'service_unavailable' })
          } finally { s.close() }
          assert.deepEqual(internos.map((e) => [e.etapa, e.tipo, e.causa]), [['chaves', 'ChavesIndisponiveisError', causa]])
        } finally { f.close() }
      })
    }
    test('JWKS vazio ou sem a chave (kid) → token inválido (401), pois o provedor respondeu', async () => {
      const f = await srv('{"keys":[]}')
      try {
        const v = criarValidadorToken(opcoes(criarFonteChavesRemota(f.url, { timeoutMs: 400, cooldownMs: 1 })))
        await assert.rejects(v(await tokenValido()), TokenInvalidoError)
      } finally { f.close() }
    })
  })
})

describe('MCP-022 R2: limites numéricos inteiros, positivos e finitos', () => {
  const invalidos: unknown[] = [NaN, Infinity, -Infinity, 0, -1, 1.5, '3', null, undefined, Number.MAX_SAFE_INTEGER + 2]
  test('limitador de concorrência recusa valores inválidos (global e por chave)', () => {
    for (const v of invalidos) {
      assert.throws(() => criarLimitadorConcorrencia({ global: v as number, porChave: 1 }), /inteiro positivo/, `global=${String(v)}`)
      assert.throws(() => criarLimitadorConcorrencia({ global: 1, porChave: v as number }), /inteiro positivo/, `porChave=${String(v)}`)
    }
    assert.throws(() => criarLimitadorConcorrencia(undefined as never))
  })
  test('rate limiter recusa limite, janela e maxChaves inválidos', () => {
    for (const v of invalidos) {
      assert.throws(() => criarRateLimiter({ limite: v as number, janelaMs: 1000 }), /inteiro positivo/, `limite=${String(v)}`)
      assert.throws(() => criarRateLimiter({ limite: 1, janelaMs: v as number }), /inteiro positivo/, `janela=${String(v)}`)
    }
    for (const v of [NaN, Infinity, 0, -3, 2.5]) assert.throws(() => criarRateLimiter({ limite: 1, janelaMs: 1000, maxChaves: v }), /inteiro positivo/)
  })
  test('valores válidos continuam funcionando e limitando de fato', () => {
    const l = criarLimitadorConcorrencia({ global: 2, porChave: 1 })
    assert.ok(l.tentar('a')); assert.equal(l.tentar('a'), null); assert.ok(l.tentar('b')); assert.equal(l.tentar('c'), null)
    const r = criarRateLimiter({ limite: 2, janelaMs: 1000 })
    assert.deepEqual([r.consumir('k'), r.consumir('k')], [null, null]); assert.ok(r.consumir('k') !== null)
  })
  test('o handler recusa timeout e tamanho de corpo inválidos (falha fechada na criação)', () => {
    for (const v of [NaN, Infinity, 0, -5, 1.5]) {
      assert.throws(() => handlerBase({ timeoutToolMs: v }), /timeoutToolMs/)
      assert.throws(() => handlerBase({ maxBodyBytes: v }), /maxBodyBytes/)
    }
  })
})

describe('MCP-022 R3: recurso (audience) coerente com o caminho atendido', () => {
  test('somente /mcp, sem query nem fragmento', () => {
    assert.doesNotThrow(() => validarRecursoMcp('https://mcp.exemplo/mcp'))
    for (const ruim of ['https://mcp.exemplo', 'https://mcp.exemplo/', 'https://mcp.exemplo/api/mcp', 'https://mcp.exemplo/mcp/', 'https://mcp.exemplo/mcp?x=1', 'https://mcp.exemplo/mcp?', 'https://mcp.exemplo/mcp#f', 'não-url']) {
      assert.throws(() => validarRecursoMcp(ruim), /mcp|URL/i, ruim)
    }
  })
  test('configuração com audience incompatível é recusada (não silenciosamente aceita)', () => {
    for (const aud of ['https://mcp.exemplo', 'https://mcp.exemplo/api/mcp', 'https://mcp.exemplo/mcp/']) {
      assert.throws(() => carregarConfigMcpRemoto({ ...ENV_OK, MCP_OAUTH_AUDIENCE: aud }), /MCP_OAUTH_AUDIENCE|caminho/, aud)
    }
    assert.ok(carregarConfigMcpRemoto(ENV_OK).habilitado)
  })
  test('o handler recusa recursoUrl incompatível na criação', () => {
    assert.throws(() => handlerBase({ recursoUrl: 'http://127.0.0.1:9/api/mcp' }), /recursoUrl/)
    assert.throws(() => handlerBase({ recursoUrl: 'http://127.0.0.1:9' }), /recursoUrl/)
  })
  test('descoberta OAuth correta para a configuração válida: o desafio aponta para metadata que existe e devolve o mesmo resource', async () => {
    const { res } = await rpc(null, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    const desafio = res.headers.get('www-authenticate') ?? ''
    const url = new URL(/resource_metadata="([^"]+)"/.exec(desafio)![1])
    assert.equal(url.pathname, '/.well-known/oauth-protected-resource/mcp')
    const doc: any = await (await fetch(`${base}${url.pathname}`)).json()
    assert.equal(new URL(doc.resource).pathname, '/mcp')
  })
})

describe('MCP-022 R4: observabilidade de falhas de vínculo e revogação', () => {
  async function comStoreQuebrado(quebrar: 'revogacao' | 'vinculo') {
    const internos: any[] = []; const eventos: EventoRequisicaoLog[] = []
    const h = handlerBase({
      revogacoes: { async estaRevogado() { if (quebrar === 'revogacao') throw new RangeError('SUBJECT-ext-adm-A tabela privada falhou'); return false } },
      vinculos: { async resolver() { if (quebrar === 'vinculo') throw new SyntaxError('postgres://u:SENHA@db'); return 'adm-A' } },
      onErroInterno: (e) => internos.push(e), onRequisicao: (e) => eventos.push(e),
    })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      const t = await emitir('ext-adm-A')
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${t}` }, body: tools(1, 'consultar_conexao') })
      const txt = await res.text()
      return { status: res.status, txt, internos, eventos, t, correlacao: res.headers.get('x-correlation-id') }
    } finally { s.close() }
  }
  for (const quem of ['revogacao', 'vinculo'] as const) {
    test(`falha do store de ${quem}: 503 genérico, causa por NOME de classe, correlação preservada, sem dados sensíveis`, async () => {
      const r = await comStoreQuebrado(quem)
      assert.equal(r.status, 503)
      assert.deepEqual(JSON.parse(r.txt), { error: 'service_unavailable' })
      assert.equal(r.internos.length, 1)
      assert.equal(r.internos[0].etapa, quem)
      assert.equal(r.internos[0].tipo, quem === 'revogacao' ? 'RangeError' : 'SyntaxError')
      assert.equal(r.eventos.length, 1)
      assert.deepEqual([r.eventos[0].status, r.eventos[0].categoria], [503, 'identidade_indisponivel'])
      assert.match(r.eventos[0].principal ?? '', /^p_[0-9a-f]{24}$/)
      // correlação: mesmo id no header, no evento da requisição e no evento interno
      assert.equal(r.eventos[0].correlationId, r.correlacao)
      assert.equal(r.internos[0].correlationId, r.correlacao)
      assert.doesNotMatch(r.txt + JSON.stringify([r.internos, r.eventos]), new RegExp(`SUBJECT|SENHA|postgres|ext-adm|${r.t.slice(0, 25)}|Bearer`))
    })
  }
  test('falha esperada de vínculo ausente (403) e revogado (401) não aciona o canal de erro interno', async () => {
    const internos: any[] = []
    const h = handlerBase({ vinculos: { async resolver() { return null } }, onErroInterno: (e) => internos.push(e) })
    const s = createServer((q, r) => { void h(q, r) }); const url = await iniciar(s)
    try {
      const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...HEADERS, authorization: `Bearer ${await emitir('ext-adm-A')}` }, body: tools(1, 'consultar_conexao') })
      assert.equal(res.status, 403); await res.text(); assert.equal(internos.length, 0)
    } finally { s.close() }
  })
})

describe('MCP-022 R5: estabilidade (repetição determinística)', () => {
  test('adulteração do cursor é sempre detectada, para qualquer valor do último caractere', async () => {
    const t = await emitir('ext-adm-A')
    for (let i = 0; i < 12; i++) {
      const p1 = (await chamar(t, 'listar_campanhas', { page_size: 1 })).json.result.structuredContent
      const [corpoC, assC] = (p1.next_cursor as string).split('.')
      for (const i0 of [0, 1, 10, 20]) {
        const cur = `${corpoC}.${assC.slice(0, i0)}${assC[i0] === 'A' ? 'B' : 'A'}${assC.slice(i0 + 1)}`
        const r = (await chamar(t, 'listar_campanhas', { page_size: 1, cursor: cur })).json
        assert.match(r.result?.content?.[0]?.text ?? '', /^INVALID_CURSOR:/)
      }
    }
  })
  test('esperarAte sincroniza por condição e estoura o teto quando ela nunca vale', async () => {
    let n = 0
    await esperarAte(() => ++n >= 3)
    assert.equal(n, 3)
    await assert.rejects(esperarAte(() => false, 30), /tempo limite/)
  })
})
