import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { registrarConfirmacao, registrarFeedback } from './widget'

// REX-01 — (A) confirmação por ciclo só com `reexibir_apos_dias` positivo; (B) guarda de gravação do feedback por regra
// só com chave configurada na campanha + visualização persistida com a MESMA chave. Sem banco: tabelas em memória; o
// `where` de escopo (OR contexto nulo / sem chave / chave igual) é interpretado pelos fakes. Concorrência real do
// PostgreSQL não é provada aqui (o lock é o mesmo da A4; ver widgetDeduplicacaoA4.test.ts).

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const DIA = 86_400_000
const H = 3_600_000
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'campanhaRegraExibicao', 'eventoCampanha', 'confirmacaoLeitura', 'feedback', '$transaction', '$queryRaw']
const salvos: Record<string, unknown> = {}
const errOriginal = console.error

let campanhas: Record<string, any>
let regras: Record<string, any[]>
let eventos: any[]; let confirmacoes: any[]; let feedbacks: any[]
let argsConfirmacao: any[]

const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenant-A', status: 'ATIVA', data_inicio: null, data_fim: null, sistema: 'erp',
  politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: false, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: false, evento_conclusao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  ...extra,
})
const REGRA = (tela: string) => ({ modo_identificacao: 'sistema_tela', tela, url_contem: null, data_cy: null })
const chaveDe = (c: any) => (c && typeof c === 'object' && !Array.isArray(c) && typeof c.__up_regra === 'string' && c.__up_regra ? c.__up_regra : null)
const dentro = (d: Date, f?: { gte?: Date; lte?: Date }) => !f || ((!f.gte || d >= f.gte) && (!f.lte || d <= f.lte))
// escopo por regra (verificarHistorico via $queryRaw): conta a linha sem chave válida ou com a chave pedida (último valor)
const consultaEscopo = async (strings: TemplateStringsArray, ...v: unknown[]) => {
  const tabela = strings.join('?').includes('FROM feedbacks') ? feedbacks : confirmacoes
  const chave = v.at(-1)
  const linhas = tabela.filter(r => r.campanha_id === v[0] && r.usuario_id === v[1] && (tabela !== feedbacks || r.tipo_avaliacao === v[2])
    && [null, chave].includes(chaveDe(r.contexto)))
  const r = maisRecente(linhas)
  return r ? [{ criado_em: r.criado_em }] : []
}
const maisRecente = (linhas: any[]) => [...linhas].sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())[0] ?? null

