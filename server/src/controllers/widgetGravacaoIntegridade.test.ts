import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { registrarEvento, registrarConfirmacao, registrarFeedback, registrarUtilidadeDestaque, registrarConclusaoEvento } from './widget'
import { classificarCampanhaParaGravacao, janelaProvaExibicao, JANELA_CONCLUSAO_MS } from '../lib/campanhaGravacao'

// A3 — integridade das gravações públicas de campanha (evento, confirmação, feedback, utilidade, vigência da conclusão).
// Sem banco: tabelas em memória no lugar do Prisma. A "prova de exibição" é a visualização anterior do mesmo usuário e
// campanha, dentro da vigência e até 24h antes. O usuario_id é autodeclarado (A5): isto reduz gravação indevida, não a impede.

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const H = 3_600_000
const ha = (ms: number) => new Date(AGORA.getTime() - ms)
const MODELOS = ['tenant', 'campanha', 'eventoCampanha', 'confirmacaoLeitura', 'feedback', 'campanhaDestaqueItem', 'campanhaConteudoItem', '$transaction', '$executeRaw']
const p = prisma as any
const salvos: Record<string, unknown> = {}
const errOriginal = console.error

let campanhas: Record<string, any>
let eventos: any[]; let confirmacoes: any[]; let feedbacks: any[]
let consultasProva: any[]; let findManyArgs: any[]

const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenant-A', status: 'ATIVA', data_inicio: null, data_fim: null, sistema: 'erp',
  politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: true, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: true, evento_conclusao: 'fim',
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  ...extra,
})
const dentro = (d: Date, f?: { gte?: Date; lte?: Date }) => !f || ((!f.gte || d >= f.gte) && (!f.lte || d <= f.lte))

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  console.error = () => undefined
  for (const m of MODELOS) salvos[m] = p[m]
  campanhas = { c1: CAMP(), c2: CAMP({ id: 'c2' }) }
  eventos = []; confirmacoes = []; feedbacks = []; consultasProva = []; findManyArgs = []
  p.tenant = { findUnique: async (a: any) => ({ 'pk-A': { id: 'tenant-A', status: 'ACTIVE' }, 'pk-B': { id: 'tenant-B', status: 'ACTIVE' } } as any)[a.where.public_key] ?? null }
  p.campanha = {
    findUnique: async (a: any) => campanhas[a.where.id] ?? null,
    findMany: async (a: any) => { findManyArgs.push(a); return Object.values(campanhas) },
  }
  p.eventoCampanha = {
    findFirst: async (a: any) => {
      const w = a.where
      if (w.criado_em) consultasProva.push(a)
      return eventos.find(e => e.campanha_id === w.campanha_id && (w.usuario_id === undefined || e.usuario_id === w.usuario_id)
        && (!w.tipo_evento || e.tipo_evento === w.tipo_evento) && dentro(e.criado_em, w.criado_em)) ?? null
    },
    create: async (a: any) => { const e = { id: `e${eventos.length + 1}`, criado_em: new Date(), ...a.data }; eventos.push(e); return e },
  }
  p.confirmacaoLeitura = {
    findFirst: async (a: any) => confirmacoes.find(c => c.campanha_id === a.where.campanha_id && c.usuario_id === a.where.usuario_id) ?? null,
    create: async (a: any) => { const c = { id: 'conf1', criado_em: new Date(), ...a.data }; confirmacoes.push(c); return c },
  }
  p.feedback = {
    findFirst: async (a: any) => feedbacks.find(f => f.campanha_id === a.where.campanha_id && f.usuario_id === a.where.usuario_id && f.tipo_avaliacao === a.where.tipo_avaliacao) ?? null,
    create: async (a: any) => { const f = { id: 'fb1', criado_em: new Date(), ...a.data }; feedbacks.push(f); return f },
    upsert: async (a: any) => { const f = { id: 'fb2', criado_em: new Date(), ...a.create }; feedbacks.push(f); return f },
  }
  p.campanhaDestaqueItem = { findUnique: async (a: any) => (a.where.id === 'd1' ? { id: 'd1', campanha_id: 'c1' } : null) }
  p.campanhaConteudoItem = { findUnique: async () => null }
  p.$transaction = async (fn: any) => fn(p)
  p.$executeRaw = async () => 0 // A4: lock advisory (sem banco, no-op)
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
const B = (extra: Record<string, unknown> = {}) => ({ public_key: 'pk-A', campanha_id: 'c1', usuario_id: 'u1', ...extra })
const evento = (tipo: string, extra: Record<string, unknown> = {}) => chamar(registrarEvento, B({ tipo_evento: tipo, ...extra }))
const feedback = (extra: Record<string, unknown> = {}) => chamar(registrarFeedback, B({ nota: 9, ...extra }))
const confirmar = (extra: Record<string, unknown> = {}) => chamar(registrarConfirmacao, B(extra))
const utilidade = (extra: Record<string, unknown> = {}) => chamar(registrarUtilidadeDestaque, B({ destaque_item_id: 'd1', util: true, ...extra }))
const vista = (quando: Date, extra: Record<string, unknown> = {}) => eventos.push({ campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'visualizacao', criado_em: quando, ...extra })
const persistido = () => eventos.length + confirmacoes.length + feedbacks.length
const MSG_SEM_EXIBICAO = 'Esta campanha não está mais disponível para novas respostas.'

