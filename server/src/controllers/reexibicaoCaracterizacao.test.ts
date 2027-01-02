import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import {
  avaliarPoliticaReexibicao, avaliarReexibicaoA24h, avaliarReexibicaoPorDias, fonteReferenciaReexibicao,
  dataMaisRecentePorRegra, chaveRegraDoContexto, filtroFeedbackGeralReexibicao, listaContemInsensitive,
  buscarHistoricoReexibicao24h, buscarCampanha, buscarCandidatas, registrarFeedback,
  POLITICA_REEXIBIR_A_CADA_24H, INTERVALO_REEXIBICAO_24H_MS, TIPO_EVENTO_FECHAMENTO_MANUAL,
} from './widget'
import { testarElegibilidade } from './campanhas'
import { emularHistoricoEmLote } from './historicoLoteFake'

// REF-001 — TESTES DE CARACTERIZAÇÃO da política de reexibição.
// Foram escritos e fixados ANTES da extração do módulo (ARQ-002/M2) e NÃO mudam com ela:
// o resultado precisa ser idêntico antes e depois. Sem banco (Prisma substituído), relógio
// congelado, dados sintéticos. Cada cenário registra status HTTP + corpo + TODAS as consultas
// Prisma (modelo, método, args exatos); o conjunto é comparado por hash com o capturado no
// código pré-refatoração. Para regenerar conscientemente (só se a regra mudar de propósito):
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/reexibicaoCaracterizacao.test.ts

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const H = 3_600_000
const D = 24 * H
const antes = (ms: number) => new Date(AGORA.getTime() - ms)
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (_k, x) => (x instanceof Date ? `D:${x.toISOString()}` : x === undefined ? '__undef__' : x))).digest('hex')

