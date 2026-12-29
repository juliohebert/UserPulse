import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { atualizar as atualizarTour, criar as criarTour, duplicar as duplicarTour, importar as importarTour } from './tours'
import { atualizar as atualizarJornada, criar as criarJornada } from './jornadas'
import { buscarTour, buscarTourCandidatos } from './widget/tours'

// MOTOR-01D2 — gate do recurso (desligado e ligado), capacidade do editor e entrega por capacidade do widget. Prisma
// simulado e dados sintéticos: prova as decisões e o que seria escrito, não o banco.

const p = prisma as any
const MODELOS = ['tenant', 'tourGuiado', 'tourPasso', 'etapaJornada', 'blocoJornada', 'jornada', 'campanha', 'sistema', 'eventoTour']
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
const flagOriginal = process.env.TOUR_NAVEGACAO_ENABLED
let chamadas: Record<string, any[]> = {}

const ESCRITA = /\.(create|update|updateMany|delete|deleteMany)$/
const escritas = () => Object.keys(chamadas).filter(chave => ESCRITA.test(chave))

function instalar(respostas: Record<string, (a: any) => unknown> = {}) {
  chamadas = {}
  for (const modelo of MODELOS) {
    p[modelo] = new Proxy({}, {
      get: (_t, metodo: string) => async (args: any) => {
        const chave = `${modelo}.${metodo}`
        ;(chamadas[chave] ??= []).push(args)
        return respostas[chave] ? respostas[chave](args) : null
      },
    })
  }
  p.$transaction = async (fn: any) => fn(p)
  p.$executeRaw = async () => 0
  p.$executeRawUnsafe = async () => 0
  p.$queryRaw = async () => []
}

const flag = (ligada: boolean) => {
  if (ligada) process.env.TOUR_NAVEGACAO_ENABLED = 'true'
  else delete process.env.TOUR_NAVEGACAO_ENABLED
}

beforeEach(() => {
  console.error = () => undefined
  for (const m of [...MODELOS, '$transaction', '$executeRaw', '$executeRawUnsafe', '$queryRaw']) salvos[m] = p[m]
  flag(false)
})
afterEach(() => {
  console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
  if (flagOriginal === undefined) delete process.env.TOUR_NAVEGACAO_ENABLED
  else process.env.TOUR_NAVEGACAO_ENABLED = flagOriginal
})

const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const adminUser = { tenant_id: 'tenantA', tenant: { status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null } }
const chamar = async (controlador: any, req: Record<string, unknown>) => {
  const r = res()
  await controlador({ adminUser, query: {}, params: { id: 't1' }, body: {}, ...req }, r)
  return r
}

const NAV = { v: 1, rota: '/app/agenda' }
// Forma do banco (coluna nula nos passos comuns) e forma enviada pelo editor.
const salvo = (navegacao: unknown = null) => ({ titulo: navegacao ? 'Ir' : 'Item', seletor: navegacao ? '' : 'btn', navegacao })
const COM_NAV = [salvo(NAV), salvo()]
const COMUNS = [salvo()]
const tourSalvo = (passos: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 't1', tenant_id: 'tenantA', titulo: 'T', slug: 't', sistema: 'erp', modo_identificacao: 'sistema_tela', tela: 'home',
  data_cy: null, url_contem: null, ativo: false, permite_autonomo: true, permite_jornada: false, publico_geral: true,
  gatilhos: [{ tipo: 'manual' }], frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, prioridade: 0,
  segmentacao_regras: null, atualizado_em: new Date('2026-01-01T00:00:00.000Z'), passos, ...extra,
})

const editar = async (existente: unknown, body: Record<string, unknown>, query: Record<string, string> = { cap: 'nav1' }, reserva = 1) => {
  instalar({
    'tourGuiado.findFirst': () => existente,
    'tourGuiado.updateMany': () => ({ count: reserva }),
    'tourGuiado.update': () => ({ id: 't1' }),
    'etapaJornada.count': () => 0,
  })
  return chamar(atualizarTour, { body, query })
}
const passosGravados = () => chamadas['tourGuiado.update'][0].data.passos.create as any[]

