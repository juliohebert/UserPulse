// PGT-03B — a migration do cancelamento sobre dados já existentes: nada é
// alterado, sem backfill e o schema não diverge. Fora de `npm test`; CRIA E APAGA
// os bancos userpulse_pgt03b_mig/_shadow. SOMENTE PostgreSQL DESCARTÁVEL local:
//   npx tsx --test src/services/cancelamento.migration.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'

const url = process.env.PGT03B_DATABASE_URL ?? 'postgresql://postgres:pgt03b_ficticia@127.0.0.1:55904/userpulse_pgt03b'
const alvo = new URL(url)
const local = alvo.hostname === '127.0.0.1' && alvo.pathname === '/userpulse_pgt03b'
const bancoNoAr = () => new Promise<boolean>(resolve => {
  const s = net.connect(Number(alvo.port), alvo.hostname)
  s.once('connect', () => { s.destroy(); resolve(true) })
  s.once('error', () => resolve(false))
})
const outroBanco = (nome: string) => Object.assign(new URL(url), { pathname: `/${nome}` }).href

const NOVA = '20270101120000_add_cancelamento_assinatura'
const servidor = path.join(__dirname, '../..')
const BANCOS = ['userpulse_pgt03b_mig', 'userpulse_pgt03b_shadow']

test('migration do cancelamento é só aditiva', { timeout: 300_000 }, async t => {
  if (!local || !(await bancoNoAr())) return t.skip('PostgreSQL descartável userpulse_pgt03b em 127.0.0.1 ausente')

  const [banco, sombra] = BANCOS.map(outroBanco)
  const admin = new PrismaClient({ datasourceUrl: url })
  for (const nome of BANCOS) {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE ${nome}`)
  }
  const prismaCli = (args: string[]) => execFileSync('npx', ['prisma', ...args], {
    cwd: servidor, env: { ...process.env, DATABASE_URL: banco }, stdio: 'pipe',
  }).toString()

  // Base: as migrations anteriores, sem a nova.
  const antes = fs.mkdtempSync(path.join(os.tmpdir(), 'pgt03b-mig-'))
  fs.cpSync(path.join(servidor, 'prisma'), antes, { recursive: true })
  fs.rmSync(path.join(antes, 'migrations', NOVA), { recursive: true })

  const db = new PrismaClient({ datasourceUrl: banco })
  try {
    const retrato = async () => {
      const linhas: Record<string, Record<string, unknown>[]> = {}
      for (const tabela of ['tenants', 'planos', 'operacoes_cobranca']) {
        linhas[tabela] = (await db.$queryRawUnsafe<{ l: string }[]>(
          `SELECT row_to_json(x)::text AS l FROM ${tabela} x ORDER BY 1`)).map(r => JSON.parse(r.l))
      }
      return linhas
    }

    prismaCli(['migrate', 'deploy', '--schema', path.join(antes, 'schema.prisma')])
    const plano = await db.plano.create({ data: { nome: 'legado', slug: 'pgt03b-mig', nivel: 9 } })
    // `select` mínimo: o client atual conhece colunas que a base anterior não tem.
    const tenant = await db.tenant.create({
      data: { nome: 'Legado', slug: 'pgt03b-mig', status: 'ACTIVE', plano_id: plano.id, asaas_subscription_id: 'sub_l' },
      select: { id: true },
    })
    await db.operacaoCobranca.create({ data: { tenant_id: tenant.id, escopo: 'UPGRADE', plano_id: plano.id }, select: { id: true } })
    const anterior = await retrato()

    prismaCli(['migrate', 'deploy'])
    const depois = await retrato()
    for (const linha of depois.operacoes_cobranca) {
      assert.equal(linha.debitos_anteriores, null)
      delete linha.debitos_anteriores
    }
    for (const linha of depois.tenants) {
      assert.equal(linha.cancelamento_solicitado_em, null)
      assert.equal(linha.cancelamento_confirmado_em, null)
      delete linha.cancelamento_solicitado_em
      delete linha.cancelamento_confirmado_em
    }
    assert.deepEqual(depois, anterior, 'nenhuma linha existente alterada')
    // O índice único de operação ativa vale para o escopo novo.
    const criar = () => db.operacaoCobranca.create({ data: { tenant_id: tenant.id, escopo: 'CANCELAMENTO', plano_id: plano.id } })
    await criar()
    await assert.rejects(criar, /Unique constraint/)

    const diferenca = prismaCli([
      'migrate', 'diff', '--from-migrations', 'prisma/migrations', '--shadow-database-url', sombra,
      '--to-schema-datamodel', 'prisma/schema.prisma', '--script',
    ])
    const doBanco = prismaCli(['migrate', 'diff', '--from-url', banco, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'])
    t.diagnostic(`diff migrations→schema:\n${diferenca.trim()}`)
    assert.doesNotMatch(diferenca + doBanco, /cancelamento_|CANCELAMENTO|EscopoOperacaoCobranca|debitos_anteriores/)
  } finally {
    await db.$disconnect()
    for (const nome of BANCOS) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
    await admin.$disconnect()
    fs.rmSync(antes, { recursive: true, force: true })
  }
})
