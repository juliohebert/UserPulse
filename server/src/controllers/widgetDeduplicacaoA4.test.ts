import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { registrarConfirmacao, registrarConclusaoEvento, registrarFeedback, POLITICA_REEXIBIR_A_CADA_24H } from './widget'
import { chaveBloqueioIdempotencia, NAMESPACE_CONCLUSAO_EVENTO, NAMESPACE_CONFIRMACAO_LEITURA, NAMESPACE_FEEDBACK_GERAL } from '../lib/bloqueioIdempotencia'

// A4 — uma confirmação de leitura e uma conclusão de evento por (usuário, campanha), inclusive em reenvio.
// Sem banco: o Prisma é substituído por tabelas em memória e um lock advisory SIMULADO (fila por chave, liberada ao fim
// da transação). Estes testes provam a ORDEM do protocolo (lock → consulta → gravação, tudo pelo mesmo `tx`, uma transação
// por campanha, ordem determinística) e o contrato de reenvio. Eles NÃO provam exclusão mútua real do PostgreSQL entre
// réplicas: essa prova exige banco descartável e segue pendente (ver relatório da A4).

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const H = 3_600_000
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'eventoCampanha', 'confirmacaoLeitura', 'feedback', '$transaction', '$executeRaw']
const salvos: Record<string, unknown> = {}
const errOriginal = console.error

let campanhas: Record<string, any>
let eventos: any[]; let confirmacoes: any[]; let feedbacks: any[]
let leituraGlobalPermitida = false
let log: string[]
let transacoesAbertas: number
let travas: Map<string, Promise<void>>

