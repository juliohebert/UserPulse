/**
 * UX-HELP-02 — integração DIRIGIDA contra PG descartável: visibilidade por sistema na Central. NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg05a_descartavel npx tsx --test src/controllers/centralVisibilidade.pgitest.ts
 * Requer a migration 20261228120000 aplicada nesse banco. Só dados sintéticos; apaga apenas fixtures dos tenants "uxh2".
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('reg05a_descartavel')) throw new Error('REF009_PG_URL precisa apontar para o banco local "reg05a_descartavel".')
  process.env.DATABASE_URL = url
}

const TENANTS = ['uxh2t1', 'uxh2t2']
const flagAnterior = process.env.CENTRAL_AJUDA_ENABLED
const pausa = () => new Promise(r => setTimeout(r, 300))

describe('UX-HELP-02: exibição por sistema na Central', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let V: typeof import('./centralVisibilidade'); let W: typeof import('./widget/ajuda')
  let J: typeof import('./widget/jornadas'); let C: typeof import('./conteudosAjuda')
  const tenants: Record<string, any> = {}; const sis: Record<string, any> = {}; const jor: Record<string, any> = {}

  const limpar = async () => {
    const where = { tenant_id: { in: TENANTS } }
    await prisma.eventoJornada.deleteMany({ where: { jornada: where } })
    await prisma.jornada.deleteMany({ where })
    await prisma.conteudoAjuda.deleteMany({ where })
    await prisma.sistema.deleteMany({ where })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
  }
  const res = () => ({ statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this } })
  const chamar = async (fn: any, t: string, req: object = {}) => { const r = res(); await fn({ adminUser: { tenant_id: t, tenant: tenants[t] }, params: {}, query: {}, body: {}, ...req }, r); return r }
  const definir = (sistema: string, tipo: string, itemId: string, body: unknown, t = 'uxh2t1') => chamar(V.definir, t, { params: { id: sis[sistema].id, tipo, itemId }, body })
  const obter = (sistema: string, tipo: string, itemId: string, t = 'uxh2t1') => chamar(V.obter, t, { params: { id: sis[sistema].id, tipo, itemId } })
  const listar = (sistema: string, query: object, t = 'uxh2t1') => chamar(V.listar, t, { params: { id: sis[sistema].id }, query })
  const doWidget = (sistema?: string) => J.listarJornadasComProgresso('uxh2t1', { sistema, usuario_id: 'u1' }) as Promise<any[]>
  const marca = async (sistema: string | undefined, chave: string) => (await doWidget(sistema)).find(j => j.id === jor[chave].id)?.oculta_na_central === true
  const publico = async (query: object) => { const r = res(); await W.buscarConteudosAjuda({ query: { public_key: 'pk-uxh2t1', sistema: 'SIS-a', tipo: 'NOVIDADE', ...query } } as any, r as any); return r }
  const conteudo = (titulo: string, extra: object = {}) => prisma.conteudoAjuda.create({ data: { tenant_id: 'uxh2t1', sistema_id: sis.a.id, tipo: 'NOVIDADE', titulo, resumo: 'R', status: 'PUBLICADO', publicado_em: new Date(), ...extra } })
  const jornada = (titulo: string, sistema: string | null, extra: object = {}) => prisma.jornada.create({ data: {
    tenant_id: 'uxh2t1', slug: titulo, titulo, ativo: true, sistema_id: sistema && sis[sistema].id,
    blocos: { create: { titulo: 'B', etapas: { create: { titulo: 'E', tipo: 'link', url: 'https://exemplo.com/x' } } } }, ...extra,
  }, include: { blocos: { include: { etapas: true } } } })

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    V = await import('./centralVisibilidade'); W = await import('./widget/ajuda'); J = await import('./widget/jornadas'); C = await import('./conteudosAjuda')
    await limpar()
    for (const t of TENANTS) tenants[t] = await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}` } })
    for (const [k, t] of [['a', 'uxh2t1'], ['b', 'uxh2t1'], ['x', 'uxh2t2']]) sis[k] = await prisma.sistema.create({ data: { tenant_id: t, nome: k, slug: k, identificador: `SIS-${k}`, central_ajuda: true } })
    jor.global = await jornada('global', null); jor.a = await jornada('so-a', 'a'); jor.b = await jornada('so-b', 'b'); jor.inativa = await jornada('inativa', null, { ativo: false })
    process.env.CENTRAL_AJUDA_ENABLED = 'true'
  })
  after(async () => {
    if (flagAnterior === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = flagAnterior
    if (prisma) { await limpar(); await prisma.$disconnect() }
  })

  test('lista: só ativas globais ou do sistema, todas visíveis; tenant alheio não entra; cursor preso à consulta', async () => {
    const r = await listar('a', { tipo: 'JORNADA' })
    assert.deepEqual(r.body.itens.map((i: any) => i.titulo).sort(), ['global', 'so-a'])
    assert.ok(r.body.itens.every((i: any) => i.exibir === true))
    assert.equal((await listar('a', { tipo: 'JORNADA' }, 'uxh2t2')).statusCode, 404)
    assert.equal((await listar('a', { tipo: 'TOUR' })).statusCode, 400)
    assert.equal((await listar('a', { tipo: 'JORNADA', busca: 'x'.repeat(101) })).statusCode, 400)
    assert.equal((await listar('a', { tipo: 'JORNADA', cursor: 'lixo' })).statusCode, 400)
  })

  test('jornada global: oculta só no sistema escolhido; marca não altera timestamps, progresso nem eventos', async () => {
    const [j, b, e] = [jor.global, jor.global.blocos[0], jor.global.blocos[0].etapas[0]]
    await prisma.eventoJornada.create({ data: { jornada_id: j.id, bloco_id: b.id, etapa_id: e.id, tipo_evento: 'etapa_concluida', usuario_id: 'u1' } })
    const antes = [await prisma.jornada.findUnique({ where: { id: j.id } }), await prisma.sistema.findUnique({ where: { id: sis.a.id } })]
    assert.deepEqual((await definir('a', 'JORNADA', j.id, { exibir: false, anterior: true })).body, { id: j.id, exibir: false })
    assert.equal((await definir('a', 'JORNADA', j.id, { exibir: false, anterior: true })).statusCode, 200, 'repetição idempotente')
    assert.equal((await definir('a', 'JORNADA', j.id, { exibir: true, anterior: true })).statusCode, 409, 'anterior desatualizado')
    assert.equal((await obter('a', 'JORNADA', j.id)).body.exibir, false)
    assert.equal((await obter('b', 'JORNADA', j.id)).body.exibir, true)
    assert.deepEqual([await marca('SIS-a', 'global'), await marca('SIS-b', 'global'), await marca(undefined, 'global')], [true, false, false])
    const doA = (await doWidget('SIS-a')).find(x => x.id === j.id)
    assert.equal(doA.blocos[0].etapas[0].status, 'concluida', 'continua entregue com o progresso (retomada e legado)')
    assert.equal('centralOcultacoes' in doA, false)
    assert.equal(await prisma.eventoJornada.count({ where: { jornada_id: j.id } }), 1)
    assert.deepEqual([(await prisma.jornada.findUnique({ where: { id: j.id } })).atualizado_em, (await prisma.sistema.findUnique({ where: { id: sis.a.id } })).atualizado_em], antes.map(x => x.atualizado_em))

    // Evento de jornada oculta segue aceito.
    const { chaveEventoJornada } = await import('../lib/jornadaConclusao')
    const base = { jornada_id: j.id, tipo_evento: 'jornada_aberta', execucao_jornada_id: 'ex1' }
    const r = res()
    await J.registrarEventoJornada({ body: { ...base, public_key: 'pk-uxh2t1', sistema: 'SIS-a', usuario_id: 'u1', chave_idempotencia: chaveEventoJornada(base) } } as any, r as any)
    assert.equal(r.statusCode, 201)
  })

  test('isolamento: item/sistema alheio = 404; inelegível = 409; FK composta recusa cruzar tenants no banco', async () => {
    assert.equal((await definir('x', 'JORNADA', jor.global.id, { exibir: false })).statusCode, 404, 'sistema de outro tenant')
    assert.equal((await definir('x', 'JORNADA', jor.global.id, { exibir: false }, 'uxh2t2')).statusCode, 404, 'jornada de outro tenant')
    assert.equal((await definir('a', 'JORNADA', jor.b.id, { exibir: false })).statusCode, 409, 'jornada de outro sistema')
    assert.equal((await definir('a', 'JORNADA', jor.inativa.id, { exibir: false })).statusCode, 409)
    assert.equal((await definir('a', 'JORNADA', 'nao-existe', { exibir: false })).statusCode, 404)
    assert.equal((await definir('a', 'JORNADA', jor.a.id, { exibir: 'false' })).statusCode, 400)
    await assert.rejects(prisma.centralJornadaOculta.create({ data: { tenant_id: 'uxh2t2', sistema_id: sis.x.id, jornada_id: jor.a.id } }))
    await assert.rejects(prisma.centralJornadaOculta.create({ data: { tenant_id: 'uxh2t1', sistema_id: sis.x.id, jornada_id: jor.a.id } }))
  })

  test('escolha mantida após desativar/reativar e transferir/voltar; jornada nova nasce visível; exclusão leva a marca', async () => {
    const id = jor.a.id
    await definir('a', 'JORNADA', id, { exibir: false })
    await prisma.jornada.update({ where: { id }, data: { ativo: false } })
    assert.equal((await obter('a', 'JORNADA', id)).statusCode, 409)
    await prisma.jornada.update({ where: { id }, data: { ativo: true, sistema_id: sis.b.id } })
    assert.equal((await obter('b', 'JORNADA', id)).body.exibir, true, 'a escolha é por sistema')
    await prisma.jornada.update({ where: { id }, data: { sistema_id: sis.a.id } })
    assert.equal((await obter('a', 'JORNADA', id)).body.exibir, false)
    const copia = await jornada('copia', 'a')
    assert.equal((await obter('a', 'JORNADA', copia.id)).body.exibir, true)
    await prisma.jornada.delete({ where: { id } })
    assert.equal(await prisma.centralJornadaOculta.count({ where: { jornada_id: id } }), 0)
    assert.equal((await obter('a', 'JORNADA', id)).statusCode, 404)
  })

  test('conteúdo: oculto sem tocar a versão de edição; filtra antes de paginar e buscar; mantém ao arquivar/republicar', async () => {
    const antigo = new Date('2026-01-01T00:00:00Z')
    await prisma.conteudoAjuda.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ tenant_id: 'uxh2t1', sistema_id: sis.a.id, tipo: 'NOVIDADE', titulo: `n${i}`, resumo: 'R', status: 'PUBLICADO', publicado_em: new Date(antigo.getTime() + i * 1000), oculto_na_central: i >= 60 })) })
    const p1 = await publico({})
    assert.equal(p1.body.itens.length, 50, 'ocultos não consomem a página')
    const p2 = await publico({ cursor: p1.body.proximo_cursor })
    assert.equal(p2.body.itens.length, 10); assert.equal(p2.body.proximo_cursor, null)
    assert.equal((await publico({ busca: 'n119' })).body.itens.length, 0)

    const a1 = await listar('a', { tipo: 'NOVIDADE' })
    assert.equal(a1.body.itens.length, 50); assert.equal(a1.body.itens[0].exibir, false, 'admin lista também os ocultos')
    const a2 = await listar('a', { tipo: 'NOVIDADE', cursor: a1.body.proximo_cursor })
    assert.equal(a2.body.itens.length, 50)
    assert.equal((await listar('a', { tipo: 'NOVIDADE', busca: 'n1', cursor: a1.body.proximo_cursor })).statusCode, 400, 'cursor de outra busca')
    assert.equal((await listar('b', { tipo: 'NOVIDADE', cursor: a1.body.proximo_cursor })).statusCode, 400, 'cursor de outro sistema')

    const c = await conteudo('alvo')
    assert.equal((await definir('a', 'NOVIDADE', c.id, { exibir: false, anterior: true })).statusCode, 200)
    const depois = await prisma.conteudoAjuda.findUnique({ where: { id: c.id } })
    assert.equal(depois.oculto_na_central, true)
    assert.deepEqual([depois.atualizado_em, depois.status], [c.atualizado_em, 'PUBLICADO'])
    assert.equal((await chamar(C.atualizar, 'uxh2t1', { params: { id: c.id }, body: { titulo: 'alvo editado', atualizado_em: c.atualizado_em.toISOString() } })).statusCode, 200, 'sem conflito falso de edição')
    await chamar(C.arquivar, 'uxh2t1', { params: { id: c.id } })
    assert.equal((await definir('a', 'NOVIDADE', c.id, { exibir: true })).statusCode, 409)
    await chamar(C.publicar, 'uxh2t1', { params: { id: c.id } })
    assert.equal((await obter('a', 'NOVIDADE', c.id)).body.exibir, false)
    assert.equal((await definir('b', 'NOVIDADE', c.id, { exibir: true })).statusCode, 404, 'outro sistema')
    assert.equal((await definir('a', 'DOCUMENTACAO', c.id, { exibir: true })).statusCode, 404, 'outro tipo')
  })

  test('corrida: a escrita espera quem está alterando a linha e responde pelo estado final', async () => {
    const corrida = async (mudar: (tx: any) => Promise<unknown>, enviar: () => Promise<any>) => {
      let pendente!: Promise<any>
      await prisma.$transaction(async (tx: any) => { await mudar(tx); pendente = enviar(); await pausa() })
      return (await pendente).statusCode
    }
    const j1 = await jornada('corrida-desativa', 'a'); const j2 = await jornada('corrida-exclui', 'a'); const j3 = await jornada('corrida-transfere', 'a')
    const c = await conteudo('corrida-arquiva')
    assert.equal(await corrida(tx => tx.jornada.update({ where: { id: j1.id }, data: { ativo: false } }), () => definir('a', 'JORNADA', j1.id, { exibir: false })), 409)
    assert.equal(await corrida(tx => tx.jornada.delete({ where: { id: j2.id } }), () => definir('a', 'JORNADA', j2.id, { exibir: false })), 404)
    assert.equal(await corrida(tx => tx.jornada.update({ where: { id: j3.id }, data: { sistema_id: sis.b.id } }), () => definir('a', 'JORNADA', j3.id, { exibir: false })), 409)
    assert.equal(await corrida(tx => tx.conteudoAjuda.update({ where: { id: c.id }, data: { status: 'ARQUIVADO' } }), () => definir('a', 'NOVIDADE', c.id, { exibir: false })), 409)
    assert.equal(await prisma.centralJornadaOculta.count({ where: { jornada_id: { in: [j1.id, j3.id] } } }), 0)

    const j4 = await jornada('corrida-mesmo-item', 'a')
    const rs = await Promise.all(Array.from({ length: 5 }, () => definir('a', 'JORNADA', j4.id, { exibir: false, anterior: true })))
    assert.deepEqual(rs.map(r => r.statusCode), [200, 200, 200, 200, 200])
    assert.equal(await prisma.centralJornadaOculta.count({ where: { jornada_id: j4.id } }), 1)

    assert.equal(await corrida(tx => tx.sistema.update({ where: { id: sis.a.id }, data: { ativo: false } }), () => definir('a', 'JORNADA', j4.id, { exibir: true })), 409)
    await prisma.sistema.update({ where: { id: sis.a.id }, data: { ativo: true } })
  })

  test('permissões: leitura JORNADAS VISUALIZAR; escrita ADMIN + CONFIGURACOES GERENCIAR; bloqueio comercial', async () => {
    const { requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes } = await import('../middleware/requireEscritaTenant')
    const roteador = (await import('../routes/centralAjudaConfig')).default as any
    const rota = (path: string, metodo: string) => roteador.stack.find((l: any) => l.route?.path === path && l.route.methods[metodo]).route.stack
    const put = rota('/sistemas/:id/visibilidade/:tipo/:itemId', 'put').map((l: any) => l.handle)
    assert.ok(put.includes(requireEscritaConfiguracao) && put.includes(requireGerenciarModuloConfiguracoes))
    for (const path of ['/sistemas/:id/visibilidade', '/sistemas/:id/visibilidade/:tipo/:itemId']) {
      const guarda = rota(path, 'get')[0].handle
      const passa = (adminUser: object) => { let ok = false; guarda({ adminUser } as any, res() as any, () => { ok = true }); return ok }
      assert.equal(passa({ role: 'VIEWER' }), true)
      assert.equal(passa({ role: 'ADMIN', permissoes_personalizadas: true, permissoes: [] }), false)
    }
    const r = res()
    await V.definir({ adminUser: { tenant_id: 'uxh2t1', tenant: { ...tenants.uxh2t1, status: 'SUSPENDED' } }, params: { id: sis.a.id, tipo: 'JORNADA', itemId: jor.global.id }, body: { exibir: true } } as any, r as any)
    assert.equal(r.statusCode, 403)
  })
})
