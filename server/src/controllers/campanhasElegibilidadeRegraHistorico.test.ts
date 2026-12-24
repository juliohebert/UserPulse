import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { avaliarElegibilidadeCampanha } from '../lib/campanhaElegibilidade'

// ELG-003 — o simulador avalia o histórico POR REGRA de exibição, como o widget (verificarHistoricoPorRegra): linhas
// carimbadas com `__up_regra` de outra regra não contam; linhas sem a chave (legado) contam para todas. Vale para a
// campanha avaliada e para a concorrente. Também: gatilho `apos_evento` sem evento configurado nunca é selecionado.

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const DIA = 86_400_000
const ha = (ms: number) => new Date(AGORA.getTime() - ms)
const MODELOS = ['campanha', 'eventoCampanha', 'feedback', 'confirmacaoLeitura', 'eventoUsuario']
const p = prisma as any
const salvos: Record<string, unknown> = {}
beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: AGORA }); for (const m of MODELOS) salvos[m] = p[m]; delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS })
afterEach(() => { mock.timers.reset(); for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const REGRA = (tela: string, ordem = 0) => ({ modo_identificacao: 'sistema_tela', tela, url_contem: null, data_cy: null, ordem })
const REGRA_URL = (url: string, ordem = 0) => ({ modo_identificacao: 'url_contem', tela: null, url_contem: url, data_cy: null, ordem })
const REGRA_CY = (cy: string, ordem = 0) => ({ modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: cy, ordem })
const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', nome_interno: 'Alvo', titulo: 'T', status: 'ATIVA', sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
  gatilho: 'ao_abrir_tela', evento: null, data_inicio: null, data_fim: null, prioridade: 3, criado_em: AGORA, politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null,
  intervalo_reexibicao_dias: null, feedback_habilitado: false,
  exige_confirmacao_leitura: false, tipo_avaliacao_feedback: 'nps', encerrar_apos_evento: false, evento_conclusao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [REGRA('home'), REGRA('saude', 1)], ...extra,
})
const RIVAL = (extra: Record<string, unknown> = {}) => CAMP({ id: 'c2', nome_interno: 'Rival', prioridade: 9, ...extra })
const VIZ = (campanha_id: string, quando: Date, contexto: unknown = null) => ({ campanha_id, usuario_id: 'u1', tipo_evento: 'visualizacao', criado_em: quando, contexto })
const ENTRADA = (extra: Record<string, unknown> = {}) => ({ sistema: 'erp', tela: 'saude', usuario_id: 'u1', ...extra })

interface Cenario { alvo?: any; rivais?: any[]; entrada?: any; viz?: any[]; fb?: any[]; conf?: any[] }

async function rodar(c: Cenario) {
  const chamadas: Array<[string, any]> = []
  const filtrar = (linhas: any[], where: any) => linhas
    .filter(l => l.campanha_id === where.campanha_id && l.usuario_id === where.usuario_id && (!where.tipo_evento || l.tipo_evento === where.tipo_evento))
    .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())
  const linhas: Record<string, any[]> = { eventoCampanha: c.viz ?? [], feedback: c.fb ?? [], confirmacaoLeitura: c.conf ?? [] }
  for (const m of MODELOS) {
    p[m] = new Proxy({}, {
      get: (_t, metodo: string) => async (a: any) => {
        chamadas.push([`${m}.${metodo}`, a])
        if (m === 'campanha') return metodo === 'findFirst' ? (c.alvo ?? CAMP()) : (c.rivais ?? [])
        if (m === 'eventoUsuario') return []
        const res = filtrar(linhas[m], a.where)
        return metodo === 'findFirst' ? (res[0] ?? null) : res
      },
    })
  }
  const r = (await avaliarElegibilidadeCampanha('c1', 'tenantA', c.entrada ?? ENTRADA()))!
  return { r, chamadas }
}
const criterio = (r: any, nome: string) => r.criterios.find((x: any) => x.nome === nome)
const POLITICA = 'Política de reexibição'
const DE_HOME = { __up_regra: 'st|home' }
const DE_SAUDE = { __up_regra: 'st|saude' }

