import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import {
  buscarTour, buscarTourCandidatos, registrarEventoTour, chaveEventoTour, contextoEventoTourCorresponde,
} from './widget'

// REF-004 — CARACTERIZAÇÃO dos handlers públicos de Tour (ARQ-002/M5), escrita ANTES de movê-los
// de controllers/widget.ts para controllers/widget/tours.ts (complementa widgetCaracterizacao e
// jornadaConclusaoCaracterizacao, que já cobrem parte dos cenários). Sem banco, relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as operações Prisma na ORDEM em que ocorrem
// (modelo, método, argumentos exatos) + o desfecho de cada transação (commit/rollback e quantas
// escritas foram desfeitas). O hash do conjunto por handler é comparado com o capturado no código
// pré-refatoração. Regerar SÓ se a regra mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/tourCaracterizacao.test.ts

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
  for (const m of [...MODELOS, '$queryRaw', '$transaction']) salvos[m] = p[m]
  console.error = () => undefined
  delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

interface Cenario { nome: string; req: Record<string, unknown>; ov: Record<string, Override> }
const sc = (nome: string, req: Record<string, unknown>, ov: Record<string, Override> = {}): Cenario => ({ nome, req, ov })
const B = (body: Record<string, unknown>) => ({ body })
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const cenarios: Record<string, { fn: (q: any, r: any) => Promise<unknown>; lista: Cenario[] }> = {}
const def = (nome: string, fn: (q: any, r: any) => Promise<unknown>, lista: Cenario[]) => { cenarios[nome] = { fn, lista } }


const TENANT = (extra: Record<string, unknown> = {}) => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, ...extra })
const BLOCOS = [
  { id: 'b1', ativo: true, obrigatorio: true, etapas: [{ id: 'e1', obrigatoria: true }, { id: 'e2', obrigatoria: false }] },
  { id: 'b2', ativo: true, obrigatorio: true, etapas: [{ id: 'e3', obrigatoria: true }] },
]
const TOUR = (extra: Record<string, unknown> = {}) => ({
  id: 't1', tenant_id: 'tenantA', ativo: true, permite_autonomo: true, permite_jornada: true, slug: 'tour-1', sistema: 'erp',
  gatilhos: [{ tipo: 'manual' }, { tipo: 'entrada_tela' }], frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null,
  prioridade: 0, criado_em: AGORA, passos: [{ id: 'p1', tour_id: 't1', ordem: 0 }], ...extra,
})
const base = (ov: Record<string, Override> = {}): Record<string, Override> => ({
  'tenant.findUnique': (a) => (a.where.public_key === 'pk' ? TENANT() : null),
  'tourGuiado.findUnique': () => TOUR(), 'tourGuiado.findFirst': () => TOUR(), 'tourGuiado.findMany': () => [TOUR()],
  'etapaJornada.findFirst': () => ({ id: 'e1', tour_id: 't1' }),
  'blocoJornada.findMany': () => BLOCOS, 'eventoJornada.findMany': () => [{ etapa_id: 'e1' }, { etapa_id: 'e3' }],
  ...ov,
})
const P2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' })
const antes = (ms: number) => new Date(AGORA.getTime() - ms)
const D = 86_400_000