describe('PUT de tour com navegação salva: só o editor que a declara substitui os passos', () => {
  test('painel antigo (sem cap) ou que omite o campo não escreve nada, com a flag ligada ou desligada', async () => {
    for (const ligada of [false, true]) {
      flag(ligada)
      const pedidos: Array<[unknown[], Record<string, string>]> = [
        [[{ titulo: 'Item', seletor: 'btn' }], {}],
        [COM_NAV, {}],
        [[{ titulo: 'Item', seletor: 'btn' }], { cap: 'nav1' }],
        [[salvo(NAV), { titulo: 'Item', seletor: 'btn' }], { cap: 'nav1' }],
        [[salvo()], { cap: 'nav2' }],
      ]
      for (const [passos, query] of pedidos) {
        const r = await editar(tourSalvo(COM_NAV), { passos }, query)
        assert.equal(r.code, 409, JSON.stringify([passos, query]))
        assert.equal(r.body.codigo, 'EDITOR_DESATUALIZADO')
        assert.deepEqual(escritas(), [])
      }
    }
  })

  test('editor novo mantém ou remove de forma explícita, mesmo com a flag desligada', async () => {
    assert.equal((await editar(tourSalvo(COM_NAV), { passos: COM_NAV })).code, 200)
    assert.deepEqual(passosGravados().map(x => x.navegacao), [NAV, undefined])
    assert.deepEqual(chamadas['tourGuiado.findFirst'][0].where, { id: 't1', tenant_id: 'tenantA' })

    assert.equal((await editar(tourSalvo(COM_NAV), { passos: COMUNS })).code, 200)
    assert.deepEqual(passosGravados().map(x => x.navegacao), [undefined])
  })

  test('só metadados, sem passos, não exige cap e não toca nos passos', async () => {
    const r = await editar(tourSalvo(COM_NAV), { titulo: 'T', descricao: 'nova' }, {})
    assert.equal(r.code, 200)
    assert.equal(chamadas['tourPasso.deleteMany'], undefined)
    assert.equal(chamadas['tourGuiado.update'][0].data.passos, undefined)
  })

  test('tour legado, sem navegação, segue sem cap e sem o campo', async () => {
    const r = await editar(tourSalvo(COMUNS), { passos: [{ titulo: 'Outro', seletor: 'btn' }] }, {})
    assert.equal(r.code, 200)
    assert.equal(passosGravados()[0].titulo, 'Outro')
  })

  test('perder a corrida (CAS) ou enviar token antigo preserva metadados e passos', async () => {
    // Título igual ao salvo: o simulado devolve sempre o mesmo tour, e um título novo faria a busca de slug não terminar.
    const perdeu = await editar(tourSalvo(COM_NAV), { descricao: 'x', passos: COMUNS }, { cap: 'nav1' }, 0)
    assert.equal(perdeu.code, 409)
    assert.equal(perdeu.body.codigo, 'EDICAO_CONCORRENTE')
    assert.equal(chamadas['tourPasso.deleteMany'], undefined)
    assert.equal(chamadas['tourGuiado.update'], undefined)

    const antigo = await editar(tourSalvo(COM_NAV), { atualizado_em: '2025-01-01T00:00:00.000Z', passos: COMUNS }, {})
    assert.equal(antigo.body.codigo, 'EDICAO_CONCORRENTE')
    assert.deepEqual(escritas(), [])
  })
})

