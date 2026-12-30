import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02A — edição concorrente de PUT /api/jornadas/:id com PostgreSQL REAL. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
const TA = 'cons02-tA'
const TB = 'cons02-tB'
const J = 'cons02-j'
const CONFLITO = 'EDICAO_CONCORRENTE'

describe('jornadas: edição concorrente', { skip: !url && 'CONS02_PG_URL não definido' }, () => {
  let prisma: any
  let outro: any // ator externo, com conexões próprias
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const chamar = async (usuario: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api/jornadas${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: corpo ? JSON.stringify(corpo) : undefined })
    return { code: r.status, body: r.status === 204 ? null : await r.json() as any }
  }
  const ler = async (usuario = 'adminA') => (await chamar(usuario, 'GET', `/${J}`)).body
  const salvar = (usuario: string, corpo: unknown) => chamar(usuario, 'PUT', `/${J}`, corpo)
  // Mesmo formato que o editor envia: árvore inteira com os ids lidos.
  const rascunho = (j: any, extra: Record<string, unknown> = {}) => ({
    atualizado_em: j.atualizado_em,
    titulo: j.titulo,
    ativo: j.ativo,
    blocos: j.blocos.map((b: any) => ({
      id: b.id, titulo: b.titulo, obrigatorio: b.obrigatorio, ativo: b.ativo,
      etapas: b.etapas.map((e: any) => ({ id: e.id, titulo: e.titulo, tipo: e.tipo, url: e.url, ativo: e.ativo })),
    })),
    ...extra,
  })
  const comEtapa = (j: any, titulo: string, extra: Record<string, unknown> = {}) => {
    const r = rascunho(j, extra)
    r.blocos[0].etapas.push({ titulo, tipo: 'link', url: 'https://exemplo.invalid/nova' } as any)
    return r
  }
  const arvore = (j: any) => JSON.stringify([j.titulo, j.ativo, j.blocos.map((b: any) => [b.titulo, b.etapas.map((e: any) => e.titulo)])])

  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02_atraso ON jornadas')
    await sql('DROP TRIGGER IF EXISTS cons02_falha ON etapas_jornada')
    await prisma.eventoJornada.deleteMany({ where: { jornada: { tenant_id: { in: [TA, TB] } } } })
    await prisma.jornada.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    const { PrismaClient } = await import('@prisma/client')
    prisma = (await import('../lib/prisma')).default
    outro = new PrismaClient()
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: router } = await import('../routes/jornadas')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
    for (const t of [TA, TB]) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/jornadas', requireAdminAuth, requireAcessoOperacional, router)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })

  beforeEach(async () => {
    await limpar()
    await prisma.jornada.create({
      data: {
        id: J, tenant_id: TA, slug: J, titulo: 'Original', ativo: true,
        blocos: { create: [{ id: `${J}-b`, titulo: 'Pacote', etapas: { create: [{ id: `${J}-e`, titulo: 'Etapa', tipo: 'link', url: 'https://exemplo.invalid/a' }] } }] },
      },
    })
  })

  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await limpar()
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
    await prisma?.$disconnect(); await outro?.$disconnect()
  })

  test('simultâneos com o mesmo token: exatamente um 200 e um 409; a árvore é a do vencedor (20 rodadas)', async () => {
    await sql('CREATE OR REPLACE FUNCTION cons02_atraso() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(0.05); RETURN NEW; END $f$ LANGUAGE plpgsql')
    await sql('CREATE TRIGGER cons02_atraso BEFORE UPDATE ON jornadas FOR EACH ROW EXECUTE FUNCTION cons02_atraso()')
    for (let i = 0; i < 20; i++) {
      const lido = await ler()
      const r = await Promise.all([
        salvar('adminA', comEtapa(lido, `A${i}`, { titulo: `A${i}` })),
        salvar('adminA2', comEtapa(lido, `B${i}`, { titulo: `B${i}` })),
      ])
      assert.deepEqual(r.map(x => x.code).sort(), [200, 409])
      assert.equal(r.find(x => x.code === 409)!.body.codigo, CONFLITO)
      assert.equal(arvore(await ler()), arvore(r.find(x => x.code === 200)!.body))
    }
  })

  test('sem token, corrida durante a requisição também não sobrescreve', async () => {
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.$executeRawUnsafe(`UPDATE jornadas SET titulo = 'Externo', atualizado_em = atualizado_em + interval '1 second' WHERE id = '${J}'`)
      pendente = salvar('adminA', { titulo: 'Legado' })
      await espera(500) // a requisição lê a versão antiga e espera na reserva da linha
    })
    const r = await pendente
    assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
    assert.equal((await ler()).titulo, 'Externo')
  })

  test('cenário do levantamento: rascunho antigo não reativa, não apaga a etapa nova nem o vínculo do evento', async () => {
    const lido = await ler()
    const a = await salvar('adminA', comEtapa(lido, 'Nova de A', { titulo: 'Editado A', ativo: false }))
    assert.equal(a.code, 200)
    const nova = a.body.blocos[0].etapas.find((e: any) => e.titulo === 'Nova de A')
    const evento = await prisma.eventoJornada.create({ data: { jornada_id: J, bloco_id: `${J}-b`, etapa_id: nova.id, tipo_evento: 'etapa_concluida', usuario_id: 'u1' } })

    const b = await salvar('adminA2', rascunho(lido, { titulo: 'Editado B' }))
    assert.deepEqual([b.code, b.body.codigo], [409, CONFLITO])
    assert.equal(arvore(await ler()), arvore(a.body))
    assert.equal((await prisma.eventoJornada.findUnique({ where: { id: evento.id } })).etapa_id, nova.id)
  })

  test('mudança só em etapa troca o token; saves seguidos com o token da resposta passam e o carimbo só cresce', async () => {
    // Carimbo no futuro simula relógio atrasado / mesmo milissegundo: o próximo tem de ser anterior + 1 ms.
    await sql(`UPDATE jornadas SET atualizado_em = '2100-01-01 00:00:00.000' WHERE id = '${J}'`)
    let atual = await ler()
    for (let i = 0; i < 5; i++) {
      const corpo = rascunho(atual)
      corpo.blocos[0].etapas[0].titulo = `Etapa ${i}`
      const r = await salvar('adminA', { atualizado_em: corpo.atualizado_em, blocos: corpo.blocos })
      assert.equal(r.code, 200)
      assert.equal(Date.parse(r.body.atualizado_em), Date.parse(atual.atualizado_em) + 1)
      atual = r.body
    }
  })

  test('cliente legado sequencial continua salvando e avança o token', async () => {
    const lido = await ler()
    assert.equal((await salvar('adminA', { titulo: 'Legado 1' })).code, 200)
    assert.equal((await salvar('adminA', { titulo: 'Legado 2' })).code, 200)
    const antigo = await salvar('adminA2', rascunho(lido))
    assert.deepEqual([antigo.code, antigo.body.codigo], [409, CONFLITO])
    assert.equal((await ler()).titulo, 'Legado 2')
  })

  test('token divergente vem antes da validação de conteúdo; token inválido é 400', async () => {
    const lido = await ler()
    assert.equal((await salvar('adminA', { titulo: 'Novo' })).code, 200)
    assert.equal((await salvar('adminA2', rascunho(lido, { titulo: '' }))).code, 409)
    for (const atualizado_em of [null, 'ontem', '2026-12-27']) assert.equal((await salvar('adminA', { atualizado_em, titulo: 'x' })).code, 400)
    assert.equal((await ler()).titulo, 'Novo')
  })

  test('outro tenant recebe 404 (com token certo ou errado) e VIEWER 403', async () => {
    const lido = await ler()
    assert.equal((await salvar('adminB', rascunho(lido, { titulo: 'Invasor' }))).code, 404)
    assert.equal((await salvar('adminB', { atualizado_em: '2000-01-01T00:00:00.000Z', titulo: 'Invasor' })).code, 404)
    assert.equal((await salvar('viewerA', rascunho(lido, { titulo: 'Viewer' }))).code, 403)
    const depois = await ler()
    assert.deepEqual([depois.titulo, depois.atualizado_em], ['Original', lido.atualizado_em])
  })

  test('exclusão concorrente: 404 e nada é recriado', async () => {
    const lido = await ler()
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.jornada.delete({ where: { id: J } })
      pendente = salvar('adminA', comEtapa(lido, 'Órfã'))
      await espera(500)
    })
    assert.equal((await pendente).code, 404)
    assert.equal(await prisma.blocoJornada.count({ where: { jornada_id: J } }), 0)
  })

  test('falha ao gravar etapa desfaz tudo, inclusive o carimbo; o mesmo token volta a valer', async () => {
    const lido = await ler()
    await sql("CREATE OR REPLACE FUNCTION cons02_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02_falha BEFORE INSERT ON etapas_jornada FOR EACH ROW EXECUTE FUNCTION cons02_falha()')
    const corpo = comEtapa(lido, 'Falha', { titulo: 'Não grava' })
    assert.equal((await salvar('adminA', corpo)).code, 500)
    const depois = await ler()
    assert.deepEqual([arvore(depois), depois.atualizado_em], [arvore(lido), lido.atualizado_em])
    await sql('DROP TRIGGER cons02_falha ON etapas_jornada')
    assert.equal((await salvar('adminA', corpo)).code, 200)
  })
})

