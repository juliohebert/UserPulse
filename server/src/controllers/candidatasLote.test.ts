import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { buscarCandidatas } from './widget'
import { verificarHistoricoPorRegra, verificarHistoricoPorRegraEmLote } from '../lib/reexibicaoHistorico'
import { emularHistoricoEmLote, type LerHistorico } from './historicoLoteFake'

// GET /api/widget/candidatas sem N+1: total de consultas constante e mesmas decisões da avaliação por campanha.
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', 'eventoUsuario']
const salvos: Record<string, unknown> = {}
const AGORA = new Date()
const antes = (horas: number) => new Date(AGORA.getTime() - horas * 3_600_000)
const regra = (tela: string) => ({ modo_identificacao: 'sistema_tela', tela, url_contem: null, data_cy: null })
const POLITICAS = ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_apos_dias', 'reexibir_a_cada_24h']
const camp = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `c${i}`, tenant_id: 'tenantA', sistema: 'erp', politica_reexibicao: POLITICAS[i % 4], reexibir_apos_dias: 3, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: i % 3 === 0, feedback_habilitado: true, tipo_avaliacao_feedback: i % 2 ? 'nps' : 'csat',
  encerrar_apos_evento: true, evento_conclusao: `fim${i}`, url_botao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [] as string[], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  destaques: [{ id: `d${i}`, url_botao: null }], conteudos: [], regras: [regra('home'), regra('perfil')], ...extra,
})

// Histórico varia por campanha: tipo de linha, idade e marcador de regra.
const ler: LerHistorico = (modelo, where) => {
  if (where.usuario_id !== 'u1') return []
  const i = Number(where.campanha_id.slice(1))
  const alvo = modelo === 'feedback' ? 1 : modelo === 'confirmacaoLeitura' ? 2 : where.tipo_evento === 'fechamento_manual' ? 3 : 0
  if ((i + alvo) % 5 > 1) return []
  const marcadores = [null, { __up_regra: 'st|home' }, { __up_regra: '' }, { __up_regra: 7 }, { __up_regra: 'outra' }]
  return [{ criado_em: antes(i % 7 === 0 ? 100 : 2), contexto: marcadores[(i + alvo) % marcadores.length] }]
}

let consultas: string[] = []
function instalar(campanhas: unknown[], eventos: unknown[] = [], respondidos: string[] = []) {
  const conta = (nome: string, retorno: (a: any) => unknown) => async (a: any) => { consultas.push(nome); return retorno(a) }
  p.tenant = { findUnique: conta('tenant', () => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null })) }
  p.campanha = { findMany: conta('campanha', () => campanhas) }
  p.eventoUsuario = { groupBy: conta('conclusao', () => eventos) }
  p.feedback = {
    findMany: conta('feedback', a => (a.where.tipo_avaliacao === 'utilidade_destaque'
      ? respondidos.filter(id => a.where.destaque_item_id.in.includes(id)).map(id => ({ destaque_item_id: id }))
      : ler('feedback', a.where))),
  }
  p.eventoCampanha = { findMany: conta('evento', a => ler('eventoCampanha', a.where)) }
  p.confirmacaoLeitura = { findMany: conta('confirmacao', a => ler('confirmacaoLeitura', a.where)) }
  p.$queryRaw = async (s: TemplateStringsArray, ...v: unknown[]) => { consultas.push('lote'); return emularHistoricoEmLote(s, v, ler) }
}
async function chamar(usuario_id = 'u1', contexto: Record<string, unknown> = {}) {
  const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }
  await buscarCandidatas({ query: { public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id, ...contexto } } as any, r)
  assert.equal(r.code, 200)
  return r.body as any[]
}

beforeEach(() => { consultas = []; for (const m of [...MODELOS, '$queryRaw']) salvos[m] = p[m] })
afterEach(() => { for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

describe('GET /candidatas em lote', () => {
  test('quantidade de consultas não cresce com N', async () => {
    for (const n of [1, 10, 100]) {
      consultas = []
      instalar(Array.from({ length: n }, (_, i) => camp(i + 1)))
      await chamar('u2')
      assert.deepEqual(consultas.sort(), ['campanha', 'conclusao', 'feedback', 'lote', 'lote', 'lote', 'tenant'], `N=${n}`)
    }
  })

  test('mesmas regras bloqueadas que a avaliação campanha a campanha', async () => {
    const campanhas = Array.from({ length: 60 }, (_, i) => camp(i + 1))
    instalar(campanhas)
    const lote = await verificarHistoricoPorRegraEmLote(campanhas, 'u1', AGORA)
    for (const c of campanhas) assert.deepEqual(lote.get(c.id), await verificarHistoricoPorRegra(c, c.regras, 'u1', AGORA), c.id)
    assert.ok([...lote.values()].some(v => v.length === 0) && [...lote.values()].some(v => v.length > 0))
  })

  test('conclusão: evento certo, sistema literal sem caixa e contexto; destaques por campanha; ordem preservada', async () => {
    const ev = (evento: string, sistema = 'ERP', perfil: string | null = null) => ({ sistema, evento, cliente_id: null, unidade_id: null, perfil, usuario_tipo: null, estado: null })
    instalar(
      [camp(1), camp(2), camp(3, { segmentar_perfis: ['Admin'] }), camp(4, { segmentar_perfis: ['Admin'] }), camp(5, { sistema: 'e_p' }), camp(6, { encerrar_apos_evento: false })],
      // c1 e c4 concluídas; c2 tem outro evento; c3 outro perfil; c5 só casaria por curinga; c6 não encerra por evento.
      [ev('fim1'), ev('FIM2'), ev('fim3', 'erp', 'Outro'), ev('fim4', 'erp', ' admin '), ev('fim5', 'erp'), ev('fim6')],
      ['d6', 'd3', 'd1'],
    )
    const corpo = await chamar('u2', { perfil: 'Admin' })
    assert.deepEqual(corpo.map(c => [c.id, c.destaques_respondidos]), [['c2', undefined], ['c3', ['d3']], ['c5', undefined], ['c6', ['d6']]])
  })
})
