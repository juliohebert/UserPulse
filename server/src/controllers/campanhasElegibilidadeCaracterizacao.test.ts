import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import router from '../routes/campanhas'
import { testarElegibilidade } from './campanhas'

// REF-011 — CARACTERIZAÇÃO complementar de testarElegibilidade, escrita ANTES da extração. Os 52 cenários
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
const HIST: Array<[string, Historico]> = [['nada', {}], ['viu agora', { viz: RECENTE }], ['viu antes', { viz: ANTIGO }], ['respondeu agora', { fb: RECENTE }], ['respondeu antes', { fb: ANTIGO }], ['confirmou agora', { conf: RECENTE }], ['confirmou antes', { conf: ANTIGO }], ['fechou agora', { viz: RECENTE, fech: RECENTE }], ['fechou antes', { viz: ANTIGO, fech: ANTIGO }]]
for (const politica of ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_a_cada_24h', 'reexibir_apos_dias', '', 'desconhecida']) {
  for (const exige of [false, true]) for (const [nome, h] of HIST) {
    cenarios.push({ nome: `rival ${politica || '(vazia)'} conf=${exige} ${nome}`, rivais: [RIVAL({ politica_reexibicao: politica, exige_confirmacao_leitura: exige, reexibir_apos_dias: 5 })], historico: { c2: h } })
  }
}
for (const dias of [null, 0]) cenarios.push({ nome: `rival reexibir_apos_dias sem dias (${dias})`, rivais: [RIVAL({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: dias })], historico: { c2: { viz: RECENTE } } })
cenarios.push({ nome: 'rival: always-show ignora histórico', rivais: [RIVAL()], historico: { c2: { viz: RECENTE } }, alwaysShow: 'u1' })
cenarios.push({ nome: 'rival: sem usuário', rivais: [RIVAL({ encerrar_apos_evento: true, evento_conclusao: 'fim' })], body: { sistema: 'erp', tela: 'home' } })
cenarios.push({ nome: 'dois rivais: primeiro bloqueado, segundo vence', rivais: [RIVAL(), RIVAL({ id: 'c3', nome_interno: 'Terceira', prioridade: 3 })], historico: { c2: { viz: RECENTE } } })
cenarios.push({ nome: 'rival sem regras e sem modo usa colunas legadas', rivais: [RIVAL({ regras: [], modo_identificacao: '' })] })
cenarios.push({ nome: 'rival com modo vazio na regra', rivais: [RIVAL({ regras: [regra('', { tela: 'home' })] })] })
for (const [url, casa] of [['https://x.invalid/pedidos/1', true], ['/outra', false], ['', false]] as const) cenarios.push({ nome: `rival url_contem ${url || '(vazia)'} ${casa}`, rivais: [RIVAL({ regras: [regra('url_contem', { url_contem: '/pedidos' })] })], body: { ...BODY, url } })
cenarios.push({ nome: 'sem tela no pedido usa a tela da campanha para rivais', rivais: [RIVAL()], body: { sistema: 'erp', usuario_id: 'u1' } })
cenarios.push({ nome: 'alvo sem tela e sem tela no pedido', alvo: CAMP({ tela: '', regras: [regra('url_contem', { url_contem: 'trecho' })] }), body: { sistema: 'erp', url: 'algo/trecho', usuario_id: 'u1' } })
cenarios.push({ nome: 'apos_evento consulta rivais do mesmo evento', alvo: CAMP({ gatilho: 'apos_evento', evento: 'e' }), body: { ...BODY, evento: 'e' } })
cenarios.push({ nome: 'gatilho vazio', alvo: CAMP({ gatilho: '' }) })

