import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { assinarTokenPreviewJornada, JORNADA_PREVIEW_AUDIENCE } from '../lib/jornadaPreviewToken'
import prisma from '../lib/prisma'
import {
  buscarJornadas, buscarPreviewJornada,
} from './widget'

// REF-005 — CARACTERIZAÇÃO dos handlers públicos de Jornada (ARQ-002/M6), escrita ANTES de movê-los
// de controllers/widget.ts para controllers/widget/jornadas.ts. buscarJornadas (leitura/progresso) e
// buscarPreviewJornada (JWT de preview) são cobertos aqui; registrarEventoJornada já é caracterizado
// por jornadaConclusaoCaracterizacao.test.ts (18 cenários, inclui idempotência e transações). Sem banco, relógio congelado, dados sintéticos.
// Cada cenário registra status HTTP + corpo + TODAS as operações Prisma na ORDEM em que ocorrem
// (modelo, método, argumentos exatos) + o desfecho de cada transação (commit/rollback e quantas
// escritas foram desfeitas). O hash do conjunto por handler é comparado com o capturado no código
// pré-refatoração. Regerar SÓ se a regra mudar de propósito:
//   CARACTERIZACAO_GERAR=1 npx tsx --test src/controllers/jornadaPublicaCaracterizacao.test.ts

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
  process.env.ADMIN_JWT_SECRET = 'segredo-sintetico-para-teste-de-preview-0123456789'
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

interface Cenario { nome: string; req: any; ov: Record<string, Override> }
const sc = (nome: string, req: any, ov: Record<string, Override> = {}): Cenario => ({ nome, req, ov })
const B = (body: Record<string, unknown>) => ({ body })
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const cenarios: Record<string, { fn: (q: any, r: any) => Promise<unknown>; lista: Cenario[] }> = {}
const def = (nome: string, fn: (q: any, r: any) => Promise<unknown>, lista: Cenario[]) => { cenarios[nome] = { fn, lista } }



const TENANT = (extra: Record<string, unknown> = {}) => ({ id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, ...extra })
const TOUR_OK = { id: 't1', passos: [{ id: 'p1', ordem: 0, seletor: '#a' }, { id: 'p2', ordem: 1, seletor: '.b' }] }
const CAMP_OK = { id: 'c1', feedback_habilitado: true, exige_confirmacao_leitura: false, url_botao: null, conteudos: [], destaques: [], regras: [] }
const ET = (id: string, extra: Record<string, unknown> = {}) => ({ id, ordem: 0, ativo: true, obrigatoria: true, tipo: 'link', url: 'https://exemplo.invalid/x', tour: null, campanha: null, ...extra })
const BL = (id: string, etapas: unknown[], extra: Record<string, unknown> = {}) => ({ id, ordem: 0, ativo: true, obrigatorio: true, etapas, ...extra })
const JO = (blocos: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'j1', tenant_id: 'tenantA', ativo: true, criado_em: AGORA, titulo: 'J',
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], blocos, ...extra,
})
const BASICA = () => JO([BL('b1', [ET('e1'), ET('e2', { obrigatoria: false }), ET('e3', { tipo: 'tour', url: null, tour: TOUR_OK })]), BL('b2', [ET('e4', { tipo: 'campanha', url: null, campanha: CAMP_OK })], { obrigatorio: false })])
const base = (jornadas: unknown[], eventos: unknown[] = [], ov: Record<string, Override> = {}): Record<string, Override> => ({
  'tenant.findUnique': (a) => (a.where.public_key === 'pk' ? TENANT() : null),
  'jornada.findMany': () => jornadas, 'eventoJornada.findMany': () => eventos, ...ov,
})
const Q = (query: Record<string, unknown>) => ({ query })
const QJ = (extra: Record<string, unknown> = {}) => Q({ public_key: 'pk', ...extra })
const ev = (etapa_id: string | null, tipo_evento: string) => ({ etapa_id, tipo_evento })
const um = (e: unknown) => base([JO([BL('b1', [e])])])