// P2028: jornada inativa, pacote existente com 1 etapa tour (9 passos) recebendo uma 2ª etapa tour opcional.
describe('jornadas: transação lenta ao adicionar etapa tour', { skip: !url && 'CONS02_PG_URL não definido' }, () => {
  const T = 'cons02-tP'
  let prisma: any
  let atualizar: any

  const limparP = async () => {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS cons02_lento ON etapas_jornada')
    await prisma.jornada.deleteMany({ where: { tenant_id: T } })
    await prisma.tourGuiado.deleteMany({ where: { tenant_id: T } })
    await prisma.tenant.deleteMany({ where: { id: T } })
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    atualizar = (await import('./jornadas')).atualizar
  })
  beforeEach(async () => {
    await limparP()
    await prisma.tenant.create({ data: { id: T, nome: T, slug: T, status: 'ACTIVE' } })
    for (const id of [`${T}-t1`, `${T}-t2`]) {
      await prisma.tourGuiado.create({ data: { id, tenant_id: T, slug: id, titulo: id, sistema: 'erp', passos: { create: Array.from({ length: 9 }, (_, i) => ({ ordem: i, titulo: `P${i}`, seletor: `p${i}` })) } } })
    }
    await prisma.jornada.create({ data: { id: `${T}-j`, tenant_id: T, slug: T, titulo: T, ativo: false, blocos: { create: [{ id: `${T}-b`, titulo: 'Pacote', etapas: { create: [{ id: `${T}-e`, titulo: 'Tour 1', tipo: 'tour', tour_id: `${T}-t1` }] } }] } } })
  })
  after(async () => { await limparP() })

  const salvarComAtraso = async (segundos: number) => {
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION cons02_lento() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(${segundos}); RETURN NEW; END $f$ LANGUAGE plpgsql`)
    await prisma.$executeRawUnsafe('CREATE TRIGGER cons02_lento BEFORE INSERT ON etapas_jornada FOR EACH ROW EXECUTE FUNCTION cons02_lento()')
    const res: any = { code: 200, status(c: number) { res.code = c; return res }, json(b: unknown) { res.body = b; return res } }
    const etapas = [{ id: `${T}-e`, titulo: 'Tour 1', tipo: 'tour', tour_id: `${T}-t1` }, { titulo: 'Tour 2', tipo: 'tour', tour_id: `${T}-t2`, obrigatoria: false }]
    await atualizar({ params: { id: `${T}-j` }, body: { blocos: [{ id: `${T}-b`, titulo: 'Pacote', etapas }] }, adminUser: { tenant_id: T, tenant: { id: T, status: 'ACTIVE' } } }, res)
    return res
  }
  const etapasGravadas = () => prisma.etapaJornada.findMany({ where: { bloco_id: `${T}-b` }, orderBy: { ordem: 'asc' } })

  // Com o padrão antigo (5s) este caso falha com P2028.
  test('6s de banco lento: grava a etapa nova e preserva o ID existente', async () => {
    assert.equal((await salvarComAtraso(6)).code, 200)
    const etapas = await etapasGravadas()
    assert.deepEqual([etapas.length, etapas[0].id, etapas[1].obrigatoria], [2, `${T}-e`, false])
  })
  test('além do prazo: 503 e nenhuma alteração parcial (nem o token)', async () => {
    const antes = await prisma.jornada.findUnique({ where: { id: `${T}-j` } })
    assert.equal((await salvarComAtraso(16)).code, 503)
    assert.equal((await etapasGravadas()).length, 1)
    assert.deepEqual((await prisma.jornada.findUnique({ where: { id: `${T}-j` } })).atualizado_em, antes.atualizado_em)
  })
})