describe('A3 helper puro: classificação e janela de prova', () => {
  const d = (s: string) => new Date(s)
  test('classifica rascunho, início futuro, ativa em vigência, inativa e vencida (bordas inclusivas)', () => {
    const c = (status: string, data_inicio: Date | null = null, data_fim: Date | null = null) => classificarCampanhaParaGravacao({ status, data_inicio, data_fim }, AGORA)
    assert.equal(c('RASCUNHO'), 'indisponivel')
    assert.equal(c('INATIVA', new Date(AGORA.getTime() + 1)), 'indisponivel')
    assert.equal(c('ATIVA', new Date(AGORA.getTime() + 1)), 'indisponivel')
    assert.equal(c('ATIVA'), 'vigente')
    assert.equal(c('ATIVA', AGORA, AGORA), 'vigente', 'início e fim iguais a agora ainda estão em vigência')
    assert.equal(c('ATIVA', null, new Date(AGORA.getTime() - 1)), 'encerrada')
    assert.equal(c('INATIVA'), 'encerrada')
  })
  test('janela: 24h para trás, limitada pela vigência; vazia quando não há interseção', () => {
    assert.deepEqual(janelaProvaExibicao({ data_inicio: null, data_fim: null }, AGORA), { gte: ha(JANELA_CONCLUSAO_MS), lte: AGORA })
    assert.deepEqual(janelaProvaExibicao({ data_inicio: ha(2 * H), data_fim: ha(1 * H) }, AGORA), { gte: ha(2 * H), lte: ha(1 * H) })
    assert.equal(janelaProvaExibicao({ data_inicio: null, data_fim: ha(25 * H) }, AGORA), null)
    assert.equal(janelaProvaExibicao({ data_inicio: d('2026-07-10T12:00:00.001Z'), data_fim: null }, AGORA), null)
  })
})

describe('A3: campanha ATIVA em vigência mantém o comportamento (sem consulta extra, anonimato preservado)', () => {
  test('evento anônimo e identificado, confirmação, feedback e utilidade gravam, sem consulta de prova', async () => {
    assert.equal((await evento('visualizacao', { usuario_id: undefined })).status, 201)
    assert.equal((await evento('visualizacao')).status, 201)
    assert.equal((await evento('clique_cta')).status, 201)
    assert.equal((await feedback()).status, 201)
    assert.equal((await confirmar()).status, 201)
    assert.equal((await utilidade()).status, 201)
    assert.equal(eventos.length, 3); assert.equal(confirmacoes.length, 1); assert.equal(feedbacks.length, 2)
    assert.equal(consultasProva.length, 0)
  })
  test('usuário obrigatório continua sendo erro de contrato em feedback e confirmação', async () => {
    assert.deepEqual((await feedback({ usuario_id: undefined })).corpo, { erro: 'usuario_id é obrigatório.' })
    assert.deepEqual((await confirmar({ usuario_id: undefined })).corpo, { erro: 'usuario_id é obrigatório.' })
    campanhas.c1 = CAMP({ status: 'RASCUNHO' })
    assert.equal((await feedback({ usuario_id: undefined })).status, 400)
  })
})