const Q = (query: Record<string, unknown>) => ({ query })
def('buscarTour', buscarTour, [
  sc('sem slug → 400', Q({ public_key: 'pk' })),
  sc('pk ausente → 404', Q({ slug: 'tour-1' }), base()),
  sc('tenant SUSPENDED → 404', Q({ public_key: 'pk', slug: 'tour-1' }), base({ 'tenant.findUnique': () => TENANT({ status: 'SUSPENDED' }) })),
  sc('tenant EXPIRED ainda serve', Q({ public_key: 'pk', slug: 'tour-1' }), base({ 'tenant.findUnique': () => TENANT({ status: 'EXPIRED' }) })),
  sc('ok remove tenant_id (tour e passos) e filtra gatilho manual', Q({ public_key: 'pk', slug: 'tour-1' }), base()),
  sc('slug numérico vira string', Q({ public_key: 'pk', slug: 123 }), base()),
  sc('não encontrado (inativo/sem gatilho manual) → 404', Q({ public_key: 'pk', slug: 'tour-1' }), base({ 'tourGuiado.findFirst': () => null })),
  sc('erro interno → 500', Q({ public_key: 'pk', slug: 'tour-1' }), base({ 'tourGuiado.findFirst': () => new Error('falha') })),
])
const QC = (extra: Record<string, unknown> = {}) => Q({ public_key: 'pk', sistema: 'erp', ...extra })
const hist = (linhas: Array<{ tour_id: string; tipo_evento: string; criado_em: Date }>) => ({ 'eventoTour.findMany': () => linhas })
def('buscarTourCandidatos', buscarTourCandidatos, [
  sc('sem sistema → 400', Q({ public_key: 'pk' })),
  sc('pk inválida → []', Q({ public_key: 'x', sistema: 'erp' }), base()),
  sc('tenant CANCELED → []', QC(), base({ 'tenant.findUnique': () => TENANT({ status: 'CANCELED' }) })),
  sc('sem tours → [] mesmo identificado', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [] })),
  sc('anônimo recebe todos, sem consulta de histórico', QC(), base()),
  sc('always-show não consulta histórico e marca', QC({ usuario_id: 'qa' }), base()),
  sc('frequência sempre libera mesmo após início', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'sempre' })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(1000) }]) })),
  sc('uma_vez_por_sessao é bloqueada (fora da lista tratada)', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'uma_vez_por_sessao' })] })),
  sc('uma vez: sem histórico libera', QC({ usuario_id: 'u1' }), base()),
  sc('uma vez: já iniciou bloqueia', QC({ usuario_id: 'u1' }), base(hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(1000) }]))),
  sc('até concluir: concluído bloqueia', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'ate_concluir' })], ...hist([{ tour_id: 't1', tipo_evento: 'concluido', criado_em: antes(1000) }]) })),
  sc('até concluir: só iniciou libera', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'ate_concluir' })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(1000) }]) })),
  sc('intervalo_dias dentro do prazo bloqueia', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'intervalo_dias', frequencia_intervalo_dias: 3 })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(2 * D) }]) })),
  sc('intervalo_dias após o prazo libera', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'intervalo_dias', frequencia_intervalo_dias: 3 })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(4 * D) }]) })),
  sc('intervalo_dias sem prazo configurado libera após início', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: 'intervalo_dias', frequencia_intervalo_dias: null })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(1000) }]) })),
  sc('frequência nula/inválida bloqueia', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ frequencia: null }), TOUR({ id: 't2', frequencia: 'xyz' })] })),
  sc('vários tours: só os elegíveis, ordem preservada', QC({ usuario_id: 'u1' }), base({ 'tourGuiado.findMany': () => [TOUR({ id: 't1' }), TOUR({ id: 't2', frequencia: 'sempre' }), TOUR({ id: 't3', frequencia: 'ate_concluir' })], ...hist([{ tour_id: 't1', tipo_evento: 'inicio', criado_em: antes(1000) }, { tour_id: 't3', tipo_evento: 'concluido', criado_em: antes(1000) }]) })),
  sc('histórico de outro tour não afeta', QC({ usuario_id: 'u1' }), base(hist([{ tour_id: 'outro', tipo_evento: 'inicio', criado_em: antes(1000) }]))),
  sc('erro interno → 500', QC(), base({ 'tourGuiado.findMany': () => new Error('falha') })),
])
const RB = (extra: Record<string, unknown> = {}) => B({ public_key: 'pk', tour_id: 't1', tipo_evento: 'inicio', usuario_id: 'u1', execucao_id: 'ex1', origem: 'autonomo', gatilho: 'manual', sistema: 'erp', tela: 'home', ...extra })
const RJ = (extra: Record<string, unknown> = {}) => RB({ origem: 'jornada', gatilho: 'etapa_jornada', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'x1', tipo_evento: 'concluido', ...extra })
const existenteIgual = (extra: Record<string, unknown> = {}) => ({ tour_id: 't1', tipo_evento: 'inicio', passo_ordem: null, usuario_id: 'u1', execucao_id: 'ex1', origem: 'autonomo', gatilho: 'manual', jornada_id: null, bloco_id: null, etapa_id: null, ...extra })
const dup = (existente: unknown) => ({ 'eventoTour.create': () => P2002(), 'eventoTour.findUnique': () => existente })
def('registrarEventoTour', registrarEventoTour, [
  sc('sem tour_id → 400', B({ public_key: 'pk', tipo_evento: 'inicio' })),
  sc('sem tipo_evento → 400', B({ public_key: 'pk', tour_id: 't1' })),
  sc('tipo_evento inválido → 400', RB({ tipo_evento: 'x' }), base()),
  sc('pk inválida → 404', RB({ public_key: 'x' }), base()),
  sc('tour inexistente → 404', RB(), base({ 'tourGuiado.findUnique': () => null })),
  sc('tour de outro tenant → 404 sem escrita', RB(), base({ 'tourGuiado.findUnique': () => TOUR({ tenant_id: 'tenantB' }) })),
  sc('modo_teste → 200 sem escrita', RB({ modo_teste: true }), base()),
  sc('modo_teste "true" (string) segue o fluxo normal', RB({ modo_teste: 'true' }), base()),
  sc('sem execucao_id → 400', RB({ execucao_id: undefined }), base()),
  sc('origem inválida → 400', RB({ origem: 'x' }), base()),
  sc('autônomo: inicio ok', RB(), base()),
  sc('autônomo: anônimo ok', RB({ usuario_id: undefined }), base()),
  sc('autônomo: passo_visualizado com passo_ordem', RB({ tipo_evento: 'passo_visualizado', passo_ordem: 2 }), base()),
  sc('autônomo: passo_ordem 0', RB({ tipo_evento: 'passo_visualizado', passo_ordem: 0 }), base()),
  sc('autônomo: passo_ordem negativo → 400', RB({ passo_ordem: -1 }), base()),
  sc('autônomo: passo_ordem fracionado → 400', RB({ passo_ordem: 1.5 }), base()),
  sc('autônomo: passo_ordem não numérico → 400', RB({ passo_ordem: 'abc' }), base()),
  sc('autônomo: feedback_tour com contexto', RB({ tipo_evento: 'feedback_tour', contexto: { valor: 5, label: 'Ótimo', emoji: '😀' } }), base()),
  sc('autônomo: elemento_nao_encontrado e pulado', RB({ tipo_evento: 'pulado' }), base()),
  sc('autônomo: concluído não toca jornada', RB({ tipo_evento: 'concluido' }), base()),
  sc('autônomo: tour inativo → 400', RB(), base({ 'tourGuiado.findUnique': () => TOUR({ ativo: false }) })),
  sc('autônomo: permite_autonomo false → 400', RB(), base({ 'tourGuiado.findUnique': () => TOUR({ permite_autonomo: false }) })),
  sc('autônomo: gatilho inválido → 400', RB({ gatilho: 'x' }), base()),
  sc('autônomo: gatilho não configurado → 400', RB({ gatilho: 'evento' }), base()),
  sc('autônomo: contexto de jornada proibido → 400', RB({ jornada_id: 'j1' }), base()),
  sc('jornada: concluído avança pacote e jornada', RJ(), base()),
  sc('jornada: pulado não conclui etapa', RJ({ tipo_evento: 'pulado' }), base()),
  sc('jornada: permite_jornada false → 400', RJ(), base({ 'tourGuiado.findUnique': () => TOUR({ permite_jornada: false }) })),
  sc('jornada: gatilho diferente de etapa_jornada → 400', RJ({ gatilho: 'manual' }), base()),
  sc('jornada: contexto incompleto → 400', RJ({ bloco_id: undefined }), base()),
  sc('jornada: sem usuario_id → 400', RJ({ usuario_id: undefined }), base()),
  sc('jornada: etapa inexistente → 404 (consulta filtra tenant)', RJ(), base({ 'etapaJornada.findFirst': () => null })),
  sc('jornada: etapa de outro tour → 404', RJ(), base({ 'etapaJornada.findFirst': () => ({ id: 'e1', tour_id: 'outro' }) })),
  sc('jornada: conflito de conclusão existente → 409 e rollback', RJ(), base({ 'eventoJornada.upsert': (a: any) => ({ id: 'ev', ...a.create, usuario_id: 'outro' }) })),
  sc('jornada: erro ao sincronizar → 500 e rollback', RJ(), base({ 'blocoJornada.findMany': () => new Error('falha') })),
  sc('duplicado (P2002) idêntico → 200 deduplicado', RB(), base(dup(existenteIgual()))),
  sc('duplicado (P2002) idêntico com passo_ordem', RB({ tipo_evento: 'passo_visualizado', passo_ordem: 3 }), base(dup(existenteIgual({ tipo_evento: 'passo_visualizado', passo_ordem: 3 })))),
  sc('duplicado (P2002) de outro usuário → 409', RB(), base(dup(existenteIgual({ usuario_id: 'outro' })))),
  sc('duplicado (P2002) de outra origem → 409', RB(), base(dup(existenteIgual({ origem: 'jornada' })))),
  sc('duplicado (P2002) sem registro existente → 409', RB(), base(dup(null))),
  // Delta auditado contra #439: se não há registro da etapa (mock findUnique=null), não confirmar conclusão (409).
  sc('duplicado (P2002) em jornada idêntico', RJ(), base({ 'eventoTour.create': () => P2002(), 'eventoTour.findUnique': () => existenteIgual({ tipo_evento: 'concluido', origem: 'jornada', gatilho: 'etapa_jornada', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1' }) })),
  sc('erro ao gravar evento → 500', RB(), base({ 'eventoTour.create': () => new Error('falha') })),
])

async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }> = []
  for (const c of lista) {
    delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
    if (c.nome.startsWith('always-show')) process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'qa'
    chamadas = []; seq = 0
    const ov = c.ov
    instalar(ov)
    const r = res()
    await fn({ params: {}, query: {}, ...c.req }, r)
    saida.push({ cenario: c.nome, code: r.code, body: r.body, chamadas: chamadas.slice() })
  }
  return saida
}

describe('handlers públicos de Tour: status, corpo, operações Prisma (ordem) e transações idênticos', () => {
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
  test('contratos legíveis: idempotência, atomicidade e mensagens', async () => {
    const r = await executar('registrarEventoTour')
    const por = (n: string) => r.find(x => x.cenario === n)!
    assert.deepEqual([por('duplicado (P2002) idêntico → 200 deduplicado').code, por('duplicado (P2002) idêntico → 200 deduplicado').body], [200, { ok: true, deduplicado: true }])
    assert.deepEqual([por('duplicado (P2002) de outro usuário → 409').code, por('duplicado (P2002) de outro usuário → 409').body], [409, { erro: 'Chave de idempotência do Tour já utilizada em outro contexto.' }])
    assert.deepEqual(por('modo_teste → 200 sem escrita').chamadas.filter(c => ESCRITAS.has(c.metodo)), [])
    assert.deepEqual(por('tour de outro tenant → 404 sem escrita').chamadas.filter(c => ESCRITAS.has(c.metodo)), [])
    const conf = por('jornada: conflito de conclusão existente → 409 e rollback')
    assert.deepEqual([conf.code, conf.body], [409, { erro: 'Contexto de Jornada do Tour conflita com uma conclusão existente.' }])
    assert.deepEqual(conf.chamadas.filter(c => c.modelo === '$tx').map(c => c.metodo), ['begin', 'rollback'])
    assert.deepEqual(por('jornada: concluído avança pacote e jornada').body, { ok: true, etapa_concluida: true, bloco_concluido: true, jornada_concluida: true })
    for (const x of r) assert.ok(x.code !== 500 || /→ 500|erro/.test(x.cenario), `${x.cenario} → ${x.code}`)
  })
  test('funções puras: chaveEventoTour e contextoEventoTourCorresponde', () => {
    const ev = { tour_id: 't', tipo_evento: 'inicio', passo_ordem: null, usuario_id: 'u', execucao_id: 'x', origem: 'jornada', gatilho: 'g', jornada_id: 'j', bloco_id: 'b', etapa_id: 'e' }
    const ok = { tour_id: 't', tipo_evento: 'inicio', usuario_id: 'u', execucao_id: 'x', origem: 'jornada', gatilho: 'g', jornada_id: 'j', bloco_id: 'b', etapa_id: 'e' }
    const saida = [
      chaveEventoTour({ execucao_id: 'x', tipo_evento: 'inicio' }), chaveEventoTour({ execucao_id: 'x', tipo_evento: 'passo_visualizado', passo_ordem: 0 }),
      chaveEventoTour({ execucao_id: 'x', tipo_evento: 'passo_visualizado', passo_ordem: 3 }), chaveEventoTour({ execucao_id: 'x', tipo_evento: 'inicio', passo_ordem: null }),
      contextoEventoTourCorresponde(ev, ok), contextoEventoTourCorresponde(ev, { ...ok, passo_ordem: 1 }), contextoEventoTourCorresponde({ ...ev, passo_ordem: 2 }, { ...ok, passo_ordem: 2 }),
      contextoEventoTourCorresponde(ev, { ...ok, usuario_id: 'v' }), contextoEventoTourCorresponde({ ...ev, usuario_id: null }, { ...ok, usuario_id: null }),
      contextoEventoTourCorresponde(ev, { ...ok, gatilho: null }), contextoEventoTourCorresponde({ ...ev, gatilho: null, jornada_id: null, bloco_id: null, etapa_id: null }, { ...ok, gatilho: undefined, jornada_id: undefined, bloco_id: undefined, etapa_id: undefined }),
      contextoEventoTourCorresponde(ev, { ...ok, etapa_id: 'z' }), contextoEventoTourCorresponde(ev, { ...ok, tour_id: 'o' }),
    ]
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS_TOUR ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN_PURAS)
  })
})

const GOLDEN: Record<string, string> = {
  buscarTourCandidatos: '9e0d3bd053e4a1545b870b917ab46f5b63837941f796dfc60d57daf683d79e69',
  buscarTour: 'd2362c7f2f01784b63251a0aafbb4236f11af01325273051c2bfe7ebac43677c',
  // JORNADA-F04: só o `where` de escopo por sistema mudou.
  registrarEventoTour: '1de0d3e51fe00277ef66874d4cfa11dc19a6897704bc54850d346bbf13675ffd',
}
const GOLDEN_PURAS = 'bcaa551b7fecea03e46521176de4ba1e42de19e3d83239b2b144246b2e131da4'
