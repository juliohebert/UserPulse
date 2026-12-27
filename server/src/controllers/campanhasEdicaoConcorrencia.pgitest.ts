import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

// CONS-02C — edição concorrente de campanhas (PUT, DELETE, encerrar, reordenar) com PostgreSQL REAL. NÃO entra no
// `npm test`. Exige banco local descartável e já migrado; cria e apaga só os próprios registros (prefixo cons02c-):
//   CONS02_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test <este arquivo>

const url = process.env.CONS02_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('CONS02_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString('hex')
}
const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
const TA = 'cons02c-tA'
const TB = 'cons02c-tB'
const PLANO = 'cons02c-plano'
const C1 = 'cons02c-c1'
const C2 = 'cons02c-c2'
const C3 = 'cons02c-c3'
const CHAVE = 'cons02c-chave-publica'
const CONFLITO = 'EDICAO_CONCORRENTE'
const VELHO = '2000-01-01T00:00:00.000Z'
const FUTURO = '2100-01-01T00:00:00.000Z'

describe('campanhas: edição concorrente', { skip: !url && 'CONS02_PG_URL não definido' }, () => {
  let prisma: any
  let outro: any // ator externo, com conexões próprias
  let servidor: any
  let base = ''
  const cookies: Record<string, string> = {}
  const errOriginal = console.error
  const sql = (s: string) => prisma.$executeRawUnsafe(s)

  const chamar = async (usuario: string, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api/campanhas${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[usuario] }, body: corpo ? JSON.stringify(corpo) : undefined })
    return { code: r.status, body: await r.json() as any }
  }
  const widget = async (caminho: string, corpo: Record<string, unknown>) => {
    const r = await fetch(`${base}/api/widget${caminho}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ public_key: CHAVE, ...corpo }) })
    return r.status
  }
  const ler = async (id = C1) => (await chamar('adminA', 'GET', `/${id}`)).body
  const salvar = (usuario: string, corpo: unknown, id = C1) => chamar(usuario, 'PUT', `/${id}`, corpo)
  const inativar = (token?: string, usuario = 'adminA') => chamar(usuario, 'DELETE', `/${C1}${token === undefined ? '' : `?atualizado_em=${encodeURIComponent(token)}`}`)
  const encerrar = (corpo: unknown = {}, usuario = 'adminA') => chamar(usuario, 'POST', `/${C1}/encerrar`, corpo)
  const reordenar = (ids: string[], versoes?: unknown, usuario = 'adminA') => chamar(usuario, 'POST', '/reordenar', { ids, ...(versoes !== undefined && { versoes }) })
  const conteudos = (t: any) => t.conteudos.map((c: any) => c.titulo)
  const estado = (t: any) => JSON.stringify([t.titulo, t.status, t.ativo, t.data_inicio, t.data_fim, t.prioridade, conteudos(t), t.atualizado_em])
  const grupo = async () => Promise.all([C1, C2, C3].map(id => ler(id)))
  const versoesDe = (l: any[]) => Object.fromEntries(l.map(c => [c.id, c.atualizado_em]))
  const carimbar = (data: string, id = C1) => sql(`UPDATE campanhas SET atualizado_em = '${data.replace('T', ' ').replace('Z', '')}' WHERE id = '${id}'`)

  const atrasar = async (evento: string, tabela: string) => {
    await sql('CREATE OR REPLACE FUNCTION cons02c_atraso() RETURNS trigger AS $f$ BEGIN PERFORM pg_sleep(0.05); RETURN NEW; END $f$ LANGUAGE plpgsql')
    await sql(`CREATE TRIGGER cons02c_atraso BEFORE ${evento} ON ${tabela} FOR EACH ROW EXECUTE FUNCTION cons02c_atraso()`)
  }
  const criar = (id: string, extra: Record<string, unknown> = {}, tenant_id = TA) => prisma.campanha.create({
    data: {
      id, tenant_id, slug: id, nome_interno: id, titulo: 'Original', descricao: 'D', tipo: 'novidade', sistema: 'portal', tela: 'inicio',
      status: 'ATIVA', ativo: true,
      regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'inicio', ordem: 0 }] },
      ...extra,
    },
  })
  const comConteudo = { conteudos: { create: [{ tenant_id: TA, ordem: 1, titulo: 'Item', descricao: 'd' }] } }

  const limpar = async () => {
    await sql('DROP TRIGGER IF EXISTS cons02c_atraso ON campanha_conteudo_itens')
    await sql('DROP TRIGGER IF EXISTS cons02c_falha ON campanha_conteudo_itens')
    const where = { campanha: { tenant_id: { in: [TA, TB] } } }
    await prisma.eventoCampanha.deleteMany({ where })
    await prisma.feedback.deleteMany({ where })
    await prisma.confirmacaoLeitura.deleteMany({ where })
    await prisma.eventoUsuario.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.campanha.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
  }
  const limparContas = async () => {
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: [TA, TB] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: [TA, TB] } } })
    await prisma.plano.deleteMany({ where: { id: PLANO } })
  }

  before(async () => {
    const { default: express } = await import('express')
    const { default: cookieParser } = await import('cookie-parser')
    const { PrismaClient } = await import('@prisma/client')
    prisma = (await import('../lib/prisma')).default
    outro = new PrismaClient()
    const { requireAdminAuth } = await import('../middleware/requireAdminAuth')
    const { requireAcessoOperacional } = await import('../middleware/requireAcessoOperacional')
    const { default: router } = await import('../routes/campanhas')
    const { default: widgetRouter } = await import('../routes/widget')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')

    await limpar()
    await limparContas()
    await prisma.plano.create({ data: { id: PLANO, nome: PLANO, slug: PLANO, limite_campanhas_ativas: 10, nivel: 1 } })
    await prisma.tenant.create({ data: { id: TA, nome: TA, slug: TA, status: 'ACTIVE', public_key: CHAVE, plano_id: PLANO } })
    await prisma.tenant.create({ data: { id: TB, nome: TB, slug: TB, status: 'ACTIVE' } })
    for (const [id, tenant_id, role] of [['adminA', TA, 'ADMIN'], ['adminA2', TA, 'ADMIN'], ['viewerA', TA, 'VIEWER'], ['adminB', TB, 'ADMIN']] as const) {
      const email = `cons02c-${id}@teste.invalid`
      await prisma.adminUser.create({ data: { id: `cons02c-${id}`, nome: id, email, password_hash: 'x', role, tenant_id } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: `cons02c-${id}`, email, role })}`
    }

    const app = express()
    app.use(express.json()); app.use(cookieParser())
    app.use('/api/campanhas', requireAdminAuth, requireAcessoOperacional, router)
    app.use('/api/widget', widgetRouter)
    servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
    console.error = () => undefined
  })

  beforeEach(async () => {
    await limpar()
    await prisma.plano.update({ where: { id: PLANO }, data: { limite_campanhas_ativas: 10 } })
    await criar(C1, comConteudo)
  })

  after(async () => {
    console.error = errOriginal
    servidor?.close()
    await limpar()
    await limparContas()
    await prisma?.$disconnect(); await outro?.$disconnect()
  })

  for (const comItens of [true, false]) {
    for (const status of [undefined, 'ATIVA']) {
      test(`simultâneos com o mesmo token, ${comItens ? 'com' : 'sem'} conteúdo prévio, status ${status ?? 'omitido'}: um 200 e um 409, sem duplicar (20 rodadas)`, async () => {
        await atrasar('INSERT', 'campanha_conteudo_itens')
        for (let i = 0; i < 20; i++) {
          await prisma.campanha.deleteMany({ where: { id: C1 } })
          await criar(C1, comItens ? comConteudo : {})
          const lido = await ler()
          const corpo = (titulo: string) => ({ atualizado_em: lido.atualizado_em, ...(status && { status }), conteudos: [{ titulo, descricao: 'd' }] })
          const r = await Promise.all([salvar('adminA', corpo(`A${i}`)), salvar('adminA2', corpo(`B${i}`))])
          assert.deepEqual(r.map(x => x.code).sort(), [200, 409])
          assert.equal(r.find(x => x.code === 409)!.body.codigo, CONFLITO)
          const depois = await ler()
          assert.equal(depois.conteudos.length, 1)
          assert.equal(depois.atualizado_em, r.find(x => x.code === 200)!.body.atualizado_em)
        }
      })
    }
  }

  for (const status of [undefined, 'ATIVA']) {
    test(`sem token, escrita durante a requisição não é sobrescrita (status ${status ?? 'omitido'})`, async () => {
      let pendente!: Promise<{ code: number; body: any }>
      await outro.$transaction(async (tx: any) => {
        await tx.$executeRawUnsafe(`UPDATE campanhas SET titulo = 'Externo', status = 'INATIVA', ativo = false, atualizado_em = atualizado_em + interval '1 second' WHERE id = '${C1}'`)
        pendente = salvar('adminA', { titulo: 'Legado', ...(status && { status }), conteudos: [{ titulo: 'Legado', descricao: 'd' }] })
        await espera(500) // a requisição lê a versão antiga e espera na reserva da linha
      })
      const r = await pendente
      assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
      const depois = await ler()
      assert.deepEqual([depois.titulo, depois.status, conteudos(depois)], ['Externo', 'INATIVA', ['Item']])
    })
  }

  test('rascunho antigo não reativa nem troca título; DELETE e encerrar antigos também são recusados', async () => {
    const lido = await ler()
    const desativada = await inativar(lido.atualizado_em)
    assert.equal(desativada.code, 200)
    const depois = await ler()
    assert.deepEqual(
      [desativada.body.status, desativada.body.ativo, desativada.body.data_inicio, desativada.body.data_fim, desativada.body.atualizado_em],
      [depois.status, depois.ativo, depois.data_inicio, depois.data_fim, depois.atualizado_em],
    )
    for (const r of [
      await salvar('adminA2', { atualizado_em: lido.atualizado_em, status: 'ATIVA', titulo: 'Antigo B' }),
      await salvar('adminA2', { atualizado_em: lido.atualizado_em, titulo: 'Antigo B' }),
      await salvar('adminA2', { atualizado_em: lido.atualizado_em, status: 'XYZ', titulo: '' }), // conflito antes do conteúdo
      await inativar(lido.atualizado_em),
      await encerrar({ atualizado_em: lido.atualizado_em }),
    ]) assert.deepEqual([r.code, r.body.codigo], [409, CONFLITO])
    assert.equal(estado(await ler()), estado(depois))
  })

  test('no-op devolve o carimbo lido; ações seguidas com o token da resposta passam', async () => {
    let atual = await ler()
    const encerrada = await encerrar({ atualizado_em: atual.atualizado_em })
    assert.equal(encerrada.code, 200)
    await sql(`UPDATE campanhas SET data_fim = now() - interval '1 day' WHERE id = '${C1}'`) // SQL direto não mexe no carimbo
    const repetida = await encerrar({ atualizado_em: encerrada.body.atualizado_em })
    assert.deepEqual([repetida.code, repetida.body.atualizado_em], [200, encerrada.body.atualizado_em])
    atual = (await salvar('adminA', { atualizado_em: repetida.body.atualizado_em, titulo: 'Novo' })).body
    const primeira = await inativar(atual.atualizado_em)
    assert.equal(primeira.code, 200)
    const segunda = await inativar(primeira.body.atualizado_em)
    assert.deepEqual([segunda.code, segunda.body.mensagem, segunda.body.atualizado_em], [200, 'Campanha já estava inativa.', primeira.body.atualizado_em])
  })

  test('carimbo é estritamente crescente em PUT, PUT ATIVA, encerrar, DELETE e reordenar', async () => {
    await criar(C2); await criar(C3)
    for (const id of [C1, C2, C3]) await carimbar(FUTURO, id) // simula relógio atrasado / mesmo milissegundo
    let esperado = Date.parse(FUTURO)
    const conferir = (r: { code: number; body: any }) => {
      assert.equal(r.code, 200, JSON.stringify(r.body))
      assert.equal(Date.parse(r.body.atualizado_em), ++esperado)
    }
    conferir(await salvar('adminA', { titulo: 'x' }))
    conferir(await salvar('adminA', { status: 'ATIVA' }))
    conferir(await encerrar())
    conferir(await inativar())
    conferir(await salvar('adminA', { status: 'ATIVA', data_fim: '' }))
    const r = await reordenar([C3, C2, C1])
    assert.equal(r.code, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body.versoes.map((v: any) => Date.parse(v.atualizado_em)), [Date.parse(FUTURO) + 1, Date.parse(FUTURO) + 1, esperado + 1])
  })

  test('reordenação: versão velha de um membro desfaz tudo; a resposta traz as versões gravadas', async () => {
    await criar(C2); await criar(C3)
    const antes = await grupo()
    assert.equal((await salvar('adminA2', { titulo: 'Mudou' }, C3)).code, 200)
    const meio = (await grupo()).map(estado)
    const velha = await reordenar([C3, C2, C1], versoesDe(antes))
    assert.deepEqual([velha.code, velha.body.codigo], [409, CONFLITO])
    assert.deepEqual((await grupo()).map(estado), meio)

    const atual = versoesDe(await grupo())
    for (const versoes of [null, [], 'x', {}, { [C1]: atual[C1], [C2]: atual[C2] }, { ...atual, extra: VELHO }, { ...atual, [C1]: 'ontem' }]) {
      assert.equal((await reordenar([C3, C2, C1], versoes)).code, 400, JSON.stringify(versoes))
    }
    const ok = await reordenar([C3, C2, C1], atual)
    assert.equal(ok.code, 200)
    assert.equal(ok.body.ok, true)
    const depois = await grupo()
    assert.deepEqual(
      ok.body.versoes.map((v: any) => [v.id, v.atualizado_em, v.prioridade]),
      [depois[2], depois[1], depois[0]].map(c => [c.id, c.atualizado_em, c.prioridade]),
    )
    // repetir com a versão anterior é conflito, mesmo sem mudar prioridade
    assert.equal((await reordenar([C3, C2, C1], atual)).code, 409)
    assert.equal((await reordenar([C3, C2, C1])).code, 200) // legado
  })

  test('sem token o contrato sequencial continua: PUT, encerrar, DELETE e reativar', async () => {
    assert.equal((await salvar('adminA', { titulo: 'Legado 1' })).code, 200)
    assert.equal((await salvar('adminA', { titulo: 'Legado 2' })).code, 200)
    const e = await encerrar()
    assert.equal(e.code, 200)
    assert.ok(e.body.data_fim)
    assert.equal((await inativar()).code, 200)
    assert.equal((await inativar()).code, 200)
    assert.equal((await salvar('adminA', { status: 'ATIVA', data_fim: '' })).code, 200)
  })

  test('token inválido é 400 em PUT, DELETE e encerrar', async () => {
    const antes = estado(await ler())
    for (const t of [null, 'ontem', '2026-12-27']) {
      assert.equal((await salvar('adminA', { atualizado_em: t, titulo: 'x' })).code, 400)
      assert.equal((await encerrar({ atualizado_em: t })).code, 400)
    }
    for (const t of ['', 'ontem', '2026-12-27']) assert.equal((await inativar(t)).code, 400)
    assert.equal(estado(await ler()), antes)
  })

  test('outro tenant recebe 404 (com token certo ou errado) e VIEWER 403', async () => {
    const lido = await ler()
    for (const token of [lido.atualizado_em, VELHO]) {
      assert.equal((await salvar('adminB', { atualizado_em: token, titulo: 'Invasor' })).code, 404)
      assert.equal((await inativar(token, 'adminB')).code, 404)
      assert.equal((await encerrar({ atualizado_em: token }, 'adminB')).code, 404)
    }
    assert.equal((await reordenar([C1], { [C1]: VELHO }, 'adminB')).code, 400) // ownership antes do carimbo
    assert.equal((await salvar('viewerA', { titulo: 'Viewer' })).code, 403)
    assert.equal((await inativar(lido.atualizado_em, 'viewerA')).code, 403)
    assert.equal((await encerrar({}, 'viewerA')).code, 403)
    assert.equal((await reordenar([C1], undefined, 'viewerA')).code, 403)
    assert.equal(estado(await ler()), estado(lido))
  })

  test('limite do plano preservado; versão velha responde conflito antes do limite', async () => {
    await criar(C2, { status: 'INATIVA', ativo: false })
    await prisma.plano.update({ where: { id: PLANO }, data: { limite_campanhas_ativas: 1 } })
    const lido = await ler(C2)
    const bloqueada = await salvar('adminA', { status: 'ATIVA', atualizado_em: lido.atualizado_em }, C2)
    assert.equal(bloqueada.code, 403)
    const velha = await salvar('adminA', { status: 'ATIVA', atualizado_em: VELHO }, C2)
    assert.deepEqual([velha.code, velha.body.codigo], [409, CONFLITO])
    assert.equal((await ler(C2)).atualizado_em, lido.atualizado_em)
    // a já ATIVA segue editável com o tenant lotado
    assert.equal((await salvar('adminA', { status: 'ATIVA', titulo: 'Segue' })).code, 200)
  })

  test('falha no nested write desfaz tudo, inclusive datas e carimbo; o mesmo token volta a valer', async () => {
    const lido = await ler()
    await sql("CREATE OR REPLACE FUNCTION cons02c_falha() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION 'falha forcada'; END $f$ LANGUAGE plpgsql")
    await sql('CREATE TRIGGER cons02c_falha BEFORE INSERT ON campanha_conteudo_itens FOR EACH ROW EXECUTE FUNCTION cons02c_falha()')
    for (const status of [undefined, 'ATIVA']) {
      const corpo = { atualizado_em: lido.atualizado_em, ...(status && { status }), titulo: 'Não grava', data_inicio: '2020-01-01T00:00:00.000Z', data_fim: FUTURO, conteudos: [{ titulo: 'Falha', descricao: 'd' }] }
      assert.equal((await salvar('adminA', corpo)).code, 500)
      assert.equal(estado(await ler()), estado(lido))
    }
    await sql('DROP TRIGGER cons02c_falha ON campanha_conteudo_itens')
    assert.equal((await salvar('adminA', { atualizado_em: lido.atualizado_em, conteudos: [{ titulo: 'Agora', descricao: 'd' }] })).code, 200)
  })

  test('publicar × reordenar × desativar simultâneos: sem deadlock nem 500 (20 rodadas)', async () => {
    await criar(C2); await criar(C3)
    for (let i = 0; i < 20; i++) {
      const r = await Promise.all([salvar('adminA', { status: 'ATIVA', titulo: `r${i}` }), reordenar([C3, C2, C1]), inativar()])
      assert.ok(r.every(x => x.code === 200 || x.code === 409), JSON.stringify(r.map(x => x.code)))
      assert.equal(r[1].code, 200)
    }
  })

  test('eventos, confirmação, feedback e evento de usuário do widget não mudam o carimbo', async () => {
    await prisma.campanha.update({ where: { id: C1 }, data: { exige_confirmacao_leitura: true } })
    const lido = await ler()
    assert.equal(await widget('/evento', { campanha_id: C1, tipo_evento: 'visualizacao', usuario_id: 'u1' }), 201)
    assert.equal(await widget('/confirmacao', { campanha_id: C1, usuario_id: 'u1' }), 201)
    assert.equal(await widget('/feedback', { campanha_id: C1, usuario_id: 'u2', nota: 9 }), 201)
    assert.equal(await widget('/eventos', { evento: 'fim', sistema: 'portal', usuario_id: 'u1' }), 201)
    assert.equal(await prisma.eventoCampanha.count({ where: { campanha_id: C1 } }), 1)
    assert.equal(await prisma.feedback.count({ where: { campanha_id: C1 } }), 1)
    assert.equal((await ler()).atualizado_em, lido.atualizado_em)
    assert.equal((await salvar('adminA', { atualizado_em: lido.atualizado_em, titulo: 'Segue valendo' })).code, 200)
  })
})
