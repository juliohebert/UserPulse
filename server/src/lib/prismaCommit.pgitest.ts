import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma, PrismaClient } from '@prisma/client'

// DB-002 — erro devolvido pelo PostgreSQL no COMMIT precisa rejeitar a $transaction. No Prisma 5.22 a
// forma interativa resolvia (sucesso sem nada gravado) para os códigos sem mapeamento (ver DB-001).
// NÃO entra no `npm test`. Exige banco descartável:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>
// Rodar após QUALQUER atualização do Prisma.

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
}
const SEM_MAPEAMENTO = ['P0001', '23000', '23514', '23P01', '40P01', '53100', '53200', '57014', '58030', 'XX000']
const MAPEADOS = ['23502', '23503', '23505', '40001']

describe(`erro no COMMIT rejeita a transação (Prisma ${Prisma.prismaVersion.client})`, { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let p: PrismaClient
  const sql = (s: string) => p.$executeRawUnsafe(s)
  const linhas = async () => (await p.$queryRawUnsafe<Array<{ n: number }>>('SELECT count(*)::int AS n FROM db002_commit'))[0].n

  before(async () => {
    p = new PrismaClient({ datasources: { db: { url: url! } } })
    await sql('DROP TABLE IF EXISTS db002_commit'); await sql('CREATE TABLE db002_commit (v int)')
  })
  after(async () => {
    await sql('DROP TABLE IF EXISTS db002_commit'); await sql('DROP FUNCTION IF EXISTS db002_falha')
    await p.$disconnect()
  })

  for (const codigo of [...SEM_MAPEAMENTO, ...MAPEADOS]) {
    test(`SQLSTATE ${codigo}: interativa e lote rejeitam e nada é gravado`, async () => {
      await sql(`CREATE OR REPLACE FUNCTION db002_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha no commit' USING ERRCODE = '${codigo}'; END $f$ LANGUAGE plpgsql`)
      await sql('DROP TRIGGER IF EXISTS db002_t ON db002_commit')
      await sql('CREATE CONSTRAINT TRIGGER db002_t AFTER INSERT ON db002_commit DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION db002_falha()')
      await assert.rejects(p.$transaction(async tx => { await tx.$executeRawUnsafe('INSERT INTO db002_commit VALUES (1)') }), 'interativa')
      await assert.rejects(p.$transaction([p.$executeRawUnsafe('INSERT INTO db002_commit VALUES (1)'), p.$executeRawUnsafe('INSERT INTO db002_commit VALUES (2)')]), 'lote')
      assert.equal(await linhas(), 0)
    })
  }

  test('erro lançado no callback faz rollback; sucesso faz commit', async () => {
    await sql('DROP TRIGGER IF EXISTS db002_t ON db002_commit')
    await assert.rejects(p.$transaction(async tx => { await tx.$executeRawUnsafe('INSERT INTO db002_commit VALUES (1)'); throw new Error('negócio') }), /negócio/)
    assert.equal(await linhas(), 0)
    await p.$transaction(async tx => { await tx.$executeRawUnsafe('INSERT INTO db002_commit VALUES (1)') })
    assert.equal(await linhas(), 1)
  })
})