describe('A3: RASCUNHO e início futuro recusam, sem bypass por histórico', () => {
  for (const [nome, extra] of [['rascunho', { status: 'RASCUNHO' }], ['início futuro', { data_inicio: new Date(AGORA.getTime() + H) }]] as const) {
    test(`${nome}: 404/400/404/400 e nada persiste, mesmo com visualização anterior`, async () => {
      campanhas.c1 = CAMP(extra); vista(ha(1 * H)); const antes = persistido()
      assert.equal((await evento('clique_cta')).status, 404)
      assert.equal((await evento('visualizacao', { usuario_id: undefined })).status, 404)
      assert.equal((await confirmar()).status, 404)
      assert.equal((await feedback()).status, 400)
      assert.equal((await utilidade()).status, 400)
      assert.equal(persistido(), antes)
    })
  }
})

describe('A3: INATIVA ou vencida impede nova visualização e interação não iniciada', () => {
  for (const [nome, extra] of [['inativa', { status: 'INATIVA' }], ['vencida', { data_fim: ha(30 * 60_000) }]] as const) {
    test(`${nome}: nova visualização e eventos anônimos/sem prova não persistem (201 silencioso)`, async () => {
      campanhas.c1 = CAMP(extra)
      assert.deepEqual((await evento('visualizacao', { usuario_id: undefined })).corpo, { ok: true, etapa_concluida: false })
      assert.equal((await evento('clique_cta', { usuario_id: undefined })).status, 201)
      assert.equal((await evento('dispensa')).status, 201, 'identificado sem prova')
      assert.equal(eventos.length, 0)
    })
    test(`${nome}: nova visualização não persiste mesmo havendo prova anterior (não renova a janela)`, async () => {
      campanhas.c1 = CAMP(extra); vista(ha(2 * H)); const antes = eventos.length
      assert.equal((await evento('visualizacao')).status, 201)
      assert.equal(eventos.length, antes)
    })
    test(`${nome}: feedback, confirmação e utilidade sem prova dão 409 e não gravam`, async () => {
      campanhas.c1 = CAMP(extra)
      for (const r of [await feedback(), await confirmar(), await utilidade()]) {
        assert.equal(r.status, 409); assert.deepEqual(r.corpo, { erro: MSG_SEM_EXIBICAO })
      }
      assert.equal(persistido(), 0)
    })
  }
})

describe('A3: conclusão legítima de exibição anterior após inativação/vencimento', () => {
  test('inativa com visualização 2h antes: feedback, confirmação, utilidade e eventos de ação/encerramento gravam', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' }); vista(ha(2 * H))
    assert.equal((await feedback()).status, 201)
    assert.equal((await confirmar()).status, 201)
    assert.equal((await utilidade()).status, 201)
    for (const t of ['clique_cta', 'interacao_badge', 'dispensa', 'fechamento_manual']) assert.equal((await evento(t)).status, 201, t)
    assert.equal(feedbacks.length, 2); assert.equal(confirmacoes.length, 1); assert.equal(eventos.length, 1 + 4)
    assert.equal(consultasProva.length, 7, 'uma consulta de prova por gravação, só neste caminho')
  })
  test('vencida: vale visualização dentro da vigência; visualização após data_fim não serve de prova', async () => {
    campanhas.c1 = CAMP({ data_fim: ha(1 * H) }); vista(ha(2 * H))
    assert.equal((await feedback()).status, 201)
    eventos.length = 0; feedbacks.length = 0; vista(ha(30 * 60_000)) // depois do fim: inelegível
    assert.equal((await feedback()).status, 409)
  })
  test('visualização antes de data_inicio não conta como prova', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA', data_inicio: ha(3 * H) }); vista(ha(4 * H))
    assert.equal((await feedback()).status, 409)
  })
})

