import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// OPS-001 — limite de espera do advisory lock (lock_timeout local) contra PostgreSQL real. NÃO entra no `npm test`.
// Banco descartável, vazio e já migrado; rode com pool pequeno para provar a devolução das conexões:
//   REF009_PG_URL='postgresql://...@127.0.0.1:PORTA/x_descartavel?connection_limit=3&pool_timeout=30' npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('lock_timeout do advisory lock de campanhas contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let ctl: any
  const errOriginal = console.error
  const PAGO = { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 10 }
  const adm = (tenantId: string) => ({ tenant_id: tenantId, tenant: { id: tenantId, status: 'ACTIVE', plano: PAGO, plano_downgrade: null } })
  const rodar = async (fn: string, req: any) => {
    const t0 = Date.now()
    const out: { code: number; body: any; ms: number } = { code: 200, body: undefined, ms: 0 }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl[fn](req, res)
    out.ms = Date.now() - t0
    return out
  }
  const BODY = (nome: string) => ({ nome_interno: nome, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home' })
  const criar = (tenantId: string, nome: string) => rodar('criar', { body: BODY(nome), params: {}, adminUser: adm(tenantId) })
  const ativar = (tenantId: string, id: string) => rodar('atualizar', { body: { status: 'ATIVA' }, params: { id }, adminUser: adm(tenantId) })
  const total = (t: string) => prisma.campanha.count({ where: { tenant_id: t } })
  const lockTimeoutDaSessao = async () => (await prisma.$queryRawUnsafe('SHOW lock_timeout'))[0].lock_timeout
  const semear = (id: string, tenant: string) => prisma.campanha.create({ data: {
    id, tenant_id: tenant, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', status: 'RASCUNHO',
    regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
  } })
  // outra transação segura o lock do tenant por `ms` (mesma chave do cadastro/ativação)
  const titular = (tenantId: string, ms: number) => {
    let pronto: () => void = () => undefined
    const travou = new Promise<void>(r => { pronto = r })
    const fim = prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'campanha_duplicar:' + tenantId}, 0))`
      pronto(); await new Promise(r => setTimeout(r, ms))
    }, { timeout: 30_000 })
    return { travou, fim }
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    ctl = await import('./campanhas')
    for (const m of ['eventoCampanha', 'feedback', 'campanha', 'adminUser', 'tenant']) await prisma[m].deleteMany()
    for (const t of ['tA', 'tB']) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    console.error = () => undefined
  })
  beforeEach(async () => { await prisma.campanha.deleteMany() })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('titular segura o lock além do limite: criar e ativar falham em ~5 s, nada persiste; outro tenant não espera; após liberar, tudo funciona', async () => {
    await semear('c1', 'tA')
    const t = titular('tA', 9_000)
    await t.travou

    const outroTenant = await criar('tB', 'Livre') // não toca o lock de tA, mesmo com o pool pequeno
    assert.equal(outroTenant.code, 201)
    assert.ok(outroTenant.ms < 2_000, `tB demorou ${outroTenant.ms}ms`)

    const [c, a] = await Promise.all([criar('tA', 'Presa'), ativar('tA', 'c1')])
    console.log('LOCK_TIMEOUT_MS', `criar=${c.ms}ms ativar=${a.ms}ms`)
    assert.deepEqual([c.code, c.body], [500, { erro: 'Erro ao criar campanha.' }])
    assert.deepEqual([a.code, a.body], [500, { erro: 'Erro ao atualizar campanha.' }])
    for (const r of [c, a]) assert.ok(r.ms >= 4_500 && r.ms < 8_000, `espera fora do prazo: ${r.ms}ms`)
    assert.equal(await total('tA'), 1) // nada criado
    assert.equal((await prisma.campanha.findUnique({ where: { id: 'c1' } })).status, 'RASCUNHO') // nada ativado

    await t.fim // libera o lock
    assert.equal((await criar('tA', 'Depois')).code, 201)
    assert.equal((await ativar('tA', 'c1')).code, 200)
    assert.equal((await prisma.campanha.findUnique({ where: { id: 'c1' } })).status, 'ATIVA')
    assert.equal(await total('tA'), 2)
  })

  test('valor de lock_timeout restaurado após adquirir (a gravação não herda o prazo) e sem vazar para a conexão do pool', async () => {
    const visto: string[] = []
    // dentro da transação, depois do lock: lido pela própria tx
    const { cadastrarCampanhaNoLimite } = await import('../lib/campanhaCadastro')
    await cadastrarCampanhaNoLimite('tA', { id: 'tA', status: 'ACTIVE', plano: PAGO, plano_downgrade: null } as any, 'Lida', async (tx: any, slug: string) => {
      visto.push((await tx.$queryRawUnsafe('SHOW lock_timeout'))[0].lock_timeout)
      return tx.campanha.create({ data: { id: 'lida', tenant_id: 'tA', slug, nome_interno: 'Lida', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home' } })
    })
    assert.deepEqual(visto, ['0'])
    // conexões do pool (inclusive as que acabaram de sofrer rollback por lock_timeout) voltam com o valor padrão
    for (let i = 0; i < 6; i++) assert.equal(await lockTimeoutDaSessao(), '0')
  })

  test('pool pequeno: após falhas por lock_timeout as conexões voltam e rajada de operações conclui', async () => {
    const t = titular('tA', 7_000)
    await t.travou
    const falhas = await Promise.all([criar('tA', 'X1'), criar('tA', 'X2')]) // 1 titular + 2 presas = pool inteiro
    assert.deepEqual(falhas.map(f => f.code), [500, 500])
    await t.fim
    const rajada = await Promise.all(Array.from({ length: 8 }, (_, k) => criar(k % 2 ? 'tA' : 'tB', `R${k}`)))
    assert.deepEqual(rajada.map(r => r.code), Array(8).fill(201))
    assert.equal(await total('tA'), 4)
    assert.equal(await total('tB'), 4)
  })
})