const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenant-A', status: 'ATIVA', data_inicio: null, data_fim: null, sistema: 'erp',
  politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: true, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: true, evento_conclusao: 'fim',
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  ...extra,
})
const dentro = (d: Date, f?: { gte?: Date; lte?: Date }) => !f || ((!f.gte || d >= f.gte) && (!f.lte || d <= f.lte))
const cede = () => new Promise<void>(r => setImmediate(r))

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  console.error = () => undefined
  for (const m of MODELOS) salvos[m] = p[m]
  campanhas = { c1: CAMP(), c2: CAMP({ id: 'c2' }), c0: CAMP({ id: 'c0' }) }
  eventos = []; confirmacoes = []; feedbacks = []; leituraGlobalPermitida = false; log = []; transacoesAbertas = 0; travas = new Map()
  p.tenant = { findUnique: async (a: any) => (a.where.public_key === 'pk-A' ? { id: 'tenant-A', status: 'ACTIVE' } : null) }
  p.campanha = {
    findUnique: async (a: any) => campanhas[a.where.id] ?? null,
    findMany: async () => Object.values(campanhas),
  }
  // Cliente GLOBAL: só responde à prova de exibição (A3). Qualquer consulta/gravação de deduplicação por ele é erro.
  p.eventoCampanha = {
    findFirst: async (a: any) => {
      assert.equal(a.where.tipo_evento === 'conclusao', false, 'consulta de conclusão fora da transação')
      const w = a.where
      return eventos.find(e => e.campanha_id === w.campanha_id && (w.usuario_id === undefined || e.usuario_id === w.usuario_id)
        && (!w.tipo_evento || e.tipo_evento === w.tipo_evento) && dentro(e.criado_em, w.criado_em)) ?? null
    },
    create: async () => { throw new Error('create fora da transação') },
  }
  // Feedback: o corte rápido pré-transação (verificarHistorico pelo cliente global) é legítimo e lê as mesmas tabelas.
  p.feedback = {
    findFirst: async (a: any) => feedbacks.filter(f => f.campanha_id === a.where.campanha_id && f.usuario_id === a.where.usuario_id).at(-1) ?? null,
    create: async () => { throw new Error('create de feedback fora da transação') },
  }
  p.confirmacaoLeitura = {
    findFirst: async (a: any) => {
      if (!leituraGlobalPermitida) throw new Error('consulta de confirmação fora da transação')
      return confirmacoes.find(c => c.campanha_id === a.where.campanha_id && c.usuario_id === a.where.usuario_id) ?? null
    },
    create: async () => { throw new Error('create fora da transação') },
  }
  p.$transaction = async (fn: any) => {
    const id = ++transacoesAbertas
    const seguradas: Array<() => void> = []
    const tx: any = {
      $executeRaw: async (strings: TemplateStringsArray, ...valores: unknown[]) => {
        assert.match(strings.join('?'), /pg_advisory_xact_lock\(hashtextextended\(\?, 0\)\)/)
        const chave = String(valores[0])
        const anterior = travas.get(chave) ?? Promise.resolve()
        let soltar!: () => void
        const minha = new Promise<void>(r => { soltar = r })
        travas.set(chave, anterior.then(() => minha))
        await anterior
        seguradas.push(soltar)
        log.push(`tx${id}:lock:${chave}`)
        return 0
      },
      confirmacaoLeitura: {
        findFirst: async (a: any) => {
          log.push(`tx${id}:confirmacao.findFirst`); await cede()
          return confirmacoes.find(c => c.campanha_id === a.where.campanha_id && c.usuario_id === a.where.usuario_id) ?? null
        },
        create: async (a: any) => { log.push(`tx${id}:confirmacao.create`); const c = { id: `conf${confirmacoes.length + 1}`, criado_em: new Date(), ...a.data }; confirmacoes.push(c); return c },
      },
      feedback: {
        findFirst: async (a: any) => {
          log.push(`tx${id}:feedback.findFirst`); await cede()
          return feedbacks.filter(f => f.campanha_id === a.where.campanha_id && f.usuario_id === a.where.usuario_id).at(-1) ?? null
        },
        create: async (a: any) => { log.push(`tx${id}:feedback.create`); const f = { id: `f${feedbacks.length + 1}`, criado_em: new Date(), ...a.data }; feedbacks.push(f); return f },
      },
      eventoCampanha: {
        findFirst: async (a: any) => {
          log.push(`tx${id}:evento.findFirst:${a.where.campanha_id}`); await cede()
          return eventos.find(e => e.campanha_id === a.where.campanha_id && e.usuario_id === a.where.usuario_id && e.tipo_evento === a.where.tipo_evento) ?? null
        },
        create: async (a: any) => { log.push(`tx${id}:evento.create:${a.data.campanha_id}`); const e = { id: `e${eventos.length + 1}`, criado_em: new Date(), ...a.data }; eventos.push(e); return e },
      },
    }
    try { return await fn(tx) } finally { for (const s of seguradas) s() }
  }
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

async function chamar(handler: (q: Request, r: Response) => Promise<unknown>, body: Record<string, unknown>) {
  let status = 200; let corpo: any
  const res = { status(c: number) { status = c; return res }, json(b: unknown) { corpo = b; return res } }
  await handler({ params: {}, body, query: {} } as unknown as Request, res as unknown as Response)
  return { status, corpo }
}
const viu = (campanha_id: string, usuario_id: string) =>
  eventos.push({ id: `v${eventos.length + 1}`, campanha_id, usuario_id, tipo_evento: 'visualizacao', criado_em: new Date(AGORA.getTime() - H) })
const conf = (extra: Record<string, unknown> = {}) => ({ public_key: 'pk-A', campanha_id: 'c1', usuario_id: 'u1', usuario_nome: 'N', ...extra })
const concl = (extra: Record<string, unknown> = {}) => ({ public_key: 'pk-A', evento: 'fim', sistema: 'erp', usuario_id: 'u1', ...extra })
const criacoes = () => log.filter(l => l.includes('.create'))

