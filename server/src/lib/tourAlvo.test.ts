import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from './prisma'
import {
  alvoEntregavel, alvoUnicoHabilitado, edicaoDeclaraAlvo, introduzAlvoUnico, lerPoliticaAlvo, politicaAlvoPersistida,
  rebaixaAlvo,
} from './tourAlvo'
import {
  atualizar, criar, duplicar, exportar, importar, normalizarPassoTour, recursos, validarPassos,
} from '../controllers/tours'

// MOTOR-01C2 — política de alvo: contrato, gate, painel antigo, rebaixamento, formato v3 e concorrência. Prisma
// simulado e dados sintéticos: prova as decisões e o que seria escrito, não o banco.

const passo = (seletor: string, politica_alvo?: unknown) => ({
  titulo: 'P', seletor_tipo: 'data_cy', seletor, ...(politica_alvo !== undefined && { politica_alvo }),
})

describe('política de alvo do passo (MOTOR-01C2)', () => {
  test('só ausente/null (legado) e 1 são aceitos', () => {
    assert.equal(lerPoliticaAlvo(undefined), null)
    assert.equal(lerPoliticaAlvo(null), null)
    assert.equal(lerPoliticaAlvo(1), 1)
    for (const v of [0, 2, '1', true, {}]) {
      assert.equal(lerPoliticaAlvo(v), undefined, JSON.stringify(v))
      assert.match(validarPassos([passo('a', v)], false).erro!, /Passo 1/)
    }
  })

  test('legado persiste sem o campo; novo persiste 1', () => {
    assert.deepEqual(politicaAlvoPersistida(null), {})
    assert.ok(!('politica_alvo' in normalizarPassoTour(passo('a'), 0)))
    assert.equal(normalizarPassoTour(passo('a', 1), 0).politica_alvo, 1)
  })

  test('widget sem a capacidade só recebe tour inteiramente legado', () => {
    for (const alvo of [undefined, '2', ['1']]) {
      assert.equal(alvoEntregavel([passo('a'), passo('b', 1)], alvo), false)
      assert.equal(alvoEntregavel([passo('a'), passo('b', null)], alvo), true)
    }
    assert.equal(alvoEntregavel([passo('a'), passo('b', 1)], '1'), true)
    assert.equal(alvoEntregavel([passo('a', 2)], '1'), false, 'versão desconhecida falha fechado')
  })

  test('sobre passo estrito só vale pedido com a capacidade e o campo em todo passo', () => {
    assert.equal(edicaoDeclaraAlvo([passo('a', 1), passo('b', null)], '1'), true)
    assert.equal(edicaoDeclaraAlvo([passo('a', 1), passo('b')], '1'), false)
    assert.equal(edicaoDeclaraAlvo([passo('a', 1)], undefined), false)
  })

  test('rebaixamento: mesmo alvo sem a regra ou troca de estrito por legado', () => {
    const salvos = [passo('salvar', 1), passo('antigo', null)]
    assert.equal(rebaixaAlvo([passo('salvar', null), passo('antigo', null)], salvos), true)
    assert.equal(rebaixaAlvo([passo('outro', null), passo('antigo', null)], salvos), true, 'trocar o seletor não escapa')
    assert.equal(rebaixaAlvo([passo('antigo', null), passo('salvar', 1)], salvos), false, 'reordenar')
    assert.equal(rebaixaAlvo([passo('outro', 1), passo('antigo', null)], salvos), false, 'apontar de novo')
    assert.equal(rebaixaAlvo([passo('antigo', null)], salvos), false, 'remover')
    assert.equal(rebaixaAlvo([passo('salvar', 1), passo('antigo', null), passo('novo', null)], salvos), false, 'acrescentar')
  })

  test('flag desligada por padrão; só passo estrito a mais conta como política nova', () => {
    assert.equal(alvoUnicoHabilitado({}), false)
    assert.equal(alvoUnicoHabilitado({ TOUR_ALVO_UNICO_ENABLED: '1' }), false)
    assert.equal(alvoUnicoHabilitado({ TOUR_ALVO_UNICO_ENABLED: 'true' }), true)
    assert.equal(introduzAlvoUnico([passo('x', 1)], [passo('salvar', 1)]), false)
    assert.equal(introduzAlvoUnico([passo('x', 1), passo('y', 1)], [passo('salvar', 1)]), true)
  })
})

const p = prisma as any
const MODELOS = ['tenant', 'tourGuiado', 'tourPasso', 'etapaJornada', 'sistema', 'eventoTour']
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
const flagOriginal = process.env.TOUR_ALVO_UNICO_ENABLED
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
  // lockTransacional: SELECT current_setting + advisory lock, simulados sem banco.
  p.$queryRaw = async () => [{ valor: '0' }]
  p.$executeRaw = async () => 0
}

const flag = (ligada: boolean) => {
  if (ligada) process.env.TOUR_ALVO_UNICO_ENABLED = 'true'
  else delete process.env.TOUR_ALVO_UNICO_ENABLED
}
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const adminUser = { tenant_id: 'tenantA', tenant: { status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null } }
const chamar = async (controlador: any, req: Record<string, unknown>) => {
  const r = res()
  await controlador({ adminUser, query: {}, params: { id: 't1' }, body: {}, ...req }, r)
  return r
}
const tourSalvo = (passos: unknown[]) => ({
  id: 't1', tenant_id: 'tenantA', titulo: 'T', slug: 't', sistema: 'erp', modo_identificacao: 'sistema_tela', tela: 'home',
  data_cy: null, url_contem: null, ativo: false, permite_autonomo: true, permite_jornada: false, publico_geral: true,
  gatilhos: [{ tipo: 'manual' }], frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, prioridade: 0,
  segmentacao_regras: null, atualizado_em: new Date('2026-01-01T00:00:00.000Z'), passos,
})
const ESTRITO = [passo('salvar', 1), passo('antigo', null)]
const editar = async (existente: unknown, body: Record<string, unknown>, query: Record<string, string> = { alvo: '1' }, reserva = 1) => {
  instalar({
    'tourGuiado.findFirst': () => existente,
    'tourGuiado.updateMany': () => ({ count: reserva }),
    'tourGuiado.update': () => ({ id: 't1' }),
    'etapaJornada.count': () => 0,
  })
  return chamar(atualizar, { body, query })
}

