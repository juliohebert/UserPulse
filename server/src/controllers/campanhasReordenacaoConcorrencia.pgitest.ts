import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// SEC-002 — concorrência de POST /api/campanhas/reordenar com PostgreSQL REAL. NÃO entra no `npm test`.
// Exige banco descartável, vazio e já migrado (mesma variável e trava de campanhasReordenacao.pgitest.ts):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>
// Rodar um arquivo por vez: os dois apagam os dados do banco.

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const RODADAS = Number(process.env.RODADAS ?? 200)
const espera = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('reordenar: concorrência', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let outro: any // ator externo, com conexões próprias
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)
  const deadlocks = async () => {
    await espera(1100) // estatísticas do PostgreSQL são publicadas com atraso
    const [{ d }] = await outro.$queryRawUnsafe('SELECT deadlocks::int AS d FROM pg_stat_database WHERE datname = current_database()')
    return d as number
  }
  const prio = async (...ids: string[]) => {
    const l = await prisma.campanha.findMany({ where: { id: { in: ids } }, select: { id: true, prioridade: true } })
    return ids.map(id => l.find((c: any) => c.id === id).prioridade).join(',')
  }
  const chamar = async (usuario: string, ids: string[]) => {
    const r = await fetch(`${base}/api/campanhas/reordenar`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: JSON.stringify({ ids }) })
    return { code: r.status, body: await r.json() as any }
  }
  const atrasarUpdates = async (s: number) => {
    await sql(`CREATE OR REPLACE FUNCTION atraso() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(${s}); RETURN NEW; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER atraso BEFORE UPDATE ON campanhas FOR EACH ROW EXECUTE FUNCTION atraso()')
  }
  async function rodadas(n: number, pedidos: Array<[string, string[]]>, conferir?: () => Promise<void>) {
    const codigos: Record<string, number> = {}
    for (let i = 0; i < n; i++) {
      const r = await Promise.all(pedidos.map(([u, ids]) => chamar(u, ids)))
      for (const x of r) codigos[x.code] = (codigos[x.code] ?? 0) + 1
      await conferir?.()
    }
    return codigos
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    const { PrismaClient } = await import('@prisma/client')
    prisma = (await import('../lib/prisma')).default
    outro = new PrismaClient()
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: router } = await import('../routes/campanhas')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await sql('DROP TRIGGER IF EXISTS falha ON campanhas'); await sql('DROP TRIGGER IF EXISTS atraso ON campanhas')
    for (const m of ['eventoCampanha', 'campanha'] as const) await (prisma as any)[m].deleteMany(); await sql('DELETE FROM admin_users'); await sql('DELETE FROM tenants')
    for (const t of ['tA', 'tB']) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    for (const [id, tenant_id] of [['adminA', 'tA'], ['adminA2', 'tA'], ['adminB', 'tB']]) {
      const email = `${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id, nome: id, email, password_hash: 'x', role: 'ADMIN', tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: id, email, role: 'ADMIN' })}`
    }
    const criar = (id: string, tenant_id: string, sistema: string, extra: Record<string, unknown> = {}) =>
      prisma.campanha.create({ data: { id, tenant_id, slug: id, nome_interno: id, titulo: id, descricao: 'd', tipo: 'novidade', sistema, tela: 'home', ...extra } })
    for (const id of ['a1', 'a2', 'a3']) await criar(id, 'tA', 'erp')
    for (const id of ['c1', 'c2']) await criar(id, 'tA', 'crm')
    for (const id of ['b1', 'b2', 'b3']) await criar(id, 'tB', 'erp')
    // grupos sobrepostos: {o1,o2} (url /x) e {o2,o3} (url /y)
    for (const [id, urls] of [['o1', ['/x']], ['o2', ['/x', '/y']], ['o3', ['/y']]] as Array<[string, string[]]>) {
      await criar(id, 'tA', 'ovl', { modo_identificacao: 'url_contem', url_contem: urls[0], regras: { create: urls.map((u, ordem) => ({ modo_identificacao: 'url_contem', url_contem: u, ordem })) } })
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/campanhas', requireAdminAuth, requireAcessoOperacional, router)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })
  beforeEach(async () => {
    await sql('DROP TRIGGER IF EXISTS atraso ON campanhas')
    await sql("UPDATE campanhas SET prioridade = 0, tela = 'home'")
  })
  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await sql('DROP TRIGGER IF EXISTS atraso ON campanhas')
    await prisma?.$disconnect(); await outro?.$disconnect()
  })

  const DIRETA = ['a1', 'a2', 'a3']
  const INVERSA = ['a3', 'a2', 'a1']
  const ordemInteira = async () => assert.ok(['3,2,1', '1,2,3'].includes(await prio(...DIRETA)), await prio(...DIRETA))

  test(`mesmo grupo, ordens opostas, sem atraso (${RODADAS} rodadas)`, async () => {
    const antes = await deadlocks()
    const c = await rodadas(RODADAS, [['adminA', DIRETA], ['adminA2', INVERSA]], ordemInteira)
    const n = await deadlocks() - antes
    console.log('SEM_ATRASO', JSON.stringify(c), 'deadlocks', n)
    assert.deepEqual([c, n], [{ 200: RODADAS * 2 }, 0])
  })

  test('mesmo grupo, ordens opostas, com atraso em cada UPDATE (20 rodadas)', async () => {
    await atrasarUpdates(0.05)
    const antes = await deadlocks()
    const c = await rodadas(20, [['adminA', DIRETA], ['adminA2', INVERSA]], ordemInteira)
    const n = await deadlocks() - antes
    console.log('COM_ATRASO', JSON.stringify(c), 'deadlocks', n)
    assert.deepEqual([c, n], [{ 200: 40 }, 0])
  })

  test('rajada de 40 reordenações do mesmo grupo', async () => {
    const r = await Promise.all(Array.from({ length: 40 }, (_, i) => chamar(i % 2 ? 'adminA' : 'adminA2', i % 2 ? DIRETA : INVERSA)))
    console.log('RAJADA', r.filter(x => x.code === 200).length, '/ 40')
    assert.ok(r.every(x => x.code === 200))
    await ordemInteira()
  })

  test('grupos sobrepostos em ordens opostas (50 rodadas)', async () => {
    await atrasarUpdates(0.01)
    const antes = await deadlocks()
    const c = await rodadas(50, [['adminA', ['o1', 'o2']], ['adminA2', ['o3', 'o2']]])
    const n = await deadlocks() - antes
    console.log('SOBREPOSTOS', JSON.stringify(c), 'deadlocks', n)
    assert.deepEqual([c, n], [{ 200: 100 }, 0])
  })

  test('edições comuns de campanhas do grupo em paralelo não geram deadlock (50 rodadas)', async () => {
    const editar = async (id: string) => (await fetch(`${base}/api/campanhas/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookies.adminA2 }, body: JSON.stringify({ titulo: `t-${id}` }) })).status
    const antes = await deadlocks()
    for (let i = 0; i < 50; i++) {
      const [ordem, ...edicoes] = await Promise.all([chamar('adminA', i % 2 ? DIRETA : INVERSA).then(x => x.code), editar('a1'), editar('a3')])
      assert.equal(ordem, 200)
      // CONS-02: a edição que leu antes da reordenação e gravaria depois dela é recusada (409), nunca 500.
      assert.ok(edicoes.every(c => c === 200 || c === 409), JSON.stringify(edicoes))
    }
    assert.equal(await deadlocks() - antes, 0)
  })

  test('grupo grande (500 campanhas) cabe no limite da transação', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `g${String(i).padStart(3, '0')}`)
    await prisma.campanha.createMany({ data: ids.map(id => ({ id, tenant_id: 'tA', slug: id, nome_interno: id, titulo: id, descricao: 'd', tipo: 'novidade', sistema: 'grande', tela: 'home' })) })
    const inicio = Date.now()
    const r = await chamar('adminA', [...ids].reverse())
    console.log('GRUPO_500_MS', Date.now() - inicio)
    assert.equal(r.code, 200)
    assert.equal(await prio('g000', 'g499'), '1,500')
    await prisma.campanha.deleteMany({ where: { sistema: 'grande' } })
  })

  test('grupos e tenants diferentes em paralelo (50 rodadas)', async () => {
    const c = await rodadas(50, [['adminA', INVERSA], ['adminA2', ['c2', 'c1']], ['adminB', ['b3', 'b2', 'b1']]])
    assert.deepEqual(c, { 200: 150 })
    assert.deepEqual([await prio(...DIRETA), await prio('c1', 'c2'), await prio('b1', 'b2', 'b3')], ['1,2,3', '1,2', '1,2,3'])
  })

  test('validação enxerga a mudança de grupo concluída enquanto esperava o lock', async () => {
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.$executeRawUnsafe("UPDATE campanhas SET tela = 'outra' WHERE id = 'a3'")
      pendente = chamar('adminA', INVERSA)
      await espera(500)
    })
    const r = await pendente
    console.log('LEITURA_NA_TRANSACAO', r.code, JSON.stringify(r.body))
    assert.equal(r.code, 400)
    assert.equal(await prio(...DIRETA), '0,0,0')
  })

  test('lock de um tenant não bloqueia outro tenant nem outro sistema', async () => {
    let terminouA = false
    let pendente!: Promise<unknown>
    await outro.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe("SELECT id FROM campanhas WHERE id = 'a1' FOR UPDATE")
      pendente = chamar('adminA', INVERSA).then(() => { terminouA = true })
      await espera(300)
      assert.equal((await chamar('adminB', ['b3', 'b2', 'b1'])).code, 200)
      assert.equal((await chamar('adminA2', ['c2', 'c1'])).code, 200)
      assert.equal(terminouA, false)
    })
    await pendente
    assert.equal(await prio(...DIRETA), '1,2,3')
  })

  test('registro de eventos do widget não espera a reordenação', async () => {
    await atrasarUpdates(0.3)
    const pendente = chamar('adminA', INVERSA)
    await espera(450)
    const inicio = Date.now()
    await outro.eventoCampanha.create({ data: { campanha_id: 'a1', tipo_evento: 'visualizacao' } })
    const ms = Date.now() - inicio
    assert.equal((await pendente).code, 200)
    console.log('EVENTO_DURANTE_REORDENACAO_MS', ms)
    assert.ok(ms < 250, `${ms}ms`)
  })

  test('lock retido além do limite: 500 controlado e nada gravado', async () => {
    let r!: { code: number; body: any }
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe("SELECT id FROM campanhas WHERE id = 'a1' FOR UPDATE")
      pendente = chamar('adminA', INVERSA)
      await espera(17_000)
    }, { timeout: 30_000 })
    r = await pendente
    assert.deepEqual([r.code, r.body], [500, { erro: 'Erro ao reordenar campanhas.' }])
    await espera(500)
    assert.equal(await prio(...DIRETA), '0,0,0')
    assert.equal((await chamar('adminA', INVERSA)).code, 200, 'o grupo volta a aceitar escrita')
  })
})