describe('chave do lock advisory', () => {
  test('namespace separado por tipo e chave por campanha+usuário', () => {
    assert.notEqual(NAMESPACE_CONFIRMACAO_LEITURA, NAMESPACE_CONCLUSAO_EVENTO)
    assert.equal(chaveBloqueioIdempotencia(NAMESPACE_CONFIRMACAO_LEITURA, 'c1', 'u1'), 'confirmacao_leitura:c1:u1')
    assert.notEqual(chaveBloqueioIdempotencia(NAMESPACE_CONFIRMACAO_LEITURA, 'c1', 'u1'), chaveBloqueioIdempotencia(NAMESPACE_CONCLUSAO_EVENTO, 'c1', 'u1'))
    assert.notEqual(chaveBloqueioIdempotencia(NAMESPACE_CONFIRMACAO_LEITURA, 'c1', 'u1'), chaveBloqueioIdempotencia(NAMESPACE_CONFIRMACAO_LEITURA, 'c1', 'u2'))
  })
})

describe('registrarConfirmacao — uma confirmação por usuário e campanha', () => {
  test('primeira grava (201); reenvio devolve a existente (201), sem nova linha nem nova conclusão', async () => {
    viu('c1', 'u1')
    const a = await chamar(registrarConfirmacao, conf())
    assert.equal(a.status, 201)
    assert.equal(a.corpo.etapa_concluida, false)
    assert.equal(confirmacoes.length, 1)
    const b = await chamar(registrarConfirmacao, conf())
    assert.equal(b.status, 201)
    assert.equal(b.corpo.id, a.corpo.id)
    assert.equal(b.corpo.etapa_concluida, false)
    assert.equal(confirmacoes.length, 1)
    assert.equal(criacoes().length, 1)
  })
  test('lock → consulta → create, todos na MESMA transação e com a chave namespaced', async () => {
    viu('c1', 'u1')
    await chamar(registrarConfirmacao, conf())
    assert.deepEqual(log, ['tx1:lock:confirmacao_leitura:c1:u1', 'tx1:confirmacao.findFirst', 'tx1:confirmacao.create'])
  })
  test('reenvio: lock + consulta e nada mais (sem create)', async () => {
    viu('c1', 'u1')
    await chamar(registrarConfirmacao, conf()); log = []
    await chamar(registrarConfirmacao, conf())
    assert.deepEqual(log, ['tx2:lock:confirmacao_leitura:c1:u1', 'tx2:confirmacao.findFirst'])
  })
  test('usuários e campanhas distintos continuam gravando cada um a sua', async () => {
    viu('c1', 'u1'); viu('c1', 'u2'); viu('c2', 'u1')
    for (const [c, u] of [['c1', 'u1'], ['c1', 'u2'], ['c2', 'u1']]) assert.equal((await chamar(registrarConfirmacao, conf({ campanha_id: c, usuario_id: u }))).status, 201)
    assert.equal(confirmacoes.length, 3)
  })
  test('duplicatas históricas existentes não são apagadas nem multiplicadas', async () => {
    viu('c1', 'u1')
    confirmacoes.push({ id: 'h1', campanha_id: 'c1', usuario_id: 'u1' }, { id: 'h2', campanha_id: 'c1', usuario_id: 'u1' })
    const r = await chamar(registrarConfirmacao, conf())
    assert.equal(r.status, 201)
    assert.equal(confirmacoes.length, 2)
  })
  test('protocolo sob concorrência (lock simulado): duas requisições simultâneas gravam UMA linha', async () => {
    viu('c1', 'u1')
    const [a, b] = await Promise.all([chamar(registrarConfirmacao, conf()), chamar(registrarConfirmacao, conf())])
    assert.deepEqual([a.status, b.status], [201, 201])
    assert.equal(confirmacoes.length, 1)
    assert.equal(a.corpo.id, b.corpo.id)
  })
  test('A3 preservado: campanha INATIVA sem prova de exibição → 409 e nem transação nem lock', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' })
    const r = await chamar(registrarConfirmacao, conf())
    assert.equal(r.status, 409)
    assert.deepEqual(log, [])
    assert.equal(confirmacoes.length, 0)
  })
  test('campanha que não exige confirmação → 400 sem transação', async () => {
    campanhas.c1 = CAMP({ exige_confirmacao_leitura: false }); viu('c1', 'u1')
    assert.equal((await chamar(registrarConfirmacao, conf())).status, 400)
    assert.deepEqual(log, [])
  })
})

