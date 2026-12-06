import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { contextoMcpDeClaimsOAuthValidadas, criarMcpReadFacade, McpReadError } from './mcpReadFacade'

// Este teste NÃO aceita banco indicado pelo operador. Ele mesmo cria um
// PostgreSQL descartável (contêiner Docker próprio, loopback, dados em tmpfs,
// rótulo com nonce), comprova por inspeção que o destino é esse contêiner e que
// o banco está vazio, e só então aplica as migrations existentes — exclusivamente
// nele. Não lê DATABASE_URL nem MCP_READ_TEST_DATABASE_URL; qualquer URL externa
// é recusada. O contêiner é removido ao final (inclusive se o setup falhar).
const IMAGEM = 'postgres:16-alpine'
const DB_USER = 'mcp_fixture'
const DB_NAME = 'mcp_fixture_mcp007'
const NONCE = randomBytes(12).toString('hex')
const NOME_CONTAINER = `userpulse-mcp-read-it-${NONCE}`
let containerCriado = false

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim()
}

async function criarBancoDescartavel(): Promise<string> {
  if (process.env.MCP_READ_TEST_CONFIRM !== 'SYNTHETIC_LOCAL_ONLY') {
    throw new Error('Teste Prisma exige MCP_READ_TEST_CONFIRM=SYNTHETIC_LOCAL_ONLY (opt-in explícito).')
  }
  if (process.env.MCP_READ_TEST_DATABASE_URL) {
    throw new Error('MCP_READ_TEST_DATABASE_URL não é mais aceita: o teste cria seu próprio banco descartável.')
  }
  // Sem pull (nada de rede) e sem senha: o banco só é alcançável via loopback e vive em tmpfs.
  docker(['run', '-d', '--rm', '--pull=never', '--name', NOME_CONTAINER, '--label', `userpulse.mcp-read-it=${NONCE}`,
    '--tmpfs', '/var/lib/postgresql/data', '-p', '127.0.0.1::5432',
    '-e', `POSTGRES_USER=${DB_USER}`, '-e', `POSTGRES_DB=${DB_NAME}`, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGEM])
  containerCriado = true

  // Prova de que o destino é o contêiner recém-criado e isolado.
  const info = JSON.parse(docker(['inspect', NOME_CONTAINER]))[0]
  const bindings = info.HostConfig?.PortBindings?.['5432/tcp'] as Array<{ HostIp: string }> | undefined
  if (info.Config?.Labels?.['userpulse.mcp-read-it'] !== NONCE) throw new Error('Rótulo do contêiner não confere; abortado.')
  if (info.HostConfig?.Tmpfs?.['/var/lib/postgresql/data'] === undefined) {
    throw new Error('Contêiner sem tmpfs de dados; abortado.')
  }
  if (!bindings || bindings.length !== 1 || bindings[0].HostIp !== '127.0.0.1') throw new Error('Porta não está presa ao loopback; abortado.')
  if (info.Config?.Image !== IMAGEM) throw new Error('Imagem inesperada; abortado.')
  const porta = docker(['port', NOME_CONTAINER, '5432/tcp']).split('\n')[0].match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  if (!porta) throw new Error('Não foi possível comprovar a porta em loopback; abortado.')

  for (let i = 0; i < 60; i++) {
    try { docker(['exec', NOME_CONTAINER, 'pg_isready', '-U', DB_USER, '-d', DB_NAME]); break } catch {
      if (i === 59) throw new Error('Banco descartável não ficou pronto.')
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  // Banco precisa estar virgem: nenhuma tabela antes das migrations.
  const tabelas = docker(['exec', NOME_CONTAINER, 'psql', '-U', DB_USER, '-d', DB_NAME, '-tAc',
    "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')"])
  if (tabelas !== '0') throw new Error('Banco não está vazio; migrations NÃO foram aplicadas.')

  const url = `postgresql://${DB_USER}@127.0.0.1:${porta}/${DB_NAME}?schema=public`
  const prismaBin = join(__dirname, '..', '..', 'node_modules', '.bin', 'prisma')
  execFileSync(prismaBin, ['migrate', 'deploy'], {
    cwd: join(__dirname, '..', '..'), stdio: 'ignore', timeout: 180_000,
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', DATABASE_URL: url }, // só o destino comprovado
  })
  return url
}

function removerBancoDescartavel() {
  if (!containerCriado) return
  try { docker(['rm', '-f', NOME_CONTAINER]) } catch { /* já removido (--rm) */ }
}

type PrismaLike = any
let prisma: PrismaLike
let facade: ReturnType<typeof criarMcpReadFacade>
const fixture = {
  tenants: [] as string[],
  admins: [] as string[],
  campaigns: [] as string[],
  tenantA: '',
  tenantB: '',
  tenantExpired: '',
  tenantLicenseExpired: '',
  adminA: '',
  editorA: '',
  viewerA: '',
  noPermissionA: '',
  adminB: '',
  expiredAdmin: '',
  expiredLicenseAdmin: '',
  campaignA1: '',
  campaignA2: '',
  campaignA3: '',
  campaignB1: '',
}

const scopes = [
  'userpulse:connection:read',
  'userpulse:campaigns:read',
  'userpulse:campaigns:metrics:read',
]
const contexto = (sub: string) => contextoMcpDeClaimsOAuthValidadas({ sub, scopes })

function rejeicaoComCodigo(code: string) {
  return (error: unknown) => error instanceof McpReadError && error.code === code
}

async function criarTenant(slug: string, options: { status?: string; trialFim?: Date; licencaFim?: Date } = {}) {
  const tenant = await prisma.tenant.create({
    data: {
      nome: `Tenant fixture ${slug}`,
      slug,
      status: options.status ?? 'TRIAL',
      trial_fim: options.trialFim ?? null,
      licenca_fim: options.licencaFim ?? null,
    },
    select: { id: true },
  })
  fixture.tenants.push(tenant.id)
  return tenant.id as string
}

async function criarAdmin(tenantId: string, papel: string, slug: string, permissoesPersonalizadas = false) {
  const admin = await prisma.adminUser.create({
    data: {
      nome: `Admin sintético ${slug}`,
      email: `${slug}@example.invalid`,
      password_hash: 'MCP007_SYNTHETIC_NOT_A_PASSWORD',
      role: papel,
      tenant_id: tenantId,
      permissoes_personalizadas: permissoesPersonalizadas,
    },
    select: { id: true },
  })
  fixture.admins.push(admin.id)
  return admin.id as string
}

async function criarCampanha(tenantId: string, slug: string, status: 'ATIVA' | 'RASCUNHO' | 'INATIVA', tipoAvaliacao = 'nps') {
  const campanha = await prisma.campanha.create({
    data: {
      tenant_id: tenantId,
      slug,
      nome_interno: `MCP007_INTERNAL_NAME_${slug}`,
      titulo: `MCP007_TITLE_PII_CANARY_${slug}`,
      descricao: 'MCP007_FREE_TEXT_CANARY',
      tipo: 'PESQUISA',
      sistema: 'SISTEMA_FIXTURE',
      tela: 'tela_fixture',
      status,
      feedback_habilitado: true,
      tipo_avaliacao_feedback: tipoAvaliacao,
      criado_em: new Date(Date.now() - fixture.campaigns.length * 1000),
    },
    select: { id: true },
  })
  fixture.campaigns.push(campanha.id)
  return campanha.id as string
}

before(async () => {
  // Fail closed antes de importar/construir PrismaClient. DATABASE_URL pré-
  // existente nunca é consultada nem usada como fallback.
  process.env.DATABASE_URL = await criarBancoDescartavel()
  const [{ default: prismaClient }, { McpReadPrismaRepository }] = await Promise.all([
    import('../lib/prisma'),
    import('./mcpReadPrismaRepository'),
  ])
  prisma = prismaClient
  await prisma.$connect()

  const now = new Date()
  fixture.tenantA = await criarTenant(`mcp007-a-${process.pid}`, { trialFim: new Date(now.getTime() + 24 * 60 * 60 * 1000) })
  fixture.tenantB = await criarTenant(`mcp007-b-${process.pid}`, { trialFim: new Date(now.getTime() + 24 * 60 * 60 * 1000) })
  fixture.tenantExpired = await criarTenant(`mcp007-exp-${process.pid}`, { trialFim: new Date(now.getTime() - 60 * 1000) })
  fixture.tenantLicenseExpired = await criarTenant(`mcp007-lic-exp-${process.pid}`, {
    status: 'ACTIVE',
    licencaFim: new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000),
  })

  fixture.adminA = await criarAdmin(fixture.tenantA, 'ADMIN', `mcp007-admin-a-${process.pid}`)
  fixture.editorA = await criarAdmin(fixture.tenantA, 'EDITOR', `mcp007-editor-a-${process.pid}`)
  fixture.viewerA = await criarAdmin(fixture.tenantA, 'VIEWER', `mcp007-viewer-a-${process.pid}`)
  fixture.noPermissionA = await criarAdmin(fixture.tenantA, 'ADMIN', `mcp007-custom-none-${process.pid}`, true)
  fixture.adminB = await criarAdmin(fixture.tenantB, 'ADMIN', `mcp007-admin-b-${process.pid}`)
  fixture.expiredAdmin = await criarAdmin(fixture.tenantExpired, 'ADMIN', `mcp007-expired-${process.pid}`)
  fixture.expiredLicenseAdmin = await criarAdmin(fixture.tenantLicenseExpired, 'ADMIN', `mcp007-lic-expired-${process.pid}`)

  fixture.campaignA1 = await criarCampanha(fixture.tenantA, `mcp007-a1-${process.pid}`, 'ATIVA')
  fixture.campaignA2 = await criarCampanha(fixture.tenantA, `mcp007-a2-${process.pid}`, 'ATIVA')
  fixture.campaignA3 = await criarCampanha(fixture.tenantA, `mcp007-a3-${process.pid}`, 'INATIVA', 'csat')
  fixture.campaignB1 = await criarCampanha(fixture.tenantB, `mcp007-b1-${process.pid}`, 'ATIVA')

  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  await prisma.eventoCampanha.createMany({
    data: [
      { campanha_id: fixture.campaignA1, tipo_evento: 'visualizacao', usuario_id: 'synthetic-user-a1', sistema: 'fixture', contexto: { usuario_tipo: 'CLIENTE', usuario_email: 'CANARY_EVENT_EMAIL@example.invalid' }, criado_em: daysAgo(1) },
      { campanha_id: fixture.campaignA1, tipo_evento: 'visualizacao', usuario_id: 'synthetic-user-a2', sistema: 'fixture', criado_em: daysAgo(2) },
      { campanha_id: fixture.campaignA1, tipo_evento: 'visualizacao', usuario_id: 'synthetic-internal', sistema: 'fixture', contexto: { usuario_tipo: 'SUPER_USUARIO' }, criado_em: daysAgo(3) },
      { campanha_id: fixture.campaignA1, tipo_evento: 'visualizacao', usuario_id: 'synthetic-old', sistema: 'fixture', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(100) },
      { campanha_id: fixture.campaignA1, tipo_evento: 'clique_cta', usuario_id: 'synthetic-user-a1', sistema: 'fixture', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(1) },
      { campanha_id: fixture.campaignA1, tipo_evento: 'clique_cta', usuario_id: 'synthetic-internal', sistema: 'fixture', contexto: { usuario_tipo: 'SUPER_USUARIO' }, criado_em: daysAgo(2) },
      { campanha_id: fixture.campaignB1, tipo_evento: 'visualizacao', usuario_id: 'synthetic-b-user', sistema: 'fixture', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(1) },
    ],
  })
  await prisma.confirmacaoLeitura.createMany({
    data: [
      { campanha_id: fixture.campaignA1, usuario_id: 'synthetic-user-a1', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(1) },
      { campanha_id: fixture.campaignA1, usuario_id: 'synthetic-internal', contexto: { usuario_tipo: 'SUPER_USUARIO' }, criado_em: daysAgo(2) },
    ],
  })
  await prisma.feedback.createMany({
    data: [
      { campanha_id: fixture.campaignA1, tipo_avaliacao: 'nps', nota: 10, usuario_id: 'synthetic-nps-10', usuario_nome: 'CANARY_PERSON_NAME', usuario_email: 'CANARY_FEEDBACK_EMAIL@example.invalid', observacao: 'CANARY_FREE_TEXT', contexto: { usuario_tipo: 'CLIENTE', usuario_email: 'CANARY_CONTEXT_EMAIL@example.invalid' }, criado_em: daysAgo(1) },
      { campanha_id: fixture.campaignA1, tipo_avaliacao: 'nps', nota: 8, usuario_id: 'synthetic-nps-8', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(2) },
      { campanha_id: fixture.campaignA1, tipo_avaliacao: 'nps', nota: 4, usuario_id: 'synthetic-nps-4', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(3) },
      { campanha_id: fixture.campaignA1, tipo_avaliacao: 'nps', nota: 0, usuario_id: 'synthetic-nps-internal', contexto: { usuario_tipo: 'SUPER_USUARIO' }, criado_em: daysAgo(4) },
      { campanha_id: fixture.campaignB1, tipo_avaliacao: 'nps', nota: 10, usuario_id: 'synthetic-b-nps', contexto: { usuario_tipo: 'CLIENTE' }, criado_em: daysAgo(1) },
    ],
  })

  facade = criarMcpReadFacade(new McpReadPrismaRepository(), {
    cursorSecret: Buffer.alloc(32, 0x6d),
    now: () => new Date(),
  })
})

after(async () => {
  if (!prisma) { removerBancoDescartavel(); return }
  try {
    if (fixture.campaigns.length) {
      const where = { campanha_id: { in: fixture.campaigns } }
      await prisma.eventoCampanha.deleteMany({ where })
      await prisma.confirmacaoLeitura.deleteMany({ where })
      await prisma.feedback.deleteMany({ where })
      await prisma.campanha.deleteMany({ where: { id: { in: fixture.campaigns } } })
    }
    if (fixture.admins.length) {
      await prisma.adminUserPermissao.deleteMany({ where: { admin_user_id: { in: fixture.admins } } })
      await prisma.adminUser.deleteMany({ where: { id: { in: fixture.admins } } })
    }
    if (fixture.tenants.length) await prisma.tenant.deleteMany({ where: { id: { in: fixture.tenants } } })
  } finally {
    await prisma.$disconnect()
    removerBancoDescartavel()
  }
})

test('PostgreSQL sintético: admins/editor/viewer autorizados e custom NENHUM negado', async () => {
  const adminPage = await facade.listarCampanhas(contexto(fixture.adminA), { page_size: 2 })
  assert.equal(adminPage.items.length, 2)
  assert.equal(adminPage.has_more, true)
  const nextPage = await facade.listarCampanhas(contexto(fixture.adminA), { page_size: 2, cursor: adminPage.next_cursor })
  assert.equal(nextPage.items.length, 1)
  assert.equal(nextPage.has_more, false)

  assert.equal((await facade.listarCampanhas(contexto(fixture.editorA))).items.length, 3)
  assert.equal((await facade.listarCampanhas(contexto(fixture.viewerA))).items.length, 3)
  await assert.rejects(facade.listarCampanhas(contexto(fixture.noPermissionA)), rejeicaoComCodigo('FORBIDDEN'))
});

test('PostgreSQL sintético: tenant A não enumera nem consulta campanha do tenant B', async () => {
  const pageA = await facade.listarCampanhas(contexto(fixture.adminA))
  const pageB = await facade.listarCampanhas(contexto(fixture.adminB))
  assert.equal(pageA.items.length, 3)
  assert.equal(pageB.items.length, 1)
  assert.equal(pageA.items.some((item) => item.campaign_id === fixture.campaignB1), false)
  await assert.rejects(
    facade.consultarIndicadoresCampanha(contexto(fixture.adminA), { campaign_id: fixture.campaignB1 }),
    rejeicaoComCodigo('RESOURCE_NOT_FOUND'),
  )
});

test('PostgreSQL sintético: agregados por período excluem SUPER_USUARIO e nenhuma PII/texto livre sai', async () => {
  const indicators = await facade.consultarIndicadoresCampanha(contexto(fixture.adminA), { campaign_id: fixture.campaignA1 })
  assert.equal(indicators.visualizacoes_registradas, 2)
  assert.equal(indicators.cliques_cta, 1)
  assert.equal(indicators.confirmacoes_leitura, 1)
  assert.equal(indicators.feedback_nps.respostas, 3)
  assert.equal(indicators.feedback_nps.media, 7.3)
  assert.equal(indicators.feedback_nps.nps, 0)

  const wide = await facade.consultarIndicadoresCampanha(contexto(fixture.adminA), {
    campaign_id: fixture.campaignA1,
    inicio: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString(),
    fim: new Date().toISOString(),
  })
  assert.equal(wide.visualizacoes_registradas, 3)
  const serialized = JSON.stringify({ indicators, wide })
  assert.doesNotMatch(serialized, /CANARY_|example\.invalid|synthetic-user/)
});

test('PostgreSQL sintético: campanha vazia, campanha CSAT e período/status são tratados sem misturar métricas', async () => {
  const empty = await facade.consultarIndicadoresCampanha(contexto(fixture.adminA), { campaign_id: fixture.campaignA2 })
  assert.equal(empty.visualizacoes_registradas, 0)
  assert.equal(empty.taxa_clique_pct, null)
  assert.equal(empty.feedback_nps.respostas, 0)
  assert.equal(empty.feedback_nps.nps, null)

  const csat = await facade.consultarIndicadoresCampanha(contexto(fixture.adminA), { campaign_id: fixture.campaignA3 })
  assert.deepEqual(csat.feedback_nps, { disponibilidade: 'nao_aplicavel' })

  const onlyActive = await facade.listarCampanhas(contexto(fixture.adminA), { status: 'ATIVA' })
  assert.equal(onlyActive.items.length, 2)
  await assert.rejects(facade.listarCampanhas(contexto(fixture.expiredAdmin)), rejeicaoComCodigo('OPERATIONAL_ACCESS_BLOCKED'))
  await assert.rejects(facade.listarCampanhas(contexto(fixture.expiredLicenseAdmin)), rejeicaoComCodigo('OPERATIONAL_ACCESS_BLOCKED'))
});