def('buscarJornadas', buscarJornadas, [
  sc('pk inválida → []', Q({ public_key: 'x' }), base([BASICA()])),
  sc('pk ausente → []', Q({}), base([BASICA()])),
  sc('tenant SUSPENDED → []', QJ(), { ...base([BASICA()]), 'tenant.findUnique': () => TENANT({ status: 'SUSPENDED' }) }),
  sc('tenant EXPIRED ainda serve', QJ(), { ...base([BASICA()]), 'tenant.findUnique': () => TENANT({ status: 'EXPIRED' }) }),
  sc('sem jornadas → []', QJ({ usuario_id: 'u1' }), base([])),
  sc('anônimo: tudo pendente e sem consulta de eventos', QJ(), base([BASICA()])),
  sc('identificado sem eventos: tudo pendente', QJ({ usuario_id: 'u1' }), base([BASICA()])),
  sc('etapa concluída fecha o pacote opcional/obrigatório', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_concluida'), ev('e3', 'etapa_concluida')])),
  sc('jornada concluída (todos pacotes obrigatórios)', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_concluida'), ev('e3', 'etapa_concluida')])),
  sc('etapa pulada não conclui o pacote', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_pulada'), ev('e3', 'etapa_concluida')])),
  sc('concluída vence pulada (pulada depois)', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_concluida'), ev('e1', 'etapa_pulada'), ev('e3', 'etapa_concluida')])),
  sc('concluída vence pulada (pulada antes)', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_pulada'), ev('e1', 'etapa_concluida'), ev('e3', 'etapa_concluida')])),
  sc('evento sem etapa_id é ignorado', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev(null, 'etapa_concluida')])),
  sc('evento de etapa desconhecida é ignorado', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('zzz', 'etapa_concluida')])),
  sc('etapa opcional pendente não impede o pacote', QJ({ usuario_id: 'u1' }), base([BASICA()], [ev('e1', 'etapa_concluida'), ev('e3', 'etapa_concluida')])),
  sc('pacote obrigatório pendente impede a jornada', QJ({ usuario_id: 'u1' }), base([JO([BL('b1', [ET('e1')]), BL('b2', [ET('e2')])])], [ev('e1', 'etapa_concluida')])),
  sc('tour sem passos é filtrado', QJ(), um(ET('e1', { tipo: 'tour', tour: { id: 't', passos: [] } }))),
  sc('tour com passo sem seletor é filtrado', QJ(), um(ET('e1', { tipo: 'tour', tour: { id: 't', passos: [{ id: 'p', seletor: '  ' }] } }))),
  sc('tour inexistente (não permite jornada) é filtrado', QJ(), um(ET('e1', { tipo: 'tour', tour: null }))),
  sc('tour válido é mantido', QJ(), um(ET('e1', { tipo: 'tour', tour: TOUR_OK }))),
  sc('campanha sem nenhuma ação é filtrada', QJ(), um(ET('e1', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false } }))),
  sc('campanha inexistente (inativa) é filtrada', QJ(), um(ET('e1', { tipo: 'campanha', campanha: null }))),
  sc('campanha com confirmação é mantida', QJ(), um(ET('e1', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false, exige_confirmacao_leitura: true } }))),
  sc('campanha com url_botao é mantida', QJ(), um(ET('e1', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false, url_botao: ' https://x.invalid ' } }))),
  sc('campanha com destaque com url é mantida', QJ(), um(ET('e1', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false, destaques: [{ url_botao: 'https://x.invalid' }] } }))),
  sc('campanha com conteúdo sem url continua filtrada', QJ(), um(ET('e1', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false, conteudos: [{ url_botao: ' ' }] } }))),
  sc('link sem url é filtrado', QJ(), um(ET('e1', { url: '  ' }))),
  sc('link com url é mantido', QJ(), um(ET('e1', { url: 'https://x.invalid' }))),
  sc('tipo de etapa desconhecido é filtrado', QJ(), um(ET('e1', { tipo: 'outro' }))),
  sc('pacote inativo é removido', QJ(), base([JO([BL('b1', [ET('e1')], { ativo: false }), BL('b2', [ET('e2')])])])),
  sc('pacote sem etapas válidas é removido', QJ(), base([JO([BL('b1', [ET('e1', { url: '' })]), BL('b2', [ET('e2')])])])),
  sc('jornada sem pacotes válidos é removida', QJ(), base([JO([BL('b1', [ET('e1', { url: '' })])])])),
  sc('segmentação perfil casa (caixa/trim)', QJ({ perfil: ' admin ' }), base([{ ...BASICA(), segmentar_perfis: ['Admin'] }])),
  sc('segmentação perfil não casa', QJ({ perfil: 'Outro' }), base([{ ...BASICA(), segmentar_perfis: ['Admin'] }])),
  sc('segmentação perfil ausente não casa', QJ(), base([{ ...BASICA(), segmentar_perfis: ['Admin'] }])),
  sc('segmentação estado e cliente/unidade', QJ({ estado: 'rn', cliente_id: 'k1', unidade_id: 'un1' }), base([{ ...BASICA(), segmentar_estados: ['RN'], segmentar_cliente_ids: ['k1'], segmentar_unidade_ids: ['un1'] }])),
  sc('segmentação cliente não casa', QJ({ cliente_id: 'k2' }), base([{ ...BASICA(), segmentar_cliente_ids: ['k1'] }])),
  sc('jornada não elegível não gera consulta de eventos', QJ({ usuario_id: 'u1', perfil: 'x' }), base([{ ...BASICA(), segmentar_perfis: ['Admin'] }])),
  sc('várias jornadas: ordem e segmentação independentes', QJ({ usuario_id: 'u1', perfil: 'Admin' }), base([{ ...BASICA(), id: 'j1' }, { ...BASICA(), id: 'j2', segmentar_perfis: ['Outro'] }, { ...BASICA(), id: 'j3', segmentar_perfis: ['Admin'] }], [ev('e1', 'etapa_concluida')])),
  sc('tenant_id removido em todos os níveis', QJ(), base([{ ...BASICA(), blocos: [BL('b1', [ET('e1', { tenant_id: 'tenantA' })], { tenant_id: 'tenantA' })] }])),
  sc('erro ao carregar → 500', QJ(), base([], [], { 'jornada.findMany': () => new Error('falha sintética') })),
  sc('erro ao carregar eventos → 500', QJ({ usuario_id: 'u1' }), base([BASICA()], [], { 'eventoJornada.findMany': () => new Error('falha sintética') })),
])
const tokenValido = (extra: Record<string, unknown> = {}) => () => Q({ token: assinarTokenPreviewJornada({ tenant_id: 'tenantA', jornada_id: 'j1', admin_user_id: 'adm1', nonce: 'n1', ...extra } as any) })
const tokenCru = (payload: Record<string, unknown>, opts: jwt.SignOptions = {}) => () => Q({ token: jwt.sign(payload, process.env.ADMIN_JWT_SECRET as string, opts) })
const PREV = JO([BL('b1', [ET('e1', { tenant_id: 'tenantA', tipo: 'tour', tour: TOUR_OK }), ET('e2', { ativo: false }), ET('e3', { tipo: 'campanha', campanha: { ...CAMP_OK, feedback_habilitado: false, tenant_id: 'tenantA' } })])])
const prev = (ov: Record<string, Override> = {}): Record<string, Override> => ({ 'jornada.findFirst': () => PREV, ...ov })
def('buscarPreviewJornada', buscarPreviewJornada, [
  sc('sem token → 404', Q({}), prev()),
  sc('token não string → 404', Q({ token: ['a'] }), prev()),
  sc('token inválido → 404', Q({ token: 'abc.def.ghi' }), prev()),
  sc('token válido devolve jornada completa (inclui inativos) e expira_em', tokenValido(), prev()),
  sc('consulta filtra por jornada_id e tenant_id do token', tokenValido({ tenant_id: 'tenantB', jornada_id: 'j9' }), prev({ 'jornada.findFirst': (a: any) => (a.where.tenant_id === 'tenantA' ? PREV : null) })),
  sc('jornada de outro tenant → 404', tokenValido({ tenant_id: 'tenantB' }), prev({ 'jornada.findFirst': (a: any) => (a.where.tenant_id === 'tenantA' ? PREV : null) })),
  sc('jornada inexistente → 404', tokenValido(), prev({ 'jornada.findFirst': () => null })),
  sc('token expirado → 404', tokenCru({ aud: JORNADA_PREVIEW_AUDIENCE, tenant_id: 'tenantA', jornada_id: 'j1', admin_user_id: 'a', nonce: 'n' }, { expiresIn: -60 }), prev()),
  sc('token de outra audiência → 404', tokenCru({ aud: 'outra', tenant_id: 'tenantA', jornada_id: 'j1', admin_user_id: 'a', nonce: 'n' }, { expiresIn: 600 }), prev()),
  sc('token sem tenant_id → 404', tokenCru({ aud: JORNADA_PREVIEW_AUDIENCE, jornada_id: 'j1', admin_user_id: 'a', nonce: 'n' }, { expiresIn: 600 }), prev()),
  sc('token assinado com outro segredo → 404', () => Q({ token: jwt.sign({ aud: JORNADA_PREVIEW_AUDIENCE, tenant_id: 'tenantA', jornada_id: 'j1', admin_user_id: 'a', nonce: 'n' }, 'outro-segredo-sintetico-0123456789abcdef', { expiresIn: 600 }) }), prev()),
  sc('token sem exp → expira_em nulo', tokenCru({ aud: JORNADA_PREVIEW_AUDIENCE, tenant_id: 'tenantA', jornada_id: 'j1', admin_user_id: 'a', nonce: 'n' }), prev()),
  sc('erro ao carregar → 500', tokenValido(), prev({ 'jornada.findFirst': () => new Error('falha sintética') })),
])

