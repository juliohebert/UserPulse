import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import {
  registrarEvento, registrarConfirmacao, registrarFeedback, registrarEventoTour, registrarEventoJornada,
  calcularConclusoesJornada, chaveEventoJornada, contextoEventoJornadaCorresponde,
} from './widget'

// REF-003 — CARACTERIZAÇÃO da coordenação evento → conclusão de Jornada (ARQ-002/M4), escrita ANTES
// de extrair esse bloco de controllers/widget.ts. Sem banco, relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as operações Prisma na ORDEM em que ocorrem
// (modelo, método, argumentos exatos) + o desfecho de cada transação (commit/rollback e quantas
// escritas foram desfeitas). O hash do conjunto por handler é comparado com o capturado no código
// pré-refatoração. Regerar SÓ se a regra mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/jornadaConclusaoCaracterizacao.test.ts

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (_k, x) => (x instanceof Date ? `D:${x.toISOString()}` : x === undefined ? '__undef__' : x))).digest('hex')
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', 'campanhaDestaqueItem', 'campanhaConteudoItem', 'eventoUsuario',
  'tourGuiado', 'eventoTour', 'jornada', 'etapaJornada', 'blocoJornada', 'eventoJornada']
type Chamada = { modelo: string; metodo: string; args: unknown }
type Override = (args: any) => unknown
let chamadas: Chamada[] = []
let seq = 0
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
const ESCRITAS = new Set(['create', 'upsert', 'update', 'updateMany', 'delete', 'deleteMany', 'createMany'])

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
          case 'updateMany': case 'deleteMany': return { count: 0 }
          default: return { id: `${modelo}-${++seq}`, ...(args?.data ?? args?.create ?? {}) }
        }
      },
    })
  }
  p.$queryRaw = async () => []
  p.$executeRaw = async () => 0 // A4: lock advisory (sem banco, no-op; não entra no hash)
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

const TENANT = (extra: Record<string, unknown> = {}) => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, ...extra })
const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', status: 'ATIVA', ativo: true, sistema: 'erp', slug: 'camp-1', gatilho: 'ao_abrir_tela', evento: null, modo_identificacao: 'sistema_tela',
  tela: 'home', url_contem: null, data_cy: null, data_inicio: null, data_fim: null, prioridade: 0, criado_em: AGORA, titulo: 'T', modo_exibicao: 'modal',
  politica_reexibicao: 'ate_responder_ou_confirmar', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
  exige_confirmacao_leitura: true, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false,
  encerrar_apos_evento: false, evento_conclusao: null, url_botao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  destaques: [], conteudos: [], regras: [], ...extra,
})
const J = (extra: Record<string, unknown> = {}) => ({ jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'x1', ...extra })
const CTX = (extra: Record<string, unknown> = {}) => ({ __up_jornada: J(extra) })
const ETAPA = { id: 'e1', bloco_id: 'b1' }
// Jornada com 2 blocos obrigatórios; "concluídas" controla quais etapas já têm etapa_concluida.
const BLOCOS = [
  { id: 'b1', ativo: true, obrigatorio: true, etapas: [{ id: 'e1', obrigatoria: true }, { id: 'e2', obrigatoria: false }] },
  { id: 'b2', ativo: true, obrigatorio: true, etapas: [{ id: 'e3', obrigatoria: true }] },
]
const jornadaEstado = (concluidas: string[], blocos: unknown = BLOCOS, ov: Record<string, Override> = {}): Record<string, Override> => ({
  'etapaJornada.findFirst': () => ETAPA,
  'blocoJornada.findMany': () => blocos,
  'eventoJornada.findMany': () => concluidas.map(etapa_id => ({ etapa_id })),
  ...ov,
})
const base = (ov: Record<string, Override> = {}): Record<string, Override> => ({
  'tenant.findUnique': (a) => (a.where.public_key === 'pk' ? TENANT() : null),
  'campanha.findFirst': () => CAMP(), 'campanha.findUnique': () => CAMP(), 'campanha.findMany': () => [CAMP()],
  ...ov,
})
const outroUsuario = { 'eventoJornada.upsert': (a: any) => ({ id: 'ev', ...a.create, usuario_id: 'outro' }) }
const outraExecucao = { 'eventoJornada.upsert': (a: any) => ({ id: 'ev', ...a.create, execucao_jornada_id: 'x-outra' }) }

