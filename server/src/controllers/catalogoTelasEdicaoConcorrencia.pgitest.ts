import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02F — concorrência do Catálogo de Telas com PostgreSQL REAL e rotas reais. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02f-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL ?? process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL/REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const TA = 'cons02f-tA'
const TB = 'cons02f-tB'
const CONFLITO = 'EDICAO_CONCORRENTE'
const RODADAS = 20

describe('catálogo de telas: concorrência e edição concorrente', { skip: !url && 'CONS02_PG_URL/REF009_PG_URL não definido' }, () => {
  let prisma: any
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const chamar = async (usuario: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: corpo ? JSON.stringify(corpo) : undefined })
    const texto = await r.text()
    return { code: r.status, body: (texto ? JSON.parse(texto) : undefined) as any }
  }
  const novoSistema = async (slug: string, usuario = 'adminA') => (await chamar(usuario, 'POST', '/sistemas', { nome: slug, slug, identificador: slug })).body
  const renomear = (s: any, identificador: string, usuario = 'adminA2') => chamar(usuario, 'PUT', `/sistemas/${s.id}`, {
    nome: s.nome, slug: s.slug, identificador, ativo: s.ativo, padrao: s.padrao, dominios: s.dominios,
  })
  const campos = (sistema_id: string, extra: object = {}) => ({ nome: 'T', sistema_id, categoria: 'c', modo_identificacao: 'url_contem', url_contem: '/a', ...extra })
  const criar = (sistemaId: string, extra: object = {}, usuario = 'adminA') => chamar(usuario, 'POST', '/catalogo-telas', campos(sistemaId, extra))
  const editar = (t: any, extra: object = {}, token: string | undefined = t.atualizado_em, usuario = 'adminA') =>
    chamar(usuario, 'PUT', `/catalogo-telas/${t.id}`, campos(t.sistema_id, { nome: t.nome, ativo: t.ativo, ...extra, atualizado_em: token }))
  const desativar = (t: any, token: string = t.atualizado_em, usuario = 'adminA') => chamar(usuario, 'DELETE', `/catalogo-telas/${t.id}?atualizado_em=${encodeURIComponent(token)}`)
  const listar = async (usuario = 'adminA') => (await chamar(usuario, 'GET', '/catalogo-telas')).body as any[]
  const ler = async (id: string) => (await listar()).find(t => t.id === id)

  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02f_falha ON telas_catalogo')
    const where = { tenant_id: { in: [TA, TB] } }
    await prisma.telaCatalogo.deleteMany({ where })
    await prisma.sistema.deleteMany({ where })
  }
  const limparContas = async () => {
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
  }
  // Sistema x (padrão) e y, com uma tela em x.
  const cenario = async () => {
    await limpar()
    const x = await novoSistema('x')
    const y = await novoSistema('y')
    const tela = (await criar(x.id)).body
    return { x, y, tela }
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    prisma = (await import('../lib/prisma')).default
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: sistemas } = await import('../routes/sistemas')
    const { default: telas } = await import('../routes/catalogoTelas')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await limparContas()
    for (const t of [TA, TB]) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE', public_key: `pk-${t}` } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02f-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02f-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02f-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/sistemas', requireAdminAuth, requireAcessoOperacional, sistemas)
    app.use('/api/catalogo-telas', requireAdminAuth, requireAcessoOperacional, telas)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })

  beforeEach(limpar)

  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await limpar()
    await limparContas()
    await prisma?.$disconnect()
  })

  test('PUT antigo não reativa tela nem devolve o sistema anterior', async () => {
    const { y, tela } = await cenario()
    assert.equal((await desativar(tela)).code, 204)
    const reativar = await editar(tela, { ativo: true })
    assert.deepEqual([reativar.code, reativar.body.codigo], [409, CONFLITO])
    assert.equal((await ler(tela.id)).ativo, false)

    const movida = await editar(await ler(tela.id), { sistema_id: y.id })
    assert.equal(movida.code, 200)
    const antigo = await editar(tela)
    assert.deepEqual([antigo.code, antigo.body.codigo], [409, CONFLITO])
    assert.equal((await desativar(tela)).body.codigo, CONFLITO, 'mesmo já inativa')
    const atual = await ler(tela.id)
    assert.deepEqual([atual.sistema_id, atual.sistema, atual.atualizado_em], [y.id, 'y', movida.body.atualizado_em])
  })

  test(`POST x rename simultâneos: a tela fica com o identificador novo (${RODADAS} rodadas, ordens alternadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const { x } = await cenario()
      const acoes = [() => criar(x.id, { nome: 'Nova' }), () => renomear(x, 'x2')]
      const r = await Promise.all((i % 2 ? [...acoes].reverse() : acoes).map(a => a()))
      assert.deepEqual(r.map(a => a.code).sort(), [200, 201], `rodada ${i}`)
      assert.deepEqual([...new Set((await listar()).map(t => t.sistema))], ['x2'], `rodada ${i}`)
    }
  })

  test(`PUT x rename simultâneos: identificador novo; token antigo depois do rename é 409 (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const { x, tela } = await cenario()
      const acoes = [() => editar(tela, { nome: 'Editada' }), () => renomear(x, 'x2')]
      const r = await Promise.all((i % 2 ? [...acoes].reverse() : acoes).map(a => a()))
      const [put, rename] = i % 2 ? [r[1], r[0]] : r
      assert.equal(rename.code, 200, `rodada ${i}`)
      assert.ok(put.code === 200 || put.body.codigo === CONFLITO, `rodada ${i}`)
      const atual = await ler(tela.id)
      assert.deepEqual([atual.sistema, atual.nome], ['x2', put.code === 200 ? 'Editada' : 'T'], `rodada ${i}`)
    }
  })

  test('ordem determinística: rename antes invalida o token; mover para sistema renomeado grava o texto novo', async () => {
    const { x, y, tela } = await cenario()
    assert.equal((await renomear(y, 'y2')).code, 200)
    assert.equal((await ler(tela.id)).atualizado_em, tela.atualizado_em, 'tela de outro sistema não é afetada')
    const movida = await editar(tela, { sistema_id: y.id })
    assert.deepEqual([movida.code, movida.body.sistema], [200, 'y2'])

    const outra = (await criar(x.id)).body
    assert.equal((await renomear(x, 'x2')).code, 200)
    assert.equal((await editar(outra)).body.codigo, CONFLITO)
    assert.equal((await ler(movida.body.id)).atualizado_em, movida.body.atualizado_em)
  })

  for (const [nome, rival] of [
    ['PUT x PUT', (t: any) => editar(t, { nome: 'B' }, t.atualizado_em, 'adminA2')],
    ['PUT x DELETE', (t: any) => desativar(t, t.atualizado_em, 'adminA2')],
  ] as const) {
    test(`${nome} com o mesmo token: uma vence, outra 409 (${RODADAS} rodadas)`, async () => {
      for (let i = 0; i < RODADAS; i++) {
        const { tela } = await cenario()
        const r = await Promise.all([editar(tela, { nome: 'A' }), rival(tela)])
        assert.equal(r.filter(a => a.code === 409 && a.body.codigo === CONFLITO).length, 1, `rodada ${i}`)
        assert.equal(r.filter(a => a.code === 200 || a.code === 204).length, 1, `rodada ${i}`)
      }
    })
  }

  test('carimbo estritamente crescente com data futura, inclusive no rename', async () => {
    const { x, tela } = await cenario()
    const futuro = () => sql(`UPDATE telas_catalogo SET atualizado_em = '2100-01-01 00:00:00.000' WHERE tenant_id = '${TA}'`)
    const PROXIMO = '2100-01-01T00:00:00.001Z'
    await futuro()
    assert.equal((await editar(await ler(tela.id))).body.atualizado_em, PROXIMO)
    await futuro()
    assert.equal((await desativar(await ler(tela.id))).code, 204)
    assert.equal((await ler(tela.id)).atualizado_em, PROXIMO)
    assert.equal((await desativar(await ler(tela.id))).code, 204)
    assert.equal((await ler(tela.id)).atualizado_em, PROXIMO, 'já inativa não grava')
    await futuro()
    assert.equal((await renomear(x, 'x2')).code, 200)
    assert.equal((await ler(tela.id)).atualizado_em, PROXIMO)
  })

  test('falha no UPDATE das telas desfaz o rename', async () => {
    const { x, tela } = await cenario()
    await sql("CREATE OR REPLACE FUNCTION cons02f_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02f_falha AFTER UPDATE ON telas_catalogo FOR EACH ROW EXECUTE FUNCTION cons02f_falha()')
    assert.equal((await renomear(x, 'x2')).code, 500)
    assert.equal((await editar(tela)).code, 500)
    const sistemas = (await chamar('adminA', 'GET', '/sistemas')).body as any[]
    assert.equal(sistemas.find(s => s.id === x.id).identificador, 'x')
    assert.deepEqual([(await ler(tela.id)).sistema, (await ler(tela.id)).atualizado_em], ['x', tela.atualizado_em])
  })

  test('sem token segue aceito; token errado, outro tenant e VIEWER não gravam', async () => {
    const { tela } = await cenario()
    for (const token of [tela.atualizado_em, '2000-01-01T00:00:00.000Z']) {
      assert.equal((await editar(tela, {}, token, 'adminB')).code, 404)
      assert.equal((await desativar(tela, token, 'adminB')).code, 404)
    }
    assert.equal((await editar(tela, {}, tela.atualizado_em, 'viewerA')).code, 403)
    assert.equal((await desativar(tela, tela.atualizado_em, 'viewerA')).code, 403)
    for (const token of ['', 'ontem', '2026-12-27']) {
      assert.equal((await editar(tela, {}, token)).code, 400)
      assert.equal((await desativar(tela, token)).code, 400)
    }
    assert.equal((await editar(tela, {}, '2000-01-01T00:00:00.000Z')).code, 409)
    assert.equal((await ler(tela.id)).atualizado_em, tela.atualizado_em)

    assert.equal((await chamar('adminA', 'PUT', `/catalogo-telas/${tela.id}`, campos(tela.sistema_id, { nome: 'Legado' }))).code, 200)
    assert.equal((await chamar('adminA', 'DELETE', `/catalogo-telas/${tela.id}`)).code, 204)
  })
})
