import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// MOTOR-01D2 — prova da migration aditiva com PostgreSQL REAL. NÃO entra no `npm test`.
// Só aceita banco local "descartavel". Trabalha num schema próprio, criado e apagado aqui: não lê nem altera
// outras tabelas. Usa NAV01D2_PG_URL (nunca a DATABASE_URL configurada):
//   NAV01D2_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.NAV01D2_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('NAV01D2_PG_URL precisa apontar para banco local "descartavel".')
}

const ESQUEMA = 'nav01d2_prova'
const migration = fs.readFileSync(path.join(__dirname, '../../prisma/migrations/20270102120000_add_tour_passo_navegacao/migration.sql'), 'utf8')

describe('migration tour_passos.navegacao', { skip: !url && 'NAV01D2_PG_URL não definido' }, () => {
  let prisma: any
  after(async () => {
    if (!prisma) return
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${ESQUEMA} CASCADE`)
    await prisma.$disconnect()
  })

  test('aditiva, anulável, sem default nem backfill; código anterior continua lendo e inserindo', async () => {
    const { PrismaClient } = await import('@prisma/client')
    prisma = new PrismaClient({ datasources: { db: { url: url! } } })
    const sql = migration.split('\n').filter(linha => !linha.trim().startsWith('--')).join('\n').trim()
    assert.match(sql, /^ALTER TABLE "tour_passos" ADD COLUMN "navegacao" JSONB;$/)

    // Uma transação mantém o search_path na mesma conexão.
    await prisma.$transaction(async (tx: any) => {
      const q = (s: string) => tx.$queryRawUnsafe(s)
      const x = (s: string) => tx.$executeRawUnsafe(s)
      await x(`DROP SCHEMA IF EXISTS ${ESQUEMA} CASCADE`)
      await x(`CREATE SCHEMA ${ESQUEMA}`)
      await x(`SET LOCAL search_path TO ${ESQUEMA}`)
      // Só a forma mínima anterior à migration: o que se prova é o ALTER sobre linhas existentes.
      await x('CREATE TABLE "tour_passos" (id text PRIMARY KEY, titulo text NOT NULL, seletor text NOT NULL)')
      await x(`INSERT INTO "tour_passos" VALUES ('antigo', 'Passo', 'btn')`)
      await x(sql)

      const [coluna] = await q(`SELECT data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = '${ESQUEMA}' AND table_name = 'tour_passos' AND column_name = 'navegacao'`) as any[]
      assert.deepEqual(coluna, { data_type: 'jsonb', is_nullable: 'YES', column_default: null })
      await x(`INSERT INTO "tour_passos" (id, titulo, seletor) VALUES ('servidor-anterior', 'Passo', 'btn')`)
      await x(`INSERT INTO "tour_passos" VALUES ('novo', 'Ir', '', '{"v":1,"rota":"/app/agenda"}')`)
      const linhas = await q('SELECT id, titulo, seletor, navegacao FROM "tour_passos" ORDER BY id') as any[]
      assert.deepEqual(linhas.map(l => [l.id, l.navegacao]), [['antigo', null], ['novo', { v: 1, rota: '/app/agenda' }], ['servidor-anterior', null]])
      assert.deepEqual([linhas[0].titulo, linhas[0].seletor], ['Passo', 'btn'])
    })
  })
})
