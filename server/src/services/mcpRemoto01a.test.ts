import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { describe, test } from 'node:test'
import { fixarOrigemConfigurada } from '../mcpRemotoMontagem'
import { carregarConfigMcpProprio } from './mcpRemotoConfig'
import { criarProviderOidcRemoto, TTL_ACCESS_TOKEN_REMOTO_S } from './mcpOidcProviderLocal'
import { criarRevogacaoOidcProprio } from './mcpOidcGrantService'
import { adminElegivelMcp, criarNegacaoPilotoMcp, type AdminPilotoMcp } from './mcpRemotoElegibilidade'
import { contextoMcpDeClaimsOAuthValidadas, criarMcpReadFacade, type McpReadRepository } from './mcpReadFacade'

const TENANT = '11111111-1111-4111-8111-111111111111'
const jwk = JSON.stringify(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' }))
const hex = () => randomBytes(32).toString('hex')
const env = (extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => ({
  MCP_REMOTE_ENABLED: 'true',
  MCP_OAUTH_ISSUER: 'https://app.example.com/oidc',
  MCP_OAUTH_AUDIENCE: 'https://app.example.com/mcp',
  MCP_OAUTH_CLIENT_ID: 'claude-code-piloto',
  MCP_OAUTH_REDIRECT_URI: 'http://localhost:8765/callback',
  MCP_PILOT_TENANT_ID: TENANT,
  MCP_OIDC_SIGNING_JWK: jwk,
  MCP_OIDC_COOKIE_KEY: hex(), MCP_OIDC_CSRF_KEY: hex(), MCP_OIDC_MASTER_KEY: hex(), MCP_CURSOR_SECRET: hex(),
  ...extra,
})

describe('configuração remota', () => {
  test('desligada por padrão, mesmo com variáveis presentes', () => {
    assert.deepEqual(carregarConfigMcpProprio(env({ MCP_REMOTE_ENABLED: undefined })), { habilitado: false })
  })
  test('completa é aceita', () => assert.equal(carregarConfigMcpProprio(env()).habilitado, true))
  const repetida = hex()
  const ruins: Array<[string, Record<string, string | undefined>]> = [
    ['sem tenant', { MCP_PILOT_TENANT_ID: undefined }],
    ['lista de tenants', { MCP_PILOT_TENANT_ID: `${TENANT},${TENANT}` }],
    ['issuer http', { MCP_OAUTH_ISSUER: 'http://app.example.com/oidc' }],
    ['audience de outra origem', { MCP_OAUTH_AUDIENCE: 'https://outro.example.com/mcp' }],
    ['redirect fora de loopback', { MCP_OAUTH_REDIRECT_URI: 'https://evil.example.com/callback' }],
    ['redirect sem porta', { MCP_OAUTH_REDIRECT_URI: 'http://localhost/callback' }],
    ['redirect com curinga', { MCP_OAUTH_REDIRECT_URI: 'http://localhost:8765/*' }],
    ['chaves repetidas', { MCP_OIDC_COOKIE_KEY: repetida, MCP_OIDC_CSRF_KEY: repetida }],
    ['chave de assinatura inválida', { MCP_OIDC_SIGNING_JWK: '{"kty":"oct"}' }],
  ]
  for (const [nome, extra] of ruins) test(`recusa: ${nome}`, () => assert.throws(() => carregarConfigMcpProprio(env(extra))))
})

test('redirect é exato (porta incluída) e o access token remoto dura 1h', async () => {
  const c = carregarConfigMcpProprio(env())
  assert.ok(c.habilitado)
  const provider = await criarProviderOidcRemoto({
    issuer: c.issuer, recurso: c.recurso, cliente: { clientId: c.clientId, redirectUri: c.redirectUri },
    jwks: { keys: [c.jwkPrivada] }, cookieKeys: [c.cookieKey], adapter: () => ({}),
  })
  const cliente = await provider.Client.find(c.clientId)
  assert.equal(cliente.redirectUriAllowed(c.redirectUri), true)
  assert.equal(cliente.redirectUriAllowed('http://localhost:9999/callback'), false)
  assert.equal(cliente.redirectUriAllowed('http://127.0.0.1:8765/callback'), false)
  assert.equal(TTL_ACCESS_TOKEN_REMOTO_S, 3600)
})

test('origem: Host diferente é recusado; cabeçalhos de encaminhamento do cliente são descartados', () => {
  assert.equal(fixarOrigemConfigurada({ headers: { host: 'evil.example.com' } }, 'app.example.com'), false)
  const req = { headers: { host: 'app.example.com', 'x-forwarded-host': 'evil', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-proto': 'http' } as Record<string, string> }
  assert.equal(fixarOrigemConfigurada(req, 'app.example.com'), true)
  assert.deepEqual(req.headers, { host: 'app.example.com', 'x-forwarded-proto': 'https' })
})

test('nome de campanha só com opt-in; o padrão não pede a coluna nem devolve o campo', async () => {
  const pedidos: Array<Record<string, unknown>> = []
  const repo: McpReadRepository = {
    buscarAdminAtual: async () => ({ id: 'a1', ativo: true, role: 'ADMIN', tenantId: 't', permissoesPersonalizadas: false, permissoes: [], acessoOperacional: true }),
    listarCampanhasTenant: async (args) => {
      pedidos.push(args)
      // A linha traz mais do que o contrato: nada além dos campos permitidos pode sair.
      return [{ id: 'c1', nome_interno: 'Nome sintético', status: 'ATIVA', data_inicio: null, data_fim: null, feedback_habilitado: true, criado_em: new Date(0), titulo: 'T', observacao: 'O', usuario_email: 'x@example.invalid' } as never]
    },
    buscarCampanhaTenant: async () => null,
    agregarIndicadoresCampanha: async () => ({ visualizacoes: 0, cliquesCta: 0, confirmacoesLeitura: 0, respostasNpsPorNota: {} }),
  }
  const ctx = contextoMcpDeClaimsOAuthValidadas({ sub: 'a1', scopes: ['userpulse:campaigns:read'] })
  const BASE = ['campaign_id', 'criado_em', 'data_fim', 'data_inicio', 'feedback_habilitado', 'status']
  const padrao = await criarMcpReadFacade(repo, { cursorSecret: Buffer.alloc(32, 1) }).listarCampanhas(ctx)
  assert.deepEqual(Object.keys(padrao.items[0]).sort(), BASE)
  assert.equal('incluirNome' in pedidos[0], false)
  const piloto = await criarMcpReadFacade(repo, { cursorSecret: Buffer.alloc(32, 1), incluirNomeCampanha: true }).listarCampanhas(ctx)
  assert.deepEqual(Object.keys(piloto.items[0]).sort(), [...BASE, 'nome'].sort())
  assert.equal(pedidos[1].incluirNome, true)
})

const admin = (o: Partial<AdminPilotoMcp> = {}): AdminPilotoMcp => ({
  ativo: true, role: 'ADMIN', tenant_id: TENANT, senha_temporaria: false, senha_alterada_em: null,
  permissoes_personalizadas: false, permissoes: [],
  tenant: { status: 'ACTIVE', trial_fim: null, licenca_fim: null } as AdminPilotoMcp['tenant'], ...o,
})

describe('elegibilidade do piloto', () => {
  test('tenant, papel, atividade, senha temporária, permissão e trial', () => {
    assert.equal(adminElegivelMcp(admin(), TENANT), true)
    for (const o of [
      { tenant_id: 'outro' }, { role: 'EDITOR' }, { role: 'SUPER_ADMIN' }, { ativo: false }, { senha_temporaria: true },
      { permissoes_personalizadas: true, permissoes: [] },
      { tenant: { status: 'TRIAL', trial_fim: new Date(0), licenca_fim: null } as AdminPilotoMcp['tenant'] },
    ]) assert.equal(adminElegivelMcp(admin(o), TENANT), false, JSON.stringify(o))
    assert.equal(adminElegivelMcp(null, TENANT), false)
  })

  const IAT = 1_800_000_000
  const consulta = { issuer: 'i', subject: 'a1', jti: null, clientId: 'c', grantId: 'g1', scopes: ['s'] }
  let leiturasDeGrant = 0
  const store = (o: { admin?: AdminPilotoMcp | null; iat?: number; semGrant?: boolean } = {}) => criarRevogacaoOidcProprio(
    {
      issuer: 'i', recurso: 'r', clientId: 'c',
      provider: {
        Grant: {
          find: async () => { leiturasDeGrant++; return o.semGrant ? undefined : { accountId: 'a1', clientId: 'c', iat: 'iat' in o ? o.iat : IAT, getResourceScope: () => 's' } },
          adapter: { destroy: async () => undefined, revokeByGrantId: async () => undefined },
        },
      },
    },
    criarNegacaoPilotoMcp({ carregarAdmin: async () => (o.admin === undefined ? admin() : o.admin), tenantId: TENANT }),
  )

  test('Grant vivo de admin elegível vale, com UMA leitura do Grant', async () => {
    leiturasDeGrant = 0
    assert.equal(await store().estaRevogado(consulta), false)
    assert.equal(leiturasDeGrant, 1)
  })
  test('nega: grant ausente, sem admin, sem iat e senha trocada depois do Grant', async () => {
    for (const s of [
      store({ semGrant: true }), store({ admin: null }), store({ iat: undefined }),
      store({ admin: admin({ senha_alterada_em: new Date(IAT * 1000 + 500) }) }),
    ]) assert.equal(await s.estaRevogado(consulta), true)
  })
  test('senha trocada antes do Grant não revoga', async () => {
    assert.equal(await store({ admin: admin({ senha_alterada_em: new Date((IAT - 10) * 1000) }) }).estaRevogado(consulta), false)
  })
})
