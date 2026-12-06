import assert from 'node:assert/strict'
import test from 'node:test'
import {
  contextoMcpDeClaimsOAuthValidadas,
  criarMcpReadFacade,
  McpReadError,
  type AdminMcpAtual,
  type AgregadoCampanhaMcp,
  type CampanhaMcpIndicadoresConfig,
  type CampanhaMcpLinha,
  type McpReadRepository,
} from './mcpReadFacade'

const AGORA = new Date('2026-12-05T12:00:00.000Z')
const CAMPANHA_A1 = '11111111-1111-4111-8111-111111111111'
const CAMPANHA_A2 = '11111111-1111-4111-8111-111111111112'
const CAMPANHA_A3 = '11111111-1111-4111-8111-111111111113'
const CAMPANHA_B1 = '22222222-2222-4222-8222-222222222221'

function campaign(
  id: string,
  status: CampanhaMcpLinha['status'],
  createdAt: string,
  extra: Record<string, unknown> = {},
): CampanhaMcpLinha {
  return {
    id,
    status,
    data_inicio: null,
    data_fim: null,
    feedback_habilitado: true,
    criado_em: new Date(createdAt),
    ...extra,
  } as CampanhaMcpLinha
}

function admin(
  id: string,
  tenantId: string,
  role: AdminMcpAtual['role'],
  options: Partial<AdminMcpAtual> = {},
): AdminMcpAtual {
  return {
    id,
    ativo: true,
    role,
    tenantId,
    permissoesPersonalizadas: false,
    permissoes: [],
    acessoOperacional: true,
    ...options,
  }
}

function aggregated(overrides: Partial<AgregadoCampanhaMcp> = {}): AgregadoCampanhaMcp {
  return {
    visualizacoes: 125,
    cliquesCta: 18,
    confirmacoesLeitura: 7,
    respostasNpsPorNota: { 5: 1, 6: 1, 7: 2, 8: 3, 9: 2, 10: 3 },
    ...overrides,
  }
}

class FakeMcpReadRepository implements McpReadRepository {
  admins = new Map<string, AdminMcpAtual>()
  rows = new Map<string, CampanhaMcpLinha[]>()
  campaigns = new Map<string, CampanhaMcpIndicadoresConfig>()
  aggregates = new Map<string, AgregadoCampanhaMcp>()
  listCalls: Array<{ tenantId: string; status?: string; take: number }> = []
  metricCalls: Array<{ campaignId: string; tenantId: string; excluirSuperUsuario: true }> = []

  async buscarAdminAtual(adminUserId: string) {
    return this.admins.get(adminUserId) ?? null
  }

  async listarCampanhasTenant(args: {
    tenantId: string
    status?: CampanhaMcpLinha['status']
    take: number
    depoisDe?: { criadoEm: Date; id: string }
  }) {
    this.listCalls.push({ tenantId: args.tenantId, status: args.status, take: args.take })
    return (this.rows.get(args.tenantId) ?? [])
      .filter((row) => args.status === undefined || row.status === args.status)
      .filter((row) => !args.depoisDe
        || row.criado_em < args.depoisDe.criadoEm
        || (row.criado_em.getTime() === args.depoisDe.criadoEm.getTime() && row.id < args.depoisDe.id))
      .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime() || b.id.localeCompare(a.id))
      .slice(0, args.take)
  }

  async buscarCampanhaTenant(campaignId: string, tenantId: string) {
    const row = this.campaigns.get(campaignId)
    return row?.id === campaignId && this.rows.get(tenantId)?.some((item) => item.id === campaignId) ? row : null
  }

  async agregarIndicadoresCampanha(args: {
    campaignId: string
    tenantId: string
    inicio: Date
    fim: Date
    excluirSuperUsuario: true
  }) {
    this.metricCalls.push({
      campaignId: args.campaignId,
      tenantId: args.tenantId,
      excluirSuperUsuario: args.excluirSuperUsuario,
    })
    return this.aggregates.get(args.campaignId) ?? aggregated({
      visualizacoes: 0,
      cliquesCta: 0,
      confirmacoesLeitura: 0,
      respostasNpsPorNota: {},
    })
  }
}

