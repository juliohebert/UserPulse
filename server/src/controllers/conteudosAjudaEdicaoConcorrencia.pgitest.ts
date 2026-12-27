import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02D — edição concorrente do catálogo da Central com PostgreSQL REAL. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02d-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL ?? process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL/REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
const TA = 'cons02d-tA'
const TB = 'cons02d-tB'
const C = 'cons02d-c'
const SIS = 'cons02d-sis'
const CONFLITO = 'EDICAO_CONCORRENTE'

describe('conteúdos de ajuda: edição concorrente', { skip: !url && 'CONS02_PG_URL/REF009_PG_URL não definido' }, () => {
  let prisma: any
  let outro: any // ator externo, com conexões próprias
  let servidor: any
  let base = ''
  let publico: (query: object) => Promise<any>
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const flagAnterior = process.env.CENTRAL_AJUDA_ENABLED
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const chamar = async (usuario: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api/ajuda/conteudos${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: corpo ? JSON.stringify(corpo) : undefined })
    return { code: r.status, body: await r.json() as any }
  }
  const ler = async () => (await chamar('adminA', 'GET', `/${C}`)).body
  const salvar = (usuario: string, corpo: unknown) => chamar(usuario, 'PUT', `/${C}`, corpo)
  const acao = (usuario: string, nome: 'publicar' | 'arquivar', corpo: unknown = {}) => chamar(usuario, 'POST', `/${C}/${nome}`, corpo)
  const estado = (c: any) => JSON.stringify([c.titulo, c.status, c.publicado_em, c.atualizado_em])

  const criar = () => prisma.conteudoAjuda.create({ data: { id: C, tenant_id: TA, sistema_id: SIS, tipo: 'DOCUMENTACAO', titulo: 'Guia antigo', resumo: 'R', url: 'https://docs.exemplo.com/x' } })
  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02d_falha ON conteudos_ajuda')
    await prisma.conteudoAjuda.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
  }
  const limparContas = async () => {
    await prisma.sistema.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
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
    const { default: router } = await import('../routes/conteudosAjuda')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')
    const W = await import('./widget/ajuda')
    publico = async query => {
      const r = { code: 200, body: undefined as any, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this } }
      await W.buscarConteudosAjuda({ query } as any, r as any)
      return r
    }

    await limpar()
    await limparContas()
    for (const t of [TA, TB]) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE', public_key: `pk-${t}` } })
    await prisma.sistema.create({ data: { id: SIS, tenant_id: TA, nome: 'S', slug: 's', identificador: 'SIS-a', central_ajuda: true } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02d-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02d-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02d-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/ajuda/conteudos', requireAdminAuth, requireAcessoOperacional, router)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    process.env.CENTRAL_AJUDA_ENABLED = 'true'
    console.error = () => undefined
  })

  beforeEach(async () => {
    await limpar()
    await criar()
  })

  after(async () => {
    console.error = errOriginal
    if (flagAnterior === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = flagAnterior
    servidor?.close()
    await limpar()
    await limparContas()
    await prisma?.$disconnect(); await outro?.$disconnect()
  })

  test('versão antiga não sobrescreve, não publica nem arquiva o conteúdo novo', async () => {
    const antigo = await ler()
    const novo = await salvar('adminA', { atualizado_em: antigo.atualizado_em, titulo: 'Guia novo' })
    assert.equal(novo.code, 200)
    const atualizado_em = antigo.atualizado_em
    for (const r of [
      await salvar('adminA2', { atualizado_em, titulo: 'Guia antigo' }),
      await acao('adminA2', 'publicar', { atualizado_em }),
      await acao('adminA2', 'arquivar', { atualizado_em }),
    ]) assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
    assert.equal(estado(await ler()), estado(novo.body))
  })

  for (const nome of ['salvar', 'publicar', 'arquivar'] as const) {
    test(`${nome} simultâneos com o mesmo token: um 200 (com o próprio retorno) e um 409 (10 rodadas)`, async () => {
      for (let i = 0; i < 10; i++) {
        await prisma.conteudoAjuda.delete({ where: { id: C } })
        await criar()
        const { atualizado_em } = await ler()
        const chamada = (usuario: string) => nome === 'salvar'
          ? salvar(usuario, { atualizado_em, titulo: `${usuario} ${i}` })
          : acao(usuario, nome, { atualizado_em })
        const r = await Promise.all([chamada('adminA'), chamada('adminA2')])
        assert.deepEqual(r.map(x => x.code).sort(), [200, 409])
        assert.equal(r.find(x => x.code === 409)!.body.codigo, CONFLITO)
        const vencedor = r.findIndex(x => x.code === 200)
        if (nome === 'salvar') assert.equal(r[vencedor].body.titulo, `${['adminA', 'adminA2'][vencedor]} ${i}`)
        assert.equal(estado(await ler()), estado(r[vencedor].body))
      }
    })
  }

  test('sem token, corrida durante a requisição é rejeitada nas três ações', async () => {
    for (const chamada of [() => salvar('adminA', { titulo: 'Legado' }), () => acao('adminA', 'publicar'), () => acao('adminA', 'arquivar')]) {
      await prisma.conteudoAjuda.delete({ where: { id: C } })
      await criar()
      let pendente!: Promise<{ code: number; body: any }>
      await outro.$transaction(async (tx: any) => {
        await tx.$executeRawUnsafe(`UPDATE conteudos_ajuda SET titulo = 'Externo', atualizado_em = atualizado_em + interval '1 second' WHERE id = '${C}'`)
        pendente = chamada()
        await espera(500) // a requisição lê a versão antiga e espera no update condicional
      })
      const r = await pendente
      assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
      const depois = await ler()
      assert.deepEqual([depois.titulo, depois.status], ['Externo', 'RASCUNHO'])
    }
  })

  test('excluído durante a gravação: 404', async () => {
    let pendente!: Promise<{ code: number }>
    await outro.$transaction(async (tx: any) => {
      await tx.conteudoAjuda.delete({ where: { id: C } })
      pendente = salvar('adminA', { titulo: 'Órfão' })
      await espera(500)
    })
    assert.equal((await pendente).code, 404)
  })

  test('carimbo só cresce; cliente legado continua em sequência', async () => {
    // Carimbo no futuro simula relógio atrasado / mesmo milissegundo.
    await sql(`UPDATE conteudos_ajuda SET atualizado_em = '2100-01-01 00:00:00.000' WHERE id = '${C}'`)
    let atual = await ler()
    for (const passo of [
      (t: string) => salvar('adminA', { atualizado_em: t, titulo: 'A' }),
      (t: string) => acao('adminA', 'publicar', { atualizado_em: t }),
      (t: string) => acao('adminA', 'arquivar', { atualizado_em: t }),
    ]) {
      const r = await passo(atual.atualizado_em)
      assert.equal(r.code, 200)
      assert.equal(Date.parse(r.body.atualizado_em), Date.parse(atual.atualizado_em) + 1)
      atual = r.body
    }
    assert.equal((await acao('adminA', 'publicar')).code, 200)
    assert.equal((await salvar('adminA', { titulo: 'Legado' })).code, 200)
    assert.equal((await acao('adminA', 'arquivar')).code, 200)
  })

  test('409 de estado segue sem codigo; token inválido é 400', async () => {
    assert.equal((await acao('adminA', 'arquivar')).code, 200)
    const atual = await ler()
    for (const r of [await salvar('adminA', { atualizado_em: atual.atualizado_em, titulo: 'x' }), await acao('adminA', 'arquivar', { atualizado_em: atual.atualizado_em })]) {
      assert.deepEqual([r.code, r.body.codigo], [409, undefined])
    }
    for (const atualizado_em of [null, 'ontem', '2026-12-27']) {
      assert.equal((await salvar('adminA', { atualizado_em, titulo: 'x' })).code, 400)
      assert.equal((await acao('adminA', 'publicar', { atualizado_em })).code, 400)
    }
  })

  test('outro tenant 404 (com token certo ou errado) e VIEWER 403', async () => {
    const lido = await ler()
    for (const atualizado_em of [lido.atualizado_em, '2000-01-01T00:00:00.000Z']) {
      assert.equal((await salvar('adminB', { atualizado_em, titulo: 'Invasor' })).code, 404)
      assert.equal((await acao('adminB', 'publicar', { atualizado_em })).code, 404)
      assert.equal((await acao('adminB', 'arquivar', { atualizado_em })).code, 404)
    }
    assert.equal((await salvar('viewerA', { atualizado_em: lido.atualizado_em, titulo: 'Viewer' })).code, 403)
    assert.equal((await acao('viewerA', 'publicar', { atualizado_em: lido.atualizado_em })).code, 403)
    assert.equal(estado(await ler()), estado(lido))
  })

  test('falha na gravação desfaz tudo, inclusive o carimbo; o mesmo token volta a valer', async () => {
    const lido = await ler()
    await sql("CREATE OR REPLACE FUNCTION cons02d_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02d_falha AFTER UPDATE ON conteudos_ajuda FOR EACH ROW EXECUTE FUNCTION cons02d_falha()')
    assert.equal((await acao('adminA', 'publicar', { atualizado_em: lido.atualizado_em })).code, 500)
    assert.equal(estado(await ler()), estado(lido))
    await sql('DROP TRIGGER cons02d_falha ON conteudos_ajuda')
    assert.equal((await acao('adminA', 'publicar', { atualizado_em: lido.atualizado_em })).code, 200)
  })

  test('catálogo público não expõe o token', async () => {
    assert.equal((await acao('adminA', 'publicar')).code, 200)
    const r = await publico({ public_key: `pk-${TA}`, sistema: 'SIS-a', tipo: 'DOCUMENTACAO' })
    assert.equal(r.code, 200)
    assert.deepEqual(Object.keys(r.body.itens[0]).sort(), ['categoria', 'id', 'publicado_em', 'resumo', 'tipo', 'titulo', 'url'])
  })
})
