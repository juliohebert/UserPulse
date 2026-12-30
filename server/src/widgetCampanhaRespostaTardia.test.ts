import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// CAMP-AUD02 — resposta atrasada de uma exibição nunca age sobre outra (outra campanha, conta, tenant, etapa de
// Jornada ou a mesma campanha reaberta). widget.js via vm; os envios ficam presos até o teste liberar. Não prova DOM
// real, layout nem rede/banco (isso é prova de navegador).
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const resposta = (status: number, corpo: unknown) => ({
  ok: status < 300, status, json: () => Promise.resolve(corpo), text: () => Promise.resolve(JSON.stringify(corpo)),
})

const campanha = (id: string, extra: Record<string, unknown> = {}) => ({
  id, modo_exibicao: 'modal_automatica', modo_identificacao: 'url_contem', gatilho: 'ao_abrir_tela', url_contem: '/app/home',
  tela: '', atraso_ms: 0, titulo: `Campanha ${id}`, descricao: 'D', permitir_fechar_modal: true, ...extra,
})
const confirmacao = (id: string) => campanha(id, { exige_confirmacao_leitura: true })

interface Envio { url: string; corpo: any; responder: (status: number, corpo: unknown) => void }

function criarWidget(opcoes: { campanhas?: Record<string, unknown>; jornadas?: unknown[]; preview?: unknown; jornadasStatus?: number } = {}) {
  const envios: Envio[] = []
  const chamadas: string[] = []
  const elementos: any[] = []
  const timers = new Map<number, () => void>()
  const teclado = new Set<unknown>()
  let sequencia = 0
  const rolagens: unknown[] = []
  const eventosTour: Record<string, unknown>[] = []
  class Element {
    disabled = false
    constructor(private seletor: string, private atributos: Record<string, string> = {}) {}
    closest(seletor: string) { return seletor === this.seletor ? this : null }
    getAttribute(nome: string) { return this.atributos[nome] ?? null }
  }
  const criarElemento = () => {
    const listeners: Record<string, (e: unknown) => void> = {}
    const el = {
      id: '', className: '', innerHTML: '', textContent: '', style: {}, listeners,
      addEventListener(tipo: string, fn: (e: unknown) => void) { listeners[tipo] = fn },
      removeEventListener() {}, setAttribute() {}, appendChild() {}, remove() {}, focus() {}, contains: () => false,
      querySelector: () => null, querySelectorAll: () => [],
    }
    elementos.push(el)
    return el
  }
  const local = { pathname: '/app/home', href: 'http://localhost/app/home', search: '', hash: opcoes.preview ? '#userpulse_autorizacao_jornada=t' : '' }
  const history = { state: null, pushState() {}, replaceState() {} }
  const storage = () => {
    const dados = new Map<string, string>()
    return { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v) }, removeItem: (k: string) => { dados.delete(k) } }
  }
  const sandbox: Record<string, any> = {
    console, URL, URLSearchParams, Element, history,
    fetch: (url: string, init?: { method?: string; body?: string }) => {
      const alvo = new URL(url)
      chamadas.push(alvo.pathname)
      if (/\/(confirmacao|feedback|telefone)$/.test(alvo.pathname)) {
        return new Promise(resolve => envios.push({
          url: alvo.pathname, corpo: JSON.parse(init!.body!), responder: (status, corpo) => resolve(resposta(status, corpo)),
        }))
      }
      if (alvo.pathname === '/api/widget/candidatas') {
        const lista = opcoes.campanhas?.[alvo.searchParams.get('usuario_id') ?? '']
        return Promise.resolve(resposta(200, lista ? [lista] : []))
      }
      if (alvo.pathname.endsWith('/autorizacao/jornada')) {
        const autorizada = { sistema: 'erp', expira_em: new Date(Date.now() + 60_000).toISOString(), ...(opcoes.preview as object) }
        return Promise.resolve(resposta(200, autorizada))
      }
      if (alvo.pathname.endsWith('/jornadas')) return Promise.resolve(resposta(opcoes.jornadasStatus ?? 200, opcoes.jornadas ?? []))
      if (alvo.pathname.endsWith('/tour/evento')) eventosTour.push(JSON.parse(init!.body!))
      if (alvo.pathname.endsWith('/evento')) return Promise.resolve(resposta(200, {}))
      return Promise.resolve(resposta(404, {}))
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '',
      getElementById: () => null, createElement: criarElemento, querySelectorAll: () => [], querySelector: () => null,
      addEventListener(tipo: string, fn: unknown) { if (tipo === 'keydown') teclado.add(fn) },
      removeEventListener(tipo: string, fn: unknown) { if (tipo === 'keydown') teclado.delete(fn) },
      body: { appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty() {} } },
    },
    window: {
      location: local, history, localStorage: storage(), sessionStorage: storage(),
      addEventListener() {}, removeEventListener() {},
      setTimeout: (cb: () => void) => { timers.set(++sequencia, cb); return sequencia }, clearTimeout: (id: number) => { timers.delete(id) },
      scrollTo(...posicao: unknown[]) { rolagens.push(posicao) }, requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
      CSS: { escape: (v: string) => v }, navigator: { userAgent: 'node:test' }, innerWidth: 1024, pageYOffset: 0,
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  const up = sandbox.window.UserPulse

  const drenar = async () => {
    for (let i = 0; i < 5; i++) {
      await tick()
      const pendentes = [...timers]; timers.clear()
      for (const [, cb] of pendentes) cb()
    }
  }
  const modal = () => elementos.filter(el => el.id === 'userpulse-widget-root').at(-1)
  const html = () => modal().innerHTML as string
  const tourRaiz = () => elementos.filter(el => el.className.startsWith('up-tour-overlay')).at(-1)
  const clicar = async (seletor: string, atributos?: Record<string, string>) => {
    modal().listeners.click({ target: new Element(seletor, atributos), preventDefault() {}, stopPropagation() {} })
    await drenar()
  }
  const digitarTelefone = (valor: string) =>
    modal().listeners.input({ target: { value: valor, matches: (s: string) => s === '[data-up-telefone]' } })

  return {
    up, envios, drenar, html, clicar, digitarTelefone, history, chamadas, local, rolagens,
    teclas: () => teclado.size,
    eventosTour,
    tourHtml: () => tourRaiz().innerHTML as string,
    aleatorio: (valor: number) => { vm.runInContext(`Math.random = () => ${valor}`, sandbox) },
    async clicarTour(seletor: string) {
      tourRaiz().listeners.click({ target: new Element(seletor), preventDefault() {}, stopPropagation() {} })
      await drenar()
    },
    overflow: () => sandbox.document.body.style.overflow as string | undefined,
    estilo: () => modal().style as { display?: string },
    foco: () => up._internal.presentationGetTestSnapshot().ativo as string | null,
    eventos: () => chamadas.filter(c => c.endsWith('/evento') && !c.includes('jornada')).length,
    // Central confirmada + clique manual em "Ajuda".
    async ajuda(extra: Record<string, unknown> = {}) {
      up._internal.centralIniciarDecisao(Promise.resolve({ central_ajuda: true, ...extra }))
      await tick()
      up.abrirCentral()
    },
    async fecharAjuda() {
      up._internal.fecharJornadaPainel()
      await drenar()
    },
    async init(usuario: string, publicKey = 'pk', tela = 'home') {
      up.init({ public_key: publicKey, sistema: 'erp', tela, usuario_id: usuario })
      await drenar()
    },
    async confirmar() {
      modal().listeners.change({ target: { checked: true, matches: (s: string) => s === '[data-up-confirm-check]' } })
      await clicar('[data-up-confirm]')
    },
    async votar() {
      await clicar('[data-up-score]', { 'data-up-score': '8' })
      await clicar('[data-up-submit]')
    },
    async responder(indice: number, status: number, corpo: unknown) {
      envios[indice].responder(status, corpo)
      await drenar()
    },
    // Abre a Central e clica na etapa `indice` do pacote p1 — mesmo caminho do clique real no painel.
    async abrirEtapa(indice: number) {
      up.abrirJornadas()
      await drenar()
      const painel = elementos.filter(el => el.id !== 'userpulse-widget-root' && el.listeners.click && el.listeners.input).at(-1)
      assert.ok(painel, 'painel da Central precisa abrir')
      painel.listeners.click({ target: new Element('[data-up-jorn-etapa]', {
        'data-up-jorn-jornada': 'j1', 'data-up-jorn-bloco': 'p1', 'data-up-jorn-etapa': String(indice),
      }) })
      await drenar()
    },
  }
}

