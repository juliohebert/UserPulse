import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { avaliarElegibilidadeCampanha } from '../lib/campanhaElegibilidade'

// REF-012 — lacunas de caracterização da disputa por prioridade, escritas ANTES da modularização:
// empate de prioridade (criado_em maior/igual/menor), prioridade menor, ordem de avaliação dos concorrentes
// (o primeiro que ranqueia e NÃO está bloqueado vence) e ordem das consultas de histórico por concorrente.

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const DIA = 86_400_000
const MODELOS = ['campanha', 'eventoCampanha', 'feedback', 'confirmacaoLeitura', 'eventoUsuario']
const p = prisma as any
const salvos: Record<string, unknown> = {}
beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: AGORA }); for (const m of MODELOS) salvos[m] = p[m]; delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS })
afterEach(() => { mock.timers.reset(); for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', nome_interno: 'Alvo', titulo: 'T', status: 'ATIVA', sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
  gatilho: 'ao_abrir_tela', evento: null, data_inicio: null, data_fim: null, prioridade: 3, criado_em: AGORA, politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null,
  exige_confirmacao_leitura: false, tipo_avaliacao_feedback: 'nps', encerrar_apos_evento: false, evento_conclusao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }], ...extra,
})

async function rodar(rivais: any[], vistos: string[] = [], entrada: any = { sistema: 'erp', tela: 'home', usuario_id: 'u1' }) {
  const chamadas: string[] = []
  const resp: Record<string, (a: any) => unknown> = {
    'campanha.findFirst': () => CAMP(),
    'campanha.findMany': () => rivais,
    'eventoCampanha.findFirst': a => (vistos.includes(a.where.campanha_id) ? { criado_em: AGORA } : null),
  }
  for (const m of MODELOS) p[m] = new Proxy({}, { get: (_t, metodo: string) => async (a: any) => { chamadas.push(`${m}.${metodo}:${a?.where?.campanha_id ?? ''}`); return resp[`${m}.${metodo}`]?.(a) ?? null } })
  const r = await avaliarElegibilidadeCampanha('c1', 'tenantA', entrada)
  return { r: r!, chamadas }
}

describe('elegibilidade: desempate e ordem de avaliação dos concorrentes', () => {
  test('prioridade igual: criado_em maior ranqueia primeiro; igual ou menor não', async () => {
    assert.equal((await rodar([CAMP({ id: 'c2', criado_em: new Date(AGORA.getTime() + 1) })])).r.campanha_concorrente?.id, 'c2')
    assert.equal((await rodar([CAMP({ id: 'c2', criado_em: AGORA })])).r.campanha_concorrente, null)
    assert.equal((await rodar([CAMP({ id: 'c2', criado_em: new Date(AGORA.getTime() - DIA) })])).r.campanha_concorrente, null)
  })

  test('prioridade menor nunca concorre; maior concorre mesmo criada antes', async () => {
    assert.equal((await rodar([CAMP({ id: 'c2', prioridade: 2, criado_em: new Date(AGORA.getTime() + DIA) })])).r.campanha_concorrente, null)
    const r = (await rodar([CAMP({ id: 'c2', prioridade: 4, criado_em: new Date(AGORA.getTime() - DIA) })])).r
    assert.equal(r.campanha_concorrente?.motivo, 'Prioridade 4 > 3')
    assert.equal(r.exibiria, false)
    assert.equal(r.elegivel, true)
  })

  test('concorrentes são avaliados na ordem recebida; o primeiro não bloqueado vence', async () => {
    const a = CAMP({ id: 'c2', prioridade: 9 }), b = CAMP({ id: 'c3', prioridade: 8 }), c = CAMP({ id: 'c4', prioridade: 7 })
    const r1 = await rodar([a, b, c], ['c2'])
    assert.equal(r1.r.campanha_concorrente?.id, 'c3')
    assert.deepEqual(r1.chamadas.filter(x => x.startsWith('eventoCampanha.findFirst')), ['eventoCampanha.findFirst:c1', 'eventoCampanha.findFirst:c2', 'eventoCampanha.findFirst:c3'])
    const r2 = await rodar([a, b, c], ['c2', 'c3', 'c4'])
    assert.equal(r2.r.campanha_concorrente, null)
    assert.equal(r2.r.exibiria, true)
    assert.deepEqual(r2.chamadas.filter(x => x.startsWith('eventoCampanha.findFirst')), ['eventoCampanha.findFirst:c1', 'eventoCampanha.findFirst:c2', 'eventoCampanha.findFirst:c3', 'eventoCampanha.findFirst:c4'])
  })

  test('concorrente que não ranqueia é descartado sem consultar o histórico dele', async () => {
    const r = await rodar([CAMP({ id: 'c2', prioridade: 1 }), CAMP({ id: 'c3', prioridade: 9 })])
    assert.equal(r.r.campanha_concorrente?.id, 'c3')
    assert.ok(!r.chamadas.some(x => x.endsWith(':c2') && x.startsWith('eventoCampanha')))
  })
})
