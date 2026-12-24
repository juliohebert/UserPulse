import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

// MCP-P05 — EstadoVinculoPrismaStore contra PostgreSQL real (2 instâncias Prisma). NÃO entra no `npm test`.
// Exige banco descartável, já migrado (dados sintéticos; só apaga as próprias linhas):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test src/services/mcpEstadoVinculoPrisma.pgitest.ts

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('MCP-P05: state de vínculo persistente e compartilhado', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let pA: any
  let pB: any
  let storeA: any
  let storeB: any
  let criarServico: any
  let McpVinculoError: any
  const ISS = 'https://idp.sintetico.test/'
  const ADMINS = ['aSt1', 'aSt2']
  const MIN = 60_000
  const hex = (c: string) => c.repeat(64)
  let deslocamentoMs = 0
  const P1 = { adminUserId: 'aSt1', sessaoId: 'cookie-bruto-sessao-1' }
  const erro = (codigo: string) => (e: unknown) => e instanceof McpVinculoError && (e as { codigo: string }).codigo === codigo
  const linha = (estado_hash: string, criado_em: Date, expira_em: Date) => pA.mcpEstadoVinculo.create({ data: { estado_hash, admin_user_id: 'aSt1', sessao_hash: hex('a'), criado_em, expira_em } })

  before(async () => {
    const { PrismaClient } = await import('@prisma/client')
    const { EstadoVinculoPrismaStore } = await import('./mcpEstadoVinculoPrismaStore')
    ;({ criarServicoMcpVinculo: criarServico, McpVinculoError } = await import('./mcpVinculoService'))
    pA = new PrismaClient({ datasources: { db: { url } } })
    pB = new PrismaClient({ datasources: { db: { url } } })
    storeA = new EstadoVinculoPrismaStore(pA)
    storeB = new EstadoVinculoPrismaStore(pB)
    await pA.mcpEstadoVinculo.deleteMany({ where: { admin_user_id: { in: ADMINS } } })
    await pA.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await pA.tenant.deleteMany({ where: { id: 'tSt1' } })
    await pA.tenant.create({ data: { id: 'tSt1', nome: 'tSt1', slug: 'tst1', status: 'ACTIVE', public_key: 'pk-tst1' } })
    for (const id of ADMINS) await pA.adminUser.create({ data: { id, nome: id, email: `${id}@example.invalid`, password_hash: 'SINTETICO_NAO_E_SENHA', tenant_id: 'tSt1' } })
  })
  after(async () => { await pA?.$disconnect(); await pB?.$disconnect() })

  const montarServico = (store: any, ttlMs?: number) => criarServico({
    repo: { async criarVinculoProprio() { return 'criado' }, async revogarVinculo() { return 'revogado' } },
    estados: store,
    verificador: { async verificar(_p: string, _n: string) { return { issuer: ISS, subject: 'sub-st' } } },
    issuerEsperado: ISS, agora: () => new Date(Date.now() + deslocamentoMs), ttlMs,
  })

  test('mesmo state consumido por 2 instâncias em paralelo (10 tentativas) → exatamente 1 vencedor', async () => {
    const servico = montarServico(storeA)
    const { state } = await servico.iniciar(P1)
    const rs = await Promise.allSettled(Array.from({ length: 10 }, () => servico.concluir(P1, { state, prova: 'p', consentimento: true })))
    assert.equal(rs.filter((r: any) => r.status === 'fulfilled').length, 1)
    const servicoB = montarServico(storeB)
    const { state: s2 } = await servicoB.iniciar(P1)
    const rs2 = await Promise.allSettled([
      ...Array.from({ length: 5 }, () => servico.concluir(P1, { state: s2, prova: 'p', consentimento: true })),
      ...Array.from({ length: 5 }, () => servicoB.concluir(P1, { state: s2, prova: 'p', consentimento: true })),
    ])
    assert.equal(rs2.filter((r: any) => r.status === 'fulfilled').length, 1, 'salvo numa instância, consumido em qualquer')
    for (const r of rs2.filter((x: any) => x.status === 'rejected')) assert.ok(erro('estado_invalido')((r as PromiseRejectedResult).reason))
  })

  test('isolamento sessão/admin: outro admin e outra sessão negados e queimam o state; dono legítimo depois também', async () => {
    const servico = montarServico(storeA)
    let { state } = await servico.iniciar(P1)
    await assert.rejects(servico.concluir({ adminUserId: 'aSt2', sessaoId: P1.sessaoId }, { state, prova: 'p', consentimento: true }), erro('estado_invalido'))
    await assert.rejects(servico.concluir(P1, { state, prova: 'p', consentimento: true }), erro('estado_invalido'))
    ;({ state } = await servico.iniciar(P1))
    await assert.rejects(servico.concluir({ adminUserId: 'aSt1', sessaoId: 'outra-sessao' }, { state, prova: 'p', consentimento: true }), erro('estado_invalido'))
    assert.equal(await pA.mcpEstadoVinculo.count({ where: { admin_user_id: { in: ADMINS } } }), 0)
  })

  test('expirado no consumo → negado (e consumido); TTL override de 1 min respeitado', async () => {
    const servico = montarServico(storeA, 1 * MIN)
    const { state } = await servico.iniciar(P1)
    deslocamentoMs = 2 * MIN
    try { await assert.rejects(servico.concluir(P1, { state, prova: 'p', consentimento: true }), erro('estado_invalido')) } finally { deslocamentoMs = 0 }
    assert.equal(await pA.mcpEstadoVinculo.count({ where: { admin_user_id: { in: ADMINS } } }), 0)
  })

  test('nada bruto no banco: só hashes sha256 de state e sessão', async () => {
    const servico = montarServico(storeA)
    const { state } = await servico.iniciar(P1)
    const rows = await pA.$queryRaw`SELECT * FROM "mcp_estados_vinculo" WHERE "admin_user_id" = 'aSt1'`
    assert.equal(rows.length, 1)
    const dump = JSON.stringify(rows)
    assert.ok(!dump.includes(state) && !dump.includes(P1.sessaoId))
    assert.match(rows[0].estado_hash, /^[0-9a-f]{64}$/); assert.match(rows[0].sessao_hash, /^[0-9a-f]{64}$/)
    await pA.mcpEstadoVinculo.deleteMany({ where: { admin_user_id: { in: ADMINS } } })
  })

  test('falha fechada: valores brutos/inválidos recusados no salvar; erro de banco propaga (não vira "não encontrado")', async () => {
    const futuro = new Date(Date.now() + 5 * MIN)
    await assert.rejects(storeA.salvar('state-bruto', { adminUserId: 'aSt1', sessaoId: hex('b'), expiraEm: futuro }), /inválido/)
    await assert.rejects(storeA.salvar(hex('c'), { adminUserId: 'aSt1', sessaoId: 'cookie-bruto', expiraEm: futuro }), /inválido/)
    await assert.rejects(storeA.salvar(hex('c'), { adminUserId: 'aSt1', sessaoId: hex('b'), expiraEm: new Date('x') }), /inválido/)
    await assert.rejects(storeA.salvar(hex('c'), { adminUserId: 'inexistente', sessaoId: hex('b'), expiraEm: futuro }), 'FK do admin')
    assert.equal(await storeA.consumir('nao-e-hash'), null)
    assert.equal(await storeA.consumir(hex('d')), null, 'inexistente → null')
    const { EstadoVinculoPrismaStore } = await import('./mcpEstadoVinculoPrismaStore')
    const quebrado: any = { $queryRaw: async () => { throw new Error('db fora') }, mcpEstadoVinculo: { create: async () => { throw new Error('db fora') } } }
    await assert.rejects(new EstadoVinculoPrismaStore(quebrado).consumir(hex('e')), /db fora/)
    await assert.rejects(new EstadoVinculoPrismaStore(quebrado).salvar(hex('e'), { adminUserId: 'aSt1', sessaoId: hex('b'), expiraEm: futuro }), /db fora/)
    // CHECKs do banco (fora do store): hash curto e expiração anterior à criação
    await assert.rejects(pA.mcpEstadoVinculo.create({ data: { estado_hash: 'curto', admin_user_id: 'aSt1', sessao_hash: hex('a'), expira_em: futuro } }))
    await assert.rejects(pA.mcpEstadoVinculo.create({ data: { estado_hash: hex('f'), admin_user_id: 'aSt1', sessao_hash: hex('a'), expira_em: new Date(Date.now() - 3600_000) } }))
  })

  test('limpeza explícita e limitada: remove só expirados (até o limite), nunca ativos', async () => {
    const agora = new Date()
    const passado = (min: number) => new Date(agora.getTime() - min * MIN)
    // o CHECK exige expira_em > criado_em: expirados nascem com criado_em ainda mais antigo
    for (const h of ['1', '2', '3']) await linha(hex(h), passado(10), passado(1))
    for (const h of ['8', '9']) await linha(hex(h), agora, new Date(agora.getTime() + 30 * MIN))
    assert.equal(await storeB.limparExpirados(agora, 2), 2, 'respeita o limite')
    assert.equal(await storeA.limparExpirados(agora, 2), 1, 'resto expirado')
    assert.equal(await storeA.limparExpirados(agora), 0)
    assert.equal(await pA.mcpEstadoVinculo.count({ where: { estado_hash: { in: [hex('8'), hex('9')] } } }), 2, 'ativos intactos')
    for (const l of [0, 1.5, 1001, Number.NaN]) await assert.rejects(storeA.limparExpirados(agora, l), /limite/)
    await assert.rejects(storeA.limparExpirados(new Date('x')), /agora/)
    await pA.mcpEstadoVinculo.deleteMany({ where: { estado_hash: { in: [hex('8'), hex('9')] } } })
  })
})