function assertIntacta(html: string) {
  assert.match(html, /data-up-confirm-check/)
  assert.doesNotMatch(html, /up-thanks|up-error|data-up-telefone/)
}

function jornada() {
  const etapa = (id: string, campanhaId: string) => ({ id, tipo: 'campanha', titulo: id, status: 'pendente', campanha: confirmacao(campanhaId) })
  return {
    id: 'j1', titulo: 'J', progresso: { blocos_concluidos: 0, blocos_total: 1, concluida: false },
    blocos: [{ id: 'p1', titulo: 'P', progresso: { etapas_concluidas: 0, etapas_total: 2, concluido: false }, etapas: [etapa('e-a', 'ja'), etapa('e-b', 'jb')] }],
  }
}

describe('widget: resposta atrasada não atinge outra exibição', () => {
  test('confirmação: sucesso e erro de A não aparecem em B nem a travam', async () => {
    for (const [status, corpo] of [[201, { id: 'x' }], [409, { erro: 'Erro de A.' }]] as const) {
      const w = criarWidget({ campanhas: { a: confirmacao('ca'), b: confirmacao('cb') } })
      await w.init('a')
      await w.confirmar()
      await w.init('b')
      await w.responder(0, status, corpo)
      assertIntacta(w.html())
      assert.doesNotMatch(w.html(), /Erro de A/)

      await w.confirmar()
      assert.equal(w.envios[1].corpo.campanha_id, 'cb')
      await w.responder(1, 201, { id: 'y' })
      assert.match(w.html(), /confirmação de leitura foi registrada/)
    }
  })

  test('NPS: resposta de outro tenant/usuário não entrega sucesso, telefone nem token', async () => {
    const w = criarWidget({ campanhas: { a: campanha('nps-a'), b: campanha('nps-b') } })
    await w.init('a', 'pk-1')
    await w.votar()
    await w.init('b', 'pk-2')
    await w.responder(0, 201, { id: 'fb-a', telefone_token: 'token-a' })
    assert.doesNotMatch(w.html(), /up-thanks|data-up-telefone/)
    assert.match(w.html(), /data-up-submit/)
    await w.clicar('[data-up-telefone-submit]')
    assert.equal(w.envios.length, 1)
  })

  test('telefone: PATCH de A não marca nem fecha B', async () => {
    const w = criarWidget({ campanhas: { a: campanha('nps-a'), b: confirmacao('cb') } })
    await w.init('a')
    await w.votar()
    await w.responder(0, 201, { id: 'fb-a', telefone_token: 'token-a' })
    w.digitarTelefone('84900000000')
    await w.clicar('[data-up-telefone-submit]')
    await w.init('b')
    await w.responder(1, 200, {})
    assertIntacta(w.html())
  })

  test('telefone digitado e não enviado não passa para a exibição seguinte', async () => {
    const w = criarWidget({ campanhas: { a: campanha('nps-a'), b: campanha('nps-b') } })
    await w.init('a')
    await w.votar()
    await w.responder(0, 201, { id: 'fb-a', telefone_token: 'token-a' })
    w.digitarTelefone('84900000000')
    await w.clicar('[data-up-close]')
    await w.init('b')
    await w.votar()
    await w.responder(1, 201, { id: 'fb-b', telefone_token: 'token-b' })
    assert.match(w.html(), /data-up-telefone="true"[^>]*value=""/)
  })

  test('mesma campanha reaberta ignora o envio da exibição anterior', async () => {
    const w = criarWidget({ campanhas: { a: confirmacao('ca') } })
    await w.init('a')
    await w.confirmar()
    await w.clicar('[data-up-close]')
    await w.init('a', 'pk', 'outra')
    await w.responder(0, 201, { id: 'x' })
    assertIntacta(w.html())
  })

  test('init redundante, pushState na mesma URL e updateContext preservam a resposta legítima', async () => {
    const w = criarWidget({ campanhas: { a: campanha('nps-a') } })
    await w.init('a')
    await w.votar()
    await w.init('a')
    ;(w.history.pushState as any)(null, '', '/app/home')
    w.up.updateContext({ cliente_id: '2' })
    await w.drenar()
    await w.responder(0, 201, { id: 'fb', telefone_token: 't' })
    assert.match(w.html(), /up-thanks/)

    w.digitarTelefone('84900000000')
    await w.clicar('[data-up-telefone-submit]')
    w.up.updateContext({ cliente_id: '3' })
    await w.responder(1, 200, {})
    assert.equal(w.envios[1].corpo.telefone_token, 't')
    assert.equal(w.html(), '', 'telefone salvo fecha a própria campanha')
  })

  test('Jornada: contexto da etapa anterior não vai no envio de outra campanha', async () => {
    const w = criarWidget({ campanhas: { b: confirmacao('cb') }, jornadas: [jornada()] })
    await w.init('a')
    await w.abrirEtapa(0)
    await w.init('b')
    await w.confirmar()
    assert.equal(w.envios[0].corpo.campanha_id, 'cb')
    assert.equal(w.envios[0].corpo.contexto?.__up_jornada, undefined)
  })

  test('Jornada: conclusão atrasada vai para a etapa de origem, nunca para a etapa na tela', async () => {
    const dados = jornada()
    const w = criarWidget({ jornadas: [dados] })
    await w.init('a')
    await w.abrirEtapa(0)
    await w.confirmar()
    await w.clicar('[data-up-close]')
    await w.abrirEtapa(1)
    await w.responder(0, 201, { id: 'x', etapa_concluida: true })
    const [a, b] = dados.blocos[0].etapas
    assert.equal(a.status, 'concluida')
    assert.equal(b.status, 'pendente')
    assert.equal(dados.blocos[0].progresso.etapas_concluidas, 1)
    assertIntacta(w.html())
  })

  test('Jornada: resposta de outra conta não altera o progresso', async () => {
    const dados = jornada()
    const w = criarWidget({ jornadas: [dados] })
    await w.init('a')
    await w.abrirEtapa(0)
    await w.confirmar()
    await w.init('b')
    w.up.abrirJornadas()
    await w.drenar()
    await w.responder(0, 201, { id: 'x', etapa_concluida: true })
    assert.equal(dados.blocos[0].etapas[0].status, 'pendente')
  })

  test('preview de Jornada continua concluindo sem enviar nada', async () => {
    const dados = jornada()
    const w = criarWidget({ preview: { modo_teste: true, jornada: dados } })
    await w.init('a')
    await w.abrirEtapa(0)
    await w.confirmar()
    assert.equal(w.envios.length, 0)
    assert.match(w.html(), /up-thanks/)
    assert.equal(dados.blocos[0].etapas[0].status, 'concluida')
  })
})