function instalarModelos() {
  const evento = {
    findFirst: async (a: any) => {
      const w = a.where
      return maisRecente(eventos.filter(e => e.campanha_id === w.campanha_id && (w.usuario_id === undefined || e.usuario_id === w.usuario_id)
        && (!w.tipo_evento || e.tipo_evento === w.tipo_evento) && dentro(e.criado_em, w.criado_em)
        && (!w.contexto || chaveDe(e.contexto) === w.contexto.equals) && (w.tela === undefined || e.tela === w.tela)))
    },
    create: async () => { throw new Error('evento.create não esperado') },
  }
  const feedback = {
    findFirst: async (a: any) => maisRecente(feedbacks.filter(f => f.campanha_id === a.where.campanha_id && f.usuario_id === a.where.usuario_id)),
    create: async (a: any) => { const f = { id: `f${feedbacks.length + 1}`, criado_em: new Date(), ...a.data }; feedbacks.push(f); return f },
  }
  const confirmacaoLeitura = {
    findFirst: async (a: any) => {
      argsConfirmacao.push(a)
      return maisRecente(confirmacoes.filter(c => c.campanha_id === a.where.campanha_id && c.usuario_id === a.where.usuario_id))
    },
    create: async (a: any) => { const c = { id: `conf${confirmacoes.length + 1}`, criado_em: new Date(), ...a.data }; confirmacoes.push(c); return c },
  }
  return { eventoCampanha: evento, feedback, confirmacaoLeitura }
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  console.error = () => undefined
  for (const m of MODELOS) salvos[m] = p[m]
  campanhas = { c1: CAMP() }
  regras = {}
  // exibição recente (A3) sem chave de regra
  eventos = [{ id: 'v0', campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'visualizacao', criado_em: new Date(AGORA.getTime() - H), contexto: null, tela: 'home' }]
  confirmacoes = []; feedbacks = []; argsConfirmacao = []
  p.tenant = { findUnique: async (a: any) => (a.where.public_key === 'pk-A' ? { id: 'tenant-A', status: 'ACTIVE' } : null) }
  p.campanha = { findUnique: async (a: any) => campanhas[a.where.id] ?? null }
  p.campanhaRegraExibicao = { findMany: async (a: any) => regras[a.where.campanha_id] ?? [] }
  Object.assign(p, instalarModelos())
  p.$queryRaw = consultaEscopo
  p.$transaction = async (fn: any) => fn({ ...instalarModelos(), $executeRaw: async () => 0, $queryRaw: consultaEscopo })
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
async function confirmar(extra: Record<string, unknown> = {}) {
  const r = res()
  await registrarConfirmacao({ body: { public_key: 'pk-A', campanha_id: 'c1', usuario_id: 'u1', ...extra } } as any, r)
  return r
}
async function responder(extra: Record<string, unknown> = {}) {
  const r = res()
  await registrarFeedback({ body: { public_key: 'pk-A', campanha_id: 'c1', usuario_id: 'u1', nota: 9, ...extra } } as any, r)
  return r
}
const confirmada = (dias: number) => confirmacoes.push({ id: `old${confirmacoes.length}`, campanha_id: 'c1', usuario_id: 'u1', criado_em: new Date(AGORA.getTime() - dias * DIA), contexto: null })

describe('REX-01 (A): confirmação por ciclo', () => {
  const POR_DIAS = { politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 30, exige_confirmacao_leitura: true }

  test('antes do limite: reutiliza a confirmação existente (201, sem nova linha)', async () => {
    campanhas.c1 = CAMP(POR_DIAS); confirmada(29)
    const r = await confirmar()
    assert.equal(r.code, 201)
    assert.equal(confirmacoes.length, 1)
  })

  test('no limite (30 dias) e depois: cria nova confirmação; a seguinte, dentro do novo ciclo, reutiliza', async () => {
    campanhas.c1 = CAMP(POR_DIAS); confirmada(30)
    assert.equal((await confirmar()).code, 201)
    assert.equal(confirmacoes.length, 2)
    assert.equal((await confirmar()).code, 201)
    assert.equal(confirmacoes.length, 2)
  })

  test('mais recente manda: confirmação antiga + recente dentro da janela reutiliza', async () => {
    campanhas.c1 = CAMP(POR_DIAS); confirmada(90); confirmada(5)
    await confirmar()
    assert.equal(confirmacoes.length, 2)
  })

  test('intervalo legado (reexibir_apos_dias nulo) também define o ciclo', async () => {
    campanhas.c1 = CAMP({ ...POR_DIAS, reexibir_apos_dias: null, intervalo_reexibicao_dias: 7 }); confirmada(8)
    await confirmar()
    assert.equal(confirmacoes.length, 2)
  })

  test('sem reexibição, 24h explícita e dias não positivos preservam a confirmação única (A4)', async () => {
    for (const extra of [
      { politica_reexibicao: 'uma_vez_apos_visualizacao' },
      { politica_reexibicao: 'ate_responder_ou_confirmar' },
      { politica_reexibicao: 'reexibir_a_cada_24h' },
      { politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 0 },
      { politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: null },
    ]) {
      confirmacoes = []; confirmada(400); argsConfirmacao = []
      campanhas.c1 = CAMP({ exige_confirmacao_leitura: true, ...extra })
      assert.equal((await confirmar()).code, 201)
      assert.equal(confirmacoes.length, 1, JSON.stringify(extra))
      assert.equal(argsConfirmacao[0].orderBy, undefined, 'consulta idêntica à da A4 fora do ciclo')
    }
  })

  test('campanha de outro tenant continua inexistente', async () => {
    campanhas.c1 = CAMP({ ...POR_DIAS, tenant_id: 'tenant-B' }); confirmada(60)
    assert.equal((await confirmar()).code, 404)
    assert.equal(confirmacoes.length, 1)
  })
})

describe('REX-01 (B): feedback multi-regra', () => {
  beforeEach(() => {
    regras.c1 = [REGRA('home'), REGRA('saude')]
    eventos.push(
      { id: 'vh', campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'visualizacao', criado_em: new Date(AGORA.getTime() - H), contexto: { __up_regra: 'st|home' }, tela: 'home' },
      { id: 'vs', campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'visualizacao', criado_em: new Date(AGORA.getTime() - H), contexto: { __up_regra: 'st|saude' }, tela: 'saude' },
    )
  })
  const respondeuHome = (contexto: unknown = { __up_regra: 'st|home' }, ha = 2 * H) =>
    feedbacks.push({ id: 'fh', campanha_id: 'c1', usuario_id: 'u1', tipo_avaliacao: 'nps', criado_em: new Date(AGORA.getTime() - ha), contexto })

  test('segunda regra com exibição comprovada grava mesmo após responder na primeira', async () => {
    respondeuHome()
    const r = await responder({ tela: 'saude', contexto: { __up_regra: 'st|saude', outro: 'x' } })
    assert.equal(r.code, 201)
    assert.deepEqual(feedbacks.at(-1).contexto, { __up_regra: 'st|saude', outro: 'x' })
  })

  test('mesma regra respondida de novo continua 409', async () => {
    respondeuHome()
    assert.equal((await responder({ contexto: { __up_regra: 'st|home' } })).code, 409)
  })

  test('resposta legada sem chave bloqueia todas as regras', async () => {
    respondeuHome(null)
    assert.equal((await responder({ contexto: { __up_regra: 'st|saude' } })).code, 409)
  })

  test('chave inventada: guarda por campanha, e a marca não é gravada', async () => {
    respondeuHome()
    assert.equal((await responder({ contexto: { __up_regra: 'st|inventada' } })).code, 409)
    feedbacks = []
    const r = await responder({ contexto: { __up_regra: 'st|inventada', outro: 'x' } })
    assert.equal(r.code, 201)
    assert.deepEqual(feedbacks.at(-1).contexto, { outro: 'x' })
  })

  test('chave de regra existente sem visualização com a mesma chave: guarda por campanha', async () => {
    eventos = eventos.filter(e => e.id !== 'vs')
    respondeuHome()
    assert.equal((await responder({ contexto: { __up_regra: 'st|saude' } })).code, 409)
  })

  test('visualização com a chave mas de outra tela não comprova a regra', async () => {
    eventos = eventos.map(e => (e.id === 'vs' ? { ...e, tela: 'outra' } : e))
    respondeuHome()
    assert.equal((await responder({ contexto: { __up_regra: 'st|saude' } })).code, 409)
  })

  test('tela ou sistema divergentes, ou tela ausente em sistema_tela, não abrem escopo (guarda global)', async () => {
    respondeuHome()
    assert.equal((await responder({ tela: 'outra', contexto: { __up_regra: 'st|saude' } })).code, 409)
    assert.equal((await responder({ sistema: 'outro', contexto: { __up_regra: 'st|saude' } })).code, 409)
    assert.equal((await responder({ tela: 'saude', sistema: 'erp', contexto: { __up_regra: 'st|saude' } })).code, 201)
    assert.equal((await responder({ contexto: { __up_regra: 'st|saude' } })).code, 409)
  })

  test('marcador legado não-string (número, boolean, objeto, array) bloqueia outra regra; chave de outra regra não bloqueia', async () => {
    for (const legado of [{ __up_regra: 7 }, { __up_regra: true }, { __up_regra: { a: 1 } }, { __up_regra: [1] }, { __up_regra: null }]) {
      feedbacks = []; respondeuHome(legado)
      assert.equal((await responder({ tela: 'saude', contexto: { __up_regra: 'st|saude' } })).code, 409, JSON.stringify(legado))
    }
    feedbacks = []; respondeuHome({ __up_regra: 'st|home' })
    assert.equal((await responder({ tela: 'saude', contexto: { __up_regra: 'st|saude' } })).code, 201)
  })

  test('legado sem chave (JSON nulo, objeto vazio, marcador vazio) bloqueia outra regra; marcador não comprovado é removido, o resto do contexto fica', async () => {
    for (const legado of [null, {}, { __up_regra: '' }]) {
      feedbacks = []; respondeuHome(legado)
      assert.equal((await responder({ tela: 'saude', contexto: { __up_regra: 'st|saude' } })).code, 409, JSON.stringify(legado))
    }
    feedbacks = []
    assert.equal((await responder({ contexto: { __up_regra: 7, outro: 'x' } })).code, 201)
    assert.deepEqual(feedbacks.at(-1).contexto, { outro: 'x' })
    feedbacks = []
    await responder({ contexto: { __up_regra: '', outro: 'y' } })
    assert.deepEqual(feedbacks.at(-1).contexto, { outro: 'y' })
  })

  test('campanha de uma regra ignora a chave (sem escopo, marca descartada)', async () => {
    regras.c1 = [REGRA('home')]
    respondeuHome(null)
    assert.equal((await responder({ contexto: { __up_regra: 'st|home' } })).code, 409)
    feedbacks = []
    await responder({ contexto: { __up_regra: 'st|home' } })
    assert.equal(chaveDe(feedbacks.at(-1).contexto), null)
  })

  test('sem chave no contexto: comportamento anterior (guarda por campanha)', async () => {
    respondeuHome()
    assert.equal((await responder({ contexto: { dominio: 'x' } })).code, 409)
  })

  test('24h explícita: mesma regra dentro de 24h bloqueia, outra regra comprovada libera, e após 24h libera', async () => {
    campanhas.c1 = CAMP({ politica_reexibicao: 'reexibir_a_cada_24h' })
    respondeuHome({ __up_regra: 'st|home' }, 1 * H)
    assert.equal((await responder({ contexto: { __up_regra: 'st|home' } })).code, 409)
    assert.equal((await responder({ tela: 'saude', contexto: { __up_regra: 'st|saude' } })).code, 201)
    feedbacks = []; respondeuHome({ __up_regra: 'st|home' }, 25 * H)
    assert.equal((await responder({ contexto: { __up_regra: 'st|home' } })).code, 201)
  })

  test('tenant: campanha de outro tenant segue como não encontrada', async () => {
    campanhas.c1 = CAMP({ tenant_id: 'tenant-B' })
    assert.equal((await responder({ contexto: { __up_regra: 'st|saude' } })).code, 400)
  })
})