describe('MOTOR-01D3: transições persistem, exportam e exigem editor e widget com nav=2', () => {
  const v2 = (origem: string, rota: string) => ({ v: 2, origem, rota })
  const IDA = v2('/app/home', '/app/dashboard')
  const VOLTA = v2('/app/dashboard', '/app/home')
  const CADEIA = [salvo(IDA), salvo(VOLTA), salvo()]

  test('PUT: sem nav=2 não escreve; com nav=2 grava as duas transições', async () => {
    const antigo = await editar(tourSalvo(CADEIA), { passos: CADEIA })
    assert.equal(antigo.code, 409)
    assert.deepEqual(escritas(), [])
    const novo = await editar(tourSalvo(CADEIA), { passos: CADEIA }, { cap: 'nav1', nav: '2' })
    assert.equal(novo.code, 200)
    assert.deepEqual(passosGravados().map(x => x.navegacao), [IDA, VOLTA, undefined])
  })

  test('importar respeita a flag e mantém origem e destino; duas v1 seguidas continuam inativáveis', async () => {
    flag(true)
    instalar({ 'tourGuiado.findFirst': () => null, 'tourGuiado.create': () => ({ id: 'novo' }) })
    const corpo = { formato: 'userpulse.tour.v2', tour: { titulo: 'T', sistema: 'erp', passos: CADEIA } }
    const antigo = await chamar(importarTour, { body: corpo })
    assert.equal(antigo.code, 409)
    assert.deepEqual(escritas(), [])
    const r = await chamar(importarTour, { body: corpo, query: { nav: '2' } })
    assert.equal(r.code, 201, r.body?.erro)
    assert.deepEqual(chamadas['tourGuiado.create'][0].data.passos.create.map((p: any) => p.navegacao), [IDA, VOLTA, undefined])

    const duasV1 = await editar(tourSalvo([salvo(NAV), salvo(NAV), salvo()]), { ativo: true }, { cap: 'nav1' })
    assert.equal(duasV1.code, 400)
  })

  test('v2 novo sem nav=2 é recusado mesmo sobre tour sem navegação; cadeia descontínua não ativa', async () => {
    flag(true)
    const novo = await editar(tourSalvo(COMUNS), { passos: CADEIA }, { cap: 'nav1' })
    assert.equal(novo.code, 409)
    assert.deepEqual(escritas(), [])

    const quebrada = [salvo(IDA), salvo(v2('/app/agenda', '/app/home')), salvo()]
    const r = await editar(tourSalvo(quebrada), { ativo: true }, { cap: 'nav1', nav: '2' })
    assert.equal(r.code, 400)
    assert.deepEqual(escritas(), [])
  })

  test('GET /tour e candidatas: só o widget com nav=2 recebe', async () => {
    for (const nav of [undefined, '2']) {
      instalar({
        'tenant.findUnique': () => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null }),
        'tourGuiado.findFirst': () => ({ ...tourSalvo(CADEIA, { ativo: true }) }),
        'tourGuiado.findMany': () => [{ ...tourSalvo(CADEIA, { ativo: true }) }],
      })
      const r = res()
      await buscarTour({ query: { public_key: 'pk', slug: 't', cap: 'nav1', nav } } as any, r as any)
      assert.equal(r.code, nav ? 200 : 404)
      const lista = res()
      await buscarTourCandidatos({ query: { public_key: 'pk', sistema: 'erp', cap: 'nav1', nav } } as any, lista as any)
      assert.equal(lista.body.length, nav ? 1 : 0)
    }
  })
})

describe('gate do recurso: criar, importar, duplicar, atualizar', () => {
  const PUBLICACOES: Array<[string, unknown[], Record<string, unknown>, Record<string, unknown>]> = [
    ['acrescentar navegação', COMUNS, {}, { passos: COM_NAV }],
    ['ativar', COM_NAV, {}, { ativo: true }],
    ['liberar para Jornada', COM_NAV, {}, { permite_jornada: true }],
    ['ligar uso autônomo de tour ativo', COM_NAV, { ativo: true, permite_autonomo: false, permite_jornada: true }, { permite_autonomo: true }],
  ]

  test('atualizar: desligado recusa sem escrever; ligado aceita', async () => {
    for (const [nome, passos, estado, body] of PUBLICACOES) {
      flag(false)
      const fechado = await editar(tourSalvo(passos, estado), body)
      assert.equal(fechado.code, 403, nome)
      assert.deepEqual(escritas(), [], nome)
      flag(true)
      const aberto = await editar(tourSalvo(passos, estado), body)
      assert.equal(aberto.code, 200, `${nome}: ${aberto.body?.erro}`)
    }
  })

  const base = { titulo: 'T', sistema: 'erp', passos: COM_NAV }

  test('criar, importar (v2) e duplicar: desligado não cria; ligado cria com o campo', async () => {
    const casos: Array<[string, any, Record<string, unknown>]> = [
      ['criar', criarTour, { body: base }],
      ['importar', importarTour, { body: { formato: 'userpulse.tour.v2', tour: base } }],
      ['duplicar', duplicarTour, {}],
    ]
    for (const [nome, controlador, req] of casos) {
      for (const ligada of [false, true]) {
        flag(ligada)
        instalar({
          'tourGuiado.findFirst': a => (a.where.id === 't1' ? tourSalvo(COM_NAV) : null),
          'tourGuiado.create': () => ({ id: 'novo' }),
        })
        const r = await chamar(controlador, req)
        assert.equal(r.code, ligada ? 201 : 403, `${nome} ${ligada}: ${r.body?.erro}`)
        if (!ligada) { assert.deepEqual(escritas(), [], nome); continue }
        assert.deepEqual(chamadas['tourGuiado.create'][0].data.passos.create[0].navegacao, NAV, nome)
        assert.equal(chamadas['tourGuiado.create'][0].data.tenant_id, 'tenantA', nome)
      }
    }
  })
})

