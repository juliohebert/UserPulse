import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { avaliarElegibilidadeCampanha } from '../lib/campanhaElegibilidade'

// ELG-001 — o simulador deve concordar com o widget público em três pontos: (1) evento de conclusão escopado por
// tenant, no alvo e na concorrente; (2) concorrente respeita segmentação, status ATIVA e sistema sem caixa; (3) "reexibir
// após dias" usa a âncora e o fallback do widget (confirmação > resposta > visualização), sem tocar a política 24h.

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const DIA = 86_400_000
const ha = (ms: number) => new Date(AGORA.getTime() - ms)
const MODELOS = ['campanha', 'eventoCampanha', 'feedback', 'confirmacaoLeitura', 'eventoUsuario']
const p = prisma as any
const salvos: Record<string, unknown> = {}
beforeEach(() => { mock.timers.enable({ apis: ['Date'], now: AGORA }); for (const m of MODELOS) salvos[m] = p[m]; delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS })
afterEach(() => { mock.timers.reset(); for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const CAMP = (extra: Record<string, unknown> = {}) => ({
  id: 'c1', tenant_id: 'tenantA', nome_interno: 'Alvo', titulo: 'T', status: 'ATIVA', sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
  gatilho: 'ao_abrir_tela', evento: null, data_inicio: null, data_fim: null, prioridade: 3, criado_em: AGORA, politica_reexibicao: 'uma_vez_apos_visualizacao', reexibir_apos_dias: null,
  intervalo_reexibicao_dias: null, feedback_habilitado: false,
  exige_confirmacao_leitura: false, tipo_avaliacao_feedback: 'nps', encerrar_apos_evento: false, evento_conclusao: null,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null, ordem: 0 }], ...extra,
})
const RIVAL = (extra: Record<string, unknown> = {}) => CAMP({ id: 'c2', nome_interno: 'Rival', prioridade: 9, ...extra })
const EVENTO = { criado_em: ha(DIA), sistema: 'erp', cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }

interface Cenario {
  alvo?: any; rivais?: any[]; entrada?: any
  viz?: Date; fb?: Date; conf?: Date
  eventosPorTenant?: Record<string, any[]>
}

async function rodar(c: Cenario) {
  const chamadas: Array<[string, any]> = []
  const em = (d?: Date) => (d ? { criado_em: d } : null)
  // histórico (viz/fb/conf) só vale para a campanha alvo c1; as demais não têm histórico
  const resp: Record<string, (a: any) => unknown> = {
    'campanha.findFirst': () => c.alvo ?? CAMP(),
    'campanha.findMany': () => c.rivais ?? [],
    'eventoCampanha.findFirst': a => (a.where.campanha_id === 'c1' && a.where.tipo_evento === 'visualizacao' ? em(c.viz) : null),
    'feedback.findFirst': a => (a.where.campanha_id === 'c1' ? em(c.fb) : null),
    'confirmacaoLeitura.findFirst': a => (a.where.campanha_id === 'c1' ? em(c.conf) : null),
    'eventoUsuario.findMany': a => c.eventosPorTenant?.[a.where.tenant_id] ?? [],
  }
  for (const m of MODELOS) p[m] = new Proxy({}, { get: (_t, metodo: string) => async (a: any) => { chamadas.push([`${m}.${metodo}`, a]); return resp[`${m}.${metodo}`]?.(a) ?? null } })
  const r = (await avaliarElegibilidadeCampanha('c1', 'tenantA', c.entrada ?? { sistema: 'erp', tela: 'home', usuario_id: 'u1' }))!
  return { r, chamadas }
}
const criterio = (r: any, nome: string) => r.criterios.find((x: any) => x.nome === nome)
const POLITICA = 'Política de reexibição'
const CONCLUSAO = 'Evento de conclusão'
const COM_CONCLUSAO = { encerrar_apos_evento: true, evento_conclusao: 'fim' }