// ───────────────────────── A. funções puras: matriz exaustiva ─────────────────────────
describe('A. funções puras da política (matriz exaustiva)', () => {
  const POLITICAS = ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_apos_dias', POLITICA_REEXIBIR_A_CADA_24H, '', 'desconhecida']
  const FLAGS = [{ exige_confirmacao_leitura: false, feedback_habilitado: true }, { exige_confirmacao_leitura: true, feedback_habilitado: false }, { exige_confirmacao_leitura: false, feedback_habilitado: false }, { exige_confirmacao_leitura: true, feedback_habilitado: true }]
  const DIAS: Array<[number | null, number | null]> = [[null, null], [3, null], [null, 5], [0, 7], [3, 5], [-1, null]]
  const DATAS: Array<Date | null> = [null, antes(1), antes(30 * 60_000), antes(23 * H + 59 * 60_000), antes(24 * H - 1), antes(24 * H), antes(24 * H + 1), antes(2 * D), antes(3 * D), antes(5 * D), antes(30 * D)]

  function tabela() {
    const linhas: unknown[] = []
    for (const politica_reexibicao of POLITICAS) for (const f of FLAGS) for (const [reexibir_apos_dias, intervalo_reexibicao_dias] of DIAS) {
      const camp = { politica_reexibicao, reexibir_apos_dias, intervalo_reexibicao_dias, ...f }
      linhas.push(fonteReferenciaReexibicao(camp))
      for (const ultimaVisualizacao of DATAS) for (const ultimoFeedback of [null, antes(2 * H), antes(4 * D)]) for (const ultimaConfirmacao of [null, antes(2 * H), antes(4 * D)]) for (const ultimoFechamento of [undefined, null, antes(5 * 60_000), antes(25 * H)]) {
        linhas.push(avaliarPoliticaReexibicao(camp, { ultimaVisualizacao, ultimoFeedback, ultimaConfirmacao, ultimoFechamento }, AGORA))
      }
    }
    for (const dias of [null, 0, -2, 1, 2, 3]) for (const ref of DATAS) for (const fonte of ['confirmacao', 'feedback', 'visualizacao'] as const) linhas.push(avaliarReexibicaoPorDias(dias, ref, AGORA, fonte))
    for (const a of DATAS) for (const b of DATAS) linhas.push(avaliarReexibicaoA24h({ ultimaVisualizacao: a, ultimoFeedback: b, ultimaConfirmacao: null, ultimoFechamento: antes(5 * 60_000) }, AGORA))
    return linhas
  }

  test('decisões e mensagens idênticas às capturadas antes da refatoração (hash da matriz)', () => {
    const t = tabela()
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS ${t.length} ${sha(t)}`)
    assert.equal(t.length, GOLDEN.puras.n)
    assert.equal(sha(t), GOLDEN.puras.hash)
  })

  test('auxiliares: chave de regra, data mais recente por regra, filtro do feedback geral, comparação de listas', () => {
    const linhas = [{ criado_em: antes(H), contexto: { __up_regra: 'a' } }, { criado_em: antes(2 * H), contexto: null }, { criado_em: antes(3 * H), contexto: { __up_regra: 'b' } }, { criado_em: antes(4 * H), contexto: [] }]
    const saida = [
      ['a', 'b', 'c', ''].map(k => dataMaisRecentePorRegra(linhas, k)), dataMaisRecentePorRegra([], 'a'),
      [null, undefined, 1, 'x', [], {}, { __up_regra: '' }, { __up_regra: 'r' }, { __up_regra: 5 }].map(chaveRegraDoContexto),
      filtroFeedbackGeralReexibicao('c1', 'u1', 'csat'), filtroFeedbackGeralReexibicao('c1', 'u1', 'nps'),
      [['A', ' a '], [['Perfil_X'], 'perfil_x'], [['a'], null], [[], 'a'], [['a'], '  '], [[' B '], 'b']].map(([l, v]) => listaContemInsensitive(([] as string[]).concat(l as string[]), v as string | null)),
      INTERVALO_REEXIBICAO_24H_MS, TIPO_EVENTO_FECHAMENTO_MANUAL, POLITICA_REEXIBIR_A_CADA_24H,
    ]
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_AUX ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN.aux)
  })

  test('mensagens de bloqueio legíveis (contrato com o widget/painel)', () => {
    const c = { politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null, intervalo_reexibicao_dias: null, exige_confirmacao_leitura: false, feedback_habilitado: true }
    const sem = { ultimaVisualizacao: null, ultimoFeedback: null, ultimaConfirmacao: null }
    assert.deepEqual(avaliarPoliticaReexibicao(c, { ...sem, ultimaVisualizacao: antes(H) }, AGORA), { bloqueado: true, motivo: 'Campanha já exibida para este usuário.' })
    assert.deepEqual(avaliarPoliticaReexibicao({ ...c, politica_reexibicao: 'ate_responder_ou_confirmar' }, { ...sem, ultimoFeedback: antes(H) }, AGORA), { bloqueado: true, motivo: 'Campanha já respondida por este usuário.' })
    assert.deepEqual(avaliarPoliticaReexibicao({ ...c, politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: true }, { ...sem, ultimaConfirmacao: antes(H) }, AGORA), { bloqueado: true, motivo: 'Campanha já confirmada por este usuário.' })
    assert.deepEqual(avaliarPoliticaReexibicao({ ...c, politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 3 }, { ...sem, ultimoFeedback: antes(D) }, AGORA), { bloqueado: true, motivo: 'Campanha já respondida. Disponível novamente em 2 dia(s).' })
    assert.deepEqual(avaliarPoliticaReexibicao({ ...c, politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H }, { ...sem, ultimoFechamento: antes(5 * 60_000) }, AGORA), { bloqueado: true, motivo: 'Campanha exibida recentemente. Disponível novamente em até 24 hora(s).' })
    assert.deepEqual(avaliarPoliticaReexibicao({ ...c, politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H }, { ...sem, ultimoFechamento: antes(24 * H) }, AGORA), { bloqueado: false })
  })
})

// ───────────────────────── B. handlers HTTP com Prisma substituído ─────────────────────────
type Chamada = { modelo: string; metodo: string; args: unknown }
const p = prisma as any
let chamadas: Chamada[] = []
const originais: Record<string, unknown> = {}

function stub(modelo: string, metodo: string, retorno: (a: any) => unknown) {
  p[modelo][metodo] = async (args: any) => { chamadas.push({ modelo, metodo, args }); return retorno(args) }
}
const respostaFake = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }

interface Hist { viz?: Date | null; fech?: Date | null; fb?: Date | null; conf?: Date | null }
const camp = (extra: Record<string, unknown>) => ({
  id: 'c1', tenant_id: 'tenantA', status: 'ATIVA', ativo: true, sistema: 'erp', slug: 'camp-1', gatilho: 'ao_abrir_tela', evento: null, modo_identificacao: 'sistema_tela',
  tela: 'home', url_contem: null, data_cy: null, data_inicio: null, data_fim: null, prioridade: 0, criado_em: AGORA,
  politica_reexibicao: 'ate_responder_ou_confirmar', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: false, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: false, evento_conclusao: null, url_botao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  destaques: [], conteudos: [], regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }],
  ...extra,
})

function preparar(c: any, h: Hist) {
  const linha = (d?: Date | null) => (d ? { criado_em: d, contexto: null } : null)
  const dono = (a: any) => a?.where?.usuario_id === 'u1'
  stub('tenant', 'findUnique', () => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null }))
  stub('campanha', 'findUnique', () => c)
  stub('campanha', 'findFirst', () => c)
  stub('campanha', 'findMany', () => [c])
  stub('campanhaDestaqueItem', 'findMany', () => [])
  stub('eventoUsuario', 'findMany', () => [])
  stub('eventoCampanha', 'findFirst', (a) => (dono(a) ? linha(a.where.tipo_evento === 'fechamento_manual' ? h.fech : h.viz) : null))
  stub('eventoCampanha', 'findMany', (a) => { const l = dono(a) ? linha(a.where.tipo_evento === 'fechamento_manual' ? h.fech : h.viz) : null; return l ? [l] : [] })
  stub('feedback', 'findFirst', (a) => (dono(a) ? linha(h.fb) : null))
  stub('feedback', 'findMany', (a) => { const l = dono(a) ? linha(h.fb) : null; return l ? [l] : [] })
  stub('feedback', 'create', (a) => ({ id: 'f1', ...a.data }))
  stub('confirmacaoLeitura', 'findFirst', (a) => (dono(a) ? linha(h.conf) : null))
  stub('confirmacaoLeitura', 'findMany', (a) => { const l = dono(a) ? linha(h.conf) : null; return l ? [l] : [] })
  p.$transaction = async (fn: (tx: unknown) => unknown) => fn(p)
  p.$executeRaw = async () => 0 // A4: lock advisory (sem banco, no-op)
  p.$queryRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    chamadas.push({ modelo: '$queryRaw', metodo: 'lote', args: { sql: strings.join('?'), values } })
    return emularHistoricoEmLote(strings, values, (modelo, where) => {
      if (where.usuario_id !== 'u1') return []
      const l = linha(modelo === 'feedback' ? h.fb : modelo === 'confirmacaoLeitura' ? h.conf : where.tipo_evento === 'fechamento_manual' ? h.fech : h.viz)
      return l ? [l] : []
    })
  }
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  chamadas = []
  for (const m of ['tenant', 'campanha', 'campanhaDestaqueItem', 'eventoUsuario', 'eventoCampanha', 'feedback', 'confirmacaoLeitura']) originais[m] = { ...p[m] }
  originais.$transaction = p.$transaction
  originais.$executeRaw = p.$executeRaw
  originais.$queryRaw = p.$queryRaw
  process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'qa'
})
afterEach(() => {
  mock.timers.reset()
  for (const [m, v] of Object.entries(originais)) { if (m.startsWith('$')) p[m] = v; else Object.assign(p[m], v) }
  delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
})

const POLS: Array<[string, Record<string, unknown>]> = [
  ['uma_vez', { politica_reexibicao: 'uma_vez_apos_visualizacao' }], ['ate_responder', { politica_reexibicao: 'ate_responder_ou_confirmar' }],
  ['apos_dias', { politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 3 }], ['24h', { politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H }],
]
const VARIANTES: Array<[string, Record<string, unknown>]> = [['feedback', {}], ['confirmacao', { exige_confirmacao_leitura: true, feedback_habilitado: false }]]
const HISTS: Array<[string, Hist]> = [
  ['vazio', {}], ['viz2h', { viz: antes(2 * H) }], ['fb2h', { fb: antes(2 * H) }], ['conf2h', { conf: antes(2 * H) }],
  ['fech5min+viz2h', { viz: antes(2 * H), fech: antes(5 * 60_000) }], ['fb4d', { fb: antes(4 * D) }], ['viz25h', { viz: antes(25 * H) }], ['viz5d', { viz: antes(5 * D) }],
]
const USUARIOS: Array<[string, string | undefined]> = [['identificado-com-historico', 'u1'], ['identificado-sem-historico', 'u2'], ['anonimo', undefined], ['always-show', 'qa']]

type Executor = (c: any, usuario: string | undefined) => Promise<{ code: number; body: unknown }>
const HANDLERS: Record<string, Executor> = {
  buscarCampanha: async (_c, u) => { const r = respostaFake(); await buscarCampanha({ query: { public_key: 'pk', slug: 'camp-1', ...(u ? { usuario_id: u } : {}) } } as any, r); return r },
  buscarCandidatas: async (_c, u) => { const r = respostaFake(); await buscarCandidatas({ query: { public_key: 'pk', sistema: 'erp', tela: 'home', ...(u ? { usuario_id: u } : {}) } } as any, r); return r },
  registrarFeedback: async (_c, u) => { const r = respostaFake(); await registrarFeedback({ body: { public_key: 'pk', campanha_id: 'c1', nota: 9, ...(u ? { usuario_id: u } : {}), sistema: 'erp', tela: 'home' } } as any, r); return r },
  testarElegibilidade: async (_c, u) => { const r = respostaFake(); await testarElegibilidade({ params: { id: 'c1' }, body: { sistema: 'erp', tela: 'home', ...(u ? { usuario_id: u } : {}) }, adminUser: { tenant_id: 'tenantA' } } as any, r); return r },
}

async function varrer(handler: string) {
  const resultados: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }> = []
  for (const [np, pol] of POLS) for (const [nv, variante] of VARIANTES) for (const [nh, hist] of HISTS) for (const [nu, usuario] of USUARIOS) {
    chamadas = []
    const c = camp({ ...pol, ...variante })
    preparar(c, hist)
    const r = await HANDLERS[handler](c, usuario)
    resultados.push({ cenario: `${np}/${nv}/${nh}/${nu}`, code: r.code, body: r.body, chamadas: chamadas.slice() })
  }
  return resultados
}

describe('B. handlers HTTP: status, corpo e consultas Prisma idênticos (hash por handler)', () => {
  for (const handler of Object.keys(HANDLERS)) {
    test(`${handler}: 64 cenários (4 políticas × 2 variantes × 8 históricos × 4 usuários)`, async () => {
      const res = await varrer(handler)
      assert.equal(res.length, 4 * 2 * 8 * 4)
      assert.ok(res.every(r => r.code !== 500), `${handler}: algum cenário caiu em 500 (fixture inválida)`)
      const variedade = new Set(res.map(r => `${r.code}|${JSON.stringify(r.body).length > 0 ? sha(r.body).slice(0, 8) : ''}`)).size
      if (process.env.CARACTERIZACAO_GERAR) console.log(`VARIEDADE_${handler} ${variedade} ${[...new Set(res.map(r => r.code))].join(',')}`)
      assert.ok(variedade >= 4, `cenários pouco variados (${variedade}) — a caracterização não distinguiria regressões`)
      const h = sha(res)
      if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_${handler} ${h}`)
      assert.equal(h, GOLDEN.handlers[handler])
    })
  }

  test('contrato legível: uma_vez + viz2h → 404 "Campanha já exibida para este usuário." (buscarCampanha) e [] (candidatas)', async () => {
    const c = camp({ politica_reexibicao: 'uma_vez_apos_visualizacao' }); preparar(c, { viz: antes(2 * H) })
    const a = await HANDLERS.buscarCampanha(c, 'u1'); assert.deepEqual([a.code, a.body], [404, { erro: 'Campanha já exibida para este usuário.' }])
    const b = await HANDLERS.buscarCandidatas(c, 'u1'); assert.deepEqual(b.body, [])
    const f = await HANDLERS.registrarFeedback(c, 'u1'); assert.equal(f.code, 201, 'a visualização atual não bloqueia a primeira resposta')
  })
  test('contrato legível: feedback já enviado → registrarFeedback 409; usuário anônimo → 400; always-show nunca é bloqueado', async () => {
    const c = camp({}); preparar(c, { fb: antes(2 * H) })
    assert.equal((await HANDLERS.registrarFeedback(c, 'u1')).code, 409)
    assert.equal((await HANDLERS.registrarFeedback(c, undefined)).code, 400)
    assert.equal((await HANDLERS.registrarFeedback(c, 'qa')).code, 201)
    assert.equal(((await HANDLERS.buscarCampanha(c, 'qa')).body as any).always_show_user, true)
  })
  test('isolamento: histórico de u1 não afeta u2; campanha de outro tenant nunca chega à política', async () => {
    const c = camp({ politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H }); preparar(c, { viz: antes(H), fech: antes(60_000) })
    assert.deepEqual((await HANDLERS.buscarCandidatas(c, 'u1')).body, [])
    assert.equal(((await HANDLERS.buscarCandidatas(c, 'u2')).body as any[]).length, 1)
    chamadas = []; preparar({ ...c, tenant_id: 'tenantB' }, { viz: antes(H) })
    assert.equal((await HANDLERS.registrarFeedback(c, 'u1')).code, 400)
    assert.ok(!chamadas.some(x => x.modelo === 'eventoCampanha' || x.modelo === 'feedback'), 'nenhum histórico consultado para campanha de outro tenant')
  })
  test('buscarHistoricoReexibicao24h: 4 consultas com escopo campanha+usuário (e ordem desc) e mapeamento das datas', async () => {
    const c = camp({ politica_reexibicao: POLITICA_REEXIBIR_A_CADA_24H }); preparar(c, { viz: antes(H), fb: antes(2 * H), conf: antes(3 * H), fech: antes(4 * H) })
    chamadas = []
    const h = await buscarHistoricoReexibicao24h({ id: 'c1', tipo_avaliacao_feedback: 'csat' }, 'u1')
    assert.deepEqual(h, { ultimaVisualizacao: antes(H), ultimoFeedback: antes(2 * H), ultimaConfirmacao: antes(3 * H), ultimoFechamento: antes(4 * H) })
    assert.equal(chamadas.length, 4)
    for (const x of chamadas) { assert.equal((x.args as any).where.campanha_id, 'c1'); assert.equal((x.args as any).where.usuario_id, 'u1'); assert.deepEqual((x.args as any).orderBy, { criado_em: 'desc' }) }
    assert.equal((chamadas.find(x => x.modelo === 'feedback')!.args as any).where.tipo_avaliacao, 'csat')
    const h2 = await buscarHistoricoReexibicao24h({ id: 'c1', tipo_avaliacao_feedback: 'nps' }, 'sem-historico')
    assert.deepEqual(h2, { ultimaVisualizacao: null, ultimoFeedback: null, ultimaConfirmacao: null, ultimoFechamento: null })
  })
})

// ───────────────────────── valores dourados (capturados ANTES da refatoração) ─────────────────────────
const GOLDEN = {
  puras: { n: 57487, hash: 'edb572f18f48e546c2a2459761a5072a79232b5f6329ff1f6c23f0bb1f56e88e' },
  aux: '7abe8e1dc4c68e2492a84e9dbc8d57e3bdcd6cc21b0274b47619ad1b17dcff2a',
  handlers: {
    buscarCampanha: '8a164d11072897cf56bc26612c96b7425d2b31cf9a8b9d79451d094463f71692',
    buscarCandidatas: 'a0ecacd2b1827eefca709d268b391d092b563cc94a91e196068e15c4fdfbd305',
    registrarFeedback: '0d943bbe4fbea1067dc66f99a720c93351873a0ed1aa8f4398e2d0cf838806a3',
    testarElegibilidade: 'd376d092f1d617ab3e730aec918ccf75eb0119eded1080e9b3d85a1ae7666f19',
  } as Record<string, string>,
}