function makeFixture() {
  const repository = new FakeMcpReadRepository()
  repository.admins.set('admin-a', admin('admin-a', 'tenant-a', 'ADMIN'))
  repository.admins.set('editor-a', admin('editor-a', 'tenant-a', 'EDITOR'))
  repository.admins.set('viewer-a', admin('viewer-a', 'tenant-a', 'VIEWER'))
  repository.admins.set('viewer-no-campaigns', admin('viewer-no-campaigns', 'tenant-a', 'VIEWER', {
    permissoesPersonalizadas: true,
    permissoes: [],
  }))
  repository.admins.set('admin-b', admin('admin-b', 'tenant-b', 'ADMIN'))
  repository.admins.set('expired-admin', admin('expired-admin', 'tenant-expired', 'ADMIN', { acessoOperacional: false }))
  repository.admins.set('expired-super-admin', admin('expired-super-admin', 'tenant-expired-super', 'SUPER_ADMIN', { acessoOperacional: false }))

  repository.rows.set('tenant-a', [
    campaign(CAMPANHA_A1, 'ATIVA', '2026-12-03T12:00:00.000Z', { titulo: 'texto privado NÃO deve sair' }),
    campaign(CAMPANHA_A2, 'RASCUNHO', '2026-12-02T12:00:00.000Z'),
    campaign(CAMPANHA_A3, 'INATIVA', '2026-12-01T12:00:00.000Z'),
  ])
  repository.rows.set('tenant-b', [campaign(CAMPANHA_B1, 'ATIVA', '2026-12-04T12:00:00.000Z')])
  repository.rows.set('tenant-expired-super', [campaign('33333333-3333-4333-8333-333333333333', 'ATIVA', '2026-12-04T12:00:00.000Z')])
  repository.campaigns.set(CAMPANHA_A1, { id: CAMPANHA_A1, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps' })
  repository.campaigns.set(CAMPANHA_A2, { id: CAMPANHA_A2, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps' })
  repository.campaigns.set(CAMPANHA_A3, { id: CAMPANHA_A3, feedback_habilitado: true, tipo_avaliacao_feedback: 'csat' })
  repository.aggregates.set(CAMPANHA_A1, aggregated())
  repository.aggregates.set(CAMPANHA_A2, aggregated({ visualizacoes: 0, cliquesCta: 0, confirmacoesLeitura: 0, respostasNpsPorNota: {} }))
  repository.aggregates.set(CAMPANHA_A3, aggregated({ respostasNpsPorNota: {} }))

  const facade = criarMcpReadFacade(repository, {
    cursorSecret: Buffer.alloc(32, 0x5a),
    now: () => AGORA,
  })
  return { facade, repository }
}

function context(sub: string, scopes = [
  'userpulse:connection:read',
  'userpulse:campaigns:read',
  'userpulse:campaigns:metrics:read',
]) {
  return contextoMcpDeClaimsOAuthValidadas({ sub, scopes })
}

function expectMcpError(fn: () => unknown, code: string) {
  assert.throws(fn, (error) => error instanceof McpReadError && error.code === code)
}

function rejectsWithMcpCode(code: string) {
  return (error: unknown) => error instanceof McpReadError && error.code === code
}

const FORBIDDEN_OUTPUT_KEYS = new Set([
  'tenant_id', 'tenantId', 'adminUserId', 'usuario_id', 'usuario_nome', 'usuario_email',
  'email', 'telefone', 'observacao', 'comentario', 'contexto', 'token', 'titulo',
  'nome_interno', 'descricao',
])

function assertNoForbiddenOutput(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenOutput(item)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      assert.equal(FORBIDDEN_OUTPUT_KEYS.has(key), false, `campo sensível no DTO: ${key}`)
      assertNoForbiddenOutput(child)
    }
  }
}

test('identidade só é construída de claims validadas e nunca contém tenant_id de entrada', () => {
  expectMcpError(() => contextoMcpDeClaimsOAuthValidadas({ sub: '', scopes: [] }), 'UNAUTHENTICATED')
  expectMcpError(() => contextoMcpDeClaimsOAuthValidadas({ sub: 'admin-a', scopes: 'userpulse:connection:read' }), 'UNAUTHENTICATED')
  const validated = context('admin-a')
  assert.equal('tenantId' in validated, false)
  assert.equal('tenant_id' in validated, false)
});

test('ADMIN autorizado consulta conexão, lista tenant-scoped e indicadores agregados', async () => {
  const { facade, repository } = makeFixture()
  const adminContext = context('admin-a')
  assert.deepEqual(await facade.consultarConexao(adminContext), {
    conectada: true,
    modo: 'somente_leitura',
    ferramentas_disponiveis: ['consultar_conexao', 'listar_campanhas', 'consultar_indicadores_campanha'],
  })

  const page = await facade.listarCampanhas(adminContext, { page_size: 2 })
  assert.equal(page.items.length, 2)
  assert.equal(page.has_more, true)
  assert.equal(repository.listCalls[0].tenantId, 'tenant-a')
  assert.equal(repository.listCalls[0].take, 3)
  assert.equal('titulo' in page.items[0], false)

  const indicators = await facade.consultarIndicadoresCampanha(adminContext, { campaign_id: CAMPANHA_A1 })
  assert.equal(indicators.visualizacoes_registradas, 125)
  assert.equal(indicators.taxa_clique_pct, 14.4)
  assert.equal(indicators.feedback_nps.nps, 25)
  assert.equal(repository.metricCalls[0].tenantId, 'tenant-a')
  assert.equal(repository.metricCalls[0].excluirSuperUsuario, true)
});

test('EDITOR e VIEWER seguem o RBAC atual de leitura no módulo CAMPANHAS', async () => {
  const { facade } = makeFixture()
  assert.equal((await facade.listarCampanhas(context('editor-a'))).items.length, 3)
  assert.equal((await facade.listarCampanhas(context('viewer-a'))).items.length, 3)
  assert.equal((await facade.consultarIndicadoresCampanha(context('viewer-a'), { campaign_id: CAMPANHA_A1 })).cliques_cta, 18)
});

test('permissão customizada ausente nega leitura apesar de role e OAuth scopes', async () => {
  const { facade } = makeFixture()
  await assert.rejects(facade.listarCampanhas(context('viewer-no-campaigns')), rejectsWithMcpCode('FORBIDDEN'))
  await assert.rejects(facade.consultarIndicadoresCampanha(context('viewer-no-campaigns'), { campaign_id: CAMPANHA_A1 }), rejectsWithMcpCode('FORBIDDEN'))
  assert.deepEqual((await facade.consultarConexao(context('viewer-no-campaigns'))).ferramentas_disponiveis, ['consultar_conexao'])
});

test('scope OAuth insuficiente não é compensado por RBAC favorável', async () => {
  const { facade } = makeFixture()
  const connectionOnly = context('admin-a', ['userpulse:connection:read'])
  await assert.rejects(facade.listarCampanhas(connectionOnly), rejectsWithMcpCode('INSUFFICIENT_SCOPE'))
  await assert.rejects(facade.consultarIndicadoresCampanha(connectionOnly, { campaign_id: CAMPANHA_A1 }), rejectsWithMcpCode('INSUFFICIENT_SCOPE'))
});

test('tenant é derivado do AdminUser atual e IDs de outro tenant são indistinguíveis de inexistentes', async () => {
  const { facade, repository } = makeFixture()
  const campaignsB = await facade.listarCampanhas(context('admin-b'))
  assert.deepEqual(campaignsB.items.map((item) => item.campaign_id), [CAMPANHA_B1])
  assert.equal(repository.listCalls.at(-1)?.tenantId, 'tenant-b')

  const crossTenant = await facade.consultarIndicadoresCampanha(context('admin-a'), { campaign_id: CAMPANHA_B1 }).catch((error) => error)
  const nonexistent = await facade.consultarIndicadoresCampanha(context('admin-a'), { campaign_id: '44444444-4444-4444-8444-444444444444' }).catch((error) => error)
  assert.equal(crossTenant.code, 'RESOURCE_NOT_FOUND')
  assert.equal(nonexistent.code, 'RESOURCE_NOT_FOUND')
  assert.equal(crossTenant.message, nonexistent.message)
});

test('usuário inexistente/inativo, sem contexto ou tenant operacionalmente bloqueado é negado', async () => {
  const { facade, repository } = makeFixture()
  await assert.rejects(facade.listarCampanhas(undefined as never), rejectsWithMcpCode('UNAUTHENTICATED'))
  await assert.rejects(facade.listarCampanhas(context('unknown-admin')), rejectsWithMcpCode('UNAUTHENTICATED'))
  repository.admins.set('inactive', admin('inactive', 'tenant-a', 'ADMIN', { ativo: false }))
  await assert.rejects(facade.listarCampanhas(context('inactive')), rejectsWithMcpCode('UNAUTHENTICATED'))
  await assert.rejects(facade.listarCampanhas(context('expired-admin')), rejectsWithMcpCode('OPERATIONAL_ACCESS_BLOCKED'))
  // Mesmo comportamento do middleware existente: SUPER_ADMIN não cai no guard operacional.
  assert.equal((await facade.listarCampanhas(context('expired-super-admin'))).items.length, 1)
});

test('cursor é assinado, limitado ao principal/tenant/status/page size e expira', async () => {
  let clock = AGORA
  const repository = new FakeMcpReadRepository()
  repository.admins.set('admin-a', admin('admin-a', 'tenant-a', 'ADMIN'))
  repository.admins.set('admin-b', admin('admin-b', 'tenant-b', 'ADMIN'))
  repository.rows.set('tenant-a', [
    campaign(CAMPANHA_A1, 'ATIVA', '2026-12-03T12:00:00.000Z'),
    campaign(CAMPANHA_A2, 'RASCUNHO', '2026-12-02T12:00:00.000Z'),
    campaign(CAMPANHA_A3, 'INATIVA', '2026-12-01T12:00:00.000Z'),
  ])
  repository.rows.set('tenant-b', [campaign(CAMPANHA_B1, 'ATIVA', '2026-12-04T12:00:00.000Z')])
  const facade = criarMcpReadFacade(repository, { cursorSecret: Buffer.alloc(32, 0x73), now: () => clock })
  const adminA = context('admin-a')
  const first = await facade.listarCampanhas(adminA, { page_size: 2 })
  assert.equal(first.has_more, true)
  assert.equal((await facade.listarCampanhas(adminA, { page_size: 2, cursor: first.next_cursor })).items.length, 1)
  const cursorPayload = JSON.parse(Buffer.from(first.next_cursor!.split('.')[0], 'base64url').toString('utf8'))
  assert.equal(JSON.stringify(cursorPayload).includes('admin-a'), false)
  assert.equal(JSON.stringify(cursorPayload).includes('tenant-a'), false)

  await assert.rejects(facade.listarCampanhas(adminA, { page_size: 1, cursor: first.next_cursor }), rejectsWithMcpCode('INVALID_CURSOR'))
  await assert.rejects(facade.listarCampanhas(context('admin-b'), { page_size: 2, cursor: first.next_cursor }), rejectsWithMcpCode('INVALID_CURSOR'))
  await assert.rejects(facade.listarCampanhas(adminA, { page_size: 2, cursor: `${first.next_cursor}x` }), rejectsWithMcpCode('INVALID_CURSOR'))

  clock = new Date(AGORA.getTime() + 16 * 60 * 1000)
  await assert.rejects(facade.listarCampanhas(adminA, { page_size: 2, cursor: first.next_cursor }), rejectsWithMcpCode('INVALID_CURSOR'))
});

test('page size/status e período inválidos falham antes de leitura de campanha', async () => {
  const { facade, repository } = makeFixture()
  const adminContext = context('admin-a')
  for (const page_size of [0, -1, 51, 1.5, '20']) {
    await assert.rejects(facade.listarCampanhas(adminContext, { page_size }), rejectsWithMcpCode('INVALID_ARGUMENT'))
  }
  await assert.rejects(facade.listarCampanhas(adminContext, { status: 'AGENDADA' }), rejectsWithMcpCode('INVALID_ARGUMENT'))
  await assert.rejects(facade.listarCampanhas(adminContext, { tenant_id: 'tenant-b' }), rejectsWithMcpCode('INVALID_ARGUMENT'))
  for (const args of [
    { campaign_id: CAMPANHA_A1, inicio: 'ontem' },
    { campaign_id: CAMPANHA_A1, inicio: '2026-02-30T00:00:00Z' },
    { campaign_id: CAMPANHA_A1, inicio: '2026-12-04T00:00:00Z', fim: '2026-12-03T00:00:00Z' },
    { campaign_id: CAMPANHA_A1, fim: '2026-12-06T00:00:00Z' },
    { campaign_id: CAMPANHA_A1, inicio: '2025-01-01T00:00:00Z', fim: '2026-12-05T00:00:00Z' },
  ]) {
    await assert.rejects(facade.consultarIndicadoresCampanha(adminContext, args), rejectsWithMcpCode('INVALID_ARGUMENT'))
  }
  assert.equal(repository.listCalls.length, 0)
  assert.equal(repository.metricCalls.length, 0)
});

test('DTOs excluem campos extra do repositório, PII, texto livre e expõem vazio sem falsos zeros NPS', async () => {
  const { facade, repository } = makeFixture()
  const first = repository.rows.get('tenant-a')![0] as CampanhaMcpLinha & Record<string, unknown>
  first.titulo = 'conteúdo livre synthetic sentinel'
  first.email = 'synthetic@example.invalid'
  const list = await facade.listarCampanhas(context('admin-a'))
  const indicators = await facade.consultarIndicadoresCampanha(context('admin-a'), { campaign_id: CAMPANHA_A2 })
  const output = { list, indicators }
  const serialized = JSON.stringify(output)
  assert.doesNotMatch(serialized, /titulo|synthetic sentinel|example\.invalid|tenant_id/)
  assert.equal(indicators.feedback_nps.disponibilidade, 'disponivel')
  assert.equal(indicators.feedback_nps.respostas, 0)
  assert.equal(indicators.feedback_nps.media, null)
  assert.equal(indicators.feedback_nps.nps, null)
  assert.equal(Object.values(indicators.feedback_nps.distribuicao ?? {}).reduce((sum, count) => sum + count, 0), 0)
});

test('consulta de indicadores passa filtro obrigatório de usuários internos ao provedor', async () => {
  const { facade, repository } = makeFixture()
  await facade.consultarIndicadoresCampanha(context('admin-a'), { campaign_id: CAMPANHA_A1 })
  assert.deepEqual(repository.metricCalls[0], {
    campaignId: CAMPANHA_A1,
    tenantId: 'tenant-a',
    excluirSuperUsuario: true,
  })
});