describe('registrarConclusaoEvento — uma conclusão por usuário e campanha', () => {
  test('primeira grava; reenvio não cria de novo e mantém o contrato (201, campanhas_concluidas)', async () => {
    const a = await chamar(registrarConclusaoEvento, concl())
    assert.deepEqual([a.status, a.corpo], [201, { ok: true, campanhas_concluidas: 3 }])
    assert.equal(eventos.filter(e => e.tipo_evento === 'conclusao').length, 3)
    const b = await chamar(registrarConclusaoEvento, concl())
    assert.deepEqual([b.status, b.corpo], [201, { ok: true, campanhas_concluidas: 3 }])
    assert.equal(eventos.filter(e => e.tipo_evento === 'conclusao').length, 3)
  })
  test('uma transação curta por campanha, em ordem determinística de id, lock → consulta → create no mesmo tx', async () => {
    await chamar(registrarConclusaoEvento, concl())
    assert.deepEqual(log, [
      'tx1:lock:conclusao_evento:c0:u1', 'tx1:evento.findFirst:c0', 'tx1:evento.create:c0',
      'tx2:lock:conclusao_evento:c1:u1', 'tx2:evento.findFirst:c1', 'tx2:evento.create:c1',
      'tx3:lock:conclusao_evento:c2:u1', 'tx3:evento.findFirst:c2', 'tx3:evento.create:c2',
    ])
  })
  test('reenvio: lock + consulta por campanha, nenhum create', async () => {
    await chamar(registrarConclusaoEvento, concl()); log = []
    await chamar(registrarConclusaoEvento, concl())
    assert.equal(criacoes().length, 0)
    assert.equal(log.filter(l => l.includes(':lock:')).length, 3)
  })
  test('usuários distintos concluem cada um o seu; anônimo/ausente segue 400', async () => {
    await chamar(registrarConclusaoEvento, concl()); await chamar(registrarConclusaoEvento, concl({ usuario_id: 'u2' }))
    assert.equal(eventos.filter(e => e.tipo_evento === 'conclusao').length, 6)
    assert.equal((await chamar(registrarConclusaoEvento, concl({ usuario_id: '' }))).status, 400)
  })
  test('protocolo sob concorrência (lock simulado): duas requisições simultâneas gravam UMA conclusão por campanha', async () => {
    const [a, b] = await Promise.all([chamar(registrarConclusaoEvento, concl()), chamar(registrarConclusaoEvento, concl())])
    assert.deepEqual([a.status, b.status], [201, 201])
    assert.equal(eventos.filter(e => e.tipo_evento === 'conclusao').length, 3)
  })
  test('conclusões históricas duplicadas existentes são preservadas', async () => {
    eventos.push({ id: 'h1', campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'conclusao', criado_em: AGORA }, { id: 'h2', campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'conclusao', criado_em: AGORA })
    await chamar(registrarConclusaoEvento, concl())
    assert.equal(eventos.filter(e => e.campanha_id === 'c1' && e.tipo_evento === 'conclusao').length, 2)
  })
  test('sem campanha elegível: nenhuma transação', async () => {
    campanhas = {}
    const r = await chamar(registrarConclusaoEvento, concl())
    assert.deepEqual([r.status, r.corpo], [201, { ok: true, campanhas_concluidas: 0 }])
    assert.deepEqual(log, [])
  })
})

