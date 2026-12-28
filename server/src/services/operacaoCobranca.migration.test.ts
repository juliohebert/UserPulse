// PGT-03A — upgrade 86→87 sobre dados já existentes: nada é alterado, índice e
// restrição existem e o schema não diverge. Fora de `npm test`; CRIA E APAGA os
// bancos userpulse_pgt03_mig/_shadow. SOMENTE PostgreSQL DESCARTÁVEL local:
//   npx tsx --test src/services/operacaoCobranca.migration.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'

const url = process.env.PGT03_DATABASE_URL ?? 'postgresql://postgres:pgt03_ficticia@127.0.0.1:55903/userpulse_pgt03'
const alvo = new URL(url)
const local = alvo.hostname === '127.0.0.1' && /^\/userpulse_pgt03b?$/.test(alvo.pathname)
const bancoNoAr = () => new Promise<boolean>(resolve => {
  const s = net.connect(Number(alvo.port), alvo.hostname)
  s.once('connect', () => { s.destroy(); resolve(true) })
  s.once('error', () => resolve(false))
})
const outroBanco = (nome: string) => Object.assign(new URL(url), { pathname: `/${nome}` }).href

const NOVA = '20261231120000_add_operacoes_cobranca'
const servidor = path.join(__dirname, '../..')

test('migration das operações de cobrança é só aditiva', { timeout: 300_000 }, async t => {
  if (!local || !(await bancoNoAr())) return t.skip('PostgreSQL descartável userpulse_pgt03 em 127.0.0.1 ausente')

  const banco = outroBanco('userpulse_pgt03_mig')
  const sombra = outroBanco('userpulse_pgt03_shadow')
  const admin = new PrismaClient({ datasourceUrl: url })
  for (const nome of ['userpulse_pgt03_mig', 'userpulse_pgt03_shadow']) {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE ${nome}`)
  }

  const prismaCli = (args: string[]) => execFileSync('npx', ['prisma', ...args], {
    cwd: servidor, env: { ...process.env, DATABASE_URL: banco }, stdio: 'pipe',
  }).toString()

  // Base: o mesmo schema com as migrations anteriores, sem a nova.
  const antes = fs.mkdtempSync(path.join(os.tmpdir(), 'pgt03-mig-'))
  fs.cpSync(path.join(servidor, 'prisma'), antes, { recursive: true })
  for (const pasta of fs.readdirSync(path.join(antes, 'migrations'))) {
    if (pasta >= NOVA && pasta !== 'migration_lock.toml') fs.rmSync(path.join(antes, 'migrations', pasta), { recursive: true })
  }

  const db = new PrismaClient({ datasourceUrl: banco })
  try {
    const migrations = async () =>
      (await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL`)[0].n
    const retrato = async () => {
      const linhas: Record<string, string[]> = {}
      for (const tabela of ['tenants', 'planos', 'asaas_webhook_events']) {
        linhas[tabela] = (await db.$queryRawUnsafe<{ l: string }[]>(
          `SELECT row_to_json(x)::text AS l FROM ${tabela} x ORDER BY 1`)).map(r => r.l)
      }
      return linhas
    }

    prismaCli(['migrate', 'deploy', '--schema', path.join(antes, 'schema.prisma')])
    assert.equal(await migrations(), 86)

    const plano = await db.plano.create({ data: { nome: 'legado', slug: 'pgt03-mig', nivel: 9 } })
    // `select` mínimo: o client atual conhece colunas que a base 86 ainda não tem.
    await db.tenant.create({
      data: {
        nome: 'Legado', slug: 'pgt03-mig', status: 'ACTIVE', plano_id: plano.id, asaas_customer_id: 'cus_l',
        asaas_subscription_id: 'sub_l', plano_pendente_id: plano.id, plano_pendente_payment_id: 'pay_legado',
      },
      select: { id: true },
    })
    await db.asaasWebhookEvent.create({ data: { asaas_event_id: 'pgt03_mig', evento: 'PAYMENT_CREATED', payload: {} } })
    const anterior = await retrato()

    prismaCli(['migrate', 'deploy'])
    assert.equal(await migrations(), 88)
    // PGT-03B só acrescenta duas colunas nulas em tenants; o resto fica igual.
    const depois = await retrato()
    depois.tenants = depois.tenants.map(l => {
      const { cancelamento_solicitado_em, cancelamento_confirmado_em, ...resto } = JSON.parse(l)
      assert.equal(cancelamento_solicitado_em, null)
      assert.equal(cancelamento_confirmado_em, null)
      return JSON.stringify(resto)
    })
    assert.deepEqual(depois, anterior, 'nenhuma linha existente alterada')
    const escopos = await db.$queryRaw<{ v: string }[]>`SELECT unnest(enum_range(NULL::"EscopoOperacaoCobranca"))::text AS v`
    assert.deepEqual(escopos.map(e => e.v), ['ASSINATURA', 'UPGRADE', 'CANCELAMENTO'])
    assert.equal(await db.operacaoCobranca.count(), 0, 'sem backfill')

    const indices = await db.$queryRaw<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'operacoes_cobranca'`
    const unico = indices.find(i => i.indexname === 'operacoes_cobranca_ativa_key')!
    assert.match(unico.indexdef, /UNIQUE INDEX .*\(tenant_id, escopo, ativa\)/)
    assert.ok(indices.some(i => i.indexname === 'operacoes_cobranca_tenant_id_criado_em_idx'))
    const restricoes = await db.$queryRaw<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'operacoes_cobranca'::regclass`
    assert.ok(restricoes.some(r => /^CHECK .*ativa/.test(r.def)), 'CHECK de ativa')
    assert.ok(restricoes.some(r => /^FOREIGN KEY \(tenant_id\).*ON DELETE CASCADE/.test(r.def)), 'FK do tenant')

    const diferenca = prismaCli([
      'migrate', 'diff', '--from-migrations', 'prisma/migrations', '--shadow-database-url', sombra,
      '--to-schema-datamodel', 'prisma/schema.prisma', '--script',
    ])
    const banco87 = prismaCli([
      'migrate', 'diff', '--from-url', banco, '--to-schema-datamodel', 'prisma/schema.prisma', '--script',
    ])
    t.diagnostic(`diff migrations→schema:\n${diferenca.trim()}`)
    t.diagnostic(`diff banco→schema:\n${banco87.trim()}`)
    assert.doesNotMatch(diferenca + banco87, /operacoes_cobranca|OperacaoCobranca|cancelamento_/)
  } finally {
    await db.$disconnect()
    for (const nome of ['userpulse_pgt03_mig', 'userpulse_pgt03_shadow']) {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
    }
    await admin.$disconnect()
    fs.rmSync(antes, { recursive: true, force: true })
  }
})
