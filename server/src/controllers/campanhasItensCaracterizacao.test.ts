import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import {
  criar, atualizar, duplicar,
  validarDestaques, validarOwnershipDestaques, sincronizarDestaques, paraCriacaoDestaqueItem, paraAtualizacaoDestaqueItem,
  validarModoNavegacao, validarConteudos, validarOwnershipConteudos, sincronizarConteudos, paraCriacaoConteudoItem, paraAtualizacaoConteudoItem,
  normalizarDataCy, dataCyValido,
} from './campanhas'

// REF-007 — CARACTERIZAÇÃO da validação e ownership de destaques/conteúdos de campanha (ARQ-002/M7b),
// escrita ANTES de extrair esse bloco de controllers/campanhas.ts. Fixa: (1) as funções puras
// (matrizes de entrada → saída, incluindo a MUTAÇÃO que validarConteudos faz nos itens); (2) criar e
// atualizar com destaques/conteúdos: ownership (itens de outra campanha/tenant), nested writes na
// ordem, espelho do primeiro item e mensagens/status. Sem banco, dados sintéticos. Sem banco, relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as operações Prisma na ORDEM em que ocorrem
// (modelo, método, argumentos exatos) + o desfecho de cada transação (commit/rollback e quantas
// escritas foram desfeitas). O hash do conjunto por handler é comparado com o capturado no código
// pré-refatoração. Regerar SÓ se a regra mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/campanhasItensCaracterizacao.test.ts

const AGORA = new Date('2026-07-10T12:00:00.000Z')
// CONS-02: os goldens fixam a regra de itens. O protocolo de versão (campo atualizado_em, reserva condicional e a
// moldura das transações sem lock de tenant) fica fora do hash; é conferido em campanhasAdminCaracterizacao.test.ts.
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (k, x) => (k === 'atualizado_em' ? undefined : x instanceof Date ? `D:${x.toISOString()}` : x === undefined ? '__undef__' : x))).digest('hex')
const p = prisma as any
const MODELOS = ['tenant', 'campanha', 'campanhaRegraExibicao', 'plano', 'usuarioAdmin', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', 'campanhaDestaqueItem', 'campanhaConteudoItem', 'eventoUsuario',
  'tourGuiado', 'eventoTour', 'jornada', 'etapaJornada', 'blocoJornada', 'eventoJornada']
type Chamada = { modelo: string; metodo: string; args: unknown }
type Override = (args: any) => unknown
let chamadas: Chamada[] = []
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
        if (modelo === 'campanha' && metodo === 'updateMany' && args?.where?.atualizado_em) return { count: 1 }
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
  // OPS-001: o set_config do lock_timeout (antes e depois do lock) não é operação de negócio — só o advisory lock segue registrado.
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


