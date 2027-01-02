import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import {
  buscarCampanha, buscarCandidatas, registrarEvento, registrarConfirmacao, registrarFeedback, registrarUtilidadeDestaque,
  registrarConclusaoEvento, registrarEventoUsuario, buscarTour, buscarTourCandidatos, buscarAparencia, buscarJornadas,
  passaSegmentacao, lerCampoContexto, ocultarTenantId, construirFiltroCandidatas, destaquesRespondidos,
} from './widget'
import { ehConsultaEmLote, emularHistoricoEmLote } from './historicoLoteFake'

// REF-002 — CARACTERIZAÇÃO dos endpoints públicos do widget, escrita ANTES de mover as campanhas
// públicas para controllers/widget/campanhas.ts (ARQ-002/M3) e que NÃO muda com a extração.
// Sem banco (Prisma substituído por um registrador genérico), relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as consultas/escritas Prisma (modelo, método, args
// exatos); o conjunto de cada handler é comparado por hash com o capturado no código pré-refatoração.
// Regerar SÓ se a regra mudar de propósito:  CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/widgetCaracterizacao.test.ts

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const H = 3_600_000
const antes = (ms: number) => new Date(AGORA.getTime() - ms)
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (_k, x) => (x instanceof Date ? `D:${x.toISOString()}` : x === undefined ? '__undef__' : x))).digest('hex')

const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', 'campanhaDestaqueItem', 'campanhaConteudoItem', 'eventoUsuario',
  'tourGuiado', 'eventoTour', 'aparenciaWidget', 'sistema', 'jornada', 'etapaJornada', 'blocoJornada', 'eventoJornada']
type Chamada = { modelo: string; metodo: string; args: unknown }
type Override = (args: any) => unknown
let chamadas: Chamada[] = []
let seq = 0
const salvos: Record<string, unknown> = {}
const errOriginal = console.error

function instalar(ov: Record<string, Override>) {
  for (const modelo of MODELOS) {
    p[modelo] = new Proxy({}, {
      get: (_t, metodo: string) => async (args: any) => {
        chamadas.push({ modelo, metodo, args })
        const chave = `${modelo}.${metodo}`
        if (ov[chave]) { const r = ov[chave](args); if (r instanceof Error) throw r; return r }
        switch (metodo) {
          case 'findMany': case 'groupBy': return []
          case 'findFirst': case 'findUnique': return null
          case 'count': return 0
          case 'aggregate': return {}
          case 'updateMany': case 'deleteMany': return { count: 0 }
          default: return { id: `${modelo}-${++seq}`, ...(args?.data ?? args?.create ?? {}) }
        }
      },
    })
  }
  p.$queryRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (!ehConsultaEmLote(strings)) return []
    // O lote de histórico entra no registro (SQL + parâmetros), como qualquer outra consulta.
    chamadas.push({ modelo: '$queryRaw', metodo: 'lote', args: { sql: strings.join('?'), values } })
    return emularHistoricoEmLote(strings, values, (modelo, where) => (ov[`${modelo}.findMany`]?.({ where }) ?? []) as Array<{ criado_em: Date; contexto: unknown }>)
  }
  p.$executeRaw = async () => 0 // A4: lock advisory (sem banco, no-op; não entra no hash)
  p.$transaction = async (fn: any) => (typeof fn === 'function' ? fn(p) : Promise.all(fn))
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  chamadas = []; seq = 0
  for (const m of [...MODELOS, '$queryRaw', '$executeRaw', '$transaction']) salvos[m] = p[m]
  console.error = () => undefined
  process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'qa'
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
  delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
})

