/**
 * Backfill da permissão da Régua: executa de novo o SQL da migration, que é GLOBAL. Só roda em banco local exclusivo,
 * recém-criado e já migrado (apenas o tenant seed, sem usuários/convites/permissões/campanhas). NÃO entra no `npm test`:
 *   RBAC_BACKFILL_PG_URL=postgresql://...@127.0.0.1:PORTA/userpulse_rbac_backfill_descartavel npx tsx --test src/lib/permissoesReguaBackfill.pgitest.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

const url = process.env.RBAC_BACKFILL_PG_URL
if (url) {
  const u = new URL(url)
  if (!['postgres:', 'postgresql:'].includes(u.protocol) || u.hostname !== '127.0.0.1' || u.pathname !== '/userpulse_rbac_backfill_descartavel' || /[?#]/.test(url)) {
    throw new Error('RBAC_BACKFILL_PG_URL precisa ser postgres(ql)://…@127.0.0.1:PORTA/userpulse_rbac_backfill_descartavel, sem query/hash.')
  }
  process.env.DATABASE_URL = url
}

const T = 'rbk1'
const TENANT_SEED = '00000000-0000-0000-0000-000000000001' // criado pela migration multi-tenant

describe('backfill REGUA_FEEDBACK', { skip: !url && 'RBAC_BACKFILL_PG_URL não definido' }, () => {
  let prisma: any
  let bancoVazio = false // só há limpeza se o banco foi comprovado vazio antes das fixtures
  const exigirBancoVazio = async () => {
    const tenants = await prisma.tenant.findMany({ select: { id: true } })
    const contagens = [
      await prisma.adminUser.count(), await prisma.conviteUsuario.count(),
      await prisma.adminUserPermissao.count(), await prisma.campanha.count(),
    ]
    if (tenants.length !== 1 || tenants[0].id !== TENANT_SEED || contagens.some((n) => n !== 0)) {
      throw new Error('Banco não está recém-criado; abortado sem alterar nada.')
    }
  }
  const limpar = async () => {
    await prisma.conviteUsuario.deleteMany({ where: { tenant_id: T } })
    await prisma.adminUser.deleteMany({ where: { tenant_id: T } }) // permissões caem por cascade
    await prisma.tenant.deleteMany({ where: { id: T } })
  }
  const aplicar = async () => {
    const sql = readFileSync(join(__dirname, '../../prisma/migrations/20261001120000_backfill_permissao_regua_feedback/migration.sql'), 'utf8')
    const comandos = sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter((s) => s && s !== 'BEGIN' && s !== 'COMMIT')
    await prisma.$transaction(comandos.map((s) => prisma.$executeRawUnsafe(s)))
  }

  before(async () => {
    prisma = (await import('./prisma')).default
    await exigirBancoVazio()
    bancoVazio = true
    await prisma.tenant.create({ data: { id: T, nome: T, slug: T } })
  })
  after(async () => {
    if (bancoVazio) await limpar()
    await prisma?.$disconnect()
  })

  test('copia o nível (inclusive NENHUM) sem criar por ausência nem sobrescrever; só convites pendentes; repetível', async () => {
    const usuario = (id: string, personalizado: boolean, linhas: [string, string][]) => prisma.adminUser.create({ data: {
      id, tenant_id: T, nome: id, email: `${id}@rbk.test`, password_hash: 'x', role: 'ADMIN', permissoes_personalizadas: personalizado,
      permissoes: { create: linhas.map(([modulo, nivel]) => ({ modulo, nivel })) },
    } })
    await usuario('rbk-ativo', true, [['CAMPANHAS', 'VISUALIZAR']])
    await usuario('rbk-inativo', false, [['CAMPANHAS', 'NENHUM']])
    await usuario('rbk-ausente', true, [['TOURS', 'GERENCIAR']])
    await usuario('rbk-existente', true, [['CAMPANHAS', 'GERENCIAR'], ['REGUA_FEEDBACK', 'NENHUM']])
    const pendentes = [{ modulo: 'CAMPANHAS', nivel: 'VISUALIZAR' }]
    const convite = (id: string, extra: object = {}) => prisma.conviteUsuario.create({ data: {
      id, tenant_id: T, email: `${id}@rbk.test`, role: 'EDITOR', token_hash: id, expires_at: new Date(Date.now() - 1000), permissoes_pendentes: pendentes, ...extra,
    } })
    await convite('rbk-pendente')
    await convite('rbk-aceito', { aceito_em: new Date() })
    await convite('rbk-cancelado', { cancelado_em: new Date() })

    await aplicar(); await aplicar()

    const regua = async (id: string) => (await prisma.adminUserPermissao.findMany({ where: { admin_user_id: id, modulo: 'REGUA_FEEDBACK' } })).map((p: any) => p.nivel)
    assert.deepEqual(await regua('rbk-ativo'), ['VISUALIZAR'])
    assert.deepEqual(await regua('rbk-inativo'), ['NENHUM'])
    assert.deepEqual(await regua('rbk-ausente'), [])
    assert.deepEqual(await regua('rbk-existente'), ['NENHUM'])
    const doConvite = async (id: string) => (await prisma.conviteUsuario.findUnique({ where: { id } })).permissoes_pendentes
    assert.deepEqual(await doConvite('rbk-pendente'), [...pendentes, { modulo: 'REGUA_FEEDBACK', nivel: 'VISUALIZAR' }])
    assert.deepEqual(await doConvite('rbk-aceito'), pendentes)
    assert.deepEqual(await doConvite('rbk-cancelado'), pendentes)
  })
})