describe('widget: comprovação de identidade (REG-06A)', () => {
  const votarCom = async (comprovar_identidade?: () => unknown, extra: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => {
    const w = criarWidget({ campanhas: { a: campanha('nps-a', { tipo_avaliacao_feedback: 'nps', ...extra }) } })
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'a', comprovar_identidade, ...config })
    await w.drenar()
    await w.votar()
    assert.equal(w.envios.length, 1)
    return w.envios[0].corpo
  }

  test('não é pedida fora de NPS elegível a e-mail', async () => {
    let chamadas = 0
    const provedor = () => { chamadas++; return 'tok-host' }
    await votarCom(provedor, { tipo_avaliacao_feedback: 'csat' })
    await votarCom(provedor, { always_show_user: true })
    await votarCom(provedor, {}, { usuario_tipo: 'SUPER_USUARIO' })
    assert.equal(chamadas, 0)
  })

  test('não é pedida para NPS respondido dentro de Jornada', async () => {
    let chamadas = 0
    const dados = jornada()
    dados.blocos[0].etapas[0].campanha = campanha('nps-j', { tipo_avaliacao_feedback: 'nps' })
    const w = criarWidget({ jornadas: [dados] })
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'a', comprovar_identidade: () => { chamadas++; return 'tok-host' } })
    await w.drenar()
    await w.abrirEtapa(0)
    await w.votar()
    assert.equal(w.envios[0].corpo.contexto.__up_jornada.etapa_id, 'e-a')
    assert.equal('comprovacao' in w.envios[0].corpo, false)
    assert.equal(chamadas, 0)
  })

  test('só é pedida no envio; falha, demora ou valor inválido nunca impedem o feedback', async () => {
    let chamadas = 0
    assert.equal((await votarCom(() => { chamadas++; return Promise.resolve('tok-host') })).comprovacao, 'tok-host')
    assert.equal(chamadas, 1)
    const falhas = [undefined, () => Promise.reject(new Error('x')), () => { throw new Error('x') }, () => new Promise(() => {}), () => ({ token: 'x' })]
    for (const provedor of falhas) {
      const corpo = await votarCom(provedor)
      assert.equal(corpo.nota, 8)
      assert.equal('comprovacao' in corpo, false)
    }
  })
})

