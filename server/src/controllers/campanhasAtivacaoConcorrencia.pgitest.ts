import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// BUG-003 — ativações simultâneas (PUT status=ATIVA) contra PostgreSQL real. NÃO entra no `npm test`.
// Exige banco descartável, vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('ativação concorrente de campanhas contra PostgreSQL real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let ctl: any
  const errOriginal = console.error
  const PAGO = (limite: number | null) => ({ id: 'p', eh_plano_trial: false, limite_campanhas_ativas: limite })
  const TRIAL = (limite: number) => ({ id: 'p', eh_plano_trial: true, limite_campanhas_ativas: limite })
  const adm = (tenantId: string, plano: unknown) => ({ tenant_id: tenantId, tenant: { id: tenantId, status: 'ACTIVE', plano, plano_downgrade: null } })
  const rodar = async (req: any) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl.atualizar(req, res)
    return out
  }
  const ativar = (id: string, tenantId: string, plano: unknown) => rodar({ body: { status: 'ATIVA' }, params: { id }, adminUser: adm(tenantId, plano) })
  const codigos = (rs: Array<{ code: number }>) => rs.reduce((a: Record<string, number>, r) => { a[r.code] = (a[r.code] ?? 0) + 1; return a }, {})
  const ativas = (t: string) => prisma.campanha.count({ where: { tenant_id: t, status: 'ATIVA' } })
  const criar = (id: string, tenant: string, status: string) => prisma.campanha.create({ data: {
    id, tenant_id: tenant, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', status,
    ativo: status === 'ATIVA',
    regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
  } })
  const semear = async (tenant: string, jaAtivas: number, rascunhos: number) => {
    for (let i = 0; i < jaAtivas; i++) await criar(`${tenant}-a${i}`, tenant, 'ATIVA')
    for (let i = 0; i < rascunhos; i++) await criar(`${tenant}-r${i}`, tenant, 'RASCUNHO')
  }
  const idsRascunho = (tenant: string, n: number) => Array.from({ length: n }, (_, i) => `${tenant}-r${i}`)

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    ctl = await import('./campanhas')
    for (const m of ['eventoCampanha', 'feedback', 'campanha', 'adminUser', 'tenant']) await prisma[m].deleteMany()
    for (const t of ['tA', 'tB']) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    console.error = () => undefined
  })
  beforeEach(async () => { await prisma.campanha.deleteMany() })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('último slot: limite 3 com 2 ATIVAS, 8 ativações simultâneas → 1 × 200 e 7 × 403; nunca passa de 3', async () => {
    for (let rodada = 0; rodada < 5; rodada++) {
      await prisma.campanha.deleteMany()
      await semear('tA', 2, 8)
      const rs = await Promise.all(idsRascunho('tA', 8).map(id => ativar(id, 'tA', PAGO(3))))
      assert.deepEqual(codigos(rs), { 200: 1, 403: 7 })
      assert.equal(await ativas('tA'), 3)
      assert.equal(rs.find(r => r.code === 403)!.body.erro, 'Limite de 3 campanha(s) ativa(s) do plano atingido.')
    }
  })

  test('tenants distintos e plano ilimitado: um tenant lotado não bloqueia o outro; limite null ativa todas', async () => {
    await semear('tA', 1, 6)
    await semear('tB', 0, 6)
    const rs = await Promise.all([
      ...idsRascunho('tA', 6).map(id => ativar(id, 'tA', PAGO(2))),
      ...idsRascunho('tB', 6).map(id => ativar(id, 'tB', PAGO(null))),
    ])
    assert.deepEqual(codigos(rs.slice(0, 6)), { 200: 1, 403: 5 })
    assert.deepEqual(codigos(rs.slice(6)), { 200: 6 })
    assert.equal(await ativas('tA'), 2)
    assert.equal(await ativas('tB'), 6)
  })

  test('já ATIVA não aumenta a contagem (tenant lotado segue editável) e trial continua contando o total', async () => {
    await semear('tA', 2, 1)
    const edicao = await rodar({ body: { status: 'ATIVA', titulo: 'Novo' }, params: { id: 'tA-a0' }, adminUser: adm('tA', PAGO(2)) })
    assert.equal(edicao.code, 200)
    assert.equal(await ativas('tA'), 2)
    assert.equal((await ativar('tA-r0', 'tA', PAGO(2))).code, 403)

    await prisma.campanha.deleteMany()
    await semear('tB', 0, 6) // trial conta o TOTAL (sem a própria): 5 outras
    const bloqueadas = await Promise.all(idsRascunho('tB', 6).map(id => ativar(id, 'tB', TRIAL(5))))
    assert.deepEqual(codigos(bloqueadas), { 403: 6 })
    assert.match(bloqueadas[0].body.erro, /^Limite do teste grátis atingido/)
    const liberadas = await Promise.all(idsRascunho('tB', 6).map(id => ativar(id, 'tB', TRIAL(6))))
    assert.deepEqual(codigos(liberadas), { 200: 6 })
    assert.equal(await prisma.campanha.count({ where: { tenant_id: 'tB' } }), 6)
  })
})