interface Cenario { nome: string; req: Record<string, unknown>; ov: Record<string, Override> }
const sc = (nome: string, req: Record<string, unknown>, ov: Record<string, Override> = {}): Cenario => ({ nome, req, ov })
const B = (body: Record<string, unknown>) => ({ body })
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const cenarios: Record<string, { fn: (q: any, r: any) => Promise<unknown>; lista: Cenario[] }> = {}
const def = (nome: string, fn: (q: any, r: any) => Promise<unknown>, lista: Cenario[]) => { cenarios[nome] = { fn, lista } }

const ev = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', tipo_evento: 'clique_cta', usuario_id: 'u1', sistema: 'erp', tela: 'home', contexto: CTX(), ...extra })
const MESMA = (n: string) => `${n}: etapa concluída avança o pacote e a jornada`
def('registrarEvento', registrarEvento, [
  sc('clique_cta conclui etapa e fecha pacote e jornada', ev(), base(jornadaEstado(['e1', 'e3']))),
  sc('clique_cta conclui etapa, pacote fecha, jornada não', ev(), base(jornadaEstado(['e1']))),
  sc('clique_cta conclui etapa, nada fecha (etapa obrigatória pendente)', ev(), base(jornadaEstado([], [{ ...BLOCOS[0], etapas: [{ id: 'e1', obrigatoria: true }, { id: 'e9', obrigatoria: true }] }, BLOCOS[1]]))),
  sc('pacote inativo não conclui', ev(), base(jornadaEstado(['e1'], [{ ...BLOCOS[0], ativo: false }, BLOCOS[1]]))),
  sc('visualizacao não conclui etapa', ev({ tipo_evento: 'visualizacao' }), base(jornadaEstado(['e1']))),
  sc('clique_cta anônimo não conclui', ev({ usuario_id: undefined }), base(jornadaEstado(['e1']))),
  sc('clique_cta sem contexto de jornada', ev({ contexto: { foo: 1 } }), base(jornadaEstado(['e1']))),
  sc('contexto com campo vazio é ignorado', ev({ contexto: CTX({ etapa_id: '' }) }), base(jornadaEstado(['e1']))),
  sc('contexto __up_jornada array é ignorado', ev({ contexto: { __up_jornada: [] } }), base(jornadaEstado(['e1']))),
  sc('etapa inválida → 400 e evento da campanha revertido', ev(), base(jornadaEstado(['e1'], BLOCOS, { 'etapaJornada.findFirst': () => null }))),
  sc('conflito com conclusão existente (outro usuário) → 400 e rollback', ev(), base(jornadaEstado(['e1'], BLOCOS, outroUsuario))),
  sc('conflito com conclusão existente (outra execução) → 400 e rollback', ev(), base(jornadaEstado(['e1'], BLOCOS, outraExecucao))),
  sc('idempotência: upsert reaproveita evento idêntico', ev(), base(jornadaEstado(['e1'], BLOCOS, { 'eventoJornada.upsert': (a: any) => ({ id: 'ev-existente', ...a.create }) }))),
  sc('campanha de outro tenant → 404 sem escrita', ev(), base({ 'campanha.findUnique': () => CAMP({ tenant_id: 'tenantB' }) })),
  sc('pk inválida → 404', ev({ public_key: 'x' }), base()),
  sc('falha ao gravar evento → 500', ev(), base(jornadaEstado(['e1'], BLOCOS, { 'eventoCampanha.create': () => new Error('falha sintética') }))),
  sc('falha ao sincronizar progresso → 500 e rollback', ev(), base(jornadaEstado(['e1'], BLOCOS, { 'blocoJornada.findMany': () => new Error('falha sintética') }))),
  sc('etapa pertence a outro tenant (consulta filtra tenant_id)', ev({ contexto: CTX({ jornada_id: 'jOutra' }) }), base(jornadaEstado(['e1'], BLOCOS, { 'etapaJornada.findFirst': (a: any) => (a.where.bloco.jornada.tenant_id === 'tenantA' && a.where.bloco.jornada_id === 'j1' ? ETAPA : null) }))),
])
const cf = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', usuario_id: 'u1', usuario_nome: 'N', usuario_email: 'e@x.invalid', contexto: CTX(), ...extra })
def('registrarConfirmacao', registrarConfirmacao, [
  sc(MESMA('confirmação'), cf(), base(jornadaEstado(['e1', 'e3']))),
  sc('confirmação sem contexto de jornada', cf({ contexto: undefined }), base(jornadaEstado([]))),
  sc('confirmação com etapa inválida → 400 e rollback', cf(), base(jornadaEstado([], BLOCOS, { 'etapaJornada.findFirst': () => null }))),
  sc('confirmação em conflito → 400 e rollback', cf(), base(jornadaEstado(['e1'], BLOCOS, outroUsuario))),
  sc('confirmação: progresso parcial', cf(), base(jornadaEstado(['e1']))),
  sc('confirmação: erro interno do progresso → 500', cf(), base(jornadaEstado(['e1'], BLOCOS, { 'eventoJornada.findMany': () => new Error('falha') }))),
  sc('campanha não exige confirmação → 400 sem escrita', cf(), base({ 'campanha.findUnique': () => CAMP({ exige_confirmacao_leitura: false }) })),
  sc('outro tenant → 404', cf(), base({ 'campanha.findUnique': () => CAMP({ tenant_id: 'tenantB' }) })),
])
const HIST_RESPONDIDO: Record<string, Override> = { 'feedback.findFirst': () => ({ criado_em: AGORA }), 'feedback.findMany': () => [{ criado_em: AGORA }], 'confirmacaoLeitura.findFirst': () => ({ criado_em: AGORA }), 'confirmacaoLeitura.findMany': () => [{ criado_em: AGORA }] }
const fb = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', campanha_id: 'c1', usuario_id: 'u2', nota: 9, observacao: 'ok', usuario_nome: 'N', usuario_email: 'e@x.invalid', sistema: 'erp', tela: 'home', contexto: CTX(), ...extra })
def('registrarFeedback', registrarFeedback, [
  sc(MESMA('feedback'), fb(), base(jornadaEstado(['e1', 'e3']))),
  sc('feedback sem contexto de jornada', fb({ contexto: undefined }), base(jornadaEstado([]))),
  sc('feedback com etapa inválida → 400 e rollback', fb(), base(jornadaEstado([], BLOCOS, { 'etapaJornada.findFirst': () => null }))),
  sc('feedback em conflito → 400 e rollback', fb(), base(jornadaEstado(['e1'], BLOCOS, outraExecucao))),
  sc('feedback em jornada ignora histórico de reexibição', fb({ usuario_id: 'u1' }), base(jornadaEstado(['e1'], BLOCOS, HIST_RESPONDIDO))),
  sc('feedback fora de jornada já respondido → 409', fb({ usuario_id: 'u1', contexto: undefined }), base(HIST_RESPONDIDO)),
  sc('feedback: erro ao gravar → 500', fb(), base(jornadaEstado(['e1'], BLOCOS, { 'feedback.create': () => new Error('falha') }))),
  sc('feedback: outro tenant → 400', fb(), base({ 'campanha.findUnique': () => CAMP({ tenant_id: 'tenantB' }), 'campanha.findFirst': () => CAMP({ tenant_id: 'tenantB' }) })),
])
const TOUR = { id: 't1', tenant_id: 'tenantA', ativo: true, permite_autonomo: true, permite_jornada: true, gatilhos: [{ tipo: 'manual' }] }
const tr = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', tour_id: 't1', tipo_evento: 'concluido', usuario_id: 'u1', execucao_id: 'ex1', origem: 'jornada', gatilho: 'etapa_jornada', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'x1', ...extra })
const tbase = (ov: Record<string, Override> = {}) => base({ 'tourGuiado.findUnique': () => TOUR, 'etapaJornada.findFirst': () => ({ id: 'e1', tour_id: 't1' }), 'blocoJornada.findMany': () => BLOCOS, 'eventoJornada.findMany': () => [{ etapa_id: 'e1' }, { etapa_id: 'e3' }], ...ov })
def('registrarEventoTour', registrarEventoTour, [
  sc('tour concluído em jornada avança pacote e jornada', tr(), tbase()),
  sc('tour concluído em jornada: só pacote fecha', tr(), tbase({ 'eventoJornada.findMany': () => [{ etapa_id: 'e1' }] })),
  sc('tour em jornada, evento que não conclui', tr({ tipo_evento: 'passo_visualizado', passo_ordem: 1 }), tbase()),
  sc('tour autônomo concluído não toca jornada', tr({ origem: 'autonomo', gatilho: 'manual', jornada_id: undefined, bloco_id: undefined, etapa_id: undefined, execucao_jornada_id: undefined }), tbase()),
  sc('tour em jornada com conflito → rollback', tr(), tbase(outroUsuario)),
  sc('tour em jornada com contexto incompleto → 400', tr({ execucao_jornada_id: undefined }), tbase()),
  sc('tour em jornada com etapa de outro tour → 404', tr(), tbase({ 'etapaJornada.findFirst': () => ({ id: 'e1', tour_id: 'outro' }) })),
  sc('tour de outro tenant → 404', tr(), tbase({ 'tourGuiado.findUnique': () => ({ ...TOUR, tenant_id: 'tenantB' }) })),
  sc('tour: erro ao sincronizar → 500 e rollback', tr(), tbase({ 'blocoJornada.findMany': () => new Error('falha') })),
])
const ej = (extra: Record<string, unknown> = {}) => {
  const b: Record<string, unknown> = { public_key: 'pk', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e2', tipo_evento: 'etapa_concluida', usuario_id: 'u1', execucao_jornada_id: 'x1', ...extra }
  if (!('chave_idempotencia' in extra)) b.chave_idempotencia = chaveEventoJornada({ execucao_jornada_id: 'x1', jornada_id: 'j1', bloco_id: b.bloco_id as any, etapa_id: b.etapa_id as any, tipo_evento: String(b.tipo_evento) })
  return B(b)
}
const jbase = (ov: Record<string, Override> = {}) => base({
  'jornada.findUnique': () => ({ id: 'j1', tenant_id: 'tenantA', ativo: true }),
  'blocoJornada.findFirst': () => ({ id: 'b1', jornada_id: 'j1' }),
  'etapaJornada.findFirst': () => ({ id: 'e2', bloco_id: 'b1', tipo: 'manual' }),
  'blocoJornada.findMany': () => BLOCOS, 'eventoJornada.findMany': () => [{ etapa_id: 'e1' }, { etapa_id: 'e3' }], ...ov,
})
const P2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' })
def('registrarEventoJornada', registrarEventoJornada, [
  sc('etapa manual concluída avança progresso', ej(), jbase()),
  sc('etapa_aberta não sincroniza', ej({ tipo_evento: 'etapa_aberta' }), jbase()),
  sc('bloco_concluido confirma progresso (deduplicado)', ej({ tipo_evento: 'bloco_concluido', etapa_id: undefined }), jbase()),
  sc('bloco_concluido sem progresso → 409', ej({ tipo_evento: 'bloco_concluido', etapa_id: undefined }), jbase({ 'eventoJornada.findMany': () => [] })),
  sc('jornada_concluida confirma progresso', ej({ tipo_evento: 'jornada_concluida', bloco_id: undefined, etapa_id: undefined }), jbase()),
  sc('jornada_concluida sem pacote → 409', ej({ tipo_evento: 'jornada_concluida', bloco_id: undefined, etapa_id: undefined }), jbase({ 'blocoJornada.findFirst': () => null })),
  sc('jornada_concluida sem progresso → 409', ej({ tipo_evento: 'jornada_concluida', bloco_id: undefined, etapa_id: undefined }), jbase({ 'eventoJornada.findMany': () => [{ etapa_id: 'e1' }] })),
  sc('etapa de campanha/tour exige o endpoint do conteúdo → 400', ej(), jbase({ 'etapaJornada.findFirst': () => ({ id: 'e2', bloco_id: 'b1', tipo: 'campanha' }) })),
  sc('chave não corresponde ao contexto → 400', ej({ chave_idempotencia: 'errada' }), jbase()),
  sc('sem execucao/chave → 400', ej({ execucao_jornada_id: undefined }), jbase()),
  sc('sem usuario_id → 400', ej({ usuario_id: undefined }), jbase()),
  sc('jornada de outro tenant → 404', ej(), jbase({ 'jornada.findUnique': () => ({ id: 'j1', tenant_id: 'tenantB', ativo: true }) })),
  sc('jornada inativa → 404', ej(), jbase({ 'jornada.findUnique': () => ({ id: 'j1', tenant_id: 'tenantA', ativo: false }) })),
  sc('pk inválida → 404', ej({ public_key: 'x' }), jbase()),
  sc('duplicado (P2002) idêntico → 200 deduplicado e reavalia progresso', ej(), jbase({ 'eventoJornada.create': () => P2002(), 'eventoJornada.findUnique': (a: any) => ({ jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e2', tipo_evento: 'etapa_concluida', usuario_id: 'u1', execucao_jornada_id: 'x1', chave: a.where }) })),
  sc('duplicado (P2002) em outro contexto → 409', ej(), jbase({ 'eventoJornada.create': () => P2002(), 'eventoJornada.findUnique': () => ({ jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e2', tipo_evento: 'etapa_concluida', usuario_id: 'outro', execucao_jornada_id: 'x1' }) })),
  sc('duplicado (P2002) sem registro existente → 409', ej(), jbase({ 'eventoJornada.create': () => P2002() })),
  sc('erro não-P2002 → 500', ej(), jbase({ 'eventoJornada.create': () => new Error('falha') })),
])

async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }> = []
  for (const c of lista) {
    chamadas = []; seq = 0
    instalar(c.ov)
    const r = res()
    await fn({ params: {}, query: {}, ...c.req }, r)
    saida.push({ cenario: c.nome, code: r.code, body: r.body, chamadas: chamadas.slice() })
  }
  return saida
}

describe('coordenação evento → conclusão de jornada: status, corpo, operações Prisma (ordem) e transações idênticos', () => {
  for (const nome of Object.keys(cenarios)) {
    test(`${nome} (${cenarios[nome].lista.length} cenários)`, async () => {
      const r = await executar(nome)
      const h = sha(r)
      if (process.env.CARACTERIZACAO_DUMP) for (const x of r) console.log(`DUMP ${nome} | ${x.code} | ${x.cenario} | ${JSON.stringify(x.body).slice(0,90)}`)
      const variedade = new Set(r.map(x => `${x.code}|${sha(x.body).slice(0, 8)}`)).size
      if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_${nome} ${h} variedade=${variedade} codes=${[...new Set(r.map(x => x.code))].join(',')}`)
      assert.ok(variedade >= 3, `${nome}: cenários pouco variados (${variedade})`)
      assert.equal(h, GOLDEN[nome])
    })
  }
  test('contratos legíveis: atomicidade, mensagens e flags de progresso', async () => {
    const e = await executar('registrarEvento')
    const por = (n: string) => e.find(x => x.cenario === n)!
    const ok = por('clique_cta conclui etapa e fecha pacote e jornada')
    assert.equal(ok.code, 201)
    assert.deepEqual(ok.body, { ok: true, etapa_concluida: true, bloco_concluido: true, jornada_concluida: true })
    const inv = por('etapa inválida → 400 e evento da campanha revertido')
    assert.deepEqual([inv.code, inv.body], [400, { erro: 'Contexto de Jornada da Campanha inválido.' }])
    assert.deepEqual(inv.chamadas.filter(c => c.modelo === '$tx').map(c => c.metodo), ['begin', 'rollback'])
    assert.equal(inv.chamadas.find(c => c.metodo === 'rollback')!.args && (inv.chamadas.find(c => c.metodo === 'rollback')!.args as any).escritas_desfeitas, 1)
    const conf = por('conflito com conclusão existente (outro usuário) → 400 e rollback')
    assert.deepEqual([conf.code, conf.body], [400, { erro: 'Contexto de Jornada da Campanha conflita com uma conclusão existente.' }])
    const ordem = ok.chamadas.filter(c => c.modelo === 'eventoCampanha' || c.modelo === 'eventoJornada').map(c => `${c.modelo}.${c.metodo}`)
    assert.deepEqual(ordem, ['eventoCampanha.create', 'eventoJornada.upsert', 'eventoJornada.findMany', 'eventoJornada.upsert', 'eventoJornada.upsert'])
    assert.equal(por('campanha de outro tenant → 404 sem escrita').chamadas.some(c => ESCRITAS.has(c.metodo)), false)
    const t = await executar('registrarEventoJornada')
    assert.deepEqual(t.find(x => x.cenario === 'bloco_concluido sem progresso → 409')!.code, 409)
    assert.equal(t.find(x => x.cenario === 'duplicado (P2002) idêntico → 200 deduplicado e reavalia progresso')!.code, 200)
  })
  test('HELP-02: etapa_concluida de link com URL inválida é recusada sem escrita; link válido e etapa_aberta seguem', async () => {
    const rodar = async (url: string | null, extra: Record<string, unknown> = {}) => {
      chamadas = []; seq = 0
      instalar(jbase({ 'etapaJornada.findFirst': () => ({ id: 'e2', bloco_id: 'b1', tipo: 'link', url }) }))
      const r = res(); await registrarEventoJornada({ params: {}, query: {}, ...ej(extra) } as any, r)
      return { code: r.code, body: r.body, escreveu: chamadas.some(c => c.modelo === 'eventoJornada' && ESCRITAS.has(c.metodo)) }
    }
    for (const ruim of ['javascript:alert(1)', 'http://exemplo.com', 'https://u:p@exemplo.com', 'https:///exemplo.com', null]) {
      const r = await rodar(ruim)
      assert.deepEqual([r.code, r.body, r.escreveu], [400, { erro: 'Este link está indisponível.' }, false], String(ruim))
    }
    assert.equal((await rodar('https://exemplo.com/ajuda')).code, 201)
    assert.notEqual((await rodar('javascript:alert(1)', { tipo_evento: 'etapa_aberta' })).code, 400)
  })
  test('funções puras: calcularConclusoesJornada, chaveEventoJornada, contextoEventoJornadaCorresponde', () => {
    const blocos = BLOCOS
    const saida = [
      calcularConclusoesJornada(blocos, new Set(['e1']), 'b1'), calcularConclusoesJornada(blocos, new Set(['e1', 'e3']), 'b2'),
      calcularConclusoesJornada(blocos, new Set(), 'b1'), calcularConclusoesJornada(blocos, new Set(['e1']), 'inexistente'),
      calcularConclusoesJornada([{ ...blocos[0], ativo: false }, blocos[1]], new Set(['e1', 'e3']), 'b1'),
      calcularConclusoesJornada([{ ...blocos[0], obrigatorio: false }, blocos[1]], new Set(['e3']), 'b1'), calcularConclusoesJornada([], new Set(), 'b1'),
      chaveEventoJornada({ execucao_jornada_id: 'x', jornada_id: 'j', tipo_evento: 't' }), chaveEventoJornada({ execucao_jornada_id: 'x', jornada_id: 'j', bloco_id: 'b', etapa_id: 'e', tipo_evento: 't' }),
      chaveEventoJornada({ execucao_jornada_id: 'x', jornada_id: 'j', bloco_id: null, etapa_id: '', tipo_evento: 't' }),
      contextoEventoJornadaCorresponde({ jornada_id: 'j', bloco_id: null, etapa_id: null, tipo_evento: 't', usuario_id: null, execucao_jornada_id: null }, { jornada_id: 'j', tipo_evento: 't' }),
      contextoEventoJornadaCorresponde({ jornada_id: 'j', bloco_id: 'b', etapa_id: null, tipo_evento: 't', usuario_id: 'u', execucao_jornada_id: 'x' }, { jornada_id: 'j', bloco_id: 'b', tipo_evento: 't', usuario_id: 'u', execucao_jornada_id: 'x' }),
      contextoEventoJornadaCorresponde({ jornada_id: 'j', bloco_id: 'b', etapa_id: null, tipo_evento: 't', usuario_id: 'u', execucao_jornada_id: 'x' }, { jornada_id: 'j', bloco_id: 'b', tipo_evento: 't', usuario_id: 'v', execucao_jornada_id: 'x' }),
    ]
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS_JORNADA ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN_PURAS)
  })
})

const GOLDEN: Record<string, string> = {
  // JORNADA-F04: só o `where` de escopo por sistema (sistema_id/OR) mudou; status, corpo e sequência de operações idênticos.
  registrarEvento: '0d2fb2ea85b3a864b1081a5a5acdcfec7802dbab96b5f95da5230683c36ad648',
  registrarConfirmacao: '42f2df1d2987702377f8ba52e962f80b6fc4b5fbea129d3a78de501e629d758d',
  registrarFeedback: 'af5b34be0ae03d211d2b96b921d95eef3b43221e02a4ff63b9d700d4ab102259',
  registrarEventoTour: '738b159c1a73f3513d4730d5375fce3a233012ddf812fa29c3ce69277dd95a24',
  registrarEventoJornada: 'feab2f0e0525166108972ccfb0da57bd3c9dc0b2a2ed006e45b55f32a5393688',
}
const GOLDEN_PURAS = 'a94e3b622d8c848cc733a4e8dbf35ebfb6aff98c8ebae3e100c549aa10e43025'