describe('registrarFeedback — verificação de histórico + insert sob lock, no mesmo tx', () => {
  const fb = (extra: Record<string, unknown> = {}) => ({ public_key: 'pk-A', campanha_id: 'c1', usuario_id: 'u1', nota: 9, ...extra })
  const MSG_A3 = 'Esta campanha não está mais disponível para novas respostas.'
  // Restritiva: 'ate_responder_ou_confirmar' bloqueia nova resposta depois de um feedback já registrado.
  beforeEach(() => { leituraGlobalPermitida = true; campanhas.c1 = CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: false }); viu('c1', 'u1') })
  afterEach(() => { delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS })

  test('política restritiva: duas simultâneas → uma grava (201) e a outra recebe o 409 de hoje; 1 linha', async () => {
    const [a, b] = await Promise.all([chamar(registrarFeedback, fb()), chamar(registrarFeedback, fb())])
    assert.deepEqual([a.status, b.status].sort(), [201, 409])
    const bloqueada = a.status === 409 ? a : b
    assert.ok(typeof bloqueada.corpo.erro === 'string' && bloqueada.corpo.erro !== MSG_A3)
    assert.equal(feedbacks.length, 1)
  })
  test('ordem no tx: lock (feedback_geral) → reavaliação do histórico → create; sequencial segue 409 sem create', async () => {
    assert.equal((await chamar(registrarFeedback, fb())).status, 201)
    assert.equal(log[0], 'tx1:lock:feedback_geral:c1:u1')
    assert.ok(log.indexOf('tx1:feedback.findFirst') > 0 && log.indexOf('tx1:feedback.findFirst') < log.indexOf('tx1:feedback.create'))
    log = []
    assert.equal((await chamar(registrarFeedback, fb())).status, 409)
    assert.equal(criacoes().length, 0)
    assert.equal(feedbacks.length, 1)
  })
  test('política que permite nova resposta (24h, último feedback há 25h) continua permitindo; concorrentes seguem a regra sequencial', async () => {
    campanhas.c1 = CAMP({ politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H, exige_confirmacao_leitura: false })
    feedbacks.push({ id: 'antigo', campanha_id: 'c1', usuario_id: 'u1', criado_em: new Date(AGORA.getTime() - 25 * H) })
    const [a, b] = await Promise.all([chamar(registrarFeedback, fb()), chamar(registrarFeedback, fb())])
    assert.deepEqual([a.status, b.status].sort(), [201, 409])
    assert.equal(feedbacks.length, 2)
  })
  test('usuário always-show: sem guarda e sem lock; as duas simultâneas gravam como antes', async () => {
    process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'u1'
    const [a, b] = await Promise.all([chamar(registrarFeedback, fb()), chamar(registrarFeedback, fb())])
    assert.deepEqual([a.status, b.status], [201, 201])
    assert.equal(log.some(l => l.includes(':lock:')), false)
  })
  test('usuários distintos não se bloqueiam', async () => {
    viu('c1', 'u2')
    const [a, b] = await Promise.all([chamar(registrarFeedback, fb()), chamar(registrarFeedback, fb({ usuario_id: 'u2' }))])
    assert.deepEqual([a.status, b.status], [201, 201])
    assert.equal(feedbacks.length, 2)
  })
  test('A3 preservado: campanha INATIVA sem exibição → 409 (mensagem A3), sem transação e sem lock', async () => {
    eventos.length = 0; campanhas.c1 = CAMP({ status: 'INATIVA' })
    const r = await chamar(registrarFeedback, fb())
    assert.deepEqual([r.status, r.corpo.erro], [409, MSG_A3])
    assert.deepEqual(log, [])
  })
  test('namespace do feedback é distinto dos demais', () => {
    assert.notEqual(NAMESPACE_FEEDBACK_GERAL, NAMESPACE_CONFIRMACAO_LEITURA)
    assert.notEqual(NAMESPACE_FEEDBACK_GERAL, NAMESPACE_CONCLUSAO_EVENTO)
  })
})