describe('widget: Ajuda manual com campanha aberta', () => {
  const CENTRAL = 'jornada_panel:central'

  test('abre na hora (todas as abas e filtradas); fechar devolve a mesma exibição, sem evento novo e com o parcial', async () => {
    for (const extra of [{}, { central_abas_com_conteudo: true }]) {
      const w = criarWidget({ campanhas: { a: campanha('nps-a') } })
      await w.init('a')
      await w.clicar('[data-up-score]', { 'data-up-score': '8' })
      const antes = { html: w.html(), eventos: w.eventos(), candidatas: w.chamadas.filter(c => c.endsWith('/candidatas')).length }
      await w.ajuda(extra)
      assert.equal(w.foco(), CENTRAL, 'sem esperar a campanha')
      assert.equal(w.estilo().display, 'none', 'sem modal sobre o painel')
      await w.drenar()
      await w.fecharAjuda()
      assert.match(w.foco()!, /^campanha:nps-a/)
      assert.equal(w.estilo().display, '')
      assert.equal(w.html(), antes.html)
      assert.equal(w.eventos(), antes.eventos)
      assert.equal(w.chamadas.filter(c => c.endsWith('/candidatas')).length, antes.candidatas)
      await w.clicar('[data-up-submit]')
      assert.equal(w.envios[0].corpo.nota, 8)
    }
  })

  test('erro na Central: fechar ainda devolve a campanha', async () => {
    const w = criarWidget({ campanhas: { a: confirmacao('ca') }, jornadasStatus: 500 })
    await w.init('a')
    await w.ajuda()
    await w.drenar()
    await w.fecharAjuda()
    assert.equal(w.estilo().display, '')
    assertIntacta(w.html())
  })

  test('contexto, URL ou usuário mudou: a campanha escondida não volta', async () => {
    const mudancas: Array<(w: ReturnType<typeof criarWidget>) => unknown> = [
      w => w.up.updateContext({ cliente_id: '2' }),
      w => { w.local.href = 'http://localhost/app/outra'; w.local.pathname = '/app/outra' }, // sem evento de histórico
      w => w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'b' }),
    ]
    for (const mudar of mudancas) {
      const campanhas: Record<string, unknown> = { a: confirmacao('ca') }
      const w = criarWidget({ campanhas })
      await w.init('a')
      await w.ajuda()
      await w.drenar()
      delete campanhas.a // o servidor não a devolve mais no contexto novo
      mudar(w)
      await w.drenar()
      await w.fecharAjuda()
      assert.equal(w.foco(), null)
      assert.doesNotMatch(w.html(), /data-up-confirm-check/)
    }
  })

  test('resposta que chega com a Central aberta fecha só a campanha', async () => {
    // Só o envio do telefone tem auto-close; feedback e confirmação deixam o agradecimento na tela.
    const w = criarWidget({ campanhas: { a: campanha('nps-a') } })
    await w.init('a')
    await w.votar()
    await w.responder(0, 201, { id: 'fa', telefone_token: 't' })
    w.digitarTelefone('84999999999')
    await w.clicar('[data-up-telefone-submit]')
    await w.ajuda()
    const antes = { overflow: w.overflow(), rolagens: w.rolagens.length }
    await w.responder(1, 200, {}) // drena também o auto-close
    assert.equal(w.foco(), CENTRAL)
    assert.equal(w.html(), '')
    assert.equal(w.overflow(), antes.overflow)
    assert.equal(w.rolagens.length, antes.rolagens, 'sem rolar a página atrás da Central')
    await w.fecharAjuda()
    assert.equal(w.foco(), null)
  })

  test('campanha ainda pendente espera a Central fechar', async () => {
    const w = criarWidget({ campanhas: { a: confirmacao('ca') } })
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'a' })
    for (let i = 0; i < 5; i++) await tick() // candidata recebida; auto-open ainda no timer
    await w.ajuda()
    assert.equal(w.foco(), CENTRAL)
    await w.drenar()
    assert.equal(w.foco(), CENTRAL)
    assert.equal(w.eventos(), 0)
    await w.fecharAjuda()
    assert.match(w.foco()!, /^campanha:ca/)
    assert.equal(w.eventos(), 1)
  })
})