describe('ELG-003 (1): campanha avaliada — histórico por regra', () => {
  test('visualização carimbada em outra regra não bloqueia a regra casada; na própria regra bloqueia', async () => {
    const viz = [VIZ('c1', ha(DIA), DE_HOME)]
    const outra = await rodar({ viz })
    assert.equal(criterio(outra.r, POLITICA).status, 'ok')
    assert.equal(outra.r.elegivel, true)
    const propria = await rodar({ viz, entrada: ENTRADA({ tela: 'home' }) })
    assert.equal(criterio(propria.r, POLITICA).status, 'bloqueado')
    assert.equal(propria.r.elegivel, false)
  })

  test('evento legado (sem __up_regra, ou sem contexto) conta para todas as regras', async () => {
    for (const contexto of [null, {}, { outro: 1 }]) {
      const { r } = await rodar({ viz: [VIZ('c1', ha(DIA), contexto)] })
      assert.equal(criterio(r, POLITICA).status, 'bloqueado', JSON.stringify(contexto))
    }
  })

  test('a linha mais recente entre a da regra e a legada vale; a de outra regra mais nova é ignorada', async () => {
    const { r } = await rodar({ viz: [VIZ('c1', ha(2 * DIA), null), VIZ('c1', ha(DIA), DE_HOME)] })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
  })

  test('1 regra: comportamento e consultas idênticos aos de antes (campanha inteira, findFirst, sem chave)', async () => {
    const alvo = CAMP({ regras: [REGRA('home')] })
    const { r, chamadas } = await rodar({ alvo, entrada: ENTRADA({ tela: 'home' }), viz: [VIZ('c1', ha(DIA), DE_SAUDE)] })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
    assert.ok(chamadas.some(([n]) => n === 'eventoCampanha.findFirst'))
    assert.ok(!chamadas.some(([n]) => n.endsWith('.findMany') && !n.startsWith('campanha.')))
  })

  test('sem tela casada (nada informado) cai no histórico da campanha inteira', async () => {
    const { r } = await rodar({ entrada: ENTRADA({ tela: undefined }), viz: [VIZ('c1', ha(DIA), DE_HOME)] })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
  })

  test('url_contem casa a regra pela mesma lógica do widget', async () => {
    const alvo = CAMP({ regras: [REGRA_URL('/app/home'), REGRA_URL('/app/saude', 1)] })
    const entrada = { sistema: 'erp', url: 'https://x.com/app/saude/1', usuario_id: 'u1' }
    const ok = await rodar({ alvo, entrada, viz: [VIZ('c1', ha(DIA), { __up_regra: 'uc|/app/home' })] })
    assert.equal(criterio(ok.r, POLITICA).status, 'ok')
    const bloq = await rodar({ alvo, entrada, viz: [VIZ('c1', ha(DIA), { __up_regra: 'uc|/app/saude' })] })
    assert.equal(criterio(bloq.r, POLITICA).status, 'bloqueado')
  })

  test('regra data_cy antes da casada pode mudar a primeira regra no widget: sem escopo por regra (não promete equivalência)', async () => {
    const alvo = CAMP({ regras: [REGRA_CY('botao'), REGRA('home', 1), REGRA('saude', 2)] })
    const { r } = await rodar({ alvo, viz: [VIZ('c1', ha(DIA), DE_HOME)] })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
  })

  test('ate_responder_ou_confirmar: resposta e confirmação carimbadas em outra regra não bloqueiam', async () => {
    const fb = [{ campanha_id: 'c1', usuario_id: 'u1', tipo_avaliacao: 'nps', criado_em: ha(DIA), contexto: DE_HOME }]
    const resp = await rodar({ alvo: CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar' }), fb })
    assert.equal(criterio(resp.r, POLITICA).status, 'ok')
    const conf = [{ campanha_id: 'c1', usuario_id: 'u1', criado_em: ha(DIA), contexto: DE_HOME }]
    const c = await rodar({ alvo: CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: true }), conf })
    assert.equal(criterio(c.r, POLITICA).status, 'ok')
    const propria = await rodar({ alvo: CAMP({ politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: true }), conf: [{ ...conf[0], contexto: DE_SAUDE }] })
    assert.equal(criterio(propria.r, POLITICA).status, 'bloqueado')
  })

  test('reexibir_apos_dias: a âncora considera só a regra casada (e o legado)', async () => {
    const alvo = CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 7 })
    const outra = await rodar({ alvo, viz: [VIZ('c1', ha(DIA), DE_HOME)] })
    assert.equal(criterio(outra.r, POLITICA).status, 'ok')
    const propria = await rodar({ alvo, viz: [VIZ('c1', ha(DIA), DE_SAUDE)] })
    assert.equal(criterio(propria.r, POLITICA).status, 'bloqueado')
    assert.match(criterio(propria.r, POLITICA).detalhe, /Faltam 6 dia\(s\)/)
    const legado = await rodar({ alvo, viz: [VIZ('c1', ha(DIA))] })
    assert.equal(criterio(legado.r, POLITICA).status, 'bloqueado')
  })

  test('reexibir_a_cada_24h: visualização e fechamento de outra regra não bloqueiam', async () => {
    const alvo = CAMP({ politica_reexibicao: 'reexibir_a_cada_24h' })
    const fech = { ...VIZ('c1', ha(DIA / 4), DE_HOME), tipo_evento: 'fechamento_manual' }
    const outra = await rodar({ alvo, viz: [VIZ('c1', ha(DIA / 4), DE_HOME), fech] })
    assert.equal(criterio(outra.r, POLITICA).status, 'ok')
    const propria = await rodar({ alvo, viz: [VIZ('c1', ha(DIA / 4), DE_SAUDE)] })
    assert.equal(criterio(propria.r, POLITICA).status, 'bloqueado')
    assert.match(criterio(propria.r, POLITICA).detalhe, /24/)
  })

  test('as consultas continuam escopadas por campanha e usuário, com select mínimo no caminho por regra', async () => {
    const { chamadas } = await rodar({ viz: [VIZ('c1', ha(DIA), DE_HOME)] })
    const lista = chamadas.filter(([n]) => n === 'eventoCampanha.findMany')
    assert.ok(lista.length > 0)
    for (const [, a] of lista) {
      assert.equal(a.where.campanha_id, 'c1')
      assert.equal(a.where.usuario_id, 'u1')
      assert.deepEqual(a.select, { criado_em: true, contexto: true })
    }
  })
})