describe('conclusão compara o sistema sem diferenciar caixa', () => {
  const filtro = { equals: 'erp', mode: 'insensitive' }
  const ev = (sistema: string) => ({ tenantA: [{ ...EVENTO, sistema }] })

  test('alvo: evento ERP conclui campanha erp, mantendo tenant, usuário e evento na consulta', async () => {
    const { r, chamadas } = await rodar({ alvo: CAMP(COM_CONCLUSAO), eventosPorTenant: ev('ERP') })
    assert.deepEqual(chamadas.find(([n]) => n === 'eventoUsuario.findMany')![1].where, { tenant_id: 'tenantA', sistema: filtro, usuario_id: 'u1', evento: 'fim' })
    assert.equal(criterio(r, CONCLUSAO).status, 'bloqueado')
  })

  test('rival: evento ERP a conclui; de outro tenant não', async () => {
    const proprio = await rodar({ rivais: [RIVAL(COM_CONCLUSAO)], eventosPorTenant: ev('ERP') })
    assert.deepEqual(proprio.chamadas.find(([n]) => n === 'eventoUsuario.findMany')![1].where.sistema, filtro)
    assert.equal(proprio.r.campanha_concorrente, null)
    const alheio = await rodar({ rivais: [RIVAL(COM_CONCLUSAO)], eventosPorTenant: { tenantB: [{ ...EVENTO, sistema: 'ERP' }] } })
    assert.equal(alheio.r.campanha_concorrente?.id, 'c2')
  })

  test('curinga do ILIKE não vale: evento de "erpXweb" não conclui campanha "erp_web"', async () => {
    const { r } = await rodar({ alvo: CAMP({ ...COM_CONCLUSAO, sistema: 'erp_web' }), entrada: { sistema: 'erp_web', tela: 'home', usuario_id: 'u1' }, eventosPorTenant: ev('erpXweb') })
    assert.equal(criterio(r, CONCLUSAO).status, 'ok')
  })

  test('evento sem sistema (nulo ou ausente) não conclui', async () => {
    for (const sistema of [null, undefined]) {
      const { r } = await rodar({ alvo: CAMP(COM_CONCLUSAO), eventosPorTenant: { tenantA: [{ ...EVENTO, sistema }] } })
      assert.equal(criterio(r, CONCLUSAO).status, 'ok')
    }
  })
})

describe('regra mista URL + data-cy no resultado da simulação', () => {
  const regras = [
    { modo_identificacao: 'url_contem', tela: null, url_contem: '/pedidos', data_cy: null, ordem: 0 },
    { modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: 'salvar', ordem: 1 },
  ]
  const entrada = { sistema: 'erp', url: '/clientes' }

  test('sem bloqueio: não afirma exibição e avisa que depende do elemento', async () => {
    const { r } = await rodar({ alvo: CAMP({ regras }), entrada })
    assert.deepEqual([r.elegivel, r.exibiria, r.depende_elemento], [true, false, true])
    assert.match(r.motivo, /data-cy/)
  })

  test('concorrente na frente decide o resultado, sem indeterminação', async () => {
    const { r } = await rodar({ alvo: CAMP({ regras }), rivais: [RIVAL({ regras: [{ modo_identificacao: 'url_contem', tela: null, url_contem: '/clientes', data_cy: null, ordem: 0 }] })], entrada })
    assert.deepEqual([r.elegivel, r.exibiria, r.depende_elemento, r.campanha_concorrente?.id], [true, false, undefined, 'c2'])
    assert.match(r.motivo, /exibida antes/)
  })

  test('bloqueio comprovado continua prevalecendo', async () => {
    const { r } = await rodar({ alvo: CAMP({ regras, segmentar_estados: ['RN'] }), entrada })
    assert.deepEqual([r.elegivel, r.exibiria, r.depende_elemento], [false, false, undefined])
  })
})