describe('widget: Ajuda manual com convite automático de tour', () => {
  const CENTRAL = 'jornada_panel:central'
  const tour = { id: 't1', titulo: 'Agendamento', passos: [{ titulo: 'P1', seletor: 'x', seletor_tipo: 'data_cy' }] }
  // Mesma chamada de aguardarAparenciaEIniciarTour.
  const convidar = (w: ReturnType<typeof criarWidget>, gatilho = 'entrada_tela') =>
    w.up._internal.iniciarTour(tour, false, false, false, null, undefined, undefined, gatilho, null, false, 'autonomo')
  const emTour = (w: ReturnType<typeof criarWidget>) => w.up._internal.tourGetTestSnapshot().ativo as boolean

  test('intro não iniciada: Ajuda abre na hora e o mesmo convite volta ao fechar, sem evento', async () => {
    for (const extra of [{}, { central_abas_com_conteudo: true }]) {
      const w = criarWidget()
      await w.init('a')
      w.aleatorio(0.5) // execucao_id original termina em "_i"
      convidar(w)
      w.aleatorio(0.25) // um id regenerado na restauração terminaria em "_9"
      for (let vez = 0; vez < 2; vez++) {
        await w.ajuda(extra)
        w.up.abrirCentral()
        await w.drenar()
        assert.equal(w.foco(), CENTRAL)
        assert.equal(emTour(w), false)
        assert.equal(w.teclas(), 0, 'Escape com a Ajuda aberta não alcança o tour')
        w.up._internal.fecharJornadaPainel()
        assert.equal(emTour(w), true, 'volta na hora, sem reload')
        assert.match(w.tourHtml(), /data-up-tour-intro-comecar/)
        assert.equal(w.teclas(), 1)
        assert.match(w.foco()!, /^tour:t1:autonomo/)
        await w.drenar()
      }
      assert.equal(w.eventos(), 0)
      await w.clicarTour('[data-up-tour-intro-comecar]')
      assert.equal(w.eventos(), 1, 'só o início, uma vez')
      assert.deepEqual(w.eventosTour.map(e => [e.tipo_evento, e.tour_id, e.origem, e.gatilho]), [['inicio', 't1', 'autonomo', 'entrada_tela']])
      assert.match(w.eventosTour[0].execucao_id as string, /^up_[a-z0-9]+_i$/)
    }
  })

  test('mudança de contexto, URL, conta ou tenant com a Ajuda aberta descarta o convite', async () => {
    const mudancas: ((w: ReturnType<typeof criarWidget>) => unknown)[] = [
      w => w.up.updateContext({ cliente_id: '2' }),
      w => { w.local.href = 'http://localhost/app/outra'; (w.history.pushState as any)(null, '', '/app/outra') },
      w => w.init('b'),
      w => w.init('a', 'outra-chave'),
    ]
    for (const mudar of mudancas) {
      const w = criarWidget()
      await w.init('a')
      convidar(w)
      await w.ajuda()
      await mudar(w)
      await w.drenar()
      await w.fecharAjuda()
      assert.equal(emTour(w), false, String(mudar))
    }
  })

  test('outro tour ou etapa de Jornada escolhidos na Ajuda não trazem o convite antigo de volta', async () => {
    const w = criarWidget()
    await w.init('a')
    convidar(w)
    await w.ajuda()
    // Mesma ordem da etapa de tour: fecha a Central sem drenar e só então pede o tour.
    w.up._internal.fecharJornadaPainel(true)
    w.up._internal.iniciarTour({ ...tour, id: 't2' }, false, false, false, null, undefined, undefined, 'botao_ajuda', null, false, 'usuario', true)
    await w.clicarTour('[data-up-tour-intro-dispensar]')
    assert.equal(emTour(w), false)

    const j = criarWidget({ jornadas: [jornada()] })
    await j.init('a')
    convidar(j)
    await j.abrirEtapa(0)
    await j.clicar('[data-up-close]')
    assert.equal(emTour(j), false)
  })

  test('tentativa recusada (inválida ou duplicada) não descarta o convite', async () => {
    const w = criarWidget()
    await w.init('a')
    convidar(w)
    await w.ajuda()
    const recusado = { key: 'recusado', tipo: 'tour', origem: 'usuario', validar: () => false }
    w.up._internal.presentationEnfileirar(recusado)
    w.up._internal.presentationEnfileirar({ key: CENTRAL, tipo: 'jornada_panel', origem: 'jornada' })
    // Como na etapa de tour: fecha a Central sem drenar; a recusa na validação drena e o convite volta.
    w.up._internal.fecharJornadaPainel(true)
    w.up._internal.presentationAssumirFoco(recusado)
    await w.drenar()
    assert.equal(emTour(w), true)
    assert.match(w.tourHtml(), /data-up-tour-intro-comecar/)
  })

  test('fila concorrente espera a Central e o convite restaurado; convite reavaliado não duplica', async () => {
    const w = criarWidget()
    await w.init('a')
    convidar(w)
    const abertos: unknown[] = []
    w.up._internal.presentationEnfileirar({ key: 'outro', tipo: 'campanha', prioridadeClasse: 0, abrir() { abertos.push(w.foco()) } })
    await w.ajuda()
    convidar(w)
    assert.equal(w.foco(), CENTRAL)
    await w.fecharAjuda()
    assert.equal(emTour(w), true)
    assert.deepEqual(abertos, [])
    await w.clicarTour('[data-up-tour-intro-dispensar]')
    assert.deepEqual(abertos, ['outro'])
    assert.equal(emTour(w), false)
  })

  test('tour iniciado, ou convite pedido pelo botão Ajuda, continua protegido', async () => {
    for (const caso of ['iniciado', 'botao_ajuda']) {
      const w = criarWidget()
      await w.init('a')
      convidar(w, caso === 'iniciado' ? 'entrada_tela' : caso)
      if (caso === 'iniciado') w.up._internal.tourSetTestState({ tela: null })
      await w.ajuda()
      assert.equal(emTour(w), true, caso)
      assert.notEqual(w.foco(), CENTRAL, caso)
    }
  })
})
