import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// BUG-002 — criação e duplicação simultâneas contra PostgreSQL real: limite do trial, slug único, isolamento entre
// tenants, rollback e pool reduzido. NÃO entra no `npm test`. Exige banco descartável, vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>
// (rode também com ?connection_limit=3&pool_timeout=30 no final da URL)

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('criar + duplicar concorrentes contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let ctl: any
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)
  const TRIAL = (limite: number) => ({ id: 'p', eh_plano_trial: true, limite_campanhas_ativas: limite })
  const adm = (tenantId: string, plano: unknown) => ({ tenant_id: tenantId, tenant: { id: tenantId, status: 'ACTIVE', plano, plano_downgrade: null } })
  const rodar = async (fn: string, req: any) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl[fn](req, res)
    return out
  }
  const BODY = (nome: string) => ({ nome_interno: nome, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home' })
  const criar = (tenantId = 'tA', plano: unknown = null, nome = 'Nova') => rodar('criar', { body: BODY(nome), params: {}, adminUser: adm(tenantId, plano) })
  const duplicar = (id = 'orig', tenantId = 'tA', plano: unknown = null) => rodar('duplicar', { body: {}, params: { id }, adminUser: adm(tenantId, plano) })
  const codigos = (rs: Array<{ code: number }>) => rs.reduce((a: Record<string, number>, r) => { a[r.code] = (a[r.code] ?? 0) + 1; return a }, {})
  const total = (t: string) => prisma.campanha.count({ where: { tenant_id: t } })
  const semDuplicados = async (t: string) => {
    const slugs = (await prisma.campanha.findMany({ where: { tenant_id: t }, select: { slug: true } })).map((c: any) => c.slug)
    assert.equal(new Set(slugs).size, slugs.length)
  }
  const base = (id: string, tenant: string, nome: string) => prisma.campanha.create({ data: {
    id, tenant_id: tenant, slug: id, nome_interno: nome, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home',
    destaques: { create: [{ tenant_id: tenant, ordem: 1, data_cy: 'a', titulo: 'A', descricao: 'da' }] },
    conteudos: { create: [{ tenant_id: tenant, ordem: 1, titulo: 'K', descricao: 'd' }] },
    regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
  } })
  const partes = async (t: string) => {
    const ids = (await prisma.campanha.findMany({ where: { tenant_id: t }, select: { id: true } })).map((c: any) => c.id)
    return [ids.length, await prisma.campanhaRegraExibicao.count({ where: { campanha_id: { in: ids } } })]
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    ctl = await import('./campanhas')
    for (const m of ['eventoCampanha', 'feedback', 'campanha', 'adminUser', 'tenant']) await prisma[m].deleteMany()
    for (const t of ['tA', 'tB']) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    console.error = () => undefined
  })
  beforeEach(async () => {
    for (const t of ['campanhas', 'campanha_regras_exibicao', 'campanha_cadastro_chaves']) await sql(`DROP TRIGGER IF EXISTS falha ON ${t}`)
    await prisma.campanha.deleteMany()
    await base('orig', 'tA', 'Base')
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('só criações simultâneas: todas 201 com slug único (mesmo nome)', async () => {
    const rs = await Promise.all(Array.from({ length: 12 }, () => criar('tA', null, 'Mesmo Nome')))
    assert.deepEqual(codigos(rs), { 201: 12 })
    await semDuplicados('tA')
    assert.equal(await total('tA'), 13)
  })

  test('limite do trial exatamente atingido (criações): limite 5 com 1 existente, 10 simultâneas → 4 × 201 e 6 × 403', async () => {
    for (let i = 0; i < 5; i++) {
      await prisma.campanha.deleteMany({ where: { id: { not: 'orig' } } })
      const rs = await Promise.all(Array.from({ length: 10 }, (_, k) => criar('tA', TRIAL(5), `N${k}`)))
      assert.deepEqual(codigos(rs), { 201: 4, 403: 6 })
      assert.equal(await total('tA'), 5)
    }
  })

  test('limite do trial com criação e duplicação misturadas: nunca passa do limite', async () => {
    for (let i = 0; i < 8; i++) {
      await prisma.campanha.deleteMany({ where: { id: { not: 'orig' } } })
      const rs = await Promise.all(Array.from({ length: 12 }, (_, k) => (k % 2 ? criar('tA', TRIAL(5), `N${k}`) : duplicar('orig', 'tA', TRIAL(5)))))
      assert.deepEqual(codigos(rs), { 201: 4, 403: 8 })
      assert.equal(await total('tA'), 5)
      await semDuplicados('tA')
    }
  })

  test('mensagem do limite inalterada', async () => {
    const r = await criar('tA', TRIAL(1))
    assert.deepEqual([r.code, r.body], [403, { erro: 'Limite do teste grátis atingido. Seu plano permite até 1 campanha durante o período gratuito.' }])
  })

  test('slug: criar e duplicar disputando o mesmo nome "Cópia de Base"', async () => {
    const rs = await Promise.all(Array.from({ length: 16 }, (_, k) => (k % 2 ? criar('tA', null, 'Cópia de Base') : duplicar())))
    assert.deepEqual(codigos(rs), { 201: 16 })
    await semDuplicados('tA')
  })

  test('tenants distintos: cada um respeita o próprio limite sem interferir no outro', async () => {
    await base('origB', 'tB', 'Base')
    const rs = await Promise.all(Array.from({ length: 12 }, (_, k) => (k % 4 === 0 ? criar('tA', TRIAL(4), `A${k}`) : k % 4 === 1 ? duplicar('orig', 'tA', TRIAL(4)) : k % 4 === 2 ? criar('tB', TRIAL(4), `B${k}`) : duplicar('origB', 'tB', TRIAL(4)))))
    assert.equal(await total('tA'), 4)
    assert.equal(await total('tB'), 4)
    assert.deepEqual(codigos(rs), { 201: 6, 403: 6 })
    await semDuplicados('tA'); await semDuplicados('tB')
  })

  test('plano pago e sem plano: sem limite sob concorrência', async () => {
    const pago = { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 1 }
    const rs = await Promise.all([...Array.from({ length: 6 }, (_, k) => criar('tA', pago, `P${k}`)), ...Array.from({ length: 6 }, () => duplicar('orig', 'tA', pago))])
    assert.deepEqual(codigos(rs), { 201: 12 })
  })

  test('falha no meio: criação desfeita por inteiro (campanha + regras), sem parciais', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE INSERT ON campanha_regras_exibicao FOR EACH ROW EXECUTE FUNCTION falhar()')
    const antes = await partes('tA')
    const r = await criar('tA', TRIAL(5), 'Falha')
    await sql('DROP TRIGGER falha ON campanha_regras_exibicao')
    assert.deepEqual([r.code, r.body], [500, { erro: 'Erro ao criar campanha.' }])
    assert.deepEqual(await partes('tA'), antes)
  })

  test('falha parcial em rodada concorrente: sem parciais e sem consumir o limite', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN IF random() < 0.5 THEN RAISE EXCEPTION 'falha injetada'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE INSERT ON campanha_regras_exibicao FOR EACH ROW EXECUTE FUNCTION falhar()')
    const rs = await Promise.all(Array.from({ length: 24 }, (_, k) => (k % 2 ? criar('tA', null, `F${k}`) : duplicar())))
    await sql('DROP TRIGGER falha ON campanha_regras_exibicao')
    const [n, regras] = await partes('tA')
    assert.equal(n - 1, rs.filter(r => r.code === 201).length)
    assert.equal(regras, n)
    assert.ok(rs.every(r => r.code === 201 || r.code === 500))
    await semDuplicados('tA')
  })

  test('fila longa e pool: 40 criações + 40 duplicações de trial com limite alto, todas 201', async () => {
    const rs = await Promise.all(Array.from({ length: 80 }, (_, k) => (k % 2 ? criar('tA', TRIAL(1000), `L${k}`) : duplicar('orig', 'tA', TRIAL(1000)))))
    assert.deepEqual(codigos(rs), { 201: 80 })
    await semDuplicados('tA')
    // a conexão é devolvida: o pool continua respondendo depois da fila e de erros
    assert.equal((await criar('tA', null, 'Depois')).code, 201)
  })

  test('liberação de conexões após erro: 30 falhas seguidas e o pool segue respondendo', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE INSERT ON campanhas FOR EACH ROW EXECUTE FUNCTION falhar()')
    const rs = await Promise.all(Array.from({ length: 30 }, (_, k) => (k % 2 ? criar('tA', null, `E${k}`) : duplicar())))
    await sql('DROP TRIGGER falha ON campanhas')
    assert.deepEqual(codigos(rs), { 500: 30 })
    assert.equal((await criar('tA', null, 'Ok')).code, 201)
    assert.equal(await total('tA'), 2)
  })

  // CONS-04A — chave_criacao. As chaves somem com as campanhas (cascade) no beforeEach.
  const CHAVE = '3f2b8c1a-9d4e-4f6a-8b2c-1e5d7a9c0b3f'
  const comChave = (fn: 'criar' | 'duplicar', opts: { tenantId?: string; usuario?: string; plano?: unknown; extra?: object } = {}) => {
    const { tenantId = 'tA', usuario = 'u1', plano = null, extra = {} } = opts
    const body = { ...(fn === 'criar' ? BODY('Com chave') : {}), chave_criacao: CHAVE, ...extra }
    return rodar(fn, { body, params: fn === 'criar' ? {} : { id: tenantId === 'tA' ? 'orig' : 'origB' }, adminUser: { id: usuario, ...adm(tenantId, plano) } })
  }
  const json = (v: unknown) => JSON.parse(JSON.stringify(v))

  for (const fn of ['criar', 'duplicar'] as const) {
    test(`chave: ${fn} simultâneo com o trial na última vaga grava uma campanha e todos recebem a mesma resposta`, async () => {
      const rs = await Promise.all(Array.from({ length: 10 }, () => comChave(fn, { plano: TRIAL(2) })))
      assert.deepEqual(codigos(rs), { 201: 10 })
      for (const r of rs) assert.deepEqual(json(r.body), json(rs[0].body))
      assert.ok(!('cadastroChave' in rs[0].body))
      assert.deepEqual([await total('tA'), await prisma.campanhaCadastroChave.count()], [2, 1])
    })
  }

  test('chave: outro corpo, usuário ou operação → 409; outro tenant é independente', async () => {
    await base('origB', 'tB', 'Base')
    assert.equal((await comChave('criar')).code, 201)
    for (const r of [await comChave('criar', { extra: { titulo: 'Outro' } }), await comChave('criar', { usuario: 'u2' }), await comChave('duplicar')]) {
      assert.deepEqual([r.code, r.body.codigo], [409, 'CHAVE_CRIACAO_REUTILIZADA'])
    }
    assert.equal(await total('tA'), 2)
    assert.equal((await comChave('criar', { tenantId: 'tB' })).code, 201)
    assert.equal(await total('tB'), 2)
  })

  test('chave: falha ao gravá-la desfaz a campanha, e o reenvio cria uma só', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE INSERT ON campanha_cadastro_chaves FOR EACH ROW EXECUTE FUNCTION falhar()')
    const antes = await partes('tA')
    assert.equal((await comChave('criar')).code, 500)
    await sql('DROP TRIGGER falha ON campanha_cadastro_chaves')
    assert.deepEqual(await partes('tA'), antes)
    assert.equal((await comChave('criar')).code, 201)
    assert.equal(await total('tA'), 2)
  })

  test('timeout na fila do lock: quem espera além do timeout (15 s) recebe 500, nada é gravado e o pool segue respondendo', async () => {
    let travou: () => void = () => undefined
    const pronto = new Promise<void>(r => { travou = r })
    // outra transação segura o lock do tenant por 17 s (> timeout de 15 s da duplicação/criação)
    const titular = prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'campanha_duplicar:tA'}, 0))`
      travou(); await new Promise(r => setTimeout(r, 17_000))
    }, { timeout: 40_000 })
    await pronto
    const t0 = Date.now()
    const r = await criar('tA', TRIAL(50), 'Presa')
    const ms = Date.now() - t0
    await titular
    console.log('TIMEOUT_FILA', r.code, `${ms}ms`)
    assert.equal(r.code, 500)
    assert.equal(await total('tA'), 1)
    assert.equal((await criar('tA', TRIAL(50), 'Depois')).code, 201)
    assert.equal((await duplicar('orig', 'tA', TRIAL(50))).code, 201)
  })
})
