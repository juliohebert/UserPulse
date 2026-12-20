import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import { testarElegibilidade } from './campanhas'

// REF-013 — matriz da política de reexibição na CAMPANHA AVALIADA (4 políticas + vazia/desconhecida x confirmação x
// histórico x always-show x sem usuário), escrita ANTES da extração da decisão. Complementa REF-006/REF-011/REF-012.
// (cabeçalho herdado) CARACTERIZAÇÃO complementar de testarElegibilidade, escrita ANTES da extração. Os 52 cenários
// da REF-006 (campanhasAdminCaracterizacao) não executavam o gating das campanhas CONCORRENTES em três
// políticas nem vários valores de reserva. Aqui: status, corpo e todas as consultas com argumentos.
// Regerar SÓ se a regra mudar: CARACTERIZACAO_GERAR=1 npx tsx --test <este arquivo>

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const DIA = 86_400_000
const ha = (ms: number) => new Date(AGORA.getTime() - ms)
const RECENTE = ha(3_600_000)
const ANTIGO = ha(30 * DIA)
const MODELOS = ['campanha', 'eventoCampanha', 'feedback', 'confirmacaoLeitura', 'eventoUsuario']
const p = prisma as any
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: AGORA }); for (const m of MODELOS) salvos[m] = p[m]; console.error = () => undefined; delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS })
afterEach(() => { mock.timers.reset(); console.error = errOriginal; delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS; for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const regra = (modo: string, extra: Record<string, unknown> = {}) => ({ modo_identificacao: modo, tela: null, url_contem: null, data_cy: null, ordem: 0, ...extra })
const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', nome_interno: 'Alvo', titulo: 'T', status: 'ATIVA', sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
  gatilho: 'ao_abrir_tela', evento: null, data_inicio: null, data_fim: null, prioridade: 0, criado_em: AGORA, politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null,
  exige_confirmacao_leitura: false, tipo_avaliacao_feedback: 'nps', encerrar_apos_evento: false, evento_conclusao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [regra('sistema_tela', { tela: 'home' })], ...extra,
})
const RIVAL = (extra: Record<string, unknown> = {}) => CAMP({ id: 'c2', nome_interno: 'Rival', prioridade: 5, ...extra })
interface Historico { viz?: Date; fb?: Date; conf?: Date; fech?: Date; eventos?: any[] }
interface Cenario { nome: string; alvo?: any; rivais?: any[]; historico?: Record<string, Historico>; body?: Record<string, unknown>; alwaysShow?: string }
const BODY = { sistema: 'erp', tela: 'home', usuario_id: 'u1' }

