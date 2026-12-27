import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02E — concorrência de Sistema com PostgreSQL REAL e rotas reais. NÃO entra no `npm test`.
// Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02e-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL ?? process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL/REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const TA = 'cons02e-tA'
const TB = 'cons02e-tB'
const CONFLITO = 'EDICAO_CONCORRENTE'
const RODADAS = 20

describe('sistemas: concorrência e edição concorrente', { skip: !url && 'CONS02_PG_URL/REF009_PG_URL não definido' }, () => {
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
  const dados = (s: any, extra: object = {}) => ({ nome: s.nome, slug: s.slug, identificador: s.identificador, descricao: s.descricao, url_base: s.url_base, ativo: s.ativo, padrao: s.padrao, dominios: s.dominios, ...extra })
  const novo = (slug: string, extra: object = {}, usuario = 'adminA') => chamar(usuario, 'POST', '/sistemas', { nome: slug, slug, identificador: slug, ...extra })
  const editar = (s: any, extra: object = {}, token: string | undefined = s.atualizado_em, usuario = 'adminA') => chamar(usuario, 'PUT', `/sistemas/${s.id}`, dados(s, { ...extra, atualizado_em: token }))
  const desativar = (s: any, token: string = s.atualizado_em, usuario = 'adminA') => chamar(usuario, 'DELETE', `/sistemas/${s.id}?atualizado_em=${encodeURIComponent(token)}`)
  const central = (s: any, valor: boolean, token: string | undefined = s.atualizado_em, usuario = 'adminA') => chamar(usuario, 'PUT', `/ajuda/sistemas/${s.id}/central-ajuda`, { central_ajuda: valor, atualizado_em: token })
  const listar = async (usuario = 'adminA') => (await chamar(usuario, 'GET', '/sistemas')).body as any[]
  const ler = async (id: string) => (await listar()).find(s => s.id === id)
  const padroes = async (usuario = 'adminA') => (await listar(usuario)).filter(s => s.padrao).map(s => s.slug)

  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02e_falha ON telas_catalogo')
    const where = { tenant_id: { in: [TA, TB] } }
    await prisma.telaCatalogo.deleteMany({ where })
    await prisma.sistema.deleteMany({ where })
  }
  const limparContas = async () => {
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
  }
  // P é o padrão; X e Y são comuns.
  const trio = async () => {
    await limpar()
    const r = []
    for (const slug of ['p', 'x', 'y']) r.push((await novo(slug)).body)
    return r
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    prisma = (await import('../lib/prisma')).default
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: sistemas } = await import('../routes/sistemas')
    const { default: ajuda } = await import('../routes/centralAjudaConfig')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await limparContas()
    for (const t of [TA, TB]) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'ACTIVE', public_key: `pk-${t}` } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02e-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02e-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02e-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/sistemas', requireAdminAuth, requireAcessoOperacional, sistemas)
    app.use('/api/ajuda', requireAdminAuth, requireAcessoOperacional, ajuda)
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

  test('versão antiga não reativa sistema desativado nem liga a Central depois de edição alheia', async () => {
    const [, x, y] = await trio()
    assert.equal((await desativar(x)).code, 204)
    const reativar = await editar(x, { ativo: true })
    assert.deepEqual([reativar.code, reativar.body.codigo], [409, CONFLITO])
    assert.equal((await ler(x.id)).ativo, false)

    assert.equal((await editar(y, { nome: 'Y editado' }, y.atualizado_em, 'adminA2')).code, 200)
    const ligar = await central(y, true)
    assert.deepEqual([ligar.code, ligar.body.codigo], [409, CONFLITO])
    assert.equal((await ler(y.id)).central_ajuda, false)
  })

  test(`duas primeiras criações simultâneas: um só padrão (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      await limpar()
      const r = await Promise.all([novo('a'), novo('b', {}, 'adminA2')])
      assert.deepEqual(r.map(x => x.code), [201, 201])
      assert.equal((await padroes()).length, 1, `rodada ${i}`)
    }
  })

  test(`criação e promoção simultâneas: um só padrão (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const [, x] = await trio()
      const r = await Promise.all([editar(x, { padrao: true }), novo('z', { padrao: true }, 'adminA2')])
      assert.deepEqual(r.map(a => a.code), [200, 201])
      assert.equal((await padroes()).length, 1, `rodada ${i}`)
    }
  })

  test(`duas promoções simultâneas: um só padrão (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const [, x, y] = await trio()
      const r = await Promise.all([editar(x, { padrao: true }), editar(y, { padrao: true }, y.atualizado_em, 'adminA2')])
      assert.deepEqual(r.map(a => a.code), [200, 200])
      assert.equal((await padroes()).length, 1, `rodada ${i}`)
    }
  })

  test(`promoção x desativação com o mesmo token: uma vence, outra 409 (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const [, x] = await trio()
      const r = await Promise.all([editar(x, { padrao: true }), desativar(x, x.atualizado_em, 'adminA2')])
      assert.equal(r.filter(a => a.code === 409 && a.body.codigo === CONFLITO).length, 1, `rodada ${i}`)
      assert.equal(r.filter(a => a.code === 200 || a.code === 204).length, 1, `rodada ${i}`)
      assert.equal((await padroes()).length, 1)
    }
  })

  test(`opt-in x edição com o mesmo token: um 200 e um 409 (${RODADAS} rodadas)`, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const [, x] = await trio()
      const [optin, edicao] = await Promise.all([central(x, true), editar(x, { nome: 'Editado' }, x.atualizado_em, 'adminA2')])
      assert.deepEqual([optin.code, edicao.code].sort(), [200, 409], `rodada ${i}`)
      const depois = await ler(x.id)
      assert.deepEqual([depois.central_ajuda, depois.nome], optin.code === 200 ? [true, 'x'] : [false, 'Editado'])
    }
  })

  test('só as linhas alteradas mudam de versão; o retorno do opt-in traz a versão nova', async () => {
    const [p, x, y] = await trio()
    assert.equal((await editar(x, { padrao: true })).code, 200)
    assert.ok((await ler(p.id)).atualizado_em > p.atualizado_em, 'rebaixado avança')
    assert.equal((await ler(y.id)).atualizado_em, y.atualizado_em, 'não afetado preservado')
    assert.equal((await editar(y, { nome: 'Sem falso conflito' })).code, 200)

    const atual = await ler(x.id)
    const mesmo = await central(atual, false)
    assert.deepEqual([mesmo.code, mesmo.body.atualizado_em], [200, atual.atualizado_em])
    const ligado = await central(atual, true)
    assert.equal(ligado.code, 200)
    assert.ok(ligado.body.atualizado_em > atual.atualizado_em)
    assert.equal((await editar(atual)).body.codigo, CONFLITO)
    assert.equal((await central({ ...atual, atualizado_em: ligado.body.atualizado_em }, false)).code, 200)
  })

  test('carimbo estritamente crescente, inclusive no rebaixado e no fallback eleito', async () => {
    const [p, x, y] = await trio()
    await sql(`UPDATE sistemas SET atualizado_em = '2100-01-01 00:00:00.000' WHERE tenant_id = '${TA}'`)
    const FUTURO = '2100-01-01T00:00:00.001Z'
    const promovido = await editar(await ler(x.id), { padrao: true })
    assert.deepEqual([promovido.body.atualizado_em, (await ler(p.id)).atualizado_em], [FUTURO, FUTURO])

    // Estado sem padrão (dado legado): desativar elege o primeiro ativo por nome.
    await sql(`UPDATE sistemas SET padrao = false, atualizado_em = '2100-01-01 00:00:00.000' WHERE tenant_id = '${TA}'`)
    assert.equal((await chamar('adminA', 'DELETE', `/sistemas/${y.id}`)).code, 204)
    const eleito = await ler(p.id)
    assert.deepEqual([eleito.padrao, eleito.atualizado_em, (await ler(y.id)).atualizado_em], [true, FUTURO, FUTURO])
  })

  test('filhas: intactas sem troca de identificador, propagadas com troca; falha desfaz tudo', async () => {
    const [p, x] = await trio()
    const tela = await prisma.telaCatalogo.create({ data: { tenant_id: TA, sistema_id: x.id, nome: 'T', sistema: 'x', categoria: 'c' } })
    const lerTela = () => prisma.telaCatalogo.findUnique({ where: { id: tela.id } })
    const r = await editar(x, { nome: 'Só nome' })
    assert.equal(r.code, 200)
    assert.equal((await lerTela()).atualizado_em.getTime(), tela.atualizado_em.getTime())

    await sql("CREATE OR REPLACE FUNCTION cons02e_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02e_falha AFTER UPDATE ON telas_catalogo FOR EACH ROW EXECUTE FUNCTION cons02e_falha()')
    assert.equal((await editar(r.body, { identificador: 'x2', padrao: true })).code, 500)
    const intacto = await ler(x.id)
    assert.deepEqual([intacto.identificador, intacto.padrao, intacto.atualizado_em], ['x', false, r.body.atualizado_em])
    assert.equal((await ler(p.id)).atualizado_em, p.atualizado_em)

    await sql('DROP TRIGGER cons02e_falha ON telas_catalogo')
    assert.equal((await editar(intacto, { identificador: 'x2' })).code, 200)
    assert.equal((await lerTela()).sistema, 'x2')
  })

  test('unicidade segue 409 sem codigo; cliente sem token continua funcionando', async () => {
    const [p, x, y] = await trio()
    const dup = await editar(x, { slug: 'y', padrao: true })
    assert.deepEqual([dup.code, dup.body.codigo], [409, undefined])
    assert.match(dup.body.erro, /slug/)
    assert.equal((await ler(p.id)).atualizado_em, p.atualizado_em, 'rollback não rebaixa')
    const criada = await novo('y', { padrao: true })
    assert.deepEqual([criada.code, criada.body.codigo], [409, undefined])
    assert.deepEqual(await padroes(), ['p'])

    for (const passo of [() => editar(x, { nome: 'Legado' }, null as any), () => central(x, true, null as any)]) assert.equal((await passo()).code, 400, 'null não é omissão')
    assert.equal((await chamar('adminA', 'PUT', `/sistemas/${x.id}`, dados(x, { nome: 'Legado' }))).code, 200)
    assert.equal((await chamar('adminA', 'PUT', `/ajuda/sistemas/${x.id}/central-ajuda`, { central_ajuda: true })).code, 200)
    assert.equal((await chamar('adminA', 'DELETE', `/sistemas/${y.id}`)).code, 204)
  })

  test(`configuração do botão x opt-in com o mesmo token: um 200 e um 409; isolamento e RBAC (${RODADAS} rodadas)`, async () => {
    const cfg = { central_botao_posicao: 'esquerda', central_botao_inferior: 120, central_botao_lateral: 40, central_abas_com_conteudo: true }
    const configurar = (s: any, usuario = 'adminA') => chamar(usuario, 'PUT', `/ajuda/sistemas/${s.id}/central-config`, { ...cfg, atualizado_em: s.atualizado_em })
    for (let i = 0; i < RODADAS; i++) {
      const [, x] = await trio()
      const [config, optin] = await Promise.all([configurar(x), central(x, true, x.atualizado_em, 'adminA2')])
      assert.deepEqual([config.code, optin.code].sort(), [200, 409], `rodada ${i}`)
      const depois = await ler(x.id)
      assert.deepEqual([depois.central_botao_posicao, depois.central_ajuda], config.code === 200 ? ['esquerda', false] : [null, true])
    }
    const [, x] = await trio()
    assert.equal((await configurar(x, 'adminB')).code, 404)
    assert.equal((await configurar(x, 'viewerA')).code, 403)
    assert.deepEqual(await ler(x.id), x)
  })

  test('outro tenant 404 (token certo ou errado), VIEWER 403, token inválido 400', async () => {
    const [, x] = await trio()
    const doB = (await novo('b', {}, 'adminB')).body
    for (const token of [x.atualizado_em, '2000-01-01T00:00:00.000Z']) {
      assert.equal((await editar(x, {}, token, 'adminB')).code, 404)
      assert.equal((await desativar(x, token, 'adminB')).code, 404)
      assert.equal((await central(x, true, token, 'adminB')).code, 404)
    }
    assert.equal((await editar(x, {}, x.atualizado_em, 'viewerA')).code, 403)
    assert.equal((await desativar(x, x.atualizado_em, 'viewerA')).code, 403)
    assert.equal((await central(x, true, x.atualizado_em, 'viewerA')).code, 403)
    for (const token of ['', 'ontem', '2026-12-27']) {
      assert.equal((await editar(x, {}, token)).code, 400)
      assert.equal((await desativar(x, token)).code, 400)
      assert.equal((await central(x, true, token)).code, 400)
    }
    assert.deepEqual(await ler(x.id), x)
    assert.equal((await editar(x, { padrao: true })).code, 200)
    assert.equal((await listar('adminB'))[0].atualizado_em, doB.atualizado_em, 'padrão do outro tenant intacto')
  })
})
