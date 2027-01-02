import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import { testarElegibilidade } from './campanhas'

// REF-014 — matriz dos critérios de contexto (status, vigência, sistema, tela/URL, gatilho/evento, segmentação x 6 campos),
// escrita ANTES da extração. Complementa REF-006/011/012/013.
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
const DIAS = (n: number) => new Date(AGORA.getTime() + n * DIA)
for (const status of ['ATIVA', 'RASCUNHO', 'INATIVA', '', 'outro']) cenarios.push({ nome: `status ${status || '(vazio)'}`, alvo: CAMP({ status }) })
for (const [ini, fim] of [[null, null], [DIAS(1), null], [DIAS(-1), null], [null, DIAS(-1)], [null, DIAS(1)], [DIAS(1), DIAS(-1)], [DIAS(-1), DIAS(1)], [AGORA, AGORA]] as const)
  cenarios.push({ nome: `vigência ${ini?.toISOString()} ${fim?.toISOString()}`, alvo: CAMP({ data_inicio: ini, data_fim: fim }) })
for (const s of [undefined, '', '  ', 'erp', ' erp ', 'ERP', 'outro', 5]) cenarios.push({ nome: `sistema ${JSON.stringify(s)}`, body: { ...BODY, sistema: s } })
const R = (modo: string, extra: Record<string, unknown> = {}) => regra(modo, extra)
const REGRAS: Array<[string, any[]]> = [['tela home', [R('sistema_tela', { tela: 'home' })]], ['url /pedidos', [R('url_contem', { url_contem: '/pedidos' })]], ['url absoluta', [R('url_contem', { url_contem: 'https://a.invalid/pedidos' })]], ['url trecho', [R('url_contem', { url_contem: 'trecho' })]], ['data_cy', [R('data_cy', { data_cy: 'btn' })]], ['data_cy sem valor', [R('data_cy')]], ['tela+url+cy', [R('sistema_tela', { tela: 'home' }), R('url_contem', { url_contem: '/pedidos' }), R('data_cy', { data_cy: 'x' })]], ['duas telas', [R('sistema_tela', { tela: 'home' }), R('sistema_tela', { tela: 'outra' })]], ['url+cy', [R('url_contem', { url_contem: '/pedidos' }), R('data_cy', { data_cy: 'x' })]], ['vazia', []]]
const PEDIDOS: Array<Record<string, unknown>> = [{}, { tela: 'home' }, { tela: 'outra' }, { tela: ' home ' }, { url: '/pedidos/1' }, { url: 'https://x.invalid/pedidos' }, { url: '/pedidosx' }, { url: 'algo/trecho/z' }, { tela: 'home', url: '/z' }, { tela: 'zz', url: '/pedidos' }]
for (const [nr, regras] of REGRAS) for (const ped of PEDIDOS) cenarios.push({ nome: `tela/url ${nr} ${JSON.stringify(ped)}`, alvo: CAMP({ regras, modo_identificacao: 'sistema_tela', tela: 'home' }), body: { sistema: 'erp', usuario_id: 'u1', ...ped } })
for (const [g, ev, evento] of [['ao_abrir_tela', null, undefined], ['', null, undefined], ['apos_evento', null, undefined], ['apos_evento', 'e', undefined], ['apos_evento', 'e', ''], ['apos_evento', 'e', 'x'], ['apos_evento', 'e', ' e '], ['ao_abrir_tela', 'e', 'x']] as const)
  cenarios.push({ nome: `gatilho ${g || '(vazio)'} evento=${ev} pedido=${evento}`, alvo: CAMP({ gatilho: g, evento: ev }), body: { ...BODY, evento } })
