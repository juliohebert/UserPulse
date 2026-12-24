import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

// MCP-P03 — adapters Prisma de vínculo/revogação contra PostgreSQL real (2 instâncias Prisma).
// NÃO entra no `npm test`. Exige banco descartável, já migrado (dados sintéticos; só apaga as próprias linhas):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test src/services/mcpIdentidadePrisma.pgitest.ts

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('MCP-P03: vínculo e revogação persistentes', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let pA: any
  let pB: any
  let vinculosA: any
  let vinculosB: any
  let revogB: any
  const ISS = 'https://idp.sintetico.test/'
  const OUTRO_ISS = 'https://outro.sintetico.test/'
  const ADMINS = ['aMp1', 'aMp2']
  const TENANTS = ['tMp1', 'tMp2']
  const agora = () => new Date()
  const vinc = (admin: string, subject: string, extra: Record<string, unknown> = {}) => pA.mcpVinculoIdentidade.create({ data: {
    admin_user_id: admin, aprovado_por_admin_user_id: admin, issuer: ISS, subject, status: 'ATIVO', consentimento_em: agora(), ...extra,
  } })
  const rev = (escopo: string, extra: Record<string, unknown>) => pA.mcpRevogacao.create({ data: { escopo, issuer: ISS, motivo: 'teste', ...extra } })
  const consulta = (o: Partial<{ issuer: string; subject: string; jti: string | null; clientId: string }> = {}) =>
    revogB.estaRevogado({ issuer: ISS, subject: 'sub-livre', jti: null, clientId: 'cli-livre', ...o })

  before(async () => {
    const { PrismaClient } = await import('@prisma/client')
    const { VinculoIdentidadePrismaStore, RevogacaoPrismaStore } = await import('./mcpIdentidadePrismaStores')
    pA = new PrismaClient({ datasources: { db: { url } } })
    pB = new PrismaClient({ datasources: { db: { url } } })
    vinculosA = new VinculoIdentidadePrismaStore(pA)
    vinculosB = new VinculoIdentidadePrismaStore(pB)
    revogB = new RevogacaoPrismaStore(pB)
    await pA.mcpRevogacao.deleteMany({ where: { OR: [{ admin_user_id: { in: ADMINS } }, { issuer: { in: [ISS, OUTRO_ISS] } }] } })
    await pA.mcpVinculoIdentidade.deleteMany({ where: { OR: [{ admin_user_id: { in: ADMINS } }, { issuer: { in: [ISS, OUTRO_ISS] } }] } })
    await pA.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await pA.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const [i, t] of TENANTS.entries()) {
      await pA.tenant.create({ data: { id: t, nome: t, slug: t.toLowerCase(), status: 'ACTIVE', public_key: `pk-${t}` } })
      await pA.adminUser.create({ data: { id: ADMINS[i], nome: ADMINS[i], email: `${ADMINS[i]}@sintetico.test`, password_hash: 'x', tenant_id: t } })
    }
  })
  after(async () => { await pA?.$disconnect(); await pB?.$disconnect() })

  test('vínculo: ativo resolve; revogado, inexistente e outro issuer → null; admin inativo ainda resolve (quem nega é a fachada)', async () => {
    await vinc('aMp1', 'sub-ativo')
    assert.equal(await vinculosA.resolver(ISS, 'sub-ativo'), 'aMp1')
    assert.equal(await vinculosB.resolver(ISS, 'sub-ativo'), 'aMp1')
    assert.equal(await vinculosB.resolver(OUTRO_ISS, 'sub-ativo'), null)
    assert.equal(await vinculosB.resolver(ISS, 'sub-inexistente'), null)
    assert.equal(await vinculosB.resolver('', 'sub-ativo'), null)
    await vinc('aMp1', 'sub-revogado', { status: 'REVOGADO', revogado_em: agora(), revogado_motivo: 'x' })
    assert.equal(await vinculosB.resolver(ISS, 'sub-revogado'), null)
    await pA.adminUser.update({ where: { id: 'aMp2' }, data: { ativo: false } })
    await vinc('aMp2', 'sub-admin-inativo')
    assert.equal(await vinculosB.resolver(ISS, 'sub-admin-inativo'), 'aMp2')
    await pA.adminUser.update({ where: { id: 'aMp2' }, data: { ativo: true } })
  })

  test('duas instâncias: revogação e revogação de vínculo feitas na A valem imediatamente na B, sem cache', async () => {
    await vinc('aMp1', 'sub-replica')
    assert.equal(await vinculosB.resolver(ISS, 'sub-replica'), 'aMp1')
    assert.equal(await consulta({ subject: 'sub-replica' }), false)
    await pA.mcpVinculoIdentidade.update({ where: { issuer_subject: { issuer: ISS, subject: 'sub-replica' } }, data: { status: 'REVOGADO', revogado_em: agora(), revogado_motivo: 'x' } })
    assert.equal(await vinculosB.resolver(ISS, 'sub-replica'), null)
    assert.equal(await consulta({ subject: 'sub-replica' }), true, 'vínculo revogado conta como revogado')
    await rev('SUBJECT', { subject: 'sub-s1', admin_user_id: 'aMp1' })
    assert.equal(await consulta({ subject: 'sub-s1' }), true)
  })

  test('revogação por subject, jti e client respeita issuer e alvo', async () => {
    await rev('JTI', { jti: 'jti-1', admin_user_id: 'aMp1' })
    await rev('CLIENT', { client_id: 'cli-1' })
    assert.equal(await consulta({ jti: 'jti-1' }), true)
    assert.equal(await consulta({ jti: 'jti-2' }), false)
    assert.equal(await consulta({ jti: null }), false)
    assert.equal(await consulta({ issuer: OUTRO_ISS, jti: 'jti-1' }), false, 'jti de outro issuer não é revogado')
    assert.equal(await consulta({ clientId: 'cli-1' }), true)
    assert.equal(await consulta({ issuer: OUTRO_ISS, clientId: 'cli-1' }), false, 'client de outro issuer não é revogado')
    assert.equal(await consulta({ subject: 'sub-s1', issuer: OUTRO_ISS }), false)
    assert.equal(await consulta({ subject: 'sub-outro' }), false)
    assert.equal(await consulta({ subject: '' }), true, 'alvo vazio nega (fail-closed)')
  })

  test('escopos inválidos e duplicados são rejeitados pelo banco', async () => {
    const inv = (data: Record<string, unknown>) => assert.rejects(pA.mcpRevogacao.create({ data: { issuer: ISS, motivo: 'm', ...data } }))
    await inv({ escopo: 'OUTRO', subject: 's', admin_user_id: 'aMp1' })
    await inv({ escopo: 'SUBJECT', admin_user_id: 'aMp1' }) // alvo NULL (subject)
    await inv({ escopo: 'JTI', admin_user_id: 'aMp1' }) // alvo NULL (jti)
    await inv({ escopo: 'CLIENT' }) // alvo NULL (client_id), sem admin (operador)
    await inv({ escopo: 'SUBJECT', subject: 's', jti: 'j', admin_user_id: 'aMp1' }) // alvos misturados
    await inv({ escopo: 'JTI', jti: 'j', client_id: 'c', admin_user_id: 'aMp1' })
    await inv({ escopo: 'CLIENT', client_id: 'c', subject: 's' })
    await inv({ escopo: 'SUBJECT', subject: 's' }) // sem admin
    await inv({ escopo: 'JTI', jti: 'j' }) // sem admin
    await inv({ escopo: 'CLIENT', client_id: 'c', admin_user_id: 'aMp1' }) // CLIENT é só do operador
    await inv({ escopo: 'SUBJECT', subject: '', admin_user_id: 'aMp1' })
    await inv({ escopo: 'SUBJECT', subject: 's', admin_user_id: 'inexistente' })
    await assert.rejects(pA.mcpRevogacao.create({ data: { escopo: 'SUBJECT', issuer: '', subject: 's', admin_user_id: 'aMp1', motivo: 'm' } }))
    await inv({ escopo: 'SUBJECT', subject: 'sub-s1', admin_user_id: 'aMp2' }) // duplicado (iss, subject)
    await inv({ escopo: 'JTI', jti: 'jti-1', admin_user_id: 'aMp2' })
    await inv({ escopo: 'CLIENT', client_id: 'cli-1' })
    await rev('JTI', { jti: 'jti-1', issuer: OUTRO_ISS, admin_user_id: 'aMp1' }) // mesmo jti em outro issuer é permitido
  })

  test('vínculo: CHECKs, unicidade total (revogado não é reativável por recriação) e aprovação própria', async () => {
    const inv = (data: Record<string, unknown>) => assert.rejects(vinc('aMp1', 'sub-inv', data))
    await inv({ status: 'PENDENTE' })
    await inv({ status: 'ATIVO', revogado_em: agora() })
    await inv({ status: 'REVOGADO' })
    await inv({ subject: '' })
    await inv({ aprovado_por_admin_user_id: 'aMp2' })
    await assert.rejects(vinc('aMp2', 'sub-ativo'), 'mesmo (iss, sub) de outro admin/tenant')
    await assert.rejects(vinc('aMp1', 'sub-revogado'), 'recriar vínculo revogado')
    await assert.rejects(vinc('inexistente', 'sub-fk'))
  })

  test('tenants isolados: vínculos e revogação por subject de um não afetam o outro; CLIENT é global por desenho', async () => {
    await vinc('aMp1', 'sub-t1'); await vinc('aMp2', 'sub-t2')
    assert.equal(await vinculosB.resolver(ISS, 'sub-t1'), 'aMp1')
    assert.equal(await vinculosB.resolver(ISS, 'sub-t2'), 'aMp2')
    await rev('SUBJECT', { subject: 'sub-t1', admin_user_id: 'aMp1' })
    assert.equal(await consulta({ subject: 'sub-t1' }), true)
    assert.equal(await consulta({ subject: 'sub-t2' }), false)
    assert.equal(await consulta({ subject: 'sub-t2', clientId: 'cli-1' }), true, 'CLIENT revogado vale para todos os tenants')
    const t = await pA.adminUser.findUnique({ where: { id: await vinculosB.resolver(ISS, 'sub-t2') }, select: { tenant_id: true } })
    assert.equal(t.tenant_id, 'tMp2', 'tenant derivado do AdminUser, nunca do vínculo')
  })

  test('falha do banco propaga (handler responde 503): nunca vira "sem vínculo" nem "não revogado"', async () => {
    const { VinculoIdentidadePrismaStore, RevogacaoPrismaStore } = await import('./mcpIdentidadePrismaStores')
    const quebra = async () => { throw new Error('db fora') }
    const db: any = { mcpVinculoIdentidade: { findUnique: quebra }, mcpRevogacao: { findFirst: quebra } }
    await assert.rejects(new VinculoIdentidadePrismaStore(db).resolver(ISS, 'x'), /db fora/)
    await assert.rejects(new RevogacaoPrismaStore(db).estaRevogado({ issuer: ISS, subject: 'x', jti: null, clientId: 'c' }), /db fora/)
  })
})