describe('ELG-001 (1): evento de conclusão escopado por tenant', () => {
  test('alvo: a consulta leva o tenant do alvo e evento de outro tenant não bloqueia nem expõe data', async () => {
    const { r, chamadas } = await rodar({ alvo: CAMP(COM_CONCLUSAO), eventosPorTenant: { tenantB: [EVENTO] } })
    assert.equal(chamadas.find(([n]) => n === 'eventoUsuario.findMany')![1].where.tenant_id, 'tenantA')
    assert.equal(criterio(r, CONCLUSAO).status, 'ok')
    assert.ok(!JSON.stringify(r).includes('Registrado em'))
    assert.equal(r.elegivel, true)
  })

  test('alvo: evento do próprio tenant continua bloqueando', async () => {
    const { r } = await rodar({ alvo: CAMP(COM_CONCLUSAO), eventosPorTenant: { tenantA: [EVENTO] } })
    assert.equal(criterio(r, CONCLUSAO).status, 'bloqueado')
    assert.equal(r.elegivel, false)
  })

  test('concorrente: a consulta leva o tenant da concorrente; evento de outro tenant não a bloqueia', async () => {
    const { r, chamadas } = await rodar({ rivais: [RIVAL(COM_CONCLUSAO)], eventosPorTenant: { tenantB: [EVENTO] } })
    assert.equal(chamadas.find(([n]) => n === 'eventoUsuario.findMany')![1].where.tenant_id, 'tenantA')
    assert.equal(r.campanha_concorrente?.id, 'c2')
  })

  test('concorrente: evento do próprio tenant a bloqueia, então ela deixa de disputar', async () => {
    const { r } = await rodar({ rivais: [RIVAL(COM_CONCLUSAO)], eventosPorTenant: { tenantA: [EVENTO] } })
    assert.equal(r.campanha_concorrente, null)
    assert.equal(r.exibiria, true)
  })
})

describe('ELG-001 (2): concorrente como no widget (status, sistema, segmentação)', () => {
  test('a busca de concorrentes usa status ATIVA e sistema sem caixa, não mais `ativo`', async () => {
    // entrada com o mesmo sistema do alvo, senão ele é bloqueado antes e a disputa por prioridade nem roda
    const { chamadas } = await rodar({ alvo: CAMP({ sistema: 'ERP' }), rivais: [], entrada: { sistema: 'ERP', tela: 'home', usuario_id: 'u1' } })
    const where = chamadas.find(([n]) => n === 'campanha.findMany')![1].where
    assert.equal(where.status, 'ATIVA')
    assert.deepEqual(where.sistema, { equals: 'ERP', mode: 'insensitive' })
    assert.equal(where.tenant_id, 'tenantA')
    assert.ok(!('ativo' in where))
  })

  test('concorrente segmentada fora do contexto não disputa; dentro do contexto disputa', async () => {
    const rival = RIVAL({ segmentar_cliente_ids: ['cli-1'] })
    const fora = await rodar({ rivais: [rival], entrada: { sistema: 'erp', tela: 'home', usuario_id: 'u1', cliente_id: 'cli-2' } })
    assert.equal(fora.r.campanha_concorrente, null)
    assert.equal(fora.r.exibiria, true)
    const semValor = await rodar({ rivais: [rival] })
    assert.equal(semValor.r.campanha_concorrente, null)
    const dentro = await rodar({ rivais: [rival], entrada: { sistema: 'erp', tela: 'home', usuario_id: 'u1', cliente_id: ' cli-1 ' } })
    assert.equal(dentro.r.campanha_concorrente?.id, 'c2')
  })

  test('segmentação da concorrente por perfil (sem caixa) e domínio normalizado, como no widget', async () => {
    const rival = RIVAL({ segmentar_perfis: ['Medico'], segmentar_dominios: ['app.exemplo.com'] })
    const ok = await rodar({ rivais: [rival], entrada: { sistema: 'erp', tela: 'home', usuario_id: 'u1', perfil: 'medico', dominio: 'https://APP.exemplo.com/x' } })
    assert.equal(ok.r.campanha_concorrente?.id, 'c2')
    const nao = await rodar({ rivais: [rival], entrada: { sistema: 'erp', tela: 'home', usuario_id: 'u1', perfil: 'medico', dominio: 'outro.com' } })
    assert.equal(nao.r.campanha_concorrente, null)
  })

  test('ranking e bloqueio por histórico preservados: concorrente elegível ganha, inelegível (já viu) não', async () => {
    const elegivel = await rodar({ rivais: [RIVAL()] })
    assert.equal(elegivel.r.campanha_concorrente?.id, 'c2')
    assert.equal(elegivel.r.campanha_concorrente?.motivo, 'Prioridade 9 > 3')
    // o mock só devolve visualização para c1; marca c2 como já vista trocando a resposta de eventoCampanha
    const chamadas: string[] = []
    const resp: Record<string, (a: any) => unknown> = {
      'campanha.findFirst': () => CAMP(),
      'campanha.findMany': () => [RIVAL()],
      'eventoCampanha.findFirst': a => (a.where.campanha_id === 'c2' ? { criado_em: ha(DIA) } : null),
    }
    for (const m of MODELOS) p[m] = new Proxy({}, { get: (_t, metodo: string) => async (a: any) => { chamadas.push(`${m}.${metodo}`); return resp[`${m}.${metodo}`]?.(a) ?? null } })
    const r = (await avaliarElegibilidadeCampanha('c1', 'tenantA', { sistema: 'erp', tela: 'home', usuario_id: 'u1' }))!
    assert.equal(r.campanha_concorrente, null)
    assert.equal(r.exibiria, true)
  })
})

