import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// REF-009 — integração de POST /api/campanhas/reordenar com PostgreSQL REAL e a mesma cadeia de
// middlewares de index.ts. NÃO entra no `npm test`. Exige um banco descartável, vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/ref009_descartavel npx tsx --test <este arquivo>
// Apaga todos os tenants do banco: só aceita host local e nome de banco contendo "descartavel".

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}

describe('reordenar contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const registro: unknown[] = []
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const prioridades = async () => Object.fromEntries((await prisma.campanha.findMany({ orderBy: { id: 'asc' }, select: { id: true, prioridade: true } })).map((c: any) => [c.id, c.prioridade]))
  const INICIAL = { a1: 30, a2: 20, a3: 10, aFora: 7, b1: 2, b2: 1 }
  const chamar = async (usuario: string, ids: unknown) => {
    const r = await fetch(`${base}/api/campanhas/reordenar`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies[usuario] ?? '' }, body: JSON.stringify({ ids }) })
    return { code: r.status, body: await r.json() }
  }
  async function cenario(nome: string, usuario: string, ids: unknown) {
    const r = await chamar(usuario, ids)
    const depois = await prioridades()
    registro.push([nome, r, depois])
    return { ...r, depois }
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    prisma = (await import('../lib/prisma')).default
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: router } = await import('../routes/campanhas')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await prisma.eventoCampanha.deleteMany(); await prisma.campanha.deleteMany(); await sql('DELETE FROM admin_users'); await sql('DELETE FROM tenants')
    for (const [id, status] of [['tA', 'ACTIVE'], ['tB', 'ACTIVE'], ['tS', 'SUSPENDED']]) await prisma.tenant.create({ data: { id, nome: id, slug: id, status } })
    for (const [id, tenant_id, role] of [['adminA', 'tA', 'ADMIN'], ['editorA', 'tA', 'EDITOR'], ['viewerA', 'tA', 'VIEWER'], ['adminB', 'tB', 'ADMIN'], ['adminS', 'tS', 'ADMIN']]) {
      const email = `${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: id, email, role: role as string })}`
    }
    for (const [id, tenant_id, tela] of [['a1', 'tA', 'home'], ['a2', 'tA', 'home'], ['a3', 'tA', 'home'], ['aFora', 'tA', 'outra'], ['b1', 'tB', 'home'], ['b2', 'tB', 'home']]) {
      await prisma.campanha.create({ data: { id, tenant_id, slug: id, nome_interno: id, titulo: id, descricao: 'd', tipo: 'novidade', sistema: 'erp', tela } })
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/campanhas', requireAdminAuth, requireAcessoOperacional, router)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  })
  beforeEach(async () => {
    await sql('DROP TRIGGER IF EXISTS falha ON campanhas')
    for (const [id, p] of Object.entries(INICIAL)) await sql(`UPDATE campanhas SET prioridade = ${p} WHERE id = '${id}'`)
  })
  after(async () => {
    servidor?.close()
    await prisma?.$disconnect()
    console.log(`REGISTRO ${createHash('sha256').update(JSON.stringify(registro)).digest('hex')} (${registro.length} cenários)`)
  })

  test('commit real, idempotência e nada muda fora do grupo', async () => {
    const r = await cenario('sucesso', 'adminA', ['a3', 'a1', 'a2'])
    const body = r.body as { ok: boolean; versoes: { id: string }[] }
    assert.deepEqual([r.code, body.ok, body.versoes.map(v => v.id)], [200, true, ['a3', 'a1', 'a2']])
    assert.deepEqual(r.depois, { ...INICIAL, a3: 3, a1: 2, a2: 1 })
    assert.deepEqual((await cenario('repetido', 'editorA', ['a3', 'a1', 'a2'])).depois, r.depois)
  })

  test('tenant, RBAC e validações: nenhuma escrita', async () => {
    const casos: Array<[string, string, unknown, number]> = [
      ['ids de outro tenant', 'adminA', ['b2', 'b1'], 400],
      ['mistura de tenants', 'adminA', ['a1', 'a2', 'b1'], 400],
      ['tenant B não alcança A', 'adminB', ['a1', 'a2', 'a3'], 400],
      ['grupo incompleto', 'adminA', ['a1', 'a2'], 400],
      ['grupos diferentes', 'adminA', ['a1', 'aFora'], 400],
      ['duplicado', 'adminA', ['a1', 'a1', 'a2'], 400],
      ['vazio', 'adminA', [], 400],
      ['viewer', 'viewerA', ['a3', 'a2', 'a1'], 403],
      ['suspenso', 'adminS', ['a1'], 403],
      ['sem sessão', 'ninguem', ['a1'], 401],
    ]
    for (const [nome, usuario, ids, code] of casos) {
      const r = await cenario(nome, usuario, ids)
      assert.equal(r.code, code, nome)
      assert.deepEqual(r.depois, INICIAL, nome)
    }
  })

  // A sequência não sofre rollback: conta quantos UPDATEs o banco realmente tentou.
  for (const alvo of [1, 2, 3]) {
    test(`falha no UPDATE ${alvo}/3 desfaz os anteriores`, async () => {
      await sql('DROP SEQUENCE IF EXISTS tentativas'); await sql('CREATE SEQUENCE tentativas')
      await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN IF nextval('tentativas') = ${alvo} THEN RAISE EXCEPTION 'falha injetada'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`)
      await sql('CREATE TRIGGER falha BEFORE UPDATE ON campanhas FOR EACH ROW EXECUTE FUNCTION falhar()')
      const original = console.error; console.error = () => undefined
      const r = await cenario(`falha ${alvo}`, 'adminA', ['a3', 'a2', 'a1']).finally(() => { console.error = original })
      assert.deepEqual([r.code, r.body], [500, { erro: 'Erro ao reordenar campanhas.' }])
      const [{ last_value }] = await prisma.$queryRawUnsafe('SELECT last_value FROM tentativas')
      assert.equal(Number(last_value), alvo)
      assert.deepEqual(r.depois, INICIAL)
    })
  }

  test('falha só no COMMIT (trigger adiada) também desfaz tudo', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha no commit'; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE CONSTRAINT TRIGGER falha AFTER UPDATE ON campanhas DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION falhar()')
    const original = console.error; console.error = () => undefined
    const r = await cenario('falha no commit', 'adminA', ['a3', 'a2', 'a1']).finally(() => { console.error = original })
    assert.equal(r.code, 500)
    assert.deepEqual(r.depois, INICIAL)
  })

  // Concorrência: o resultado é sempre UMA das ordens completas, nunca uma mistura, e desde a SEC-002
  // ordens opostas não entram mais em deadlock. Cenários detalhados em ...Concorrencia.pgitest.ts.
  test('duas reordenações simultâneas nunca misturam as ordens', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(0.1); RETURN NEW; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE UPDATE ON campanhas FOR EACH ROW EXECUTE FUNCTION falhar()')
    const original = console.error; console.error = () => undefined
    const codigos: Record<string, number> = {}
    try {
      for (let i = 0; i < 10; i++) {
        const r = await Promise.all([chamar('adminA', ['a1', 'a2', 'a3']), chamar('editorA', ['a3', 'a2', 'a1'])])
        for (const x of r) codigos[x.code] = (codigos[x.code] ?? 0) + 1
        const d = await prioridades()
        assert.ok(['3,2,1', '1,2,3'].includes(`${d.a1},${d.a2},${d.a3}`), JSON.stringify(d))
        assert.deepEqual([d.aFora, d.b1, d.b2], [7, 2, 1])
        assert.ok(r.every(x => x.code === 200))
      }
    } finally { console.error = original }
    console.log('CONCORRENCIA', JSON.stringify(codigos))
  })
})
