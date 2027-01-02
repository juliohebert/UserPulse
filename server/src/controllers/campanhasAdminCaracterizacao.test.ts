import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import {
  remover, encerrar, criar, atualizar, duplicar, testarElegibilidade,
  TRANSICOES_STATUS_CAMPANHA, STATUS_INICIAL_CAMPANHA, validarTransicaoStatusCampanha, resolverRemocaoCampanha, resolverEncerramentoCampanha,
  motivoBloqueioReaberturaEncerrada, motivoBloqueioPublicarComDataFimPassada, motivoBloqueioEncerramentoSilencioso,
  parseDataVigencia, validarPeriodoVigencia, vigenciaCopiaCampanha,
} from './campanhas'

// REF-006 — CARACTERIZAÇÃO da administração de campanhas (ARQ-002/M7), escrita ANTES de extrair a
// lógica pura de status/vigência de controllers/campanhas.ts. Fixa: (1) as funções puras de status e
// vigência (matrizes de entrada → saída, por hash); (2) os handlers que as usam (remover, encerrar,
// criar, atualizar, duplicar) e (3) testarElegibilidade, incluindo suas diferenças em relação à
// elegibilidade pública. Sem banco, relógio congelado, dados sintéticos. Sem banco, relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as operações Prisma na ORDEM em que ocorrem
// (modelo, método, argumentos exatos) + o desfecho de cada transação (commit/rollback e quantas
// escritas foram desfeitas). O hash do conjunto por handler é comparado com o capturado no código
// pré-refatoração. Regerar SÓ se a regra mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/campanhasAdminCaracterizacao.test.ts

const AGORA = new Date('2026-07-10T12:00:00.000Z')
// CONS-02: os goldens fixam a regra de negócio. O protocolo de versão (campo atualizado_em, reserva condicional e a
// moldura das transações sem lock de tenant) fica fora do hash e é conferido à parte no bloco "CONS-02".
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (k, x) => (k === 'atualizado_em' ? undefined : x instanceof Date ? `D:${x.toISOString()}` : x === undefined ? '__undef__' : x))).digest('hex')
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'campanhaRegraExibicao', 'plano', 'usuarioAdmin', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', 'campanhaDestaqueItem', 'campanhaConteudoItem', 'eventoUsuario',
  'tourGuiado', 'eventoTour', 'jornada', 'etapaJornada', 'blocoJornada', 'eventoJornada']
type Chamada = { modelo: string; metodo: string; args: unknown }
type Override = (args: any) => unknown
let chamadas: Chamada[] = []
let reservas: any[] = []
let seq = 0
function semMolduraCas(lista: Chamada[]) {
  const fora = new Set<number>()
  let inicio = -1
  let comLock = false
  lista.forEach((c, i) => {
    if (c.metodo === 'advisoryLock') comLock = true
    if (c.modelo !== '$tx') return
    if (c.metodo === 'begin') { inicio = i; comLock = false } else if (!comLock) { fora.add(inicio); fora.add(i) }
  })
  return lista.filter((_c, i) => !fora.has(i))
}
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
const ESCRITAS = new Set(['create', 'upsert', 'update', 'updateMany', 'delete', 'deleteMany', 'createMany'])

function instalar(ov: Record<string, Override>) {
  for (const modelo of MODELOS) {
    p[modelo] = new Proxy({}, {
      get: (_t, metodo: string) => async (args: any) => {
        if (modelo === 'campanha' && metodo === 'updateMany' && args?.where?.atualizado_em) {
          reservas.push(args)
          return ov['campanha.reserva'] ? ov['campanha.reserva'](args) : { count: 1 }
        }
        chamadas.push({ modelo, metodo, args })
        const chave = `${modelo}.${metodo}`
        if (ov[chave]) { const r = ov[chave](args); if (r instanceof Error) throw r; return r }
        switch (metodo) {
          case 'findMany': case 'groupBy': return []
          case 'findFirst': case 'findUnique': return null
          case 'count': return 0
          case 'updateMany': case 'deleteMany': return { count: 0 }
          default: return { id: `${modelo}-${++seq}`, ...(args?.data ?? args?.create ?? {}) }
        }
      },
    })
  }
  p.$queryRaw = async () => []
  // BUG-001/BUG-002: criar e duplicar tomam um advisory lock por tenant dentro da transação; registrado como operação própria.
  // OPS-001: set_config do lock_timeout não é operação de negócio; só o advisory lock segue registrado.
  p.$executeRaw = async (...args: any[]) => { if (String(args[0].join('?')).includes('pg_advisory_xact_lock')) chamadas.push({ modelo: '$executeRaw', metodo: 'advisoryLock', args }); return 0 }
  p.$transaction = async (fn: any) => {
    const inicio = chamadas.length
    chamadas.push({ modelo: '$tx', metodo: 'begin', args: null })
    try {
      const r = await fn(p)
      chamadas.push({ modelo: '$tx', metodo: 'commit', args: { escritas: chamadas.slice(inicio).filter(c => ESCRITAS.has(c.metodo)).length } })
      return r
    } catch (e) {
      chamadas.push({ modelo: '$tx', metodo: 'rollback', args: { escritas_desfeitas: chamadas.slice(inicio).filter(c => ESCRITAS.has(c.metodo)).length } })
      throw e
    }
  }
}
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  chamadas = []; seq = 0
  for (const m of [...MODELOS, '$queryRaw', '$executeRaw', '$transaction']) salvos[m] = p[m]
  console.error = () => undefined
  delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

