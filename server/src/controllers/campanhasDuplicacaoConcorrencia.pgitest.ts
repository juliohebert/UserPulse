import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// BUG-001 — duplicações simultâneas contra PostgreSQL real: slug único sem 500, limite do plano consistente,
// isolamento entre tenants e ausência de cópias parciais. NÃO entra no `npm test`. Exige banco descartável,
// vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('duplicar concorrente contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let duplicar: any
  const errOriginal = console.error
  const chamar = async (id: string, tenantId = 'tA', plano: unknown = null) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await duplicar({ params: { id }, body: {}, adminUser: { tenant_id: tenantId, tenant: { id: tenantId, status: 'ACTIVE', plano, plano_downgrade: null } } }, res)
    return out
  }
  const base = (id: string, tenant: string, nome: string, extra: Record<string, unknown> = {}) => prisma.campanha.create({ data: {
    id, tenant_id: tenant, slug: id, nome_interno: nome, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', ...extra,
    destaques: { create: [{ tenant_id: tenant, ordem: 1, data_cy: 'a', titulo: 'A', descricao: 'da' }] },
    conteudos: { create: [{ tenant_id: tenant, ordem: 1, titulo: 'K', descricao: 'd' }] },
    regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
  } })
  const contagens = async (tenant?: string) => {
    const w = tenant ? { tenant_id: tenant } : {}
    const ids = (await prisma.campanha.findMany({ where: w, select: { id: true } })).map((c: any) => c.id)
    return {
      campanhas: ids.length,
      destaques: await prisma.campanhaDestaqueItem.count({ where: { campanha_id: { in: ids } } }),
      conteudos: await prisma.campanhaConteudoItem.count({ where: { campanha_id: { in: ids } } }),
      regras: await prisma.campanhaRegraExibicao.count({ where: { campanha_id: { in: ids } } }),
    }
  }
  const codigos = (rs: Array<{ code: number }>) => rs.reduce((a: Record<string, number>, r) => { a[r.code] = (a[r.code] ?? 0) + 1; return a }, {})
  const sql = (s: string) => prisma.$executeRawUnsafe(s)
  const semDuplicados = async (tenant: string) => {
    const slugs = (await prisma.campanha.findMany({ where: { tenant_id: tenant }, select: { slug: true } })).map((c: any) => c.slug)
    assert.equal(new Set(slugs).size, slugs.length)
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    duplicar = (await import('./campanhas')).duplicar
    for (const m of ['eventoCampanha', 'feedback', 'campanha', 'adminUser', 'tenant']) await prisma[m].deleteMany()
    for (const t of ['tA', 'tB']) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    console.error = () => undefined
  })
  beforeEach(async () => {
    for (const t of ['campanhas', 'campanha_conteudo_itens', 'campanha_regras_exibicao']) await sql(`DROP TRIGGER IF EXISTS falha ON ${t}`)
    await prisma.campanha.deleteMany()
    await base('orig', 'tA', 'Base')
    await base('orig2', 'tA', 'Outra')
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('mesma campanha, 10 rodadas x 8 simultâneas: todas 201, slugs únicos, sem cópia parcial', async () => {
    const todos: Array<{ code: number; body: any }> = []
    for (let i = 0; i < 10; i++) todos.push(...await Promise.all(Array.from({ length: 8 }, () => chamar('orig'))))
    assert.deepEqual(codigos(todos), { 201: 80 })
    const slugs = todos.map(r => r.body.slug)
    assert.equal(new Set(slugs).size, 80)
    await semDuplicados('tA')
    assert.deepEqual(await contagens('tA'), { campanhas: 82, destaques: 82, conteudos: 82, regras: 82 })
  })

  test('campanhas diferentes no mesmo tenant: todas 201 e slugs únicos', async () => {
    const todos: Array<{ code: number; body: any }> = []
    for (let i = 0; i < 10; i++) todos.push(...await Promise.all(Array.from({ length: 6 }, (_, k) => chamar(k % 2 ? 'orig' : 'orig2'))))
    assert.deepEqual(codigos(todos), { 201: 60 })
    await semDuplicados('tA')
    assert.equal((await contagens('tA')).campanhas, 62)
  })

  test('tenants distintos com o mesmo nome: independentes, sem erro e sem tocar o outro tenant', async () => {
    await base('origB', 'tB', 'Base')
    const antesB = await contagens('tB')
    const rs = await Promise.all([...Array.from({ length: 6 }, () => chamar('orig', 'tA')), ...Array.from({ length: 6 }, () => chamar('origB', 'tB'))])
    assert.deepEqual(codigos(rs), { 201: 12 })
    await semDuplicados('tA'); await semDuplicados('tB')
    assert.equal((await contagens('tB')).campanhas, antesB.campanhas + 6)
    assert.equal((await contagens('tA')).campanhas, 2 + 6)
    // pedido cruzado continua 404 e nada é criado
    const antes = await contagens()
    assert.equal((await chamar('origB', 'tA')).code, 404)
    assert.deepEqual(await contagens(), antes)
  })

  test('colisão de slug com campanha pré-existente e com criação concorrente fora da duplicação', async () => {
    await base('c1', 'tA', 'Cópia de Base', { slug: 'copia-de-base' })
    await base('c2', 'tA', 'Cópia de Base 2', { slug: 'copia-de-base-1' })
    const criadas = Array.from({ length: 12 }, (_, i) => prisma.campanha.create({ data: { tenant_id: 'tA', slug: `copia-de-base-${i + 2}`, nome_interno: `x${i}`, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp' } }).then(() => ({ code: 201 }), () => ({ code: 'conflito-externo' })))
    const rs = await Promise.all([...criadas, ...Array.from({ length: 12 }, () => chamar('orig'))])
    assert.equal(rs.filter(r => r.code === 500).length, 0)
    await semDuplicados('tA')
    const c = await contagens('tA')
    assert.deepEqual([c.destaques, c.conteudos, c.regras], [c.campanhas, c.campanhas, c.campanhas])
  })

  test('limite do trial (2): com 3 simultâneas a partir de 2 campanhas, nunca passa do limite', async () => {
    const trial = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 4 }
    for (let i = 0; i < 10; i++) {
      await prisma.campanha.deleteMany({ where: { id: { notIn: ['orig', 'orig2'] } } })
      const rs = await Promise.all(Array.from({ length: 6 }, () => chamar('orig', 'tA', trial)))
      assert.deepEqual(codigos(rs), { 201: 2, 403: 4 })
      assert.equal(await prisma.campanha.count({ where: { tenant_id: 'tA' } }), 4)
    }
  })

  test('limite do trial é por tenant: outro tenant no limite não bloqueia este', async () => {
    const trial = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 3 }
    await base('origB', 'tB', 'Base')
    const rs = await Promise.all([...Array.from({ length: 4 }, () => chamar('orig', 'tA', trial)), ...Array.from({ length: 4 }, () => chamar('origB', 'tB', trial))])
    assert.equal(rs.filter(r => r.code === 201).length, 1 + 2)
    assert.equal(await prisma.campanha.count({ where: { tenant_id: 'tA' } }), 3)
    assert.equal(await prisma.campanha.count({ where: { tenant_id: 'tB' } }), 3)
  })

  test('fila longa: 60 simultâneas do mesmo tenant enquanto outro tenant continua respondendo', async () => {
    await base('origB', 'tB', 'Base')
    const t0 = Date.now()
    const rs = await Promise.all([...Array.from({ length: 60 }, () => chamar('orig')), chamar('origB', 'tB')])
    console.log('FILA_LONGA', JSON.stringify(codigos(rs)), `${Date.now() - t0}ms`)
    assert.deepEqual(codigos(rs), { 201: 61 })
    await semDuplicados('tA')
  })

  test('trial sob fila longa não esgota o pool: 40 simultâneas com limite alto (rode também com ?connection_limit=3)', async () => {
    const trial = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 1000 }
    const rs = await Promise.all(Array.from({ length: 40 }, () => chamar('orig', 'tA', trial)))
    assert.deepEqual(codigos(rs), { 201: 40 })
    await semDuplicados('tA')
  })

  test('plano pago duplica sem limite sob concorrência', async () => {
    const pago = { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 1 }
    const rs = await Promise.all(Array.from({ length: 6 }, () => chamar('orig', 'tA', pago)))
    assert.deepEqual(codigos(rs), { 201: 6 })
  })

  test('falha no meio de uma rodada concorrente: só a duplicação que falhou é desfeita, sem parciais', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN IF NEW.ordem = 0 AND random() < 0.5 THEN RAISE EXCEPTION 'falha injetada'; END IF; RETURN NEW; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE TRIGGER falha BEFORE INSERT ON campanha_regras_exibicao FOR EACH ROW EXECUTE FUNCTION falhar()')
    const rs = await Promise.all(Array.from({ length: 16 }, () => chamar('orig')))
    await sql('DROP TRIGGER falha ON campanha_regras_exibicao')
    const c = await contagens('tA')
    assert.equal(c.campanhas - 2, rs.filter(r => r.code === 201).length)
    assert.deepEqual([c.destaques, c.conteudos, c.regras], [c.campanhas, c.campanhas, c.campanhas])
    assert.ok(rs.every(r => r.code === 201 || r.code === 500))
    assert.ok(rs.some(r => r.code === 201) && rs.some(r => r.code === 500))
    await semDuplicados('tA')
  })
})