describe('ELG-001 (3): reexibir_apos_dias com a âncora e o fallback do widget', () => {
  const DIAS = (extra: Record<string, unknown> = {}) => CAMP({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 7, ...extra })

  test('campanha com resposta: visita sem resposta NÃO reinicia a contagem (libera)', async () => {
    const { r } = await rodar({ alvo: DIAS({ feedback_habilitado: true }), viz: ha(1 * DIA) })
    assert.equal(criterio(r, POLITICA).status, 'ok')
    assert.match(criterio(r, POLITICA).detalhe, /não tem resposta registrada/)
    assert.equal(r.elegivel, true)
  })

  test('campanha com resposta: a resposta recente bloqueia, com mensagem de resposta', async () => {
    const { r } = await rodar({ alvo: DIAS({ feedback_habilitado: true }), viz: ha(20 * DIA), fb: ha(2 * DIA) })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
    assert.match(criterio(r, POLITICA).detalhe, /Última resposta há 2 dia\(s\)\. Faltam 5 dia\(s\)/)
    assert.equal(r.elegivel, false)
  })

  test('campanha com resposta: resposta antiga libera mesmo com visita recente', async () => {
    const { r } = await rodar({ alvo: DIAS({ feedback_habilitado: true }), viz: ha(1 * DIA), fb: ha(10 * DIA) })
    assert.equal(criterio(r, POLITICA).status, 'ok')
    assert.match(criterio(r, POLITICA).detalhe, /Última resposta há 10 dia\(s\)\. Intervalo de 7 dias já transcorreu/)
  })

  test('campanha com confirmação: a âncora é a confirmação, não a visita nem a resposta', async () => {
    const alvo = DIAS({ exige_confirmacao_leitura: true, feedback_habilitado: true })
    const livre = await rodar({ alvo, viz: ha(1 * DIA), fb: ha(1 * DIA), conf: ha(10 * DIA) })
    assert.equal(criterio(livre.r, POLITICA).status, 'ok')
    const bloqueada = await rodar({ alvo, viz: ha(30 * DIA), conf: ha(3 * DIA) })
    assert.equal(criterio(bloqueada.r, POLITICA).status, 'bloqueado')
    assert.match(criterio(bloqueada.r, POLITICA).detalhe, /Última confirmação há 3 dia\(s\)/)
  })

  test('campanha informativa (sem resposta nem confirmação): a âncora é a visualização', async () => {
    const { r } = await rodar({ alvo: DIAS(), viz: ha(1 * DIA), fb: ha(30 * DIA) })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
    assert.match(criterio(r, POLITICA).detalhe, /Última visualização há 1 dia\(s\)\. Faltam 6 dia\(s\)/)
    const sem = await rodar({ alvo: DIAS() })
    assert.match(criterio(sem.r, POLITICA).detalhe, /não tem visualização registrada/)
  })

  test('fallback legado: reexibir_apos_dias nulo usa intervalo_reexibicao_dias; ambos ausentes avisam', async () => {
    const legado = await rodar({ alvo: DIAS({ reexibir_apos_dias: null, intervalo_reexibicao_dias: 3 }), viz: ha(1 * DIA) })
    assert.equal(criterio(legado.r, POLITICA).status, 'bloqueado')
    assert.match(criterio(legado.r, POLITICA).detalhe, /Faltam 2 dia\(s\)/)
    const novoVence = await rodar({ alvo: DIAS({ reexibir_apos_dias: 1, intervalo_reexibicao_dias: 30 }), viz: ha(2 * DIA) })
    assert.equal(criterio(novoVence.r, POLITICA).status, 'ok')
    const nenhum = await rodar({ alvo: DIAS({ reexibir_apos_dias: null }), viz: ha(1 * DIA) })
    assert.equal(criterio(nenhum.r, POLITICA).status, 'aviso')
  })

  test('concorrente com reexibir_apos_dias usa a mesma âncora (visita sem resposta não a bloqueia)', async () => {
    const rival = RIVAL({ politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 7, feedback_habilitado: true })
    const chamadas: string[] = []
    const resp: Record<string, (a: any) => unknown> = {
      'campanha.findFirst': () => CAMP(),
      'campanha.findMany': () => [rival],
      'eventoCampanha.findFirst': a => (a.where.campanha_id === 'c2' ? { criado_em: ha(1 * DIA) } : null),
    }
    for (const m of MODELOS) p[m] = new Proxy({}, { get: (_t, metodo: string) => async (a: any) => { chamadas.push(`${m}.${metodo}`); return resp[`${m}.${metodo}`]?.(a) ?? null } })
    const r = (await avaliarElegibilidadeCampanha('c1', 'tenantA', { sistema: 'erp', tela: 'home', usuario_id: 'u1' }))!
    assert.equal(r.campanha_concorrente?.id, 'c2')
  })
})

describe('ELG-001: regressão da política 24h (inalterada)', () => {
  const A24 = (extra: Record<string, unknown> = {}) => CAMP({ politica_reexibicao: 'reexibir_a_cada_24h', ...extra })

  test('visualização há 1h bloqueia; há 25h libera; resposta antiga não adianta', async () => {
    const bloqueada = await rodar({ alvo: A24(), viz: ha(3_600_000) })
    assert.equal(criterio(bloqueada.r, POLITICA).status, 'bloqueado')
    assert.match(bloqueada.r.motivo, /Campanha exibida recentemente\. Disponível novamente em até 23 hora\(s\)/)
    const liberada = await rodar({ alvo: A24(), viz: ha(25 * 3_600_000) })
    assert.equal(criterio(liberada.r, POLITICA).status, 'ok')
    assert.match(criterio(liberada.r, POLITICA).detalhe, /24h/)
  })

  test('na 24h a referência continua sendo o evento mais recente, inclusive a resposta (diferente de dias)', async () => {
    const { r } = await rodar({ alvo: A24({ feedback_habilitado: true }), viz: ha(30 * DIA), fb: ha(3_600_000) })
    assert.equal(criterio(r, POLITICA).status, 'bloqueado')
  })
})
