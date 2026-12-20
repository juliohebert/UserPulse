import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// REF-010 — duplicar contra PostgreSQL real: atomicidade do create aninhado, isolamento e concorrência.
// NÃO entra no `npm test`. Exige banco descartável, vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('duplicar contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let duplicar: any
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)
  const contar = async () => Promise.all(['campanha', 'campanhaDestaqueItem', 'campanhaConteudoItem', 'campanhaRegraExibicao'].map(m => prisma[m].count()))
  const chamar = async (id: string, tenantId = 'tA', plano: unknown = null) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await duplicar({ params: { id }, body: {}, adminUser: { tenant_id: tenantId, tenant: { id: tenantId, status: 'ACTIVE', plano, plano_downgrade: null } } }, res)
    return out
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
    await prisma.feedback.deleteMany(); await prisma.campanha.deleteMany()
    await prisma.campanha.create({ data: {
      id: 'orig', tenant_id: 'tA', slug: 'orig', nome_interno: 'Base', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', tipo_avaliacao_feedback: 'csat', categoria: 'CAT',
      destaques: { create: [{ tenant_id: 'tA', ordem: 1, data_cy: 'a', titulo: 'A', descricao: 'da' }, { tenant_id: 'tA', ordem: 2, data_cy: 'b', titulo: 'B', descricao: 'db', ativo: false }] },
      conteudos: { create: [{ tenant_id: 'tA', ordem: 1, titulo: 'K', descricao: 'd' }] },
      regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
      feedbacks: { create: [{ tipo_avaliacao: 'nps', usuario_id: 'u', nota: 9 }] },
    } })
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('copia itens ativos, nasce RASCUNHO e não herda respostas', async () => {
    const r = await chamar('orig')
    assert.equal(r.code, 201)
    assert.deepEqual([r.body.status, r.body.ativo, r.body.destaques.map((d: any) => d.titulo), r.body.conteudos.length, r.body.regras.length, r.body._count.feedbacks], ['RASCUNHO', false, ['A'], 1, 1, 0])
    assert.deepEqual([r.body.tipo_avaliacao_feedback, r.body.categoria], ['nps', null])
  })

  test('outro tenant: 404 e nada é criado', async () => {
    const antes = await contar()
    assert.equal((await chamar('orig', 'tB')).code, 404)
    assert.deepEqual(await contar(), antes)
  })

  for (const tabela of ['campanhas', 'campanha_conteudo_itens', 'campanha_regras_exibicao']) {
    test(`falha ao inserir em ${tabela}: 500 e nada fica gravado`, async () => {
      await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha injetada'; END $f$ LANGUAGE plpgsql`)
      await sql(`CREATE TRIGGER falha BEFORE INSERT ON ${tabela} FOR EACH ROW EXECUTE FUNCTION falhar()`)
      const antes = await contar()
      const r = await chamar('orig')
      assert.deepEqual([r.code, r.body], [500, { erro: 'Erro ao duplicar campanha.' }])
      assert.deepEqual(await contar(), antes)
    })
  }

  test('falha só no COMMIT: 500 e nada fica gravado', async () => {
    await sql(`CREATE OR REPLACE FUNCTION falhar() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha no commit'; END $f$ LANGUAGE plpgsql`)
    await sql('CREATE CONSTRAINT TRIGGER falha AFTER INSERT ON campanhas DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION falhar()')
    const antes = await contar()
    assert.equal((await chamar('orig')).code, 500)
    assert.deepEqual(await contar(), antes)
  })

  // BUG-001: a duplicação é serializada por tenant (advisory lock); a prova de slug único e limite sob
  // concorrência está em campanhasDuplicacaoConcorrencia.pgitest.ts. Aqui só a ausência de cópia parcial.
  test('concorrência: nunca há cópia parcial', async () => {
    const codigos: Record<string, number> = {}
    for (let i = 0; i < 20; i++) {
      for (const r of await Promise.all([chamar('orig'), chamar('orig'), chamar('orig')])) codigos[r.code] = (codigos[r.code] ?? 0) + 1
    }
    const [campanhas, destaques, conteudos, regras] = await contar()
    assert.equal(campanhas - 1, codigos[201])
    assert.equal(codigos[500] ?? 0, 0)
    assert.deepEqual([destaques - 1, conteudos, regras], [campanhas, campanhas, campanhas])
    let acima = 0
    const trial = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 2 }
    for (let i = 0; i < 10; i++) {
      await prisma.campanha.deleteMany({ where: { id: { not: 'orig' } } })
      await Promise.all([chamar('orig', 'tA', trial), chamar('orig', 'tA', trial), chamar('orig', 'tA', trial)])
      if ((await prisma.campanha.count({ where: { tenant_id: 'tA' } })) > 2) acima++
    }
    console.log('CONCORRENCIA', JSON.stringify(codigos), 'rodadas acima do limite do trial:', acima, '/ 10')
  })
})