// ── fixtures ──
const TENANT = (extra: Record<string, unknown> = {}) => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, ...extra })
const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', status: 'ATIVA', ativo: true, sistema: 'erp', slug: 'camp-1', gatilho: 'ao_abrir_tela', evento: null, modo_identificacao: 'sistema_tela',
  tela: 'home', url_contem: null, data_cy: null, data_inicio: null, data_fim: null, prioridade: 0, criado_em: AGORA, titulo: 'T', modo_exibicao: 'modal',
  politica_reexibicao: 'ate_responder_ou_confirmar', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: false, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: false, evento_conclusao: null, url_botao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  destaques: [], conteudos: [], regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }],
  ...extra,
})
const DEST = (id: string) => ({ id, campanha_id: 'c1', tenant_id: 'tenantA', ativo: true, ordem: 0, titulo: id, url_botao: null })
const linha = (d: Date, contexto: unknown = null) => ({ criado_em: d, contexto })
// histórico do usuário u1 (outros usuários vêm vazios)
const hist = (h: { viz?: Date; fech?: Date; fb?: Date; conf?: Date; vizCtx?: unknown } = {}): Record<string, Override> => {
  const dono = (a: any) => a?.where?.usuario_id === 'u1'
  return {
    'eventoCampanha.findFirst': (a) => (dono(a) ? (a.where.tipo_evento === 'fechamento_manual' ? (h.fech ? linha(h.fech) : null) : (h.viz ? linha(h.viz, h.vizCtx) : null)) : null),
    'eventoCampanha.findMany': (a) => { const d = a.where.tipo_evento === 'fechamento_manual' ? h.fech : h.viz; return dono(a) && d ? [linha(d, a.where.tipo_evento === 'fechamento_manual' ? null : h.vizCtx)] : [] },
    'feedback.findFirst': (a) => (dono(a) && h.fb ? linha(h.fb) : null),
    'feedback.findMany': (a) => (dono(a) && h.fb && a.where.tipo_avaliacao !== 'utilidade_destaque' ? [linha(h.fb)] : []),
    'confirmacaoLeitura.findFirst': (a) => (dono(a) && h.conf ? linha(h.conf) : null),
    'confirmacaoLeitura.findMany': (a) => (dono(a) && h.conf ? [linha(h.conf)] : []),
  }
}
const base = (c: unknown, ov: Record<string, Override> = {}): Record<string, Override> => ({
  'tenant.findUnique': (a) => (a.where.public_key === 'pk' ? TENANT() : null),
  'campanha.findFirst': () => c, 'campanha.findUnique': () => c, 'campanha.findMany': () => [c],
  ...ov,
})

interface Cenario { nome: string; req: Record<string, unknown>; ov: Record<string, Override> }
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const Q = (query: Record<string, unknown>) => ({ query })
const B = (body: Record<string, unknown>) => ({ body })

// ── cenários por handler ──
const cenarios: Record<string, { fn: (q: any, r: any) => Promise<unknown>; lista: Cenario[] }> = {}
const def = (nome: string, fn: (q: any, r: any) => Promise<unknown>, lista: Cenario[]) => { cenarios[nome] = { fn, lista } }
const sc = (nome: string, req: Record<string, unknown>, ov: Record<string, Override> = {}): Cenario => ({ nome, req, ov })

const PERFIS: Array<[string, unknown]> = [['igual', 'Admin'], ['caixa', 'admin'], ['espacos', ' ADMIN '], ['outro', 'Outro'], ['ausente', undefined]]
const queryBase = { public_key: 'pk', slug: 'camp-1' }