describe('controllers: painel antigo, gate, formato e concorrência', () => {
  beforeEach(() => {
    console.error = () => undefined
    for (const m of [...MODELOS, '$transaction', '$queryRaw', '$executeRaw']) salvos[m] = p[m]
    flag(false)
  })
  afterEach(() => {
    console.error = errOriginal
    for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
    if (flagOriginal === undefined) delete process.env.TOUR_ALVO_UNICO_ENABLED
    else process.env.TOUR_ALVO_UNICO_ENABLED = flagOriginal
  })

  test('painel antigo (omite, reordena ou troca o seletor) não escreve nada, com a flag ligada ou não', async () => {
    for (const ligada of [false, true]) {
      flag(ligada)
      for (const passos of [[passo('salvar'), passo('antigo')], [passo('antigo'), passo('salvar')], [passo('outro')]]) {
        const r = await editar(tourSalvo(ESTRITO), { passos }, {})
        assert.equal(r.code, 409)
        assert.equal(r.body.codigo, 'EDITOR_DESATUALIZADO')
        assert.deepEqual(escritas(), [])
      }
    }
  })

  test('editor novo: preserva com a flag desligada, recusa rebaixamento e política nova', async () => {
    assert.equal((await editar(tourSalvo(ESTRITO), { passos: ESTRITO })).code, 200)
    assert.deepEqual(chamadas['tourGuiado.update'][0].data.passos.create.map((x: any) => x.politica_alvo), [1, undefined])

    const rebaixa = await editar(tourSalvo(ESTRITO), { passos: [passo('salvar', null), passo('antigo', null)] })
    assert.equal(rebaixa.body.codigo, 'ALVO_REBAIXADO')
    assert.deepEqual(escritas(), [])

    const nova = await editar(tourSalvo(ESTRITO), { passos: [...ESTRITO, passo('mais', 1)] })
    assert.equal(nova.code, 403)
    assert.deepEqual(escritas(), [])
    flag(true)
    assert.equal((await editar(tourSalvo(ESTRITO), { passos: [...ESTRITO, passo('mais', 1)] })).code, 200)
  })

  test('só metadados não exige capacidade; token antigo e corrida perdida preservam os passos', async () => {
    assert.equal((await editar(tourSalvo(ESTRITO), { descricao: 'x' }, {})).code, 200)
    assert.equal(chamadas['tourPasso.deleteMany'], undefined)

    const antigo = await editar(tourSalvo(ESTRITO), { atualizado_em: '2025-01-01T00:00:00.000Z', passos: ESTRITO })
    assert.equal(antigo.body.codigo, 'EDICAO_CONCORRENTE')
    assert.deepEqual(escritas(), [])

    const perdeu = await editar(tourSalvo(ESTRITO), { passos: ESTRITO }, { alvo: '1' }, 0)
    assert.equal(perdeu.body.codigo, 'EDICAO_CONCORRENTE')
    assert.equal(chamadas['tourPasso.deleteMany'], undefined)
  })

  test('criar, importar v3 e duplicar: desligado não cria; ligado cria com a política', async () => {
    const base = { titulo: 'T', sistema: 'erp' }
    const casos: Array<[string, any, Record<string, unknown>]> = [
      ['criar', criar, { body: { ...base, passos: [passo('salvar', 1)] } }],
      ['importar', importar, { body: { formato: 'userpulse.tour.v3', tour: { ...base, passos_v3: [passo('salvar', 1)] } } }],
      ['duplicar', duplicar, {}],
    ]
    for (const [nome, controlador, req] of casos) {
      for (const ligada of [false, true]) {
        flag(ligada)
        instalar({
          'tourGuiado.findFirst': a => (a.where.id === 't1' ? tourSalvo([passo('salvar', 1)]) : null),
          'tourGuiado.create': () => ({ id: 'novo' }),
        })
        const r = await chamar(controlador, req)
        assert.equal(r.code, ligada ? 201 : 403, `${nome} ${ligada}: ${r.body?.erro}`)
        if (!ligada) { assert.deepEqual(escritas(), [], nome); continue }
        assert.equal(chamadas['tourGuiado.create'][0].data.passos.create[0].politica_alvo, 1, nome)
      }
    }
  })

  test('exportar: alvo único sai como v3 em passos_v3; legado segue v1', async () => {
    instalar({ 'tourGuiado.findFirst': () => tourSalvo(ESTRITO) })
    const v3 = (await chamar(exportar, {})).body
    assert.equal(v3.formato, 'userpulse.tour.v3')
    assert.equal(v3.tour.passos, undefined)
    assert.equal(v3.tour.passos_v3[0].politica_alvo, 1)

    instalar({ 'tourGuiado.findFirst': () => tourSalvo([passo('antigo')]) })
    const v1 = (await chamar(exportar, {})).body
    assert.equal(v1.formato, 'userpulse.tour.v1')
    assert.equal(v1.tour.passos.length, 1)
  })

  test('recursos do editor refletem a flag', async () => {
    assert.deepEqual((await chamar(recursos, {})).body, { alvo_unico: false })
    flag(true)
    assert.deepEqual((await chamar(recursos, {})).body, { alvo_unico: true })
  })
})