const SEGS: Array<[string, string, string[], string]> = [['segmentar_cliente_ids', 'cliente_id', ['Abc', 'x'], 'Abc'], ['segmentar_unidade_ids', 'unidade_id', ['U1'], 'U1'], ['segmentar_perfis', 'perfil', ['Admin', 'Dev'], 'admin'], ['segmentar_usuario_tipos', 'usuario_tipo', ['Interno'], 'INTERNO'], ['segmentar_estados', 'estado', ['PB', 'sp'], 'Sp'], ['segmentar_dominios', 'dominio', ['exemplo.com'], 'https://WWW.Exemplo.com/x']]
for (const [lista, campo, cfg, casa] of SEGS) for (const [caso, valor] of [['ausente', undefined], ['espaços', '   '], ['casa', casa], ['casa com espaços', ` ${casa} `], ['não casa', 'zzz'], ['caixa diferente', cfg[0].toUpperCase()], ['número', 7]] as const)
  for (const lst of [cfg, []]) cenarios.push({ nome: `seg ${campo} lista=${lst.length} ${caso}`, alvo: CAMP({ [lista]: lst }), body: { ...BODY, [campo]: valor } })
cenarios.push({ nome: 'tudo bloqueado em conjunto (ordem e primeiro motivo)', alvo: CAMP({ status: 'INATIVA', data_inicio: DIAS(2), gatilho: 'apos_evento', evento: 'e', segmentar_perfis: ['a'], segmentar_estados: ['b'] }), body: { sistema: 'x', tela: 'y', usuario_id: 'u1' } })
cenarios.push({ nome: 'só segmentação bloqueia (primeiro motivo é o 1º bloqueio)', alvo: CAMP({ segmentar_unidade_ids: ['u'], segmentar_perfis: ['p'] }), body: { ...BODY, unidade_id: 'z' } })
cenarios.push({ nome: 'bloqueio de critério não consulta rivais nem cai em prioridade', alvo: CAMP({ status: 'RASCUNHO' }), rivais: [RIVAL()] })

async function executar(c: Cenario) {
  const chamadas: unknown[] = []
  const de = (w: any) => c.historico?.[w?.campanha_id] ?? {}
  const em = (d?: Date) => (d ? { criado_em: d } : null)
  const lista = (d?: Date) => (d ? [{ criado_em: d, contexto: null }] : [])
  const respostas: Record<string, (a: any) => unknown> = {
    'campanha.findFirst': () => c.alvo ?? CAMP(),
    'campanha.findMany': () => c.rivais ?? [],
    'eventoCampanha.findFirst': a => em(a.where.tipo_evento === 'visualizacao' ? de(a.where).viz : de(a.where).fech),
    'feedback.findFirst': a => em(de(a.where).fb),
    'confirmacaoLeitura.findFirst': a => em(de(a.where).conf),
    // caminho por regra (campanha multi-regra com regra casada): mesmas datas, como linhas sem __up_regra (legado)
    'eventoCampanha.findMany': a => lista(a.where.tipo_evento === 'visualizacao' ? de(a.where).viz : de(a.where).fech),
    'feedback.findMany': a => lista(de(a.where).fb),
    'confirmacaoLeitura.findMany': a => lista(de(a.where).conf),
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

describe('testarElegibilidade: matriz dos critérios de contexto', () => {
  test(`${cenarios.length} cenários: status, corpo e consultas idênticos`, async () => {
    const saida = []
    for (const c of cenarios) saida.push([c.nome, await executar(c)])
    const h = createHash('sha256').update(JSON.stringify(saida)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h} 500=${saida.filter((x: any) => x[1].code !== 200).length} bloqueados=${saida.filter((x: any) => !x[1].body.elegivel).length} distintos=${new Set(saida.map((x: any) => JSON.stringify(x[1].body))).size}`)
    assert.equal(h, GOLDEN)
  })
})

// ELG-003: delta deliberado sobre b6a31a6e…: (1) 'apos_evento' sem evento passa a bloquear (1 cenário); (2) os 13 cenários de campanha
// multi-regra com usuário consultam o histórico por regra (findMany em vez de findFirst), com os mesmos resultados.
// DELTA AUDITADO (baseline #439 vs. candidato; comparação de saídas brutas): nos cenários 'url+cy' e 'tela+url+cy' sem correspondência, o bloqueio de Tela/URL
// vira aviso (exibiria=false, depende_elemento=true; sem outro bloqueio, segue para prioridade).
const GOLDEN = '858e0ed8db1344bb036bc780890a3f031acd30447535ddb3d98ec9ca0235e727'