def('buscarCampanha', buscarCampanha, [
  sc('sem slug nem sistema → 400', Q({ public_key: 'pk' })),
  sc('pk inválida → 404', Q({ public_key: 'x', slug: 'camp-1' }), base(CAMP())),
  sc('pk ausente → 404', Q({ slug: 'camp-1' }), base(CAMP())),
  sc('tenant SUSPENDED → 404', Q(queryBase), base(CAMP(), { 'tenant.findUnique': () => TENANT({ status: 'SUSPENDED' }) })),
  sc('tenant CANCELED → 404', Q(queryBase), base(CAMP(), { 'tenant.findUnique': () => TENANT({ status: 'CANCELED' }) })),
  sc('tenant EXPIRED ainda serve', Q(queryBase), base(CAMP(), { 'tenant.findUnique': () => TENANT({ status: 'EXPIRED' }) })),
  sc('inelegível (status/data filtrados no banco) → 404', Q(queryBase), base(null)),
  sc('por slug, anônimo', Q(queryBase), base(CAMP())),
  sc('por sistema+tela', Q({ public_key: 'pk', sistema: 'erp', tela: 'home' }), base(CAMP())),
  sc('por sistema+tela+evento', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', evento: 'checkout' }), base(CAMP())),
  sc('só sistema (sem tela) → 400', Q({ public_key: 'pk', sistema: 'erp' })),
  ...PERFIS.map(([n, v]) => sc(`segmentação perfil ${n}`, Q({ ...queryBase, ...(v ? { perfil: v } : {}) }), base(CAMP({ segmentar_perfis: ['Admin'] })))),
  sc('segmentação estado', Q({ ...queryBase, estado: 'rn' }), base(CAMP({ segmentar_estados: ['RN'] }))),
  sc('segmentação estado não casa', Q({ ...queryBase, estado: 'sp' }), base(CAMP({ segmentar_estados: ['RN'] }))),
  sc('segmentação domínio', Q({ ...queryBase, dominio: 'app.exemplo.com' }), base(CAMP({ segmentar_dominios: ['app.exemplo.com'] }))),
  sc('segmentação cliente/unidade exatos', Q({ ...queryBase, cliente_id: 'k1', unidade_id: 'un1' }), base(CAMP({ segmentar_cliente_ids: ['k1'], segmentar_unidade_ids: ['un1'] }))),
  sc('segmentação cliente não casa', Q({ ...queryBase, cliente_id: 'k2' }), base(CAMP({ segmentar_cliente_ids: ['k1'] }))),
  sc('identificado sem histórico', Q({ ...queryBase, usuario_id: 'u2' }), base(CAMP())),
  sc('identificado já respondeu → 404', Q({ ...queryBase, usuario_id: 'u1' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('always-show ignora histórico', Q({ ...queryBase, usuario_id: 'qa' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('conclusão global bloqueia (inclusive always-show)', Q({ ...queryBase, usuario_id: 'qa' }), base(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' }), { 'eventoUsuario.findMany': () => [{ criado_em: antes(H), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }] })),
  sc('conclusão global sem evento libera', Q({ ...queryBase, usuario_id: 'u2' }), base(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' }))),
  sc('conclusão global só vale se o evento casa a segmentação', Q({ ...queryBase, usuario_id: 'u2' }), base(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim', segmentar_perfis: ['Admin'] }), { 'eventoUsuario.findMany': () => [{ criado_em: antes(H), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: 'Outro', usuario_tipo: null, estado: null }] })),
  sc('conclusão global com segmentação compatível bloqueia', Q({ ...queryBase, usuario_id: 'u2', perfil: 'Admin' }), base(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim', segmentar_perfis: ['Admin'] }), { 'eventoUsuario.findMany': () => [{ criado_em: antes(H), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: ' admin ', usuario_tipo: null, estado: null }] })),
  sc('destaques já avaliados voltam em destaques_respondidos', Q({ ...queryBase, usuario_id: 'u2' }), base(CAMP({ destaques: [DEST('d1'), DEST('d2')] }), { 'feedback.findMany': (a: any) => (a.where.tipo_avaliacao === 'utilidade_destaque' ? [{ destaque_item_id: 'd1' }, { destaque_item_id: 'd1' }, { destaque_item_id: null }] : []) })),
  sc('tenant_id removido de campanha e itens aninhados', Q(queryBase), base(CAMP({ destaques: [DEST('d1')], conteudos: [{ id: 'k1', campanha_id: 'c1', tenant_id: 'tenantA' }] }))),
  sc('2 regras, uma bloqueada por regra → regras_bloqueadas', Q({ ...queryBase, usuario_id: 'u1' }), base(CAMP({ politica_reexibicao: 'uma_vez_apos_visualizacao', regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }, { modo_identificacao: 'sistema_tela', tela: 'perfil', url_contem: null, data_cy: null, ordem: 1 }] }), hist({ viz: antes(H), vizCtx: { __up_regra: 'sistema_tela:home' } }))),
  sc('2 regras, todas bloqueadas → 404', Q({ ...queryBase, usuario_id: 'u1' }), base(CAMP({ politica_reexibicao: 'uma_vez_apos_visualizacao', regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }, { modo_identificacao: 'sistema_tela', tela: 'perfil', url_contem: null, data_cy: null, ordem: 1 }] }), hist({ viz: antes(H) }))),
  sc('24h: fechou há 5 min → 404', Q({ ...queryBase, usuario_id: 'u1' }), base(CAMP({ politica_reexibicao: 'reexibir_a_cada_24h' }), hist({ fech: antes(5 * 60_000) }))),
  sc('erro interno → 500', Q(queryBase), base(CAMP(), { 'campanha.findFirst': () => new Error('falha sintética') })),
])

def('buscarCandidatas', buscarCandidatas, [
  sc('sem sistema → 400', Q({ public_key: 'pk' })),
  sc('pk inválida → []', Q({ public_key: 'x', sistema: 'erp' }), base(CAMP())),
  sc('pk ausente → []', Q({ sistema: 'erp' }), base(CAMP())),
  sc('tenant SUSPENDED → []', Q({ public_key: 'pk', sistema: 'erp' }), base(CAMP(), { 'tenant.findUnique': () => TENANT({ status: 'SUSPENDED' }) })),
  sc('nenhuma candidata', Q({ public_key: 'pk', sistema: 'erp', tela: 'home' }), { ...base(null), 'campanha.findMany': () => [] }),
  sc('anônimo recebe candidatas sem consulta de histórico', Q({ public_key: 'pk', sistema: 'erp', tela: 'home' }), base(CAMP())),
  sc('gatilho apos_evento', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', gatilho: 'apos_evento', evento: 'checkout' }), base(CAMP())),
  sc('sem tela', Q({ public_key: 'pk', sistema: 'erp' }), base(CAMP())),
  ...PERFIS.map(([n, v]) => sc(`segmentação perfil ${n}`, Q({ public_key: 'pk', sistema: 'erp', tela: 'home', ...(v ? { perfil: v } : {}) }), base(CAMP({ segmentar_perfis: ['Admin'] })))),
  sc('segmentação domínio e estado', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', dominio: 'APP.exemplo.com', estado: 'rn' }), base(CAMP({ segmentar_dominios: ['app.exemplo.com'], segmentar_estados: ['RN'] }))),
  sc('identificado sem histórico', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' }), base(CAMP())),
  sc('identificado já respondeu → []', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('always-show marca always_show_user', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'qa' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('conclusão global filtra (também always-show)', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'qa' }), base(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' }), { 'eventoUsuario.groupBy': () => [{ sistema: 'erp', evento: 'fim', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }] })),
  sc('duas campanhas: só a elegível permanece', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' }), { ...base(CAMP()), 'campanha.findMany': () => [CAMP({ id: 'c1' }), CAMP({ id: 'c2', politica_reexibicao: 'uma_vez_apos_visualizacao' })], ...hist({ viz: antes(H) }) }),
  sc('destaques_respondidos e tenant_id oculto', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' }), base(CAMP({ destaques: [DEST('d1')] }), { 'feedback.findMany': (a: any) => (a.where.tipo_avaliacao === 'utilidade_destaque' ? [{ destaque_item_id: 'd1' }] : []) })),
  sc('regras_bloqueadas com 2 regras', Q({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' }), base(CAMP({ politica_reexibicao: 'uma_vez_apos_visualizacao', regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }, { modo_identificacao: 'sistema_tela', tela: 'perfil', url_contem: null, data_cy: null, ordem: 1 }] }), hist({ viz: antes(H), vizCtx: { __up_regra: 'sistema_tela:home' } }))),
  sc('erro interno → 500', Q({ public_key: 'pk', sistema: 'erp' }), base(CAMP(), { 'campanha.findMany': () => new Error('falha sintética') })),
])

const evento = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', tipo_evento: 'visualizacao', usuario_id: 'u1', sistema: 'erp', tela: 'home', ...extra })
def('registrarEvento', registrarEvento, [
  sc('visualizacao ok', evento(), base(CAMP())),
  sc('sem campanha_id → 400', B({ public_key: 'pk', tipo_evento: 'visualizacao' })),
  sc('sem tipo_evento → 400', B({ public_key: 'pk', campanha_id: 'c1' })),
  sc('tipo inválido → 400', evento({ tipo_evento: 'x' }), base(CAMP())),
  sc('pk inválida → 404', evento({ public_key: 'x' }), base(CAMP())),
  sc('campanha de outro tenant → 404', evento(), base(CAMP({ tenant_id: 'tenantB' }))),
  sc('campanha inexistente → 404', evento(), base(null, { 'campanha.findUnique': () => null })),
  sc('destaque do próprio item', evento({ tipo_evento: 'clique_cta', destaque_item_id: 'd1' }), base(CAMP(), { 'campanhaDestaqueItem.findUnique': () => ({ id: 'd1', campanha_id: 'c1' }) })),
  sc('destaque de outra campanha → 400', evento({ tipo_evento: 'clique_cta', destaque_item_id: 'd9' }), base(CAMP(), { 'campanhaDestaqueItem.findUnique': () => ({ id: 'd9', campanha_id: 'outra' }) })),
  sc('conteúdo de outra campanha → 400', evento({ tipo_evento: 'clique_cta', conteudo_item_id: 'k9' }), base(CAMP(), { 'campanhaConteudoItem.findUnique': () => ({ id: 'k9', campanha_id: 'outra' }) })),
  sc('anônimo (sem usuario_id)', evento({ usuario_id: undefined }), base(CAMP())),
  sc('fechamento_manual', evento({ tipo_evento: 'fechamento_manual' }), base(CAMP())),
  sc('contexto de jornada inválido → 400', evento({ tipo_evento: 'clique_cta', contexto: { __up_jornada: { jornada_id: 'j', bloco_id: 'b', etapa_id: 'e', execucao_jornada_id: 'x' } } }), base(CAMP())),
  sc('erro interno → 500', evento(), base(CAMP(), { 'eventoCampanha.create': () => new Error('falha sintética') })),
])
const conf = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', usuario_id: 'u1', usuario_nome: 'N', usuario_email: 'e@x.invalid', ...extra })
def('registrarConfirmacao', registrarConfirmacao, [
  sc('ok', conf(), base(CAMP({ exige_confirmacao_leitura: true }))),
  sc('campanha não exige → 400', conf(), base(CAMP())),
  sc('sem usuario_id → 400', conf({ usuario_id: undefined }), base(CAMP({ exige_confirmacao_leitura: true }))),
  sc('campanha de outro tenant → 404', conf(), base(CAMP({ tenant_id: 'tenantB', exige_confirmacao_leitura: true }))),
  sc('pk inválida → 404', conf({ public_key: 'x' }), base(CAMP({ exige_confirmacao_leitura: true }))),
  sc('erro interno → 500', conf(), base(CAMP({ exige_confirmacao_leitura: true }), { 'confirmacaoLeitura.create': () => new Error('falha') })),
])
const fb = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', usuario_id: 'u2', nota: 9, observacao: ' ótimo ', usuario_nome: 'N', usuario_email: 'e@x.invalid', sistema: 'erp', tela: 'home', ...extra })
def('registrarFeedback', registrarFeedback, [
  sc('nps ok', fb(), base(CAMP())),
  sc('csat ok', fb({ nota: 5 }), base(CAMP({ tipo_avaliacao_feedback: 'csat' }))),
  sc('csat fora da faixa → 400', fb({ nota: 9 }), base(CAMP({ tipo_avaliacao_feedback: 'csat' }))),
  sc('nota ausente → 400', fb({ nota: undefined }), base(CAMP())),
  sc('observação obrigatória → 400', fb({ observacao: '  ' }), base(CAMP({ observacao_obrigatoria: true }))),
  sc('já respondeu → 409', fb({ usuario_id: 'u1' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('always-show nunca bloqueia', fb({ usuario_id: 'qa' }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('outro tenant → 400', fb(), base(CAMP({ tenant_id: 'tenantB' }))),
  sc('pk inválida → 400', fb({ public_key: 'x' }), base(CAMP())),
  sc('sem usuario_id → 400', fb({ usuario_id: undefined }), base(CAMP())),
  sc('em jornada (contexto) ignora reexibição e valida etapa', fb({ usuario_id: 'u1', contexto: { __up_jornada: { jornada_id: 'j', bloco_id: 'b', etapa_id: 'e', execucao_jornada_id: 'x' } } }), base(CAMP(), hist({ fb: antes(2 * H) }))),
  sc('erro interno → 500', fb(), base(CAMP(), { 'feedback.create': () => new Error('falha') })),
])
const ut = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', usuario_id: 'u1', destaque_item_id: 'd1', util: true, observacao: ' ok ', ...extra })
const itemD = { 'campanhaDestaqueItem.findUnique': () => ({ id: 'd1', campanha_id: 'c1' }) }
def('registrarUtilidadeDestaque', registrarUtilidadeDestaque, [
  sc('ok', ut(), base(CAMP(), itemD)), sc('util false', ut({ util: false }), base(CAMP(), itemD)),
  sc('util não booleano → 400', ut({ util: 'sim' }), base(CAMP(), itemD)),
  sc('sem destaque_item_id → 400', ut({ destaque_item_id: undefined }), base(CAMP())),
  sc('destaque de outra campanha → 400', ut(), base(CAMP(), { 'campanhaDestaqueItem.findUnique': () => ({ id: 'd1', campanha_id: 'outra' }) })),
  sc('outro tenant → 400', ut(), base(CAMP({ tenant_id: 'tenantB' }), itemD)),
  sc('sem usuario_id → 400', ut({ usuario_id: undefined }), base(CAMP(), itemD)),
  sc('erro interno → 500', ut(), base(CAMP(), { ...itemD, 'feedback.upsert': () => new Error('falha') })),
])
const concl = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', evento: 'fim', sistema: 'erp', usuario_id: 'u1', contexto: { Perfil: 'Admin', estado: 'RN', cliente_id: 'k1' }, dominio: 'app.exemplo.com', ...extra })
const alvo = (extra: Record<string, unknown> = {}) => ({ id: 'c1', segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [], ...extra })
def('registrarConclusaoEvento', registrarConclusaoEvento, [
  sc('sem campos → 400', B({ public_key: 'pk' })),
  sc('pk inválida → 201 sem efeito', concl({ public_key: 'x' }), base(null)),
  sc('conclui campanha sem segmentação', concl(), { ...base(null), 'campanha.findMany': () => [alvo()] }),
  sc('já concluída não duplica', concl(), { ...base(null), 'campanha.findMany': () => [alvo()], 'eventoCampanha.findFirst': () => ({ id: 'e1' }) }),
  sc('segmentação por Perfil/perfil e estado', concl(), { ...base(null), 'campanha.findMany': () => [alvo({ segmentar_perfis: ['admin'], segmentar_estados: ['rn'] })] }),
  sc('perfil não casa → 0', concl(), { ...base(null), 'campanha.findMany': () => [alvo({ segmentar_perfis: ['Outro'] })] }),
  sc('domínio do corpo e do contexto', concl({ dominio: undefined, contexto: { dominio: 'app.exemplo.com', perfil: 'Admin' } }), { ...base(null), 'campanha.findMany': () => [alvo({ segmentar_dominios: ['app.exemplo.com'] })] }),
  sc('erro interno → 500', concl(), { ...base(null), 'campanha.findMany': () => new Error('falha') }),
])
const eu = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', evento: 'login', sistema: 'erp', usuario_id: 'u1', cliente_id: 'k1', unidade_id: 'un1', perfil: 'Admin', usuario_tipo: 'T', estado: 'RN', contexto: { dominio: 'x' }, ...extra })
def('registrarEventoUsuario', registrarEventoUsuario, [
  sc('ok', eu(), base(null)), sc('campos faltando → 400', B({ public_key: 'pk', evento: 'x' })),
  sc('pk inválida → 201 silencioso', eu({ public_key: 'x' }), base(null)),
  sc('dedupe em 5s', eu(), { ...base(null), 'eventoUsuario.findFirst': () => ({ id: 'e1' }) }),
  sc('segmentação vinda do contexto (Perfil/Estado)', eu({ perfil: undefined, estado: undefined, cliente_id: undefined, contexto: { Perfil: 'Gestor', Estado: 'SP', cliente_id: 'k9' } }), base(null)),
  sc('erro interno → 500', eu(), { ...base(null), 'eventoUsuario.create': () => new Error('falha') }),
])
const TOUR = (extra: Record<string, unknown> = {}) => ({ id: 't1', tenant_id: 'tenantA', ativo: true, permite_autonomo: true, slug: 'tour-1', sistema: 'erp', frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, prioridade: 0, criado_em: AGORA, passos: [{ id: 'p1', tour_id: 't1', ordem: 0 }], ...extra })
def('buscarTour', buscarTour, [
  sc('sem slug → 400', Q({ public_key: 'pk' })), sc('pk inválida → 404', Q({ public_key: 'x', slug: 'tour-1' }), { 'tourGuiado.findFirst': () => TOUR() }),
  sc('ok remove tenant_id', Q({ public_key: 'pk', slug: 'tour-1' }), base(null, { 'tourGuiado.findFirst': () => TOUR() })),
  sc('não encontrado → 404', Q({ public_key: 'pk', slug: 'tour-1' }), base(null)),
])
def('buscarTourCandidatos', buscarTourCandidatos, [
  sc('sem sistema → 400', Q({ public_key: 'pk' })), sc('pk inválida → []', Q({ public_key: 'x', sistema: 'erp' }), base(null)),
  sc('anônimo recebe tours', Q({ public_key: 'pk', sistema: 'erp' }), base(null, { 'tourGuiado.findMany': () => [TOUR()] })),
  sc('always-show marca e não consulta histórico', Q({ public_key: 'pk', sistema: 'erp', usuario_id: 'qa' }), base(null, { 'tourGuiado.findMany': () => [TOUR()] })),
  sc('uma vez: já iniciou → bloqueia', Q({ public_key: 'pk', sistema: 'erp', usuario_id: 'u1' }), base(null, { 'tourGuiado.findMany': () => [TOUR()], 'eventoTour.findMany': () => [{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(H) }] })),
  sc('até concluir: só pulou → libera', Q({ public_key: 'pk', sistema: 'erp', usuario_id: 'u1' }), base(null, { 'tourGuiado.findMany': () => [TOUR({ frequencia: 'ate_concluir' })], 'eventoTour.findMany': () => [{ tour_id: 't1', tipo_evento: 'pulado', criado_em: antes(H) }] })),
  sc('intervalo_dias dentro do prazo bloqueia', Q({ public_key: 'pk', sistema: 'erp', usuario_id: 'u1' }), base(null, { 'tourGuiado.findMany': () => [TOUR({ frequencia: 'intervalo_dias', frequencia_intervalo_dias: 2 })], 'eventoTour.findMany': () => [{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(H) }] })),
  sc('frequência inválida bloqueia', Q({ public_key: 'pk', sistema: 'erp', usuario_id: 'u2' }), base(null, { 'tourGuiado.findMany': () => [TOUR({ frequencia: 'xyz' })] })),
  sc('erro interno → 500', Q({ public_key: 'pk', sistema: 'erp' }), base(null, { 'tourGuiado.findMany': () => new Error('falha') })),
])
def('buscarAparencia', buscarAparencia, [
  sc('sem sistema → default', Q({ public_key: 'pk' })), sc('pk inválida → default', Q({ public_key: 'x', sistema: 'erp' }), base(null)),
  sc('aparência específica', Q({ public_key: 'pk', sistema: 'erp' }), base(null, { 'sistema.findFirst': () => ({ id: 's1' }), 'aparenciaWidget.findUnique': () => ({ cor_principal: '#fff', logo_url: 'u' }) })),
  sc('cai no default do tenant', Q({ public_key: 'pk', sistema: 'erp' }), base(null, { 'aparenciaWidget.findFirst': () => ({ cor_principal: '#000', logo_url: null }) })),
  sc('erro → default', Q({ public_key: 'pk', sistema: 'erp' }), base(null, { 'sistema.findFirst': () => new Error('falha') })),
])
const JORN = { id: 'j1', tenant_id: 'tenantA', ativo: true, criado_em: AGORA, segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], blocos: [{ id: 'b1', ordem: 0, ativo: true, etapas: [{ id: 'e1', ordem: 0, ativo: true, tipo: 'campanha', campanha: CAMP({ url_botao: 'x' }), tour: null }] }] }
def('buscarJornadas', buscarJornadas, [
  sc('pk inválida → []', Q({ public_key: 'x' }), base(null)), sc('sem jornadas', Q({ public_key: 'pk' }), base(null)),
  sc('jornada com etapa de campanha', Q({ public_key: 'pk', usuario_id: 'u1' }), base(null, { 'jornada.findMany': () => [JORN] })),
  sc('segmentada por perfil não casa', Q({ public_key: 'pk', perfil: 'Outro' }), base(null, { 'jornada.findMany': () => [{ ...JORN, segmentar_perfis: ['Admin'] }] })),
  sc('erro interno → 500', Q({ public_key: 'pk' }), base(null, { 'jornada.findMany': () => new Error('falha') })),
])

// ── execução ──
async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: unknown[] = []
  for (const c of lista) {
    chamadas = []; seq = 0
    instalar(c.ov)
    const r = res()
    await fn({ params: {}, query: {}, body: {}, ...c.req }, r)
    saida.push({ cenario: c.nome, code: r.code, body: r.body, chamadas: chamadas.slice() })
  }
  return saida as Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }>
}

describe('endpoints públicos do widget: status, corpo e consultas Prisma idênticos (hash por handler)', () => {
  for (const nome of Object.keys(cenarios)) {
    test(`${nome} (${cenarios[nome].lista.length} cenários)`, async () => {
      const r = await executar(nome)
      assert.equal(r.length, cenarios[nome].lista.length)
      const h = sha(r)
      const variedade = new Set(r.map(x => `${x.code}|${sha(x.body).slice(0, 8)}`)).size
      if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_${nome} ${h} variedade=${variedade} codes=${[...new Set(r.map(x => x.code))].join(',')}`)
      assert.ok(variedade >= Math.min(3, r.length), `${nome}: cenários pouco variados (${variedade})`)
      assert.equal(h, GOLDEN[nome])
    })
  }
  test('conclusão sem diferenciar caixa nas duas rotas, sem cruzar tenant nem outro sistema', async () => {
    const camp = CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' })
    const rotas: Array<[(q: any, r: any) => Promise<unknown>, Record<string, unknown>]> = [
      [buscarCampanha, { ...queryBase, usuario_id: 'u2' }],
      [buscarCandidatas, { public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' }],
    ]
    for (const [fn, query] of rotas) {
      for (const [sistema, concluiu] of [['ERP', true], ['crm', false]] as const) {
        let where: any
        const consulta = (a: any) => { where = a.where; return [{ criado_em: antes(H), sistema, evento: 'fim', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }] }
        instalar(base(camp, { 'eventoUsuario.findMany': consulta, 'eventoUsuario.groupBy': consulta }))
        const r = res()
        await fn({ params: {}, body: {}, query }, r)
        assert.deepEqual(where, { tenant_id: 'tenantA', sistema: { equals: 'erp', mode: 'insensitive' }, usuario_id: 'u2', evento: fn === buscarCandidatas ? { in: ['fim'] } : 'fim' })
        const exibida = r.code === 200 && (!Array.isArray(r.body) || r.body.length === 1)
        assert.equal(exibida, !concluiu, `${fn.name} ${sistema}`)
      }
    }
  })
  test('contratos legíveis principais', async () => {
    const r = await executar('buscarCampanha')
    const por = (n: string) => r.find(x => x.cenario === n)!
    assert.deepEqual([por('sem slug nem sistema → 400').code, por('sem slug nem sistema → 400').body], [400, { erro: 'Informe slug ou sistema+tela.' }])
    assert.deepEqual([por('pk inválida → 404').code, por('pk inválida → 404').body], [404, { erro: 'Nenhuma campanha ativa encontrada.' }])
    assert.deepEqual([por('identificado já respondeu → 404').code, por('identificado já respondeu → 404').body], [404, { erro: 'Campanha já exibida para este usuário.' }])
    assert.equal(JSON.stringify(por('tenant_id removido de campanha e itens aninhados').body).includes('tenant_id'), false)
    assert.equal((por('always-show ignora histórico').body as any).always_show_user, true)
    for (const x of r) assert.ok(x.code !== 500 || x.cenario.includes('erro interno'), x.cenario)
  })
  test('SEC-CTA-01: DTO público anula URL inválida (campanha e itens) nas duas rotas', async () => {
    const legado = CAMP({ url_botao: 'javascript:marcador', video_url: 'javascript:marcador', conteudos: [{ id: 'k1', url_botao: 'https://exemplo.com', video_url: 'javascript:marcador' }], destaques: [{ ...DEST('d1'), url_botao: 'javascript:marcador' }] })
    const rotas: Array<[(q: any, r: any) => Promise<unknown>, Record<string, unknown>]> = [
      [buscarCampanha, queryBase],
      [buscarCandidatas, { public_key: 'pk', sistema: 'erp', tela: 'home' }],
    ]
    for (const [fn, query] of rotas) {
      instalar(base(legado))
      const r = res()
      await fn({ params: {}, body: {}, query }, r)
      assert.equal(r.code, 200)
      const corpo = JSON.stringify(r.body)
      assert.doesNotMatch(corpo, /marcador/)
      assert.match(corpo, /https:\/\/exemplo\.com/)
    }
  })
  test('nenhum cenário cai em 500 por fixture inválida (só os "erro interno" intencionais)', async () => {
    for (const nome of Object.keys(cenarios)) for (const x of await executar(nome)) {
      assert.ok(x.code !== 500 || x.cenario.includes('erro interno'), `${nome}: "${x.cenario}" → ${x.code} ${JSON.stringify(x.body)}`)
    }
  })
  test('funções puras exportadas por widget (segmentação, contexto, filtro, oculta tenant, respondidos)', () => {
    const saida = [
      PERFIS.map(([, v]) => passaSegmentacao(CAMP({ segmentar_perfis: ['Admin'] }) as any, { perfil: v as string | undefined })),
      passaSegmentacao(CAMP({ segmentar_dominios: ['a.com'] }) as any, { dominio: 'A.com' }), passaSegmentacao(CAMP({ segmentar_dominios: ['a.com'] }) as any, {}),
      passaSegmentacao({ ...CAMP(), segmentar_dominios: undefined } as any, {}),
      [{ Perfil: 'B' }, { perfil: ' a ' }, { Perfil: 'B', perfil: 'A' }, null, [], 'x', { Estado: ' RN ' }].map(c => [lerCampoContexto(c, 'perfil'), lerCampoContexto(c, 'estado')]),
      ocultarTenantId({ tenant_id: 'x', codigo: 1, nome_interno: 'n', a: [{ tenant_id: 'y', b: { tenant_id: 'z', c: 1 } }], d: new Date(0) }),
      ocultarTenantId([{ tenant_id: 'x', k: 1 }, null, 3]), ocultarTenantId(null),
      construirFiltroCandidatas('ERP', 'home', undefined, undefined), construirFiltroCandidatas('erp', '', 'apos_evento', 'x'), construirFiltroCandidatas('erp', undefined, 'ao_abrir_tela', undefined),
      destaquesRespondidos([{ destaque_item_id: 'a' }, { destaque_item_id: null }, { destaque_item_id: 'a' }, { destaque_item_id: 'b' }]),
    ]
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS_WIDGET ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN_PURAS)
  })
})

const GOLDEN: Record<string, string> = {
  // DELTA AUDITADO (baseline #439 vs. candidato; comparação de saídas brutas) (buscarCampanha e buscarCandidatas): consultas de conclusão registram `mode: 'insensitive'`.
  buscarCampanha: '83373ab1cbc50e30ea20912704805ad132ef005e7bea4f416a5deb5f7b499362',
  buscarCandidatas: 'e5dbf38491e41e0698a4f00bb19652ac21a563c848de016ed0131853f175aaf7',
  // JORNADA-F04: em registrarEvento/registrarFeedback/buscarJornadas só o `where` de escopo por sistema mudou.
  registrarEvento: '76c4923826daffb39bb9c2aa57a8c0f04c3c8a008f664817783c8ee10fddfde0',
  registrarConfirmacao: 'f1779be37f373cf1d96283d8c518cbbf3bfd8361b2024e3ccbc4d791e8604ec7',
  registrarFeedback: '613baf6449f778b0401389ad3ad1a13a716c31165b0480da9570cf84e502a001',
  registrarUtilidadeDestaque: 'cef9f26c05f516fecd43728b37ffac3b6297a643e71375a58529b44036791514',
  registrarConclusaoEvento: '0c34acef096abbc4bd9f1f7ba063bcdf9ada6b146d398d44e487c096cc51501d',
  // EVT-01: o where do findFirst de dedup ganhou perfil/usuario_tipo/estado (hash anterior: 92850ad5…); status e corpo idênticos.
  registrarEventoUsuario: '7c99c454f540c89415bda25e9e61113f9891595b93b0b2fdc25d238d78560014',
  buscarTour: '79f6b8f2564f9682c729c5111aa30966c78c7ca7827cb76e6465c09d83a3832f',
  buscarTourCandidatos: '4c94e4c627fb0fc6c71f10356ad93caff8c4a5a9953cfb8c16f9c035f576b1c9',
  buscarAparencia: '13bdb1867ec188ce48b7be27474023ca060f92486b56c48f31d960db817cbdba',
  buscarJornadas: 'ca3efb04c7f8c69bf66d891ff73db7c49ec65180d9e27cd14b8d6d95b2e1d472',
}
const GOLDEN_PURAS = '8241eb2c3e354eec811bdbfa42faf31179f5df5deed73945380a0f02911db5f9'