// conclusão por evento: cada campo de segmentação x (evento sem valor, valor que casa, valor que não casa)
const SEG: Array<[string, string, string]> = [['segmentar_cliente_ids', 'cliente_id', 'cliente_id'], ['segmentar_unidade_ids', 'unidade_id', 'unidade_id'], ['segmentar_perfis', 'perfil', 'perfil'], ['segmentar_usuario_tipos', 'usuario_tipo', 'usuario_tipo'], ['segmentar_estados', 'estado', 'estado']]
const EV = (extra: Record<string, unknown> = {}) => ({ criado_em: ANTIGO, sistema: 'erp', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null, ...extra })
for (const [lista, campo, body] of SEG) for (const [caso, valor] of [['sem valor', null], ['casa', 'Abc'], ['não casa', 'zzz']] as const) {
  const conclusao = { encerrar_apos_evento: true, evento_conclusao: 'fim', [lista]: ['Abc'] }
  const pedido = { ...BODY, [body]: 'Abc' }
  cenarios.push({ nome: `conclusão do alvo por ${campo}: ${caso}`, alvo: CAMP(conclusao), historico: { c1: { eventos: [EV({ [campo]: valor })] } }, body: pedido })
  cenarios.push({ nome: `conclusão do rival por ${campo}: ${caso}`, rivais: [RIVAL(conclusao)], historico: { c2: { eventos: [EV({ [campo]: valor })] } }, body: pedido })
}
cenarios.push({ nome: 'rival: conclusão sem segmentação bloqueia mesmo always-show', rivais: [RIVAL({ encerrar_apos_evento: true, evento_conclusao: 'fim' })], historico: { c2: { eventos: [EV()] } }, alwaysShow: 'u1' })
// valores de reserva da própria campanha
cenarios.push({ nome: 'sem regras e sem modo', alvo: CAMP({ regras: [], modo_identificacao: '' }) })
cenarios.push({ nome: 'regra com modo vazio', alvo: CAMP({ regras: [regra('', { tela: 'home' })] }) })
cenarios.push({ nome: 'aviso com telas, urls e data-cy', alvo: CAMP({ regras: [regra('sistema_tela', { tela: 'a' }), regra('url_contem', { url_contem: '/u' }), regra('data_cy', { data_cy: 'd' })] }), body: { sistema: 'erp' } })
cenarios.push({ nome: 'bloqueio com url informada e só url configurada', alvo: CAMP({ regras: [regra('url_contem', { url_contem: '/u' }), regra('data_cy', { data_cy: 'd' })] }), body: { sistema: 'erp', url: '/z' } })
cenarios.push({ nome: 'bloqueio sem nenhum alvo legível', alvo: CAMP({ regras: [regra('sistema_tela', { tela: null })] }), body: { sistema: 'erp', tela: 'zz' } })
cenarios.push({ nome: 'bloqueio com tela e url', body: { sistema: 'erp', tela: 'zz', url: '/z' } })
cenarios.push({ nome: 'política vazia e desconhecida no alvo', alvo: CAMP({ politica_reexibicao: '' }) })
cenarios.push({ nome: 'política desconhecida no alvo', alvo: CAMP({ politica_reexibicao: 'outra' }) })
cenarios.push({ nome: 'reexibir_apos_dias no alvo só com resposta e confirmação', alvo: CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 5 }), historico: { c1: { fb: RECENTE, conf: ANTIGO } } })
cenarios.push({ nome: 'contexto completo com espaços e números', body: { sistema: ' erp ', tela: ' home ', url: ' ', usuario_id: ' u1 ', evento: ' ', cliente_id: 7, unidade_id: ' ', perfil: ' P ', usuario_tipo: ' T ', estado: ' pb ', dominio: ' X.com ' } })
cenarios.push({ nome: 'sem corpo útil', body: {} })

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

describe('testarElegibilidade: concorrentes e reservas', () => {
  test(`${cenarios.length} cenários: status, corpo e consultas idênticos`, async () => {
    const saida = []
    for (const c of cenarios) saida.push([c.nome, await executar(c)])
    const h = createHash('sha256').update(JSON.stringify(saida)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h} 500=${saida.filter((x: any) => x[1].code !== 200).length} comRival=${saida.filter((x: any) => x[1].body.campanha_concorrente).length} distintos=${new Set(saida.map((x: any) => JSON.stringify(x[1].body))).size}`)
    assert.equal(h, GOLDEN)
  })

  test('isolamento: alvo e concorrentes são buscados no tenant da sessão', async () => {
    const r = await executar({ nome: 'x', rivais: [RIVAL()] })
    const onde = (op: string) => (r.chamadas.find((x: any) => x[0] === op) as any)[1].where
    assert.deepEqual(onde('campanha.findFirst'), { id: 'c1', tenant_id: 'tenantA' })
    assert.equal(onde('campanha.findMany').tenant_id, 'tenantA')
    assert.deepEqual(onde('campanha.findMany').id, { not: 'c1' })
  })

  test('RBAC: a rota exige VISUALIZAR em CAMPANHAS antes do handler', () => {
    const camada = (router as any).stack.find((l: any) => l.route?.path === '/:id/testar-elegibilidade')
    const [guard, handler] = camada.route.stack.map((s: any) => s.handle)
    assert.equal(camada.route.stack.length, 2)
    assert.equal(handler, testarElegibilidade)
    let code = 0
    guard({ adminUser: { role: 'VIEWER', permissoes_personalizadas: true, permissoes: [] } }, { status: (s: number) => { code = s; return { json: () => undefined } } }, () => assert.fail('passou'))
    assert.equal(code, 403)
  })
})

// DELTA AUDITADO (baseline #439 vs. candidato; comparação de saídas brutas): regra mista sem correspondência de tela/URL, com data-cy, deixa de bloquear
// (aviso, exibiria=false, depende_elemento=true; sem outro bloqueio, segue para conclusão e prioridade).
// Também pendente: as consultas de conclusão registram `sistema: { equals, mode: 'insensitive' }` (antes, string).
const GOLDEN = '96126afb1c0d32b76309f843eeb6d375620590f9cf0c42e6f94f8c66c453deb5'