describe('gate do recurso: associar e ativar Jornada', () => {
  const blocos = [{ titulo: 'P', etapas: [{ titulo: 'E', tipo: 'tour', tour_id: 't1' }] }]
  const jornada = (ativo: boolean) => ({ id: 'j1', tenant_id: 'tenantA', ativo, sistema_id: null, titulo: 'J', atualizado_em: new Date('2026-01-01T00:00:00.000Z') })
  const salvar = async (existente: unknown, body: Record<string, unknown>, jaVinculado: boolean) => {
    instalar({
      'jornada.findFirst': () => existente,
      'jornada.updateMany': () => ({ count: 1 }),
      'jornada.update': () => ({ id: 'j1' }),
      'tourGuiado.findMany': () => [{ id: 't1', sistema: 'erp', permite_jornada: true, passos: COM_NAV }],
      'campanha.findMany': () => [],
      'etapaJornada.findMany': () => (jaVinculado ? [{ tour_id: 't1' }] : []),
      'blocoJornada.findMany': () => [{ id: 'b1', titulo: 'P', etapas: [{ id: 'e1', titulo: 'E', tipo: 'tour', tour_id: 't1' }] }],
      'blocoJornada.create': () => ({ id: 'b2' }),
    })
    return chamar(atualizarJornada, { params: { id: 'j1' }, body })
  }

  test('desligado: não associa novo, não ativa e não cria; nada é escrito', async () => {
    for (const [nome, existente, body, vinculado] of [
      ['associar em jornada ativa', jornada(true), { blocos }, false],
      ['associar em jornada inativa', jornada(false), { blocos }, false],
      ['ativar com vínculo salvo', jornada(false), { ativo: true }, true],
    ] as const) {
      const r = await salvar(existente, body, vinculado)
      assert.equal(r.code, 400, nome)
      assert.match(r.body.erro, /navegação/, nome)
      assert.deepEqual(escritas(), [], nome)
    }
    instalar({ 'tourGuiado.findMany': () => [{ id: 't1', sistema: 'erp', permite_jornada: true, passos: COM_NAV }], 'campanha.findMany': () => [] })
    const criacao = await chamar(criarJornada, { body: { titulo: 'J', blocos } })
    assert.equal(criacao.code, 400)
    assert.deepEqual(escritas(), [])
  })

  test('desligado preserva o que já está publicado; ligado associa e ativa', async () => {
    assert.equal((await salvar(jornada(true), { titulo: 'Outro' }, true)).code, 200)
    assert.equal(chamadas['etapaJornada.deleteMany'], undefined, 'etapas preservadas')
    flag(true)
    assert.equal((await salvar(jornada(true), { blocos }, false)).code, 200)
    assert.equal((await salvar(jornada(false), { ativo: true }, false)).code, 200)
  })
})

describe('entrega do tour por capacidade do widget (a flag não interrompe o publicado)', () => {
  const publico = { 'tenant.findUnique': () => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null }) }
  const publicado = (id: string, passos: unknown[]) => ({ ...tourSalvo(passos, { ativo: true }), id })
  const pedir = async (controlador: any, query: Record<string, unknown>) => {
    const r = res()
    await controlador({ query: { public_key: 'pk', ...query } }, r)
    return r
  }

  test('GET /tour e /tour/candidatas: antigo não recebe; nav1 recebe; legado sai para os dois', async () => {
    for (const cap of [undefined, 'nav0', 'nav1']) {
      instalar({ ...publico, 'tourGuiado.findFirst': () => publicado('t1', COM_NAV), 'tourGuiado.findMany': () => [publicado('t1', COM_NAV), publicado('legado', COMUNS)] })
      assert.equal((await pedir(buscarTour, { slug: 't', cap })).code, cap === 'nav1' ? 200 : 404, String(cap))
      const lista = (await pedir(buscarTourCandidatos, { sistema: 'erp', cap })).body as any[]
      assert.deepEqual(lista.map(t => t.id), cap === 'nav1' ? ['t1', 'legado'] : ['legado'], String(cap))
    }
  })
})