describe('ELG-003 (1): concorrente — histórico pela regra casada da concorrente', () => {
  test('concorrente vista só em outra regra ainda disputa; vista na regra casada deixa de disputar', async () => {
    const rival = RIVAL()
    const viz = (contexto: unknown) => [VIZ('c2', ha(DIA), contexto)]
    const outra = await rodar({ rivais: [rival], viz: viz(DE_HOME) })
    assert.equal(outra.r.campanha_concorrente?.id, 'c2')
    assert.equal(outra.r.exibiria, false)
    const propria = await rodar({ rivais: [rival], viz: viz(DE_SAUDE) })
    assert.equal(propria.r.campanha_concorrente, null)
    assert.equal(propria.r.exibiria, true)
    const legado = await rodar({ rivais: [rival], viz: viz(null) })
    assert.equal(legado.r.campanha_concorrente, null)
  })

  test('concorrente de 1 regra: histórico da campanha inteira, sem findMany de histórico', async () => {
    const { r, chamadas } = await rodar({ rivais: [RIVAL({ regras: [REGRA('saude')] })], viz: [VIZ('c2', ha(DIA), DE_HOME)] })
    assert.equal(r.campanha_concorrente, null)
    assert.ok(!chamadas.some(([n, a]) => n === 'eventoCampanha.findMany' && a.where.campanha_id === 'c2'))
    assert.ok(chamadas.some(([n, a]) => n === 'eventoCampanha.findFirst' && a.where.campanha_id === 'c2'))
  })

  test('concorrente só é consultada no histórico se ranqueia antes (sem consulta extra para as demais)', async () => {
    const { chamadas } = await rodar({ rivais: [RIVAL({ prioridade: 1 })], viz: [] })
    assert.ok(!chamadas.some(([n, a]) => n.startsWith('eventoCampanha') && a?.where?.campanha_id === 'c2'))
  })
})

describe('ELG-003 (2): gatilho apos_evento sem evento configurado', () => {
  const GATILHO = 'Gatilho/Evento'
  const apos = (evento: string | null) => CAMP({ gatilho: 'apos_evento', evento, regras: [REGRA('home')] })

  test('sem evento configurado: bloqueado, independentemente do evento informado', async () => {
    for (const evento of [undefined, 'qualquer']) {
      const { r } = await rodar({ alvo: apos(null), entrada: { sistema: 'erp', tela: 'home', evento } })
      assert.equal(criterio(r, GATILHO).status, 'bloqueado')
      assert.equal(r.elegivel, false)
      assert.match(r.motivo, /não tem evento configurado/)
    }
  })

  test('com evento configurado: continua como antes (corresponde, diverge, ausente)', async () => {
    const entrada = (evento?: string) => ({ sistema: 'erp', tela: 'home', evento })
    const ok = await rodar({ alvo: apos('login'), entrada: entrada('login') })
    assert.equal(criterio(ok.r, GATILHO).status, 'ok')
    assert.equal(ok.r.elegivel, true)
    assert.equal(criterio((await rodar({ alvo: apos('login'), entrada: entrada('outro') })).r, GATILHO).status, 'bloqueado')
    assert.equal(criterio((await rodar({ alvo: apos('login'), entrada: entrada() })).r, GATILHO).status, 'bloqueado')
  })

  test('ao_abrir_tela segue elegível', async () => {
    const { r } = await rodar({ alvo: CAMP({ regras: [REGRA('home')] }), entrada: { sistema: 'erp', tela: 'home' } })
    assert.equal(criterio(r, 'Gatilho').status, 'ok')
  })
})
