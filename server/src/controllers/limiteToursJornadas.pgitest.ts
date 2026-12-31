import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// Limites de Tours e Jornadas sob concorrência, rotas reais e PostgreSQL REAL. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo limtj-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test src/controllers/limiteToursJornadas.pgitest.ts

const url = process.env.CONS02_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const TENANTS = ['limtj-tA', 'limtj-tB']
const [TA, TB] = TENANTS
const PAGO = 'limtj-pago'
const TRIAL = 'limtj-trial'
const RODADAS = 10

describe('limites de tours e jornadas sob concorrência', { skip: !url && 'CONS02_PG_URL não definido' }, () => {
  let prisma: any
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error

  const chamar = async (tenant: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[tenant] }, body: corpo ? JSON.stringify(corpo) : undefined })
    return { code: r.status, body: await r.json() as any }
  }
  const codigos = async (pedidos: Promise<{ code: number }>[]) => (await Promise.all(pedidos)).map(r => r.code).sort()
  const usarPlano = (plano_id: string) => prisma.tenant.updateMany({ where: { id: { in: TENANTS } }, data: { plano_id } })
  const criarTour = (tenant_id: string, id: string, ativo = false) => prisma.tourGuiado.create({
    data: { id, tenant_id, slug: id, titulo: id, sistema: 'portal', tela: 'inicio', ativo, permite_autonomo: true, gatilhos: [{ tipo: 'manual' }], passos:{ create: [{ titulo: 'Passo', seletor: 'alvo' }] } },
  })
  const criarJornada = (tenant_id: string, id: string) => prisma.jornada.create({
    data: { id, tenant_id, slug: id, titulo: id, blocos: { create: [{ titulo: 'Pacote', etapas: { create: [{ titulo: 'Etapa', tipo: 'link', url: 'https://exemplo.invalid' }] } }] } },
  })
  const toursAtivos = (tenant_id: string) => prisma.tourGuiado.count({ where: { tenant_id, ativo: true } })

  const limpar = async () => {
    await prisma.jornada.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.tourGuiado.deleteMany({ where: { tenant_id: { in: TENANTS } } })
  }
  const limparContas = async () => {
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    await prisma.plano.deleteMany({ where: { id: { in: [PAGO, TRIAL] } } })
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    prisma = (await import('../lib/prisma')).default
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: tours } = await import('../routes/tours')
    const { default: jornadas } = await import('../routes/jornadas')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await limparContas()
    for (const [id, eh_plano_trial] of [[PAGO, false], [TRIAL, true]] as const) {
      await prisma.plano.create({ data: { id, nome: id, slug: id, eh_plano_trial, limite_tours_ativos: 1, limite_jornadas_ativas: 1 } })
    }
    for (const t of TENANTS) {
      await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE', plano_id: PAGO } })
      const email = `${t}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `${t}-admin`, nome: t, email, password_hash: 'x', role: 'ADMIN', tenant_id: t } })
      cookies[t] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `${t}-admin`, email, role: 'ADMIN' })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/tours', requireAdminAuth, requireAcessoOperacional, tours)
    app.use('/api/jornadas', requireAdminAuth, requireAcessoOperacional, jornadas)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })

  beforeEach(async () => {
    await limpar()
    await usarPlano(PAGO)
  })

  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await limpar()
    await limparContas()
    await prisma?.$disconnect()
  })

  test('reativar dois tours na última vaga: um 200 e um 403; o outro tenant não é afetado', async () => {
    for (let i = 0; i < RODADAS; i++) {
      await limpar()
      await criarTour(TA, 'limtj-a1'); await criarTour(TA, 'limtj-a2'); await criarTour(TB, 'limtj-b1')
      const [a, b] = await Promise.all([
        codigos([chamar(TA, 'PUT', '/tours/limtj-a1', { ativo: true }), chamar(TA, 'PUT', '/tours/limtj-a2', { ativo: true })]),
        codigos([chamar(TB, 'PUT', '/tours/limtj-b1', { ativo: true })]),
      ])
      assert.deepEqual([a, b], [[200, 403], [200]])
      assert.deepEqual([await toursAtivos(TA), await toursAtivos(TB)], [1, 1])
    }
  })

  test('reativar duas jornadas na última vaga: um 200 e um 403', async () => {
    for (let i = 0; i < RODADAS; i++) {
      await limpar()
      await criarJornada(TA, 'limtj-j1'); await criarJornada(TA, 'limtj-j2')
      assert.deepEqual(await codigos(['limtj-j1', 'limtj-j2'].map(id => chamar(TA, 'PUT', `/jornadas/${id}`, { ativo: true }))), [200, 403])
      assert.equal(await prisma.jornada.count({ where: { tenant_id: TA, ativo: true } }), 1)
    }
  })

  test('criar ativo × reativar na última vaga: só um consome', async () => {
    const novo = { titulo: 'Novo', sistema: 'portal', tela: 'inicio', ativo: true, permite_autonomo: true, gatilhos: [{ tipo: 'manual' }], passos: [{ titulo: 'Passo', seletor: 'alvo' }] }
    for (let i = 0; i < RODADAS; i++) {
      await limpar()
      await criarTour(TA, 'limtj-a1')
      const r = await Promise.all([chamar(TA, 'POST', '/tours', novo), chamar(TA, 'PUT', '/tours/limtj-a1', { ativo: true })])
      // [POST, PUT]: quem vence recebe o próprio status de sucesso; o outro, 403.
      const status = r.map(x => x.code).join()
      assert.ok(status === '201,403' || status === '403,200', `status inesperados: ${status}`)
      assert.equal(await toursAtivos(TA), 1)
    }
  })

  test('trial: criar, duplicar e importar simultâneos respeitam o total por tenant', async () => {
    await usarPlano(TRIAL)
    const novo = { titulo: 'Mesmo título', sistema: 'portal' }
    // Criar × importar no tenant A sem nenhum tour; B, em paralelo, tem a própria vaga.
    const [a, b] = await Promise.all([
      codigos([chamar(TA, 'POST', '/tours', novo), chamar(TA, 'POST', '/tours/importar', novo), chamar(TA, 'POST', '/tours', novo)]),
      codigos([chamar(TB, 'POST', '/tours', novo)]),
    ])
    assert.deepEqual([a, b], [[201, 403, 403], [201]])
    assert.equal(await prisma.tourGuiado.count({ where: { tenant_id: TA } }), 1)
    // Lotado: duplicar continua recusado; duplicar de outro tenant não revela o registro.
    const { id } = await prisma.tourGuiado.findFirst({ where: { tenant_id: TA } })
    assert.equal((await chamar(TA, 'POST', `/tours/${id}/duplicar`)).code, 403)
    await prisma.tourGuiado.deleteMany({ where: { tenant_id: TB } })
    assert.equal((await chamar(TB, 'POST', `/tours/${id}/duplicar`)).code, 404)
  })

  test('recursos já acima do limite ficam ativos, editáveis e não ganham vaga nova', async () => {
    await criarTour(TA, 'limtj-a1', true); await criarTour(TA, 'limtj-a2', true); await criarTour(TA, 'limtj-a3')
    assert.equal((await chamar(TA, 'PUT', '/tours/limtj-a1', { ativo: true, titulo: 'Editado' })).code, 200)
    assert.equal((await chamar(TA, 'PUT', '/tours/limtj-a3', { ativo: true })).code, 403)
    assert.equal(await toursAtivos(TA), 2)
  })
})