const cenarios: Cenario[] = []
const HIST: Array<[string, Historico]> = [['nada', {}], ['viu agora', { viz: RECENTE }], ['viu antes', { viz: ANTIGO }], ['respondeu agora', { fb: RECENTE }], ['respondeu antes', { fb: ANTIGO }], ['confirmou agora', { conf: RECENTE }], ['confirmou antes', { conf: ANTIGO }], ['fechou agora', { viz: RECENTE, fech: RECENTE }], ['fechou antes', { viz: ANTIGO, fech: ANTIGO }], ['viu e respondeu', { viz: ANTIGO, fb: RECENTE }], ['tudo', { viz: ANTIGO, fb: ANTIGO, conf: RECENTE }]]
for (const politica of ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_a_cada_24h', 'reexibir_apos_dias', '', 'desconhecida']) {
  for (const exige of [false, true]) for (const tipo of ['nps', 'csat']) for (const dias of [null, 0, 5]) for (const [nome, h] of HIST) {
    if (politica !== 'reexibir_apos_dias' && dias !== null) continue
    cenarios.push({ nome: `alvo ${politica || '(vazia)'} conf=${exige} ${tipo} dias=${dias} ${nome}`, alvo: CAMP({ politica_reexibicao: politica, exige_confirmacao_leitura: exige, tipo_avaliacao_feedback: tipo, reexibir_apos_dias: dias }), historico: { c1: h } })
  }
}
for (const politica of ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_a_cada_24h', 'reexibir_apos_dias']) {
  cenarios.push({ nome: `alvo ${politica}: always-show`, alvo: CAMP({ politica_reexibicao: politica, reexibir_apos_dias: 5 }), historico: { c1: { viz: RECENTE, fb: RECENTE } }, alwaysShow: 'u1' })
  cenarios.push({ nome: `alvo ${politica}: sem usuário`, alvo: CAMP({ politica_reexibicao: politica, reexibir_apos_dias: 5 }), body: { sistema: 'erp', tela: 'home' } })
  cenarios.push({ nome: `alvo ${politica}: bloqueado por política não consulta rivais mas segue critérios`, alvo: CAMP({ politica_reexibicao: politica, reexibir_apos_dias: 5 }), historico: { c1: { viz: RECENTE } }, rivais: [RIVAL()] })
}
cenarios.push({ nome: 'alvo reexibir_apos_dias: intervalo exatamente transcorrido', alvo: CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 30 }), historico: { c1: { viz: ANTIGO } } })
cenarios.push({ nome: 'alvo reexibir_apos_dias: um dia antes do intervalo', alvo: CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 31 }), historico: { c1: { viz: ANTIGO } } })
cenarios.push({ nome: 'alvo reexibir_apos_dias: dias negativo', alvo: CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: -2 }), historico: { c1: { viz: RECENTE } } })
cenarios.push({ nome: 'alvo com usuário só de espaços', body: { sistema: 'erp', tela: 'home', usuario_id: '   ' } })
cenarios.push({ nome: 'alvo com usuário de outro tenant/campanha: histórico de outra campanha não conta', historico: { c9: { viz: RECENTE } } })

async function executar(c: Cenario) {
  const chamadas: unknown[] = []
  const de = (w: any) => c.historico?.[w?.campanha_id] ?? {}
  const em = (d?: Date) => (d ? { criado_em: d } : null)
  const respostas: Record<string, (a: any) => unknown> = {
    'campanha.findFirst': () => c.alvo ?? CAMP(),
    'campanha.findMany': () => c.rivais ?? [],
    'eventoCampanha.findFirst': a => em(a.where.tipo_evento === 'visualizacao' ? de(a.where).viz : de(a.where).fech),
    'feedback.findFirst': a => em(de(a.where).fb),
    'confirmacaoLeitura.findFirst': a => em(de(a.where).conf),
    // o evento de conclusão é filtrado por sistema/usuário/evento: identifica a campanha pela ordem das consultas
    'eventoUsuario.findMany': () => (c.rivais && c.historico?.c2?.eventos) || c.historico?.c1?.eventos || [],
  }
  for (const m of MODELOS) p[m] = new Proxy({}, { get: (_t, metodo: string) => async (args: any) => { chamadas.push([`${m}.${metodo}`, args]); return respostas[`${m}.${metodo}`]?.(args) ?? null } })
  if (c.alwaysShow) process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = c.alwaysShow
  else delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
  const out: { code: number; body: any } = { code: 200, body: undefined }
  const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
  await testarElegibilidade({ params: { id: 'c1' }, body: c.body ?? BODY, adminUser: { tenant_id: 'tenantA' } } as any, res)
  return { ...out, chamadas }
}

describe('testarElegibilidade: matriz da política de reexibição do alvo', () => {
  test(`${cenarios.length} cenários: status, corpo e consultas idênticos`, async () => {
    const saida = []
    for (const c of cenarios) saida.push([c.nome, await executar(c)])
    const h = createHash('sha256').update(JSON.stringify(saida)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h} 500=${saida.filter((x: any) => x[1].code !== 200).length} bloqueados=${saida.filter((x: any) => !x[1].body.elegivel).length} distintos=${new Set(saida.map((x: any) => JSON.stringify(x[1].body))).size} consultas=${new Set(saida.map((x: any) => JSON.stringify(x[1].chamadas.map((k: any) => k[0])))).size}`)
    assert.equal(h, GOLDEN)
  })
})

const GOLDEN = '4cb8808a5bc95246ab1cf4113a56e4968a29bdde86a7d64ec20284ae98c96660'