describe('A3: fronteira de 24h e visualização futura', () => {
  test('exatamente 24h antes é aceita (inclusivo); 24h + 1ms é recusada', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' }); vista(ha(JANELA_CONCLUSAO_MS))
    assert.equal((await feedback()).status, 201)
    eventos.length = 0; feedbacks.length = 0; vista(ha(JANELA_CONCLUSAO_MS + 1))
    assert.equal((await feedback()).status, 409)
  })
  test('visualização com data futura não é prova', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' }); vista(new Date(AGORA.getTime() + 1))
    assert.equal((await confirmar()).status, 409)
  })
})

describe('A3: identidade, campanha e tenant diferentes não aproveitam a prova', () => {
  test('visualização de outro usuário ou de outra campanha não serve', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' })
    vista(ha(1 * H), { usuario_id: 'u2' }); vista(ha(1 * H), { campanha_id: 'c2' })
    assert.equal((await feedback()).status, 409)
    assert.equal((await evento('clique_cta')).status, 201)
    assert.equal(eventos.filter(e => e.tipo_evento === 'clique_cta').length, 0)
  })
  test('public_key de outro tenant segue recusada como antes (tenant resolvido antes da regra)', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' }); vista(ha(1 * H))
    assert.equal((await evento('clique_cta', { public_key: 'pk-B' })).status, 404)
    assert.equal((await feedback({ public_key: 'pk-B' })).status, 400)
    assert.equal((await confirmar({ public_key: 'pk-B' })).status, 404)
    assert.equal((await feedback({ public_key: 'inexistente' })).status, 400)
    assert.equal(persistido(), 1, 'só a visualização semeada')
  })
})

describe('A3: política 24h e dono dos itens preservados', () => {
  test('inativa com visualização e fechamento_manual recentes: a conclusão iniciada ainda grava (24h não bloqueia)', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA', politica_reexibicao: 'reexibir_a_cada_24h', exige_confirmacao_leitura: false })
    vista(ha(2 * H)); eventos.push({ campanha_id: 'c1', usuario_id: 'u1', tipo_evento: 'fechamento_manual', criado_em: ha(1 * H) })
    assert.equal((await feedback()).status, 201)
  })
  test('ativa em 24h: resposta após visualização da exibição atual grava; resposta já persistida bloqueia (409 de reexibição)', async () => {
    campanhas.c1 = CAMP({ politica_reexibicao: 'reexibir_a_cada_24h', exige_confirmacao_leitura: false })
    vista(ha(1 * H))
    assert.equal((await feedback()).status, 201)
    const r = await feedback(); assert.equal(r.status, 409); assert.match(r.corpo.erro, /exibida recentemente/)
  })
  test('item de destaque de outra campanha continua recusado pela validação existente (inativa com prova)', async () => {
    campanhas.c1 = CAMP({ status: 'INATIVA' }); vista(ha(1 * H))
    assert.equal((await utilidade({ destaque_item_id: 'd-outra' })).status, 400)
    assert.equal((await evento('clique_cta', { destaque_item_id: 'd-outra' })).status, 400)
  })
})

describe('A3: conclusao-evento só conclui campanha em vigência', () => {
  test('o filtro inclui status ATIVA e vigência com bordas inclusivas, calculada com o instante atual', async () => {
    const r = await chamar(registrarConclusaoEvento, { public_key: 'pk-A', evento: 'fim', sistema: 'erp', usuario_id: 'u1' })
    assert.equal(r.status, 201)
    const where = findManyArgs[0].where
    assert.equal(where.status, 'ATIVA'); assert.equal(where.tenant_id, 'tenant-A')
    assert.deepEqual(where.AND, [
      { OR: [{ data_inicio: null }, { data_inicio: { lte: AGORA } }] },
      { OR: [{ data_fim: null }, { data_fim: { gte: AGORA } }] },
    ])
  })
})