async function executar(nome: string) {
  const { fn, lista } = cenarios[nome]
  const saida: Array<{ cenario: string; code: number; body: unknown; chamadas: Chamada[] }> = []
  for (const c of lista) {
    chamadas = []; seq = 0
    instalar(c.ov)
    const r = res()
    const req = typeof c.req === 'function' ? c.req() : c.req
    await fn({ params: {}, body: {}, ...req }, r)
    saida.push({ cenario: c.nome, code: r.code, body: r.body, chamadas: chamadas.slice() })
  }
  return saida
}

describe('handlers públicos de Jornada: status, corpo, operações Prisma (ordem) e transações idênticos', () => {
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
  test('contratos legíveis: DTO sem tenant_id, filtros de tenant, preview e progresso', async () => {
    const r = await executar('buscarJornadas')
    const por = (n: string) => r.find(x => x.cenario === n)!
    for (const x of r) assert.equal(JSON.stringify(x.body).includes('tenant_id'), false, x.cenario)
    assert.deepEqual(por('pk inválida → []').body, [])
    assert.deepEqual(por('pk inválida → []').chamadas.filter(c => c.modelo === 'jornada'), [])
    const q = por('anônimo: tudo pendente e sem consulta de eventos')
    assert.equal(q.chamadas.some(c => c.modelo === 'eventoJornada'), false)
    assert.equal((q.chamadas.find(c => c.modelo === 'jornada')!.args as any).where.tenant_id, 'tenantA')
    const fim = por('jornada concluída (todos pacotes obrigatórios)').body as any[]
    assert.equal(fim[0].progresso.concluida, true)
    assert.equal(fim[0].blocos[0].etapas.find((e: any) => e.id === 'e1').status, 'concluida')
    const pul = por('etapa pulada não conclui o pacote').body as any[]
    assert.equal(pul[0].blocos[0].etapas.find((e: any) => e.id === 'e1').status, 'pulada')
    assert.equal(pul[0].progresso.concluida, false)
    const p = await executar('buscarPreviewJornada')
    const pp = (n: string) => p.find(x => x.cenario === n)!
    assert.deepEqual([pp('sem token → 404').code, pp('sem token → 404').body], [404, { erro: 'Preview de Jornada inválido ou expirado.' }])
    assert.deepEqual([pp('jornada inexistente → 404').code, pp('jornada inexistente → 404').body], [404, { erro: 'Preview de Jornada não encontrado.' }])
    const ok = pp('token válido devolve jornada completa (inclui inativos) e expira_em')
    assert.equal(ok.code, 200)
    assert.equal((ok.body as any).modo_teste, true)
    assert.match((ok.body as any).expira_em, /^2026-07-10T12:10:00/)
    assert.equal(JSON.stringify(ok.body).includes('tenant_id'), false)
    assert.deepEqual((pp('jornada de outro tenant → 404').chamadas.find(c => c.modelo === 'jornada')!.args as any).where, { id: 'j1', tenant_id: 'tenantB' })
    for (const x of [...r, ...p]) assert.ok(x.code !== 500 || x.cenario.includes('erro'), `${x.cenario} → ${x.code}`)
  })
})

const GOLDEN: Record<string, string> = {
  // JORNADA-F04: só o `where` de escopo por sistema mudou.
  buscarJornadas: 'c6db2dbe012bf848d8b437ea2f44fe23801ed1cd5385dfd778713bb9f7fa0903',
  buscarPreviewJornada: '3ffbf14638b2ff2492588814f341896486b76ca95b8fad9e0aabe4af3a45f482',
}