interface Cenario { nome: string; req: any; ov: Record<string, Override> }
const sc = (nome: string, req: any, ov: Record<string, Override> = {}): Cenario => ({ nome, req, ov })
const B = (body: Record<string, unknown>) => ({ body })
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const cenarios: Record<string, { fn: (q: any, r: any) => Promise<unknown>; lista: Cenario[] }> = {}
const def = (nome: string, fn: (q: any, r: any) => Promise<unknown>, lista: Cenario[]) => { cenarios[nome] = { fn, lista } }




const TENANT = (extra: Record<string, unknown> = {}) => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null, ...extra })
const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', slug: 'camp-1', nome_interno: 'Campanha 1', titulo: 'T', subtitulo: null, descricao: 'D', descricao_rich: null, tipo: 'novidade',
  sistema: 'erp', tela: 'home', status: 'ATIVA', ativo: true, gatilho: 'ao_abrir_tela', evento: null, modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
  data_inicio: null, data_fim: null, prioridade: 0, ordem: 0, criado_em: AGORA, atualizado_em: AGORA, modo_exibicao: 'modal_automatica', modo_navegacao: 'SCROLL',
  politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null, intervalo_reexibicao_dias: null, exige_confirmacao_leitura: false,
  feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false, observacao_categorias: null, permitir_fechar_modal: true, mostrar_uma_vez: false,
  encerrar_apos_evento: false, evento_conclusao: null, atraso_ms: 0, imagem_url: null, icone_url: null, video_url: null, texto_botao: null, url_botao: null, pergunta_feedback: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }], destaques: [], conteudos: [], ...extra,
})
const D1 = 86_400_000
const dias = (n: number) => new Date(AGORA.getTime() + n * D1)
const baseAdm = (c: unknown, ov: Record<string, Override> = {}): Record<string, Override> => ({
  'campanha.findFirst': (a: any) => (a?.where?.slug !== undefined ? null : c), 'campanha.findUnique': () => c, 'campanha.findMany': () => [], 'campanha.count': () => 0,
  'campanha.update': (a: any) => ({ ...(c as object), ...a.data }), 'campanha.create': (a: any) => ({ id: 'novo', ...a.data }),
  ...ov,
})
const A = (extra: Record<string, unknown> = {}, tenant: Record<string, unknown> = {}) => ({ adminUser: { id: 'adm1', tenant_id: 'tenantA', tenant: TENANT(tenant), role: 'ADMIN' }, ...extra })
const P = (id = 'c1') => ({ id })