const BODY_CRIAR = { nome_interno: 'Nova', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', regras_exibicao: [{ modo_identificacao: 'sistema_tela', tela: 'home' }] }
const DEST = (extra: Record<string, unknown> = {}) => ({ data_cy: 'btn-a', titulo: 'Destaque A', texto_badge: 'Novo', descricao: 'Desc', texto_botao: 'Ver', url_botao: 'https://x.invalid', ...extra })
const CONT = (extra: Record<string, unknown> = {}) => ({ titulo: 'Conteúdo A', descricao: 'Texto A', ...extra })
const RICH_OK = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Olá mundo' }] }] }
const crDest = (destaques: unknown, extra: Record<string, unknown> = {}) => A({ body: { ...BODY_CRIAR, modo_exibicao: 'destaque_elemento', destaques, ...extra } })
const crCont = (conteudos: unknown, extra: Record<string, unknown> = {}) => A({ body: { ...BODY_CRIAR, conteudos, ...extra } })

def('criar: destaques', criar, [
  sc('2 destaques válidos: nested create com tenant e ordem; espelho do primeiro', crDest([DEST(), DEST({ data_cy: 'btn-b', titulo: ' Destaque B ', texto_badge: '  ', descricao: undefined, texto_botao: '', url_botao: ' ', ativo: false })]), baseAdm(null)),
  sc('destaques ausente → 400', crDest(undefined), baseAdm(null)),
  sc('destaques vazio → 400', crDest([]), baseAdm(null)),
  sc('destaques não-lista → 400', crDest('x'), baseAdm(null)),
  sc('item não objeto → 400', crDest(['x']), baseAdm(null)),
  sc('item array → 400', crDest([[]]), baseAdm(null)),
  sc('ativo não booleano → 400', crDest([DEST({ ativo: 'true' })]), baseAdm(null)),
  sc('id vazio → 400', crDest([DEST({ id: ' ' })]), baseAdm(null)),
  sc('id numérico → 400', crDest([DEST({ id: 5 })]), baseAdm(null)),
  sc('id informado na criação → 400 (nenhum item pertence)', crDest([DEST({ id: 'd-estranho' })]), baseAdm(null)),
  sc('data-cy inválido (aspas) → 400', crDest([DEST({ data_cy: 'x"]' })]), baseAdm(null)),
  sc('data-cy ausente → 400', crDest([DEST({ data_cy: undefined })]), baseAdm(null)),
  sc('data-cy com espaços nas pontas é normalizado', crDest([DEST({ data_cy: '  btn-a  ' })]), baseAdm(null)),
  sc('título vazio → 400 (2º item)', crDest([DEST(), DEST({ titulo: '  ' })]), baseAdm(null)),
  sc('destaques duplicados são aceitos e numerados', crDest([DEST(), DEST()]), baseAdm(null)),
  sc('erro do banco → 500', crDest([DEST()]), baseAdm(null, { 'campanha.create': () => new Error('falha') })),
])
def('criar: conteúdos', criar, [
  sc('3 conteúdos válidos: nested create com tenant e ordem; espelha o primeiro', crCont([CONT(), CONT({ titulo: 'B', descricao: 'Texto B', imagem_url: ' https://img.invalid/a.png ' }), CONT({ titulo: 'C', descricao: 'Texto C', video_url: 'https://v.invalid/1' })]), baseAdm(null)),
  sc('conteudos não-lista → 400', crCont('x'), baseAdm(null)),
  sc('conteudos vazio → 400', crCont([]), baseAdm(null)),
  sc('11 conteúdos → 400', crCont(Array.from({ length: 11 }, () => CONT())), baseAdm(null)),
  sc('10 conteúdos é o máximo aceito', crCont(Array.from({ length: 10 }, () => CONT())), baseAdm(null)),
  sc('item não objeto → 400', crCont([null]), baseAdm(null)),
  sc('id inválido → 400', crCont([CONT({ id: '' })]), baseAdm(null)),
  sc('id informado na criação → 400 (nenhum item pertence)', crCont([CONT({ id: 'k-estranho' })]), baseAdm(null)),
  sc('título vazio → 400', crCont([CONT({ titulo: '' })]), baseAdm(null)),
  sc('descrição ausente → 400', crCont([CONT({ descricao: undefined })]), baseAdm(null)),
  sc('imagem e vídeo juntos → 400', crCont([CONT({ imagem_url: 'a', video_url: 'b' })]), baseAdm(null)),
  sc('texto_botao sem url → 400', crCont([CONT({ texto_botao: 'Ir' })]), baseAdm(null)),
  sc('url_botao sem texto assume "Saiba mais"', crCont([CONT({ url_botao: 'https://x.invalid' })]), baseAdm(null)),
  sc('descricao_rich válido substitui a descrição', crCont([CONT({ descricao: undefined, descricao_rich: RICH_OK })]), baseAdm(null)),
  sc('descricao_rich inválido → 400', crCont([CONT({ descricao_rich: 'x' })]), baseAdm(null)),
  sc('descricao_rich null mantém descrição', crCont([CONT({ descricao_rich: null })]), baseAdm(null)),
  sc('modo_navegacao SLIDES (minúsculo) é normalizado', crCont([CONT()], { modo_navegacao: 'slides' }), baseAdm(null)),
  sc('modo_navegacao inválido → 400', crCont([CONT()], { modo_navegacao: 'GRID' }), baseAdm(null)),
  sc('conteúdos ignorados no formato destaque_elemento', crDest([DEST()], { conteudos: [CONT()] }), baseAdm(null)),
])
const EXD = [{ id: 'd1', ativo: true, ordem: 1 }, { id: 'd2', ativo: true, ordem: 2 }]
const EXC = [{ id: 'k1', ordem: 1, titulo: 'K1', descricao: 'd' }, { id: 'k2', ordem: 2, titulo: 'K2', descricao: 'd' }]
const upDest = (destaques: unknown, existente: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  [A({ params: P(), body: { modo_exibicao: 'destaque_elemento', ...(destaques !== undefined && { destaques }), ...extra } }), baseAdm(CAMP({ modo_exibicao: 'destaque_elemento', destaques: EXD, conteudos: [], ...existente }))] as const
const upCont = (conteudos: unknown, existente: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  [A({ params: P(), body: { ...(conteudos !== undefined && { conteudos }), ...extra } }), baseAdm(CAMP({ destaques: [], conteudos: EXC, ...existente }))] as const
const S = (nome: string, par: readonly [any, Record<string, Override>]) => sc(nome, par[0], par[1])

def('atualizar: destaques', atualizar, [
  S('mantém d1 (update), cria novo e desativa d2', upDest([DEST({ id: 'd1', titulo: 'A2' }), DEST({ data_cy: 'btn-novo', titulo: 'Novo' })])),
  S('reordena trocando posições dos ids existentes', upDest([DEST({ id: 'd2' }), DEST({ id: 'd1' })])),
  S('mantém todos sem remover', upDest([DEST({ id: 'd1' }), DEST({ id: 'd2' })])),
  S('só cria (nenhum id) e desativa os dois existentes', upDest([DEST({ data_cy: 'x1' }), DEST({ data_cy: 'x2' })])),
  S('id de outra campanha/tenant → 400', upDest([DEST({ id: 'd-outro-tenant' })])),
  S('id existente + id estranho → 400 (índice 2)', upDest([DEST({ id: 'd1' }), DEST({ id: 'd-estranho' })])),
  S('mesmo id repetido é aceito e gera dois updates', upDest([DEST({ id: 'd1' }), DEST({ id: 'd1', titulo: 'Dup' })])),
  S('lista vazia → 400', upDest([])),
  S('item inválido (título) → 400', upDest([DEST({ id: 'd1', titulo: '' })])),
  S('ativo não booleano → 400', upDest([DEST({ id: 'd1', ativo: 1 })])),
  S('sem destaques no corpo e com itens existentes: não mexe nos destaques', upDest(undefined)),
  S('sem destaques no corpo e sem itens existentes → 400', upDest(undefined, { destaques: [] })),
  S('espelha o primeiro item nos campos legados', upDest([DEST({ id: 'd2', titulo: 'Primeiro', texto_badge: 'B', url_botao: 'https://p.invalid' }), DEST({ id: 'd1' })])),
  S('formato diferente de destaque_elemento ignora destaques', [A({ params: P(), body: { destaques: [DEST({ id: 'd-estranho' })] } }), baseAdm(CAMP({ destaques: EXD }))]),
  S('erro do banco → 500', [A({ params: P(), body: { modo_exibicao: 'destaque_elemento', destaques: [DEST({ id: 'd1' })] } }), baseAdm(CAMP({ modo_exibicao: 'destaque_elemento', destaques: EXD }), { 'campanha.update': () => new Error('falha') })]),
  sc('campanha de outro tenant → 404 sem validar itens', A({ params: P(), body: { modo_exibicao: 'destaque_elemento', destaques: [DEST({ id: 'd1' })] } }), baseAdm(null)),
])
def('atualizar: conteúdos', atualizar, [
  S('mantém k1 (update), cria novo e remove k2 (deleteMany)', upCont([CONT({ id: 'k1', titulo: 'K1b' }), CONT({ titulo: 'Novo', descricao: 'N' })])),
  S('reordena ids existentes', upCont([CONT({ id: 'k2' }), CONT({ id: 'k1' })])),
  S('mantém todos', upCont([CONT({ id: 'k1' }), CONT({ id: 'k2' })])),
  S('só cria e remove os dois existentes', upCont([CONT({ titulo: 'N1' }), CONT({ titulo: 'N2' })])),
  S('id de outra campanha/tenant → 400', upCont([CONT({ id: 'k-outro-tenant' })])),
  S('id existente + id estranho → 400 (índice 2)', upCont([CONT({ id: 'k1' }), CONT({ id: 'k-estranho' })])),
  S('mesmo id repetido é aceito e gera dois updates', upCont([CONT({ id: 'k1' }), CONT({ id: 'k1', titulo: 'Dup' })])),
  S('lista vazia → 400', upCont([])),
  S('11 itens → 400', upCont(Array.from({ length: 11 }, () => CONT()))),
  S('não-lista → 400', upCont('x')),
  S('imagem e vídeo juntos → 400', upCont([CONT({ id: 'k1', imagem_url: 'a', video_url: 'b' })])),
  S('url_botao sem texto assume "Saiba mais" no update', upCont([CONT({ id: 'k1', url_botao: 'https://x.invalid' })])),
  S('descricao_rich válido', upCont([CONT({ id: 'k1', descricao_rich: RICH_OK, descricao: undefined })])),
  S('espelha descrição do primeiro conteúdo na campanha', upCont([CONT({ id: 'k2', descricao: 'Primeira descrição' })])),
  S('sem conteudos no corpo: nada de nested writes de conteúdo', upCont(undefined)),
  S('modo_navegacao inválido → 400', upCont(undefined, {}, { modo_navegacao: 'GRID' })),
  S('modo_navegacao SLIDES (minúsculo) é normalizado', upCont(undefined, {}, { modo_navegacao: ' slides ' })),
  S('erro do banco → 500', [A({ params: P(), body: { conteudos: [CONT({ id: 'k1' })] } }), baseAdm(CAMP({ conteudos: EXC }), { 'campanha.update': () => new Error('falha') })]),
])

const ORIG_D = [{ id: 'd1', tenant_id: 'tenantA', campanha_id: 'c1', ordem: 1, data_cy: 'btn-a', texto_badge: 'Novo', titulo: 'A', descricao: 'd', texto_botao: 'Ver', url_botao: 'https://x.invalid', ativo: true },
  { id: 'd2', tenant_id: 'tenantA', campanha_id: 'c1', ordem: 2, data_cy: 'btn-b', texto_badge: null, titulo: 'B', descricao: null, texto_botao: null, url_botao: null, ativo: true }]
const ORIG_C = [{ id: 'k1', tenant_id: 'tenantA', campanha_id: 'c1', ordem: 1, titulo: 'K1', descricao: 'd1', descricao_rich: RICH_OK, imagem_url: 'https://img.invalid/a.png', video_url: null, texto_botao: 'Ir', url_botao: 'https://x.invalid' },
  { id: 'k2', tenant_id: 'tenantA', campanha_id: 'c1', ordem: 2, titulo: 'K2', descricao: 'd2', descricao_rich: null, imagem_url: null, video_url: 'https://v.invalid/1', texto_botao: null, url_botao: null }]
const dup = (nome: string, extra: Record<string, unknown> | null, ov: Record<string, Override> = {}) => sc(nome, A({ params: P() }), baseAdm(extra && CAMP(extra), ov))

def('duplicar: itens', duplicar, [
  dup('copia destaques e conteúdos com o tenant autenticado, sem ids de origem', { destaques: ORIG_D, conteudos: ORIG_C }),
  dup('só destaques', { destaques: ORIG_D }),
  dup('só conteúdos', { conteudos: ORIG_C }),
  dup('listas vazias: sem nested write de itens', {}),
  dup('campanha de outro tenant → 404', null),
  dup('erro do banco → 500', { destaques: ORIG_D, conteudos: ORIG_C }, { 'campanha.create': () => new Error('falha') }),
])

async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[]; req: unknown }> = []
  for (const c of lista) {
    chamadas = []; seq = 0
    instalar(c.ov)
    const r = res()
    const req: any = { params: {}, query: {}, body: {}, ...c.req }
    await fn(req, r)
    // req.body é incluído: o controller reescreve campos legados (espelho) e validarConteudos muta itens
    saida.push({ cenario: c.nome, code: r.code, body: r.body, chamadas: semMolduraCas(chamadas), req: req.body })
  }
  return saida
}

describe('validação e ownership de itens de campanha: status, corpo, nested writes (ordem) e mutações idênticos', () => {
  for (const nome of Object.keys(cenarios)) {
    test(`${nome} (${cenarios[nome].lista.length} cenários)`, async () => {
      const r = await executar(nome)
      const h = sha(r)
      const variedade = new Set(r.map(x => `${x.code}|${sha(x.body).slice(0, 8)}`)).size
      if (process.env.CARACTERIZACAO_DUMP) for (const x of r) console.log(`DUMP ${nome} | ${x.code} | ${x.cenario} | ${JSON.stringify(x.body).slice(0, 90)}`)
      if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_${nome.replace(/[^a-zA-Z]/g, '_')} ${h} variedade=${variedade}`)
      assert.ok(variedade >= 3, `${nome}: cenários pouco variados (${variedade})`)
      assert.equal(h, GOLDEN[nome])
    })
  }
  test('SEC-CTA-01: criar e atualizar recusam URL inválida (legado, conteúdo e destaque) sem escrever', async () => {
    const ruim = 'javascript:marcador'
    const casos: Array<[(q: any, r: any) => Promise<unknown>, readonly [any, Record<string, Override>]]> = [
      [criar, [A(B({ ...BODY_CRIAR, url_botao: ruim })), baseAdm(null)]],
      [criar, [A(B({ ...BODY_CRIAR, video_url: ruim })), baseAdm(null)]],
      [criar, [crCont([CONT({ url_botao: ruim })]), baseAdm(null)]],
      [criar, [crDest([DEST({ url_botao: ruim })]), baseAdm(null)]],
      [atualizar, [A({ params: P(), body: { url_botao: 5 } }), baseAdm(CAMP())]],
      [atualizar, [A({ params: P(), body: { video_url: ruim } }), baseAdm(CAMP())]],
      [atualizar, upCont([CONT({ id: 'k1', video_url: ruim })])],
      [atualizar, upDest([DEST({ id: 'd1', url_botao: ruim })])],
    ]
    for (const [fn, [req, ov]] of casos) {
      chamadas = []
      instalar(ov)
      const r = res()
      await fn({ params: {}, query: {}, ...req }, r)
      assert.equal(r.code, 400)
      assert.match(r.body.erro, /Link (do botão|de vídeo) inválido/)
      assert.equal(chamadas.some(c => ESCRITAS.has(c.metodo)), false)
    }
  })
  test('funções puras de destaques, conteúdos e data-cy: matrizes entrada → saída (inclui mutação de itens)', () => {
    const clone = <T,>(v: T): T => structuredClone(v)
    const D = (extra: Record<string, unknown> = {}) => ({ data_cy: 'btn-a', titulo: 'T', ...extra })
    const C = (extra: Record<string, unknown> = {}) => ({ titulo: 'T', descricao: 'D', ...extra })
    const entradasD: unknown[] = [undefined, null, 'x', [], {}, [null], [[]], ['s'], [D()], [D({ ativo: 'x' })], [D({ ativo: false })], [D({ id: '' })], [D({ id: 1 })], [D({ id: 'a' })],
      [D({ data_cy: '' })], [D({ data_cy: ' ok ' })], [D({ data_cy: 'a b' })], [D({ data_cy: 5 })], [D({ titulo: '' })], [D({ titulo: 5 })], [D(), D({ titulo: ' ' })], [D({ data_cy: 'x' }), 3]]
    const entradasC: unknown[] = [undefined, null, 'x', [], {}, Array.from({ length: 10 }, () => C()), Array.from({ length: 11 }, () => C()), [null], [[]], [C({ id: '' })], [C({ id: 'a' })], [C({ id: 7 })],
      [C({ titulo: '' })], [C({ descricao: '' })], [C({ descricao: undefined })], [C({ descricao: 5 })], [C({ imagem_url: 'a', video_url: 'b' })], [C({ imagem_url: ' ', video_url: 'b' })],
      [C({ texto_botao: 'x' })], [C({ url_botao: 'u' })], [C({ url_botao: 'u', texto_botao: 'x' })], [C({ url_botao: ' ', texto_botao: ' ' })],
      [C({ descricao_rich: RICH_OK, descricao: undefined })], [C({ descricao_rich: 'x' })], [C({ descricao_rich: null })], [C({ descricao_rich: { type: 'doc', content: [] } })]]
    const mat = (entradas: unknown[], fn: (v: any) => any) => entradas.map(e => { const c = clone(e as any); const r = fn(c); return { entrada: e, saida: r, entrada_apos: c } })
    const idsA = ['a', 'b', 'c']
    const listasOwn = [[], [{}], [{ id: 'a' }], [{ id: 'a' }, { id: 'z' }], [{ id: '' }], [{ id: 5 }], [{ id: 'a' }, { id: 'a' }], [{ id: 'z' }, { id: 'a' }]] as any[]
    const saida = {
      dataCy: ['', ' ', ' ok ', 'a b', 'x"]', 'menu:cfg', 'a.b_c-d', '_x', '-x', 'a'.repeat(200), 'a'.repeat(201), 5, null, undefined].map(v => [normalizarDataCy(v), dataCyValido(normalizarDataCy(v))]),
      validarDestaques: mat(entradasD, validarDestaques),
      validarConteudos: mat(entradasC, validarConteudos),
      modo: ['SCROLL', 'SLIDES', 'scroll', 'GRID', ''].map(m => validarModoNavegacao(m)),
      ownDest: listasOwn.map(l => validarOwnershipDestaques(idsA, l)), ownCont: listasOwn.map(l => validarOwnershipConteudos(idsA, l)),
      syncDest: [[idsA, listasOwn[2]], [idsA, listasOwn[6]], [idsA, listasOwn[1]], [[], listasOwn[2]], [idsA, []], [idsA, listasOwn[4]]].map(([ids, l]) => sincronizarDestaques(ids as string[], l as any)),
      syncCont: [[idsA, listasOwn[2]], [idsA, listasOwn[6]], [idsA, listasOwn[1]], [[], listasOwn[2]], [idsA, []], [idsA, listasOwn[4]]].map(([ids, l]) => sincronizarConteudos(ids as string[], l as any)),
      paraDest: [D(), D({ texto_badge: ' b ', descricao: ' d ', texto_botao: ' t ', url_botao: ' u ', ativo: false }), D({ titulo: ' T ', descricao: 5, ativo: 'x' }), D({ data_cy: ' y ' })].flatMap(i => [paraCriacaoDestaqueItem(i, 'tn', 3), paraAtualizacaoDestaqueItem(i, 4)]),
      paraCont: [C(), C({ imagem_url: ' i ', video_url: ' ', texto_botao: ' t ', url_botao: ' u ', descricao: ' d ' }), C({ descricao_rich: null }), C({ descricao_rich: RICH_OK }), C({ descricao_rich: undefined }), C({ titulo: ' T ', descricao: 5 })].flatMap(i => [paraCriacaoConteudoItem(i, 'tn', 3), paraAtualizacaoConteudoItem(i, 4)]),
    }
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN_PURAS_ITENS ${sha(saida)}`)
    assert.equal(sha(saida), GOLDEN_PURAS)
  })
  test('contratos legíveis: ownership, nested writes e espelho', async () => {
    const por = (l: any[], n: string) => l.find(x => x.cenario === n)!
    const wr = (x: any) => x.chamadas.find((c: any) => c.modelo === 'campanha' && (c.metodo === 'create' || c.metodo === 'update'))!.args as any
    const cd = await executar('criar: destaques')
    const ok = wr(por(cd, '2 destaques válidos: nested create com tenant e ordem; espelho do primeiro'))
    assert.deepEqual(ok.data.destaques.create.map((d: any) => [d.tenant_id, d.ordem, d.data_cy, d.ativo]), [['tenantA', 1, 'btn-a', true], ['tenantA', 2, 'btn-b', false]])
    assert.equal(ok.data.titulo, 'Destaque A')
    assert.deepEqual(por(cd, 'id informado na criação → 400 (nenhum item pertence)').body, { erro: 'Destaque 1: item não pertence a esta campanha.' })
    const ad = await executar('atualizar: destaques')
    const u = wr(por(ad, 'mantém d1 (update), cria novo e desativa d2'))
    assert.deepEqual(u.data.destaques.updateMany, { where: { id: { in: ['d2'] } }, data: { ativo: false } })
    assert.deepEqual(u.data.destaques.update.map((x: any) => x.where.id), ['d1'])
    assert.equal(u.data.destaques.create[0].tenant_id, 'tenantA')
    assert.deepEqual(por(ad, 'id de outra campanha/tenant → 400').body, { erro: 'Destaque 1: item não pertence a esta campanha.' })
    assert.equal(por(ad, 'campanha de outro tenant → 404 sem validar itens').code, 404)
    assert.equal((por(ad, 'campanha de outro tenant → 404 sem validar itens').chamadas[0].args as any).where.tenant_id, 'tenantA')
    const ac = await executar('atualizar: conteúdos')
    const uc = wr(por(ac, 'mantém k1 (update), cria novo e remove k2 (deleteMany)'))
    assert.deepEqual(uc.data.conteudos.deleteMany, { id: { in: ['k2'] } })
    assert.deepEqual(por(ac, 'id de outra campanha/tenant → 400').body, { erro: 'Conteúdo 1: item não pertence a esta campanha.' })
    const cc = await executar('criar: conteúdos')
    assert.equal(wr(por(cc, 'url_botao sem texto assume "Saiba mais"')).data.conteudos.create[0].texto_botao, 'Saiba mais')
    const du = await executar('duplicar: itens')
    const copia = wr(por(du, 'copia destaques e conteúdos com o tenant autenticado, sem ids de origem')).data
    for (const item of [...copia.destaques.create, ...copia.conteudos.create]) {
      assert.equal(item.tenant_id, 'tenantA')
      assert.ok(!('id' in item) && !('campanha_id' in item))
    }
    const busca = du[0].chamadas.find((c: any) => c.modelo === 'campanha' && c.metodo === 'findFirst')!.args as any
    assert.deepEqual(busca.where, { id: 'c1', tenant_id: 'tenantA' })
    assert.deepEqual(busca.include.destaques.where, { ativo: true })
    for (const l of [cd, cc, ad, ac, du]) for (const x of l) assert.ok(x.code !== 500 || x.cenario.includes('erro'), `${x.cenario} → ${x.code}`)
  })
})

const GOLDEN: Record<string, string> = {
  'atualizar: conteúdos': '5beff908ddc90da041571bc157586ad8ed52c6029cb856ee5ed67b32c58f20e4',
  'atualizar: destaques': '6da82eac78985b05d5f5c5b1480ae8872291e77cc1e56a3227f023f917efd9fa',
  'criar: conteúdos': '1b00b407bb4f44ead89287ca1209c95d52126370e67af56ae725bf0e992a0d05',
  'criar: destaques': 'cab8b9bcedd687ba86811f60869365d869733b83526b491ba5c0617250bf9adb',
  'duplicar: itens': '25b2b69953b24efefd913a8bde7fe311e723ce4738265c6dc1a9694c46612f0b',
}
const GOLDEN_PURAS = '71de4ea613fca9cc46578b9d7c5f3ce912e8e3d0891eaa2d596a8080efdb6a76'
