import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02B — edição concorrente de PUT /api/tours/:id com PostgreSQL REAL. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02b-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
const TA = 'cons02b-tA'
const TB = 'cons02b-tB'
const T = 'cons02b-t'
const J = 'cons02b-j'
const CONFLITO = 'EDICAO_CONCORRENTE'

describe('tours: edição concorrente', { skip: !url && 'CONS02_PG_URL não definido' }, () => {
  let prisma: any
  let outro: any // ator externo, com conexões próprias
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const chamar = async (usuario: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api/tours${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: corpo ? JSON.stringify(corpo) : undefined })
    return { code: r.status, body: r.status === 204 ? null : await r.json() as any }
  }
  const ler = async () => (await chamar('adminA', 'GET', `/${T}`)).body
  const salvar = (usuario: string, corpo: unknown) => chamar(usuario, 'PUT', `/${T}`, corpo)
  const excluir = () => chamar('adminA', 'DELETE', `/${T}?confirmar=true`)
  // Como o editor: formulário com `ativo` e a lista inteira de passos.
  const rascunho = (t: any, titulos: string[], extra: Record<string, unknown> = {}) => ({
    atualizado_em: t.atualizado_em,
    titulo: t.titulo,
    ativo: t.ativo,
    passos: titulos.map(titulo => ({ titulo, seletor_tipo: 'data_cy', seletor: 'alvo' })),
    ...extra,
  })
  const passos = (t: any) => t.passos.map((p: any) => p.titulo)
  const estado = (t: any) => JSON.stringify([t.titulo, t.ativo, passos(t), t.atualizado_em])

  const atrasar = async (evento: string, tabela: string) => {
    await sql('CREATE OR REPLACE FUNCTION cons02b_atraso() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(0.05); RETURN NEW; END $f$ LANGUAGE plpgsql')
    await sql(`CREATE TRIGGER cons02b_atraso BEFORE ${evento} ON ${tabela} FOR EACH ROW EXECUTE FUNCTION cons02b_atraso()`)
  }
  const criarTour = (comPassos = true) => prisma.tourGuiado.create({
    data: {
      id: T, tenant_id: TA, slug: T, titulo: 'Original', sistema: 'portal', tela: 'inicio', ativo: true,
      permite_autonomo: true, gatilhos: [{ tipo: 'manual' }],
      ...(comPassos && { passos: { create: [{ id: `${T}-p`, titulo: 'Passo', seletor: 'alvo' }] } }),
    },
  })

  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02b_atraso ON tour_passos')
    await sql('DROP TRIGGER IF EXISTS cons02b_falha ON tour_passos')
    await prisma.eventoTour.deleteMany({ where: { tour: { tenant_id: { in: [TA, TB] } } } })
    await prisma.jornada.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tourGuiado.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
  }
  const limparContas = async () => {
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    const { PrismaClient } = await import('@prisma/client')
    prisma = (await import('../lib/prisma')).default
    outro = new PrismaClient()
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: router } = await import('../routes/tours')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await limparContas()
    for (const t of [TA, TB]) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE' } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02b-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02b-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02b-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/tours', requireAdminAuth, requireAcessoOperacional, router)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })

  beforeEach(async () => {
    await limpar()
    await criarTour()
  })

  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await limpar()
    await limparContas()
    await prisma?.$disconnect(); await outro?.$disconnect()
  })

  for (const comPassos of [true, false]) {
    test(`simultâneos com o mesmo token, ${comPassos ? 'com' : 'sem'} passo prévio: um 200 e um 409, sem duplicar (20 rodadas)`, async () => {
      await atrasar('INSERT', 'tour_passos')
      for (let i = 0; i < 20; i++) {
        await prisma.tourGuiado.delete({ where: { id: T } })
        await criarTour(comPassos)
        const lido = await ler()
        const r = await Promise.all([
          salvar('adminA', rascunho(lido, [`A${i}`], { ativo: false })),
          salvar('adminA2', rascunho(lido, [`B${i}`], { ativo: false })),
        ])
        assert.deepEqual(r.map(x => x.code).sort(), [200, 409])
        assert.equal(r.find(x => x.code === 409)!.body.codigo, CONFLITO)
        assert.equal(estado(await ler()), estado(r.find(x => x.code === 200)!.body))
      }
    })
  }

  test('sem token, corrida durante a requisição não sobrescreve nem duplica', async () => {
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.$executeRawUnsafe(`UPDATE tours_guiados SET titulo = 'Externo', atualizado_em = atualizado_em + interval '1 second' WHERE id = '${T}'`)
      pendente = salvar('adminA', { titulo: 'Legado', passos: [{ titulo: 'Legado', seletor: 'alvo' }] })
      await espera(500) // a requisição lê a versão antiga e espera na reserva da linha
    })
    const r = await pendente
    assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
    const depois = await ler()
    assert.deepEqual([depois.titulo, passos(depois)], ['Externo', ['Passo']])
  })

  test('rascunho antigo não reativa o tour nem troca título e passos', async () => {
    const lido = await ler()
    const toggle = await salvar('adminA', { ativo: false, atualizado_em: lido.atualizado_em })
    assert.equal(toggle.code, 200)
    const antigo = await salvar('adminA2', rascunho(lido, ['Antigo'], { titulo: 'Tour antigo B' }))
    assert.deepEqual([antigo.code, antigo.body.codigo], [409, CONFLITO])
    assert.equal(estado(await ler()), estado(toggle.body))
  })

  test('toggle com a versão antiga da lista não publica conteúdo não revisto', async () => {
    assert.equal((await salvar('adminA', { ativo: false })).code, 200)
    const lista = (await chamar('adminA2', 'GET', '')).body
    const linha = lista.find((t: any) => t.id === T)
    assert.equal(linha.atualizado_em, (await ler()).atualizado_em)
    assert.equal((await salvar('adminA', { titulo: 'Conteúdo novo' })).code, 200)
    const toggle = await salvar('adminA2', { ativo: true, atualizado_em: linha.atualizado_em })
    assert.deepEqual([toggle.code, toggle.body.codigo], [409, CONFLITO])
    assert.equal((await ler()).ativo, false)
  })

  test('saves seguidos com o token da resposta passam e o carimbo só cresce; cliente legado continua salvando', async () => {
    // Carimbo no futuro simula relógio atrasado / mesmo milissegundo: o próximo tem de ser anterior + 1 ms.
    await sql(`UPDATE tours_guiados SET atualizado_em = '2100-01-01 00:00:00.000' WHERE id = '${T}'`)
    let atual = await ler()
    for (let i = 0; i < 5; i++) {
      const r = await salvar('adminA', { atualizado_em: atual.atualizado_em, passos: [{ titulo: `Passo ${i}`, seletor: 'alvo' }] })
      assert.equal(r.code, 200)
      assert.equal(Date.parse(r.body.atualizado_em), Date.parse(atual.atualizado_em) + 1)
      atual = r.body
    }
    assert.equal((await salvar('adminA', { titulo: 'Legado 1' })).code, 200)
    assert.equal((await salvar('adminA', { titulo: 'Legado 2' })).code, 200)
  })

  test('conflito vem antes do impacto em Jornada; impacto continua distinto; token inválido é 400', async () => {
    await prisma.jornada.create({
      data: { id: J, tenant_id: TA, slug: J, titulo: 'Jornada', blocos: { create: [{ titulo: 'Pacote', etapas: { create: [{ titulo: 'Etapa', tipo: 'tour', tour_id: T }] } }] } },
    })
    const lido = await ler()
    const novo = await salvar('adminA', { titulo: 'Novo' })
    assert.equal(novo.code, 200)
    const antigo = await salvar('adminA2', { atualizado_em: lido.atualizado_em, permite_jornada: false })
    assert.deepEqual([antigo.code, antigo.body.codigo], [409, CONFLITO])
    const impacto = await salvar('adminA2', { atualizado_em: novo.body.atualizado_em, permite_jornada: false })
    assert.deepEqual([impacto.code, impacto.body.codigo, impacto.body.dependencias], [409, undefined, 1])
    assert.equal((await salvar('adminA2', { atualizado_em: novo.body.atualizado_em, permite_jornada: false, confirmar_impacto: true })).code, 200)
    for (const atualizado_em of [null, 'ontem', '2026-12-27']) assert.equal((await salvar('adminA', { atualizado_em, titulo: 'x' })).code, 400)
  })

  test('outro tenant recebe 404 (com token certo ou errado) e VIEWER 403', async () => {
    const lido = await ler()
    assert.equal((await salvar('adminB', rascunho(lido, ['Invasor']))).code, 404)
    assert.equal((await salvar('adminB', { atualizado_em: '2000-01-01T00:00:00.000Z', titulo: 'Invasor' })).code, 404)
    assert.equal((await chamar('adminB', 'DELETE', `/${T}?confirmar=true`)).code, 404)
    assert.equal((await salvar('viewerA', rascunho(lido, ['Viewer']))).code, 403)
    assert.equal(estado(await ler()), estado(lido))
  })

  test('excluído durante o save: 404 e nenhum passo é recriado', async () => {
    const lido = await ler()
    let pendente!: Promise<{ code: number; body: any }>
    await outro.$transaction(async (tx: any) => {
      await tx.tourGuiado.delete({ where: { id: T } })
      pendente = salvar('adminA', rascunho(lido, ['Órfão']))
      await espera(500)
    })
    assert.equal((await pendente).code, 404)
    assert.equal(await prisma.tourPasso.count({ where: { tour_id: T } }), 0)
  })

  test('salvar × excluir simultâneos: sem deadlock nem 500 (20 rodadas)', async () => {
    await atrasar('INSERT', 'tour_passos')
    for (let i = 0; i < 20; i++) {
      await prisma.tourGuiado.deleteMany({ where: { id: T } })
      await criarTour()
      const lido = await ler()
      const salvando = salvar('adminA', rascunho(lido, [`S${i}`, `T${i}`]))
      await espera(i * 5) // varia o entrelaçamento
      const [s, d] = await Promise.all([salvando, excluir()])
      assert.ok([200, 404].includes(s.code), `save ${s.code}`)
      assert.equal(d.code, 204)
      assert.equal(await prisma.tourPasso.count({ where: { tour_id: T } }), 0)
    }
  })

  test('exclusões simultâneas: um 204 e um 404', async () => {
    let pendentes!: Promise<{ code: number }[]>
    await outro.$transaction(async (tx: any) => {
      await tx.$executeRawUnsafe(`SELECT id FROM tours_guiados WHERE id = '${T}' FOR UPDATE`)
      pendentes = Promise.all([excluir(), excluir()])
      await espera(500) // as duas passam pela leitura e esperam no delete
    })
    assert.deepEqual((await pendentes).map(r => r.code).sort(), [204, 404])
  })

  test('tour com evento não é removido: 409 e passos preservados', async () => {
    await prisma.eventoTour.create({ data: { tour_id: T, tipo_evento: 'inicio' } })
    assert.equal((await excluir()).code, 409)
    assert.deepEqual(passos(await ler()), ['Passo'])
  })

  test('falha ao inserir passo desfaz tudo, inclusive o carimbo; o mesmo token volta a valer', async () => {
    const lido = await ler()
    await sql("CREATE OR REPLACE FUNCTION cons02b_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02b_falha BEFORE INSERT ON tour_passos FOR EACH ROW EXECUTE FUNCTION cons02b_falha()')
    const corpo = rascunho(lido, ['Falha'], { titulo: 'Não grava' })
    assert.equal((await salvar('adminA', corpo)).code, 500)
    assert.equal(estado(await ler()), estado(lido))
    await sql('DROP TRIGGER cons02b_falha ON tour_passos')
    assert.equal((await salvar('adminA', corpo)).code, 200)
  })
})