def('remover', remover, [
  sc('ATIVA → inativada', A({ params: P() }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('INATIVA → já inativa', A({ params: P() }), baseAdm(CAMP({ status: 'INATIVA', ativo: false }))),
  sc('RASCUNHO → 400 (fora do grafo)', A({ params: P() }), baseAdm(CAMP({ status: 'RASCUNHO', ativo: false }))),
  sc('não encontrada (consulta filtra tenant) → 404', A({ params: P() }), baseAdm(null)),
  sc('tenant SUSPENDED → 403', A({ params: P() }, { status: 'SUSPENDED' }), baseAdm(CAMP())),
  sc('tenant CANCELED → 403', A({ params: P() }, { status: 'CANCELED' }), baseAdm(CAMP())),
  sc('tenant EXPIRED → 403', A({ params: P() }, { status: 'EXPIRED' }), baseAdm(CAMP())),
  sc('trial vencido → 403', A({ params: P() }, { status: 'TRIAL', trial_fim: dias(-1) }), baseAdm(CAMP())),
  sc('erro interno → 500', A({ params: P() }), baseAdm(CAMP(), { 'campanha.update': () => new Error('falha') })),
])
def('encerrar', encerrar, [
  sc('ATIVA sem data_fim → grava data_fim agora', A({ params: P() }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('ATIVA com data_fim futura → antecipa', A({ params: P() }), baseAdm(CAMP({ data_fim: dias(5) }))),
  sc('ATIVA com data_fim passada → já encerrada (sem escrita)', A({ params: P() }), baseAdm(CAMP({ data_fim: dias(-2) }))),
  sc('ATIVA não iniciada (data_inicio futura)', A({ params: P() }), baseAdm(CAMP({ data_inicio: dias(3), data_fim: dias(9) }))),
  sc('RASCUNHO → 400', A({ params: P() }), baseAdm(CAMP({ status: 'RASCUNHO' }))),
  sc('INATIVA → 400', A({ params: P() }), baseAdm(CAMP({ status: 'INATIVA' }))),
  sc('não encontrada → 404', A({ params: P() }), baseAdm(null)),
  sc('tenant SUSPENDED → 403', A({ params: P() }, { status: 'SUSPENDED' }), baseAdm(CAMP())),
  sc('erro interno → 500', A({ params: P() }), baseAdm(CAMP(), { 'campanha.update': () => new Error('falha') })),
])
const BODY_CRIAR = { nome_interno: 'Nova', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', regras_exibicao: [{ modo_identificacao: 'sistema_tela', tela: 'home' }] }
const cr = (body: Record<string, unknown> = {}, tenant: Record<string, unknown> = {}) => A({ body: { ...BODY_CRIAR, ...body } }, tenant)
def('criar', criar, [
  sc('cria RASCUNHO, ativo false, sem vigência', cr(), baseAdm(null)),
  sc('cria com vigência válida', cr({ data_inicio: dias(1).toISOString(), data_fim: dias(10).toISOString() }), baseAdm(null)),
  sc('vigência com data vazia/null vira null', cr({ data_inicio: '', data_fim: null }), baseAdm(null)),
  sc('data_inicio inválida → 400', cr({ data_inicio: 'xx' }), baseAdm(null)),
  sc('data_fim inválida → 400', cr({ data_fim: 'yy' }), baseAdm(null)),
  sc('início >= fim → 400', cr({ data_inicio: dias(5).toISOString(), data_fim: dias(5).toISOString() }), baseAdm(null)),
  sc('status ATIVA no corpo é ignorado (nasce RASCUNHO)', cr({ status: 'ATIVA', ativo: true }), baseAdm(null)),
  sc('tenant SUSPENDED → 403', cr({}, { status: 'SUSPENDED' }), baseAdm(null)),
  sc('erro interno → 500', cr(), baseAdm(null, { 'campanha.create': () => new Error('falha') })),
])
const up = (body: Record<string, unknown>, tenant: Record<string, unknown> = {}) => A({ params: P(), body }, tenant)
def('atualizar', atualizar, [
  sc('RASCUNHO → ATIVA publica', up({ status: 'ATIVA' }), baseAdm(CAMP({ status: 'RASCUNHO', ativo: false }))),
  sc('ATIVA → INATIVA', up({ status: 'INATIVA' }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('INATIVA → ATIVA reativa', up({ status: 'ATIVA' }), baseAdm(CAMP({ status: 'INATIVA', ativo: false }))),
  sc('RASCUNHO → INATIVA → 400', up({ status: 'INATIVA' }), baseAdm(CAMP({ status: 'RASCUNHO' }))),
  sc('mesmo status é no-op válido', up({ status: 'ATIVA', titulo: 'Novo' }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('status inválido → 400', up({ status: 'XYZ' }), baseAdm(CAMP())),
  sc('status minúsculo é normalizado', up({ status: ' inativa ' }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('legado ativo:true publica', up({ ativo: true }), baseAdm(CAMP({ status: 'INATIVA', ativo: false }))),
  sc('legado ativo:false inativa', up({ ativo: false }), baseAdm(CAMP({ status: 'ATIVA' }))),
  sc('publicar com data_fim passada → 400', up({ status: 'ATIVA', data_fim: dias(-1).toISOString() }), baseAdm(CAMP({ status: 'INATIVA', ativo: false }))),
  sc('publicar herdando data_fim passada → 400', up({ status: 'ATIVA' }), baseAdm(CAMP({ status: 'INATIVA', ativo: false, data_fim: dias(-3) }))),
  sc('reabrir campanha encerrada via data_fim → 400', up({ data_fim: dias(7).toISOString() }), baseAdm(CAMP({ status: 'ATIVA', data_fim: dias(-3) }))),
  sc('limpar data_fim de campanha encerrada → 400', up({ data_fim: null }), baseAdm(CAMP({ status: 'ATIVA', data_fim: dias(-3) }))),
  sc('encerramento silencioso (data_fim no passado) → 400', up({ data_fim: dias(-1).toISOString() }), baseAdm(CAMP({ status: 'ATIVA', data_fim: dias(4) }))),
  sc('antecipar data_fim para o futuro é permitido', up({ data_fim: dias(2).toISOString() }), baseAdm(CAMP({ status: 'ATIVA', data_fim: dias(8) }))),
  sc('editar data_fim em RASCUNHO/INATIVA passada é permitido', up({ data_fim: dias(-1).toISOString() }), baseAdm(CAMP({ status: 'INATIVA', data_fim: dias(-5) }))),
  sc('data_inicio inválida → 400', up({ data_inicio: 'xx' }), baseAdm(CAMP())),
  sc('data_fim inválida → 400', up({ data_fim: 'yy' }), baseAdm(CAMP())),
  sc('início >= fim → 400', up({ data_inicio: dias(6).toISOString(), data_fim: dias(2).toISOString() }), baseAdm(CAMP())),
  sc('período avalia contra o valor persistido', up({ data_inicio: dias(6).toISOString() }), baseAdm(CAMP({ data_fim: dias(2) }))),
  sc('limpar datas com string vazia', up({ data_inicio: '', data_fim: '' }), baseAdm(CAMP({ data_inicio: dias(-1), data_fim: dias(3) }))),
  sc('não encontrada (filtra tenant) → 404', up({ status: 'ATIVA' }), baseAdm(null)),
  sc('tenant SUSPENDED → 403', up({ status: 'ATIVA' }, { status: 'SUSPENDED' }), baseAdm(CAMP())),
  sc('tenant EXPIRED → 403', up({ titulo: 'x' }, { status: 'EXPIRED' }), baseAdm(CAMP())),
  sc('booleano não estrito → 400', up({ ativo: 'true' }), baseAdm(CAMP())),
  sc('erro interno → 500', up({ titulo: 'x' }), baseAdm(CAMP(), { 'campanha.update': () => new Error('falha') })),
])
def('duplicar', duplicar, [
  sc('cópia nasce RASCUNHO sem vigência (original com datas)', A({ params: P() }), baseAdm(CAMP({ data_inicio: dias(-2), data_fim: dias(9), status: 'ATIVA' }))),
  sc('cópia de INATIVA também nasce RASCUNHO', A({ params: P() }), baseAdm(CAMP({ status: 'INATIVA', ativo: false }))),
  sc('não encontrada → 404', A({ params: P() }), baseAdm(null)),
  sc('tenant SUSPENDED → 403', A({ params: P() }, { status: 'SUSPENDED' }), baseAdm(CAMP())),
  sc('erro interno → 500', A({ params: P() }), baseAdm(CAMP(), { 'campanha.create': () => new Error('falha') })),
])
const TE = (body: Record<string, unknown> = {}, tenant: Record<string, unknown> = {}) => A({ params: P(), body }, tenant)
const hv = (h: { viz?: Date; fb?: Date; conf?: Date; ev?: any[] } = {}): Record<string, Override> => ({
  'eventoCampanha.findFirst': () => (h.viz ? { criado_em: h.viz } : null),
  'feedback.findFirst': () => (h.fb ? { criado_em: h.fb } : null),
  'confirmacaoLeitura.findFirst': () => (h.conf ? { criado_em: h.conf } : null),
  'eventoUsuario.findMany': () => h.ev ?? [],
})
const R = (modo: string, extra: Record<string, unknown> = {}) => ({ modo_identificacao: modo, tela: null, url_contem: null, data_cy: null, ordem: 0, ...extra })
def('testarElegibilidade', testarElegibilidade, [
  sc('não encontrada → 404', TE(), baseAdm(null)),
  sc('RASCUNHO bloqueia', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ status: 'RASCUNHO' }))),
  sc('INATIVA bloqueia com outra mensagem', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ status: 'INATIVA' }))),
  sc('ATIVA elegível sem concorrente', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP())),
  sc('vigência: ainda não iniciou', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ data_inicio: dias(3) }))),
  sc('vigência: encerrada', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ data_fim: dias(-3) }))),
  sc('vigência: dentro do período', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ data_inicio: dias(-3), data_fim: dias(3) }))),
  sc('sistema não informado → aviso', TE({ tela: 'home' }), baseAdm(CAMP())),
  sc('sistema diferente bloqueia', TE({ sistema: 'outro', tela: 'home' }), baseAdm(CAMP())),
  sc('tela diferente bloqueia', TE({ sistema: 'erp', tela: 'perfil' }), baseAdm(CAMP())),
  sc('sem tela nem url → aviso', TE({ sistema: 'erp' }), baseAdm(CAMP())),
  sc('url_contem casa', TE({ sistema: 'erp', url: 'https://app.exemplo.com/pedidos/1' }), baseAdm(CAMP({ regras: [R('url_contem', { url_contem: '/pedidos' })] }))),
  sc('url_contem não casa', TE({ sistema: 'erp', url: 'https://app.exemplo.com/outro' }), baseAdm(CAMP({ regras: [R('url_contem', { url_contem: '/pedidos' })] }))),
  sc('só data_cy → aviso', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ regras: [R('data_cy', { data_cy: 'btn-x' })] }))),
  sc('sem regras cai nas colunas legadas', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ regras: [] }))),
  sc('apos_evento sem evento configurado', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ gatilho: 'apos_evento', evento: null }))),
  sc('apos_evento: evento não informado bloqueia', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ gatilho: 'apos_evento', evento: 'checkout' }))),
  sc('apos_evento: evento diferente bloqueia', TE({ sistema: 'erp', tela: 'home', evento: 'x' }), baseAdm(CAMP({ gatilho: 'apos_evento', evento: 'checkout' }))),
  sc('apos_evento: evento casa', TE({ sistema: 'erp', tela: 'home', evento: 'checkout' }), baseAdm(CAMP({ gatilho: 'apos_evento', evento: 'checkout' }))),
  sc('segmentação perfil casa (caixa)', TE({ sistema: 'erp', tela: 'home', perfil: 'admin' }), baseAdm(CAMP({ segmentar_perfis: ['Admin'] }))),
  sc('segmentação perfil ausente bloqueia', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ segmentar_perfis: ['Admin'] }))),
  sc('segmentação estado não casa bloqueia', TE({ sistema: 'erp', tela: 'home', estado: 'sp' }), baseAdm(CAMP({ segmentar_estados: ['RN'] }))),
  sc('segmentação cliente/unidade exatos', TE({ sistema: 'erp', tela: 'home', cliente_id: 'k1', unidade_id: 'un1' }), baseAdm(CAMP({ segmentar_cliente_ids: ['k1'], segmentar_unidade_ids: ['un1'] }))),
  sc('segmentação cliente com caixa diferente bloqueia (exato)', TE({ sistema: 'erp', tela: 'home', cliente_id: 'K1' }), baseAdm(CAMP({ segmentar_cliente_ids: ['k1'] }))),
  sc('segmentação domínio normalizado', TE({ sistema: 'erp', tela: 'home', dominio: 'HTTPS://App.Exemplo.com/' }), baseAdm(CAMP({ segmentar_dominios: ['app.exemplo.com'] }))),
  sc('sem usuário: política ignorada', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 3 }))),
  sc('always-show ignora histórico', TE({ sistema: 'erp', tela: 'home', usuario_id: 'qa' }), baseAdm(CAMP(), hv({ viz: dias(-1) }))),
  sc('uma_vez: já visualizou bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP(), hv({ viz: dias(-1) }))),
  sc('uma_vez: confirmação exigida e feita', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ exige_confirmacao_leitura: true }), hv({ conf: dias(-1) }))),
  sc('uma_vez: confirmação exigida e pendente', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ exige_confirmacao_leitura: true }), hv())),
  sc('uma_vez: já respondeu feedback bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP(), hv({ fb: dias(-1) }))),
  sc('uma_vez: sem histórico libera', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP(), hv())),
  sc('ate_responder: respondeu bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar' }), hv({ fb: dias(-1) }))),
  sc('ate_responder: confirmação exigida e pendente', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: true }), hv())),
  sc('ate_responder: confirmou bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: true }), hv({ conf: dias(-1) }))),
  sc('reexibir_apos_dias sem dias → aviso', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: null }), hv())),
  sc('reexibir_apos_dias dentro do prazo bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 5 }), hv({ viz: dias(-2) }))),
  sc('reexibir_apos_dias após o prazo libera', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 5 }), hv({ viz: dias(-9) }))),
  sc('reexibir_apos_dias nunca interagiu', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 5 }), hv())),
  sc('24h: bloqueio por fechamento recente', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_a_cada_24h' }), { 'eventoCampanha.findFirst': () => ({ criado_em: new Date(AGORA.getTime() - 3_600_000) }), 'eventoCampanha.findMany': () => [{ criado_em: new Date(AGORA.getTime() - 3_600_000), contexto: null }], 'feedback.findFirst': () => null, 'feedback.findMany': () => [], 'confirmacaoLeitura.findFirst': () => null, 'confirmacaoLeitura.findMany': () => [] })),
  sc('24h: sem histórico libera', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ politica_reexibicao: 'reexibir_a_cada_24h' }), hv())),
  sc('conclusão: evento sem usuário', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' }))),
  sc('conclusão: usuário já realizou bloqueia', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim' }), hv({ ev: [{ criado_em: dias(-1), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }] }))),
  sc('conclusão: evento de outro perfil não conta', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1', perfil: 'Admin' }), baseAdm(CAMP({ encerrar_apos_evento: true, evento_conclusao: 'fim', segmentar_perfis: ['Admin'] }), hv({ ev: [{ criado_em: dias(-1), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: 'Outro', usuario_tipo: null, estado: null }] }))),
  sc('concorrente de maior prioridade aparece primeiro', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findMany': () => [CAMP({ id: 'c2', nome_interno: 'Concorrente', prioridade: 5 })] })),
  sc('concorrente de menor prioridade é ignorado', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP({ prioridade: 5 }), { 'campanha.findMany': () => [CAMP({ id: 'c2', prioridade: 1 })] })),
  sc('empate: criada depois ranqueia primeiro', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findMany': () => [CAMP({ id: 'c2', nome_interno: 'Mais nova', criado_em: dias(1) })] })),
  sc('concorrente já visto pelo usuário não conta', TE({ sistema: 'erp', tela: 'home', usuario_id: 'u1' }), baseAdm(CAMP(), { ...hv({ viz: dias(-1) }), 'campanha.findMany': () => [CAMP({ id: 'c2', prioridade: 5 })] })),
  sc('concorrente em outra tela é ignorado', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findMany': () => [CAMP({ id: 'c2', prioridade: 5, regras: [R('sistema_tela', { tela: 'outra' })] })] })),
  sc('concorrente data_cy nunca conta', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findMany': () => [CAMP({ id: 'c2', prioridade: 5, regras: [R('data_cy', { data_cy: 'x' })] })] })),
  sc('bloqueada não consulta concorrentes', TE({ sistema: 'outro', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findMany': () => [CAMP({ id: 'c2', prioridade: 5 })] })),
  sc('erro interno → 500', TE({ sistema: 'erp', tela: 'home' }), baseAdm(CAMP(), { 'campanha.findFirst': () => new Error('falha') })),
])

async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }> = []
  for (const c of lista) {
    delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
    if (c.nome.startsWith('always-show')) process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'qa'
    chamadas = []; seq = 0
    instalar(c.ov)
    const r = res()
    await fn({ params: {}, query: {}, body: {}, ...c.req }, r)
    // CONS-02: DELETE devolve também o estado; no golden fica só a mensagem.
    const body = nome === 'remover' && r.body?.mensagem ? { mensagem: r.body.mensagem } : r.body
    saida.push({ cenario: c.nome, code: r.code, body, chamadas: semMolduraCas(chamadas) })
  }
  return saida
}

describe('administração de campanhas (status, vigência, elegibilidade): status, corpo, operações Prisma (ordem) e transações idênticos', () => {
  for (const nome of Object.keys(cenarios)) {
    test(`${nome} (${cenarios[nome].lista.length} cenários)`, async () => {
      const r = await executar(nome)
      const h = sha(r)
      if (process.env.CARACTERIZACAO_DUMP) for (const x of r) console.log(`DUMP ${nome} | ${x.code} | ${x.cenario} | ${JSON.stringify(x.body).slice(0,80)}`)
      if (process.env.CARACTERIZACAO_DUMP) for (const x of r) console.log(`DUMP ${nome} | ${x.code} | ${x.cenario} | ${JSON.stringify(x.body).slice(0,90)}`)
      const variedade = new Set(r.map(x => `${x.code}|${sha(x.body).slice(0, 8)}`)).size
      if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_${nome} ${h} variedade=${variedade} codes=${[...new Set(r.map(x => x.code))].join(',')}`)
      assert.ok(variedade >= 3, `${nome}: cenários pouco variados (${variedade})`)
      assert.equal(h, GOLDEN[nome])
    })
  }

  test('funções puras de status e vigência: matrizes de entrada → saída idênticas', () => {
    const STATUS = ['RASCUNHO', 'ATIVA', 'INATIVA'] as const
    const datas = [null, dias(-5), dias(-1), AGORA, dias(1), dias(5)]
    const entradas = ['', null, undefined, 'xx', '2026-08-01', '2026-08-01T10:00:00.000Z', 0, 1752148800000, AGORA, new Date('x')] as unknown[]
    const saida = {
      transicoes: TRANSICOES_STATUS_CAMPANHA, inicial: STATUS_INICIAL_CAMPANHA,
      validar: STATUS.flatMap(a => STATUS.map(b => [a, b, validarTransicaoStatusCampanha(a, b)])),
      remocao: STATUS.map(s => resolverRemocaoCampanha(s)),
      encerramento: STATUS.flatMap(s => datas.map(d => [s, d, resolverEncerramentoCampanha(s, d, AGORA)])),
      reabertura: STATUS.flatMap(s => datas.flatMap(a => datas.map(b => [s, a, b, motivoBloqueioReaberturaEncerrada(s, a, b, AGORA)]))),
      publicar: datas.map(d => motivoBloqueioPublicarComDataFimPassada(d, AGORA)),
      silencioso: STATUS.flatMap(s => datas.flatMap(a => datas.map(b => [s, a, b, motivoBloqueioEncerramentoSilencioso(s, a, b, AGORA)]))),
      parse: entradas.map(v => parseDataVigencia(v, 'Data X')),
      periodo: datas.flatMap(a => datas.map(b => [a, b, validarPeriodoVigencia(a, b)])),
      copia: datas.map(d => vigenciaCopiaCampanha(d, d)),
    }
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS_STATUS_VIGENCIA ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN_PURAS)
  })
  test('contratos legíveis: status, vigência, tenant e elegibilidade', async () => {
    const rm = await executar('remover'); const por = (l: any[], n: string) => l.find(x => x.cenario === n)!
    assert.deepEqual(por(rm, 'ATIVA → inativada').body, { mensagem: 'Campanha inativada com sucesso.' })
    assert.deepEqual(por(rm, 'INATIVA → já inativa').body, { mensagem: 'Campanha já estava inativa.' })
    assert.equal(por(rm, 'RASCUNHO → 400 (fora do grafo)').code, 400)
    assert.equal((por(rm, 'não encontrada (consulta filtra tenant) → 404').chamadas[0].args as any).where.tenant_id, 'tenantA')
    for (const n of ['tenant SUSPENDED → 403', 'tenant CANCELED → 403', 'tenant EXPIRED → 403']) {
      assert.equal(por(rm, n).code, 403)
      assert.deepEqual(por(rm, n).chamadas, [])
    }
    const en = await executar('encerrar')
    const agendada = por(en, 'ATIVA não iniciada (data_inicio futura)')
    assert.equal(agendada.code, 400)
    assert.deepEqual(agendada.body, { erro: 'Esta campanha ainda não começou e não pode ser encerrada. Para impedir a exibição, desative-a.' })
    // Só a leitura filtrada por tenant: nenhuma escrita nem outra operação Prisma.
    assert.deepEqual(agendada.chamadas, [{ modelo: 'campanha', metodo: 'findFirst', args: { where: { id: 'c1', tenant_id: 'tenantA' } } }])
    const du = await executar('duplicar')
    const cr = por(du, 'cópia nasce RASCUNHO sem vigência (original com datas)').chamadas.find((c: any) => c.metodo === 'create')!.args as any
    assert.deepEqual([cr.data.status, cr.data.ativo, cr.data.data_inicio, cr.data.data_fim], ['RASCUNHO', false, null, null])
    const te = await executar('testarElegibilidade')
    const ok = por(te, 'ATIVA elegível sem concorrente').body as any
    assert.deepEqual([ok.elegivel, ok.exibiria, ok.motivo], [true, true, 'Campanha elegível para exibição.'])
    assert.equal((por(te, 'RASCUNHO bloqueia').body as any).motivo, 'A campanha está em rascunho e nunca foi publicada.')
    assert.equal((por(te, 'INATIVA bloqueia com outra mensagem').body as any).motivo, 'A campanha está inativa.')
    assert.equal(por(te, 'bloqueada não consulta concorrentes').chamadas.filter((c: any) => c.modelo === 'campanha' && c.metodo === 'findMany').length, 0)
    assert.equal(por(te, 'concorrente de maior prioridade aparece primeiro').chamadas.filter((c: any) => c.modelo === 'campanha' && c.metodo === 'findMany').length, 1)
    for (const l of [rm, en, du, te])for (const x of l) assert.ok(x.code !== 500 || x.cenario.includes('erro'), `${x.cenario} → ${x.code}`)
  })
})

describe('CONS-02: versão da campanha (protocolo, sem banco)', () => {
  const chamar = async (fn: (q: any, r: any) => Promise<unknown>, req: any, ov: Record<string, Override>) => {
    chamadas = []; reservas = []; seq = 0
    instalar(ov)
    const r = res()
    await fn({ params: {}, query: {}, body: {}, ...req }, r)
    return r
  }
  const escritas = () => chamadas.filter(c => ESCRITAS.has(c.metodo))
  const VELHO = '2000-01-01T00:00:00.000Z'
  const DEPOIS = new Date(AGORA.getTime() + 1)
  const acoes: Array<[string, (q: any, r: any) => Promise<unknown>, (token: unknown) => any]> = [
    ['PUT', atualizar, t => A({ params: P(), body: { titulo: 'x', atualizado_em: t } })],
    ['PUT ATIVA', atualizar, t => A({ params: P(), body: { status: 'ATIVA', atualizado_em: t } })],
    ['DELETE', remover, t => A({ params: P(), query: { atualizado_em: t } })],
    ['encerrar', encerrar, t => A({ params: P(), body: { atualizado_em: t } })],
  ]

  for (const [nome, fn, req] of acoes) {
    test(`${nome}: token velho 409, inválido 400, sem token reserva a versão lida por id+tenant`, async () => {
      const velho = await chamar(fn, req(VELHO), baseAdm(CAMP()))
      assert.deepEqual([velho.code, velho.body.codigo], [409, 'EDICAO_CONCORRENTE'])
      assert.deepEqual([reservas.length, escritas().length], [0, 0])
      for (const t of [null, 'ontem', '2026-07-10', ['x']]) {
        assert.equal((await chamar(fn, req(t), baseAdm(CAMP()))).code, 400, String(t))
        assert.equal(escritas().length, 0)
      }
      assert.equal((await chamar(fn, req(undefined), baseAdm(CAMP()))).code, 200)
      assert.deepEqual(reservas, [{ where: { id: 'c1', tenant_id: 'tenantA', atualizado_em: AGORA }, data: { atualizado_em: DEPOIS } }])
      assert.deepEqual((escritas()[0].args as any).data.atualizado_em, DEPOIS)
    })

    test(`${nome}: reserva perdida vira 409, ou 404 se a campanha sumiu, sem gravar`, async () => {
      const perdida = { 'campanha.reserva': () => ({ count: 0 }) }
      const conflito = await chamar(fn, req(AGORA.toISOString()), baseAdm(CAMP(), perdida))
      assert.deepEqual([conflito.code, conflito.body.codigo], [409, 'EDICAO_CONCORRENTE'])
      assert.equal(escritas().length, 0)
      let leituras = 0
      const sumiu = await chamar(fn, req(undefined), baseAdm(CAMP(), {
        ...perdida,
        // a leitura da requisição (e a releitura sob lock, na ativação) ainda enxergam; a conferência final não
        'campanha.findFirst': (a: any) => { if (a?.select?.id) return null; leituras++; return CAMP() },
      }))
      assert.equal(sumiu.code, 404)
      assert.equal(escritas().length, 0)
      assert.ok(leituras >= 1)
    })
  }

  test('DELETE devolve a mensagem e o estado da própria resposta; no-op mantém o carimbo lido', async () => {
    const r = await chamar(remover, A({ params: P() }), baseAdm(CAMP()))
    assert.deepEqual(r.body, { mensagem: 'Campanha inativada com sucesso.', status: 'INATIVA', ativo: false, data_inicio: null, data_fim: null, atualizado_em: DEPOIS })
    const noop = await chamar(remover, A({ params: P() }), baseAdm(CAMP({ status: 'INATIVA', ativo: false })))
    assert.deepEqual(noop.body, { mensagem: 'Campanha já estava inativa.', status: 'INATIVA', ativo: false, data_inicio: null, data_fim: null, atualizado_em: AGORA })
    assert.equal(reservas.length, 0)
  })

  test('encerrar já encerrada não avança o carimbo', async () => {
    const r = await chamar(encerrar, A({ params: P() }), baseAdm(CAMP({ data_fim: dias(-2) })))
    assert.deepEqual([r.code, r.body.atualizado_em, reservas.length, escritas().length], [200, AGORA, 0, 0])
  })
})

const GOLDEN: Record<string, string> = {
  atualizar: '44f0b4ea4775cb13109b21d308c50e82cac86d389d9eae0391739c283e5b2293',
  criar: '09245d500339025c606a422b6463b28934d4beccd54d9a7e9ac69c2b376e533b',
  duplicar: 'bcb96aa555867605b20e4d0d76da45a67e2a1f15f94e78ab3b801e4edd4db654',
  // Delta deliberado sobre 178d1029…: só 'ATIVA não iniciada (data_inicio futura)' (agora HTTP 400, sem escrita).
  encerrar: 'a8002cf799f7c19c6617de6a86f757f4a4aed337f3ca7affefa51656b8c2a7fa',
  remover: '8a8d104caa26e9ac5b7f50a090cbcc7eabebe4ceab845ac240cb359b2c67c6a4',
  // ELG-003: delta deliberado sobre d42cf8ec…: só 'apos_evento sem evento configurado' (agora bloqueia, sem consultar concorrentes).
  // DELTA AUDITADO (baseline #439 vs. candidato; comparação de saídas brutas): consultas de conclusão registram `sistema: { equals, mode: 'insensitive' }`.
  testarElegibilidade: 'c470e4c680be9037ace95484556370f52ca2514f46eed59c57dd3a591eab04f0',
}
const GOLDEN_PURAS = 'e946f2c21ea251a765ff44d344362ee083975b2e63f2a253f69ca1f3cedafd9b'
