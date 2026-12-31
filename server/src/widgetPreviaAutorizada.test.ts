import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// SEC-PREVIEW-01B — prévia/gravador só após autorização do servidor. widget.js real via vm; o POST de autorização fica
// preso até o teste responder. Tudo sintético: não prova DOM real, layout, CORS nem assinatura (isso é do backend).
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const PREVIA = '#/rota?aba=1&userpulse_autorizacao_tour=tk.sintetico'
const GRAVADOR_KEY = 'userpulse:recorder:v2'

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const futuro = () => new Date(Date.now() + 3_600_000).toISOString()
const passo = { ordem: 0, titulo: 'Passo 1', seletor_tipo: 'css', seletor: '#alvo', acao_ao_avancar: 'clicar_elemento', modo_avanco_interacao: 'ao_clicar' }
const rascunho = { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos: [passo, { ...passo, ordem: 1, titulo: 'Passo 2' }] }
const respostaPrevia = (extra: Record<string, unknown> = {}) => ({ modo: 'previa', sistema: 'erp', expira_em: futuro(), rascunho, ...extra })
const respostaGravador = () => ({ ...respostaPrevia({ modo: 'gravador' }), sessao: { token: 'sessao.sintetica', expira_em: futuro() } })

interface Pedido { url: string; metodo: string; cache?: string; corpo: any; responder: (status: number, corpo: unknown) => void }

function criarWidget(opcoes: { hash?: string; search?: string; sessao?: Map<string, string> } = {}) {
  const pedidos: Pedido[] = []
  const elementos: any[] = []
  const timers = new Map<number, () => void>()
  const prazos = new Map<number, number>()
  const copiados: string[] = []
  const sessao = opcoes.sessao ?? new Map<string, string>()
  const local = new Map<string, string>()
  const urls: string[] = []
  const efeitos = { cliques: 0, abertas: 0, voltas: 0, ouvintesNoHost: 0 }
  let sequencia = 0
  // Ouvintes ATIVOS no alvo e no document do host: remover desfaz o registro.
  const ouvintes: { no: string; tipo: string; fn: (event: unknown) => void; captura: boolean }[] = []
  const ouvir = (no: string) => ({
    addEventListener: (tipo: string, fn: (event: unknown) => void, captura?: boolean) => {
      ouvintes.push({ no, tipo, fn, captura: Boolean(captura) })
      if (no === 'alvo') efeitos.ouvintesNoHost++
    },
    removeEventListener: (tipo: string, fn: unknown, captura?: boolean) => {
      const i = ouvintes.findIndex(o => o.no === no && o.tipo === tipo && o.fn === fn && o.captura === Boolean(captura))
      if (i < 0) return
      ouvintes.splice(i, 1)
      if (no === 'alvo') efeitos.ouvintesNoHost--
    },
  })
  const alvo = {
    tagName: 'BUTTON', nodeType: 1, isContentEditable: false, closest: () => null, getAttribute: () => null,
    getBoundingClientRect: () => ({ top: 10, left: 10, width: 50, height: 20, bottom: 30, right: 60 }),
    ...ouvir('alvo'), scrollIntoView() {},
    click: () => { efeitos.cliques++ }, parentElement: null,
  }
  const criarElemento = () => {
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', style: { setProperty() {}, removeProperty() {} },
      offsetHeight: 200, offsetWidth: 300, listeners: {} as Record<string, unknown>,
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 300, height: 200, bottom: 200, right: 300 }),
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(tipo: string, fn: unknown) { el.listeners[tipo] = fn },
      removeEventListener() {}, setAttribute() {}, getAttribute: () => null, appendChild() {}, focus() {}, contains: () => false,
      remove() { el.removido = true }, querySelector: () => null, querySelectorAll: () => [],
    }
    elementos.push(el)
    return el
  }
  const hash = opcoes.hash ?? ''
  const search = opcoes.search ?? ''
  const location = { origin: 'http://host', pathname: '/app', search, hash, href: 'http://host/app' + search + hash }
  const history = { state: null, pushState() {}, replaceState(_s: unknown, _t: string, url: string) { urls.push(url); location.search = ''; location.hash = ''; }, back: () => { efeitos.voltas++ } }
  const storage = (dados: Map<string, string>) => ({
    getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, String(v)) },
    removeItem: (k: string) => { dados.delete(k) },
  })
  const noDom = (id: string) => elementos.filter(e => e.id === id && !e.removido).at(-1) ?? null
  // bindTourEvents só aceita alvo `instanceof Element` do próprio sandbox.
  class ElementStub {
    constructor(private seletor = '') {}
    closest(s: string) { return s === this.seletor ? this : null }
    getAttribute() { return null }
  }
  const sandbox: Record<string, any> = {
    console, URL, URLSearchParams, history, Element: ElementStub,
    navigator: { userAgent: 'node:test', clipboard: { writeText: (t: string) => { copiados.push(t); return Promise.resolve() } } },
    MutationObserver: class { observe() {} disconnect() {} },
    fetch: (url: string, init?: { method?: string; body?: string; cache?: string }) => new Promise(resolve => {
      const pedido: Pedido = {
        url, metodo: init?.method ?? 'GET', cache: init?.cache, corpo: init?.body ? JSON.parse(init.body) : null,
        responder: (status, corpo) => resolve({ ok: status < 300, status, json: () => Promise.resolve(corpo), text: () => Promise.resolve('') }),
      }
      pedidos.push(pedido)
      // Só a autorização fica presa; as demais chamadas respondem vazio.
      if (!url.includes('/autorizacao/')) pedido.responder(200, [])
    }),
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete',
      getElementById: noDom, createElement: criarElemento, querySelectorAll: (s: string) => (s === '#alvo' ? [alvo] : []), querySelector: () => null,
      ...ouvir('document'),
      body: { appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty() {} }, clientWidth: 1024, clientHeight: 768 },
    },
  }
  sandbox.window = {
    location, history, sessionStorage: storage(sessao), localStorage: storage(local), navigator: { userAgent: 'node:test' },
    addEventListener() {}, removeEventListener() {}, open: () => { efeitos.abertas++ }, confirm: () => true,
    setTimeout: (cb: () => void, ms = 0) => { timers.set(++sequencia, cb); prazos.set(sequencia, ms); return sequencia },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: () => 0, clearInterval() {}, requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    scrollTo() {}, innerWidth: 1024, innerHeight: 768, pageYOffset: 0, CSS: { escape: (v: string) => v },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  const up = sandbox.window.UserPulse

  const drenar = async () => { for (let i = 0; i < 6; i++) await tick() }
  const init = async (extra: Record<string, unknown> = {}) => {
    up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1', ...extra })
    await drenar()
  }
  return {
    up, pedidos, sessao, local, urls, efeitos, drenar, init, copiados, ouvintes, alvo,
    // Dispara o temporizador mais longo pendente: a expiração da sessão do gravador.
    expirar: async () => {
      const [id] = [...timers.keys()].sort((a, b) => prazos.get(b)! - prazos.get(a)!)
      const cb = timers.get(id)!
      timers.delete(id)
      cb()
      await drenar()
    },
    painel: () => noDom('userpulse-recorder-painel'),
    clicarNoPainel: async (seletor: string) => {
      const clicado: any = new ElementStub(seletor)
      noDom('userpulse-recorder-painel').listeners.click({ target: clicado })
      await drenar()
      return clicado as { disabled?: boolean; textContent?: string }
    },
    autorizacoes: () => pedidos.filter(p => p.url.includes('/autorizacao/')),
    conteudoReal: () => pedidos.filter(p => !p.url.includes('/autorizacao/')),
    tour: () => up._internal.tourGetTestSnapshot() as { ativo: boolean; preview: boolean; indice: number },
    passosDoTour: () => up._internal.tourGetTestStepSnapshot() as { tourTitulo: string; totalPassos: number; seletorTipos: string[] },
    gravador: () => up._internal.recorderGetTestSnapshot() as { ativo: boolean; totalPassos: number; contexto: string | null },
    clicarNaEtapa: async (indice: number) => {
      const atributos: Record<string, string> = { 'data-up-jorn-jornada': 'j1', 'data-up-jorn-bloco': 'b1', 'data-up-jorn-etapa': String(indice) }
      const botao = { getAttribute: (nome: string) => atributos[nome] ?? null }
      noDom('userpulse-jornada-painel').listeners.click({
        target: { closest: (s: string) => (s === '[data-up-jorn-etapa]' ? botao : null) },
        preventDefault() {}, stopPropagation() {},
      })
      await drenar()
    },
    aviso: () => noDom('userpulse-jornada-aviso')?.textContent ?? '',
    html: () => noDom('userpulse-tour-root')?.innerHTML ?? '',
    clicarNoTour: async (seletor: string) => {
      noDom('userpulse-tour-root').listeners.click({
        target: new ElementStub(seletor),
        preventDefault() {}, stopPropagation() {},
      })
      await drenar()
    },
  }
}

describe('lançamento', () => {
  test('POST sem cache; nada de conteúdo antes nem durante; URL perde só o parâmetro próprio', async () => {
    const w = criarWidget({ hash: PREVIA })
    await w.init()
    w.up.track('evento')
    w.up.updateContext({ cliente_id: '2' })
    w.up.iniciarTour('tour-real')
    w.up.abrirJornadas()
    await w.drenar()

    const [pedido] = w.autorizacoes()
    assert.equal(w.autorizacoes().length, 1)
    assert.match(pedido.url, /\/api\/widget\/autorizacao\/tour\?cap=nav1&alvo=1&nav=2&ret=1$/)
    assert.equal(pedido.metodo, 'POST')
    assert.equal(pedido.cache, 'no-store')
    assert.deepEqual(pedido.corpo, { public_key: 'pk', token: 'tk.sintetico' })
    assert.equal(w.conteudoReal().length, 0)
    assert.deepEqual(w.urls, ['http://host/app#/rota?aba=1'])
    assert.equal(w.tour().ativo, false)
    assert.equal([...w.sessao.values()].some(v => v.includes('tk.sintetico')), false, 'token de lançamento nunca é salvo')
  })

  test('parâmetros antigos ou na query falham fechados, sem pedido e sem conteúdo', async () => {
    for (const opcoes of [
      { search: '?x=1&userpulse_preview=1&up_preview_titulo=a' },
      { search: '?userpulse_recorder=1&up_rec_context=c' },
      { hash: '#userpulse_jornada_preview=antigo' },
      { search: '?userpulse_autorizacao_tour=na-query' },
    ]) {
      const w = criarWidget(opcoes)
      await w.init()
      assert.equal(w.pedidos.length, 0, JSON.stringify(opcoes))
      assert.equal(w.tour().ativo, false)
      assert.equal(w.gravador().ativo, false)
      assert.match(w.aviso(), /antigo/)
    }
  })

  test('recusa, sistema divergente e validade vencida não iniciam nada', async () => {
    for (const [status, corpo] of [
      [404, { codigo: 'AUTORIZACAO_INVALIDA' }],
      [200, respostaPrevia({ sistema: 'outro' })],
      [200, respostaPrevia({ expira_em: new Date(Date.now() - 1000).toISOString() })],
      [500, {}],
    ] as const) {
      const w = criarWidget({ hash: PREVIA })
      await w.init()
      w.autorizacoes()[0].responder(status, corpo)
      await w.drenar()
      w.up.updateContext({ cliente_id: '2' })
      await w.drenar()
      assert.equal(w.tour().ativo, false, String(status))
      assert.equal(w.conteudoReal().length, 0, String(status))
      assert.notEqual(w.aviso(), '')
    }
  })

  test('resposta atrasada não se aplica após troca de usuário, de tenant ou logout; o novo contexto segue normal', async () => {
    for (const troca of [{ usuario_id: 'u2' }, { public_key: 'pk2' }, { usuario_id: '' }]) {
      const w = criarWidget({ hash: PREVIA })
      await w.init()
      await w.init(troca)
      w.autorizacoes()[0].responder(200, respostaPrevia())
      await w.drenar()
      assert.equal(w.tour().ativo, false, JSON.stringify(troca))
      assert.equal(w.autorizacoes().length, 1, 'token não é reenviado para outro contexto')
      assert.ok(w.conteudoReal().length > 0, 'uso normal volta')
    }
  })

  test('init repetido do mesmo contexto reemite o pedido e ignora a resposta anterior', async () => {
    const w = criarWidget({ hash: PREVIA })
    await w.init()
    await w.init()
    assert.equal(w.autorizacoes().length, 2)
    w.autorizacoes()[0].responder(404, {})
    w.autorizacoes()[1].responder(200, respostaPrevia())
    await w.drenar()
    assert.equal(w.tour().ativo, true)
  })

  test('reload durante a validação continua sem conteúdo real', async () => {
    const primeiro = criarWidget({ hash: PREVIA })
    await primeiro.init()
    const w = criarWidget({ sessao: primeiro.sessao })
    await w.init()
    assert.equal(w.pedidos.length, 0)
    assert.match(w.aviso(), /recarregamento/)
  })
})

describe('prévia de Tour', () => {
  test('simula o avanço: só observa o host; sem clique, voltar do navegador, evento ou marca', async () => {
    const w = criarWidget({ hash: PREVIA })
    await w.init()
    w.autorizacoes()[0].responder(200, respostaPrevia())
    await w.drenar()
    assert.equal(w.tour().preview, true)
    await w.clicarNoTour('[data-up-tour-intro-comecar]')
    // Teste no sistema real: passo de interação não se simula.
    assert.match(w.html(), /A ação é real no sistema/)
    assert.doesNotMatch(w.html(), /data-up-tour-next/)
    await w.clicarNoTour('[data-up-tour-next]')
    assert.equal(w.tour().indice, 0)

    // Só o passo atual fica observado, e o observador não bloqueia nem refaz o gesto da pessoa.
    assert.equal(w.efeitos.ouvintesNoHost, 1)
    let bloqueios = 0
    const bloquear = () => { bloqueios++ }
    for (const o of [...w.ouvintes]) {
      o.fn({ type: o.tipo, target: w.alvo, isTrusted: true, preventDefault: bloquear, stopPropagation: bloquear, stopImmediatePropagation: bloquear })
    }
    await w.drenar()
    assert.equal(bloqueios, 0)

    await w.clicarNoTour('[data-up-tour-skip]')
    assert.equal(w.tour().ativo, false)
    assert.deepEqual(w.ouvintes, [], 'encerrar remove os ouvintes do alvo e do document')
    assert.deepEqual(w.efeitos, { cliques: 0, abertas: 0, voltas: 0, ouvintesNoHost: 0 })
    assert.deepEqual(w.urls, ['http://host/app#/rota?aba=1'], 'só a limpeza do token; nenhuma navegação')
    assert.equal(w.conteudoReal().length, 0, 'sem analytics nem gravação no servidor')
    assert.equal(w.gravador().totalPassos, 0)
    assert.equal(w.local.size, 0)
    assert.deepEqual([...w.sessao.keys()].filter(k => k !== 'userpulse:previa_marca:v1'), [])
  })

  test('passos do rascunho são sanitizados, sem ativar o gravador', async () => {
    const passos = [
      { titulo: 'Área', seletor_tipo: 'area', seletor: '.grupo' },
      { titulo: 'Tipo desconhecido', seletor_tipo: 'tipo_que_nao_existe', seletor: '#x' },
      { seletor_tipo: 'css', seletor: '#sem-titulo' },
    ]
    const w = criarWidget({ hash: PREVIA })
    await w.init()
    w.autorizacoes()[0].responder(200, respostaPrevia({ rascunho: { ...rascunho, passos } }))
    await w.drenar()
    assert.deepEqual(JSON.parse(JSON.stringify(w.passosDoTour())), { tourTitulo: 'Rascunho', totalPassos: 2, seletorTipos: ['area', 'data_cy'] })
    assert.equal(w.gravador().ativo, false)
    assert.equal(w.gravador().totalPassos, 0)
  })

  test('rascunho sem passo válido não inicia nada', async () => {
    for (const passos of [[], [{ seletor_tipo: 'css' }], undefined]) {
      const w = criarWidget({ hash: PREVIA })
      await w.init()
      w.autorizacoes()[0].responder(200, respostaPrevia({ rascunho: { ...rascunho, passos } }))
      await w.drenar()
      assert.equal(w.tour().ativo, false)
      assert.equal(w.conteudoReal().length, 0)
    }
  })
})

describe('gravador', () => {
  async function gravando() {
    const w = criarWidget({ hash: PREVIA })
    await w.init()
    w.autorizacoes()[0].responder(200, respostaGravador())
    await w.drenar()
    return w
  }

  test('grava só captura e credencial de retomada, delimitadas; sem conteúdo real', async () => {
    const w = await gravando()
    assert.equal(w.gravador().ativo, true)
    assert.equal(w.gravador().totalPassos, 2)
    const salvo = JSON.parse(w.sessao.get(GRAVADOR_KEY)!)
    assert.deepEqual(
      [salvo.public_key, salvo.sistema, salvo.usuario, salvo.origem, salvo.sessao],
      ['pk', 'erp', 'u1', 'http://host', 'sessao.sintetica'],
    )
    assert.equal(JSON.stringify(salvo).includes('tk.sintetico'), false)
    await w.init()
    assert.equal(w.conteudoReal().length, 0, 'novo init() não reativa campanhas durante a gravação')
  })

  test('reload só retoma depois de revalidar; recusa apaga; falha transitória preserva', async () => {
    const salvo = (await gravando()).sessao.get(GRAVADOR_KEY)!
    for (const [status, ativo, resta] of [[200, true, true], [404, false, false], [500, false, true]] as const) {
      const w = criarWidget({ sessao: new Map([[GRAVADOR_KEY, salvo]]) })
      await w.init()
      const [pedido] = w.autorizacoes()
      assert.match(pedido.url, /\/autorizacao\/tour\/retomar\?cap=nav1&alvo=1&nav=2$/)
      assert.deepEqual(pedido.corpo, { public_key: 'pk', token: 'sessao.sintetica' })
      assert.equal(w.gravador().ativo, false, 'não inicia antes da resposta')
      pedido.responder(status, { modo: 'gravador', sistema: 'erp', expira_em: futuro() })
      await w.drenar()
      assert.equal(w.gravador().ativo, ativo, String(status))
      assert.equal(w.sessao.has(GRAVADOR_KEY), resta, String(status))
      assert.equal(w.conteudoReal().length, 0)
    }
  })

  test('estado legado, expirado ou de outro escopo é descartado sem pedido', async () => {
    const atual = JSON.parse((await gravando()).sessao.get(GRAVADOR_KEY)!)
    const casos: [string, unknown][] = [
      ['userpulse:recorder:v1', { ativo: true, passos: [passo] }],
      [GRAVADOR_KEY, { ...atual, expira_em: new Date(Date.now() - 1000).toISOString() }],
      [GRAVADOR_KEY, { ...atual, public_key: 'pk2' }],
      [GRAVADOR_KEY, { ...atual, sistema: 'crm' }],
      [GRAVADOR_KEY, { ...atual, origem: 'http://outro' }],
      [GRAVADOR_KEY, { ...atual, usuario: 'u2' }],
    ]
    for (const [chave, dados] of casos) {
      const w = criarWidget({ sessao: new Map([[chave, JSON.stringify(dados)]]) })
      await w.init()
      assert.equal(w.autorizacoes().length, 0)
      assert.equal(w.gravador().ativo, false)
      assert.equal(w.sessao.has(chave), false)
      assert.ok(w.conteudoReal().length > 0, 'uso normal preservado')
    }
  })

  test('tour_existente do rascunho define o contexto do painel final', async () => {
    for (const [tourExistente, contexto] of [[true, 'editar_tour_existente'], [false, 'tour_novo_no_editor'], [undefined, null]] as const) {
      const w = criarWidget({ hash: PREVIA })
      await w.init()
      w.autorizacoes()[0].responder(200, { ...respostaGravador(), rascunho: { ...rascunho, tour_existente: tourExistente } })
      await w.drenar()
      assert.equal(w.gravador().contexto, contexto)
    }
  })

  test('chaves antigas de prévia e gravação são apagadas sem retomar nada', async () => {
    const chaves = ['userpulse:recorder:v1', 'userpulse:jornada_preview:v1', 'userpulse:tour_preview_resume:v1']
    const w = criarWidget({ sessao: new Map(chaves.map(k => [k, JSON.stringify({ ativo: true, passos: [passo] })])) })
    await w.init()
    for (const chave of chaves) assert.equal(w.sessao.has(chave), false, chave)
    assert.equal(w.autorizacoes().length, 0)
    assert.equal(w.tour().ativo, false)
    assert.equal(w.gravador().ativo, false)
  })

  test('troca de usuário encerra a gravação e limpa o armazenamento', async () => {
    const w = await gravando()
    await w.init({ usuario_id: 'u2' })
    assert.equal(w.gravador().ativo, false)
    assert.equal(w.sessao.has(GRAVADOR_KEY), false)
  })

  test('expiração por tempo: para a captura, nada persiste e o JSON só é copiado localmente', async () => {
    const w = await gravando()
    await w.expirar()
    assert.equal(w.gravador().ativo, false)
    assert.equal(w.sessao.has(GRAVADOR_KEY), false)
    assert.match(w.painel().innerHTML, /Autorização expirada/)
    assert.equal(w.painel().innerHTML.includes('data-up-rec-importar'), false)

    await w.init() // mesmo contexto (ex.: navegação SPA) mantém o painel, sem conteúdo real
    const pedidos = w.pedidos.length
    await w.clicarNoPainel('[data-up-rec-copiar]')
    assert.deepEqual(JSON.parse(w.copiados[0]).tour.passos.map((p: { titulo: string }) => p.titulo), ['Passo 1', 'Passo 2'])
    assert.equal(w.pedidos.length, pedidos)
    assert.equal(w.conteudoReal().length, 0)
    assert.equal(w.efeitos.abertas, 0)
    assert.equal(w.sessao.size + w.local.size, 0)

    await w.clicarNoPainel('[data-up-rec-fechar]')
    assert.equal(w.painel(), null)
    assert.equal(w.gravador().totalPassos, 0)
  })

  const painelFinal = async (resposta: Record<string, unknown> = {}) => {
    const salvo = JSON.parse((await gravando()).sessao.get(GRAVADOR_KEY)!)
    salvo.dados.fase = 'final'
    const w = criarWidget({ sessao: new Map([[GRAVADOR_KEY, JSON.stringify(salvo)]]) })
    await w.init()
    w.autorizacoes()[0].responder(200, { modo: 'gravador', sistema: 'erp', expira_em: futuro(), ...resposta })
    await w.drenar()
    return w
  }

  test('sem retorno_direto (servidor antigo ou flag desligada) o painel segue só com copiar e baixar', async () => {
    const html = (await painelFinal()).painel().innerHTML
    assert.equal(html.includes('data-up-rec-enviar'), false)
    assert.match(html, /data-up-rec-copiar/)
  })

  test('envio ao editor: só os passos, um por vez; não fecha nem descarta antes da resposta nem em falha', async () => {
    for (const [status, bloqueia] of [[201, true], [200, true], [404, true], [409, true], [410, true], [413, false], [429, false], [500, false]] as const) {
      const w = await painelFinal({ retorno_direto: true })
      assert.match(w.painel().innerHTML, /data-up-rec-enviar[\s\S]*data-up-rec-copiar/)

      const botao = await w.clicarNoPainel('[data-up-rec-enviar]')
      await w.clicarNoPainel('[data-up-rec-enviar]')
      await w.clicarNoPainel('[data-up-rec-fechar]')
      const envios = w.autorizacoes().filter(p => p.url.endsWith('/autorizacao/tour/entrega'))
      assert.equal(envios.length, 1)
      assert.deepEqual(Object.keys(envios[0].corpo), ['public_key', 'token', 'passos'])
      assert.equal(envios[0].corpo.token, 'sessao.sintetica')
      assert.deepEqual(envios[0].corpo.passos.map((p: { titulo: string }) => p.titulo), ['Passo 1', 'Passo 2'])
      assert.notEqual(w.painel(), null)

      envios[0].responder(status, {})
      await w.drenar()
      assert.equal(botao.disabled, bloqueia, String(status))
      assert.notEqual(w.painel(), null, String(status))
      assert.equal(w.gravador().totalPassos, 2, String(status))
      await w.clicarNoPainel('[data-up-rec-copiar]')
      assert.equal(w.copiados.length, 1, String(status))
    }
  })

  test('depois de expirar, logout, troca de usuário, tenant, sistema ou link antigo descartam os passos', async () => {
    for (const troca of [{ usuario_id: '' }, { usuario_id: 'u2' }, { public_key: 'pk2' }, { sistema: 'crm' }]) {
      const w = await gravando()
      await w.expirar()
      await w.init(troca)
      assert.equal(w.painel(), null, JSON.stringify(troca))
      assert.equal(w.gravador().totalPassos, 0, JSON.stringify(troca))
    }
  })

  test('recusa na retomada não oferece exportação', async () => {
    const salvo = (await gravando()).sessao.get(GRAVADOR_KEY)!
    const w = criarWidget({ sessao: new Map([[GRAVADOR_KEY, salvo]]) })
    await w.init()
    w.autorizacoes()[0].responder(404, {})
    await w.drenar()
    assert.equal(w.painel(), null)
    assert.equal(w.gravador().totalPassos, 0)
  })

  test('prazo salvo que vence durante a revalidação não restaura, mesmo com resposta aceita', async () => {
    const atual = JSON.parse((await gravando()).sessao.get(GRAVADOR_KEY)!)
    atual.expira_em = new Date(Date.now() + 200).toISOString()
    const w = criarWidget({ sessao: new Map([[GRAVADOR_KEY, JSON.stringify(atual)]]) })
    await w.init()
    await new Promise(resolve => setTimeout(resolve, 300))
    w.autorizacoes()[0].responder(200, { modo: 'gravador', sistema: 'erp', expira_em: futuro() })
    await w.drenar()
    assert.equal(w.gravador().ativo, false)
    assert.equal(w.gravador().totalPassos, 0)
    assert.equal(w.sessao.has(GRAVADOR_KEY), false)
    assert.equal(w.painel(), null)
  })
})

describe('prévia de Jornada', () => {
  const jornada = {
    id: 'j1', titulo: 'Jornada', progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 1 },
    blocos: [{ id: 'b1', titulo: 'Pacote', ativo: true, ordem: 0, etapas: [
      { id: 'e1', tipo: 'link', titulo: 'Link', url: 'https://exemplo.test/ajuda', indisponivel_no_destino: false },
    ] }],
  }

  test('POST próprio, sem chamada real; sem autorização não abre', async () => {
    for (const [status, abriu] of [[200, true], [404, false]] as const) {
      const w = criarWidget({ hash: '#userpulse_autorizacao_jornada=tk.jornada' })
      await w.init()
      assert.match(w.autorizacoes()[0].url, /\/autorizacao\/jornada\?cap=nav1&alvo=1&nav=2$/)
      w.autorizacoes()[0].responder(status, { modo_teste: true, sistema: 'erp', expira_em: futuro(), jornada })
      await w.drenar()
      assert.equal(Boolean(w.up.debugState().jornada_painel_aberto), abriu)
      assert.equal(w.conteudoReal().length, 0)
      assert.equal(w.efeitos.abertas, 0)
    }
  })

  test('separador de rota na query sai junto do token; sozinho (fragmento perdido) falha fechado', async () => {
    const w = criarWidget({ search: '?up_preview_route=1', hash: '#userpulse_autorizacao_jornada=tk.jornada' })
    await w.init()
    assert.deepEqual(w.autorizacoes()[0].corpo, { public_key: 'pk', token: 'tk.jornada' })
    assert.deepEqual(w.urls, ['http://host/app'])

    const semToken = criarWidget({ search: '?up_preview_route=1' })
    await semToken.init()
    assert.equal(semToken.pedidos.length, 0)
    assert.equal(semToken.conteudoReal().length, 0)
    assert.match(semToken.aviso(), /antigo/)
  })

  test('clicar em link, etapa indisponível ou tour não abre URL, não registra nem persiste', async () => {
    const etapas = [
      { id: 'e1', tipo: 'link', titulo: 'Link', url: 'https://exemplo.test/ajuda', abrir_nova_aba: true },
      { id: 'e2', tipo: 'tour', titulo: 'Fora', tour: null, indisponivel_no_destino: true },
      { id: 'e3', tipo: 'tour', titulo: 'Tour', tour: { id: 't1', titulo: 'Tour da etapa', passos: [passo] } },
    ]
    const blocos = [{ id: 'b1', titulo: 'Pacote', ativo: true, ordem: 0, progresso: { concluido: false, etapas_concluidas: 0, etapas_total: 3 }, etapas }]
    const w = criarWidget({ hash: '#userpulse_autorizacao_jornada=tk.jornada' })
    await w.init()
    w.autorizacoes()[0].responder(200, { modo_teste: true, sistema: 'erp', expira_em: futuro(), jornada: { ...jornada, blocos } })
    await w.drenar()

    await w.clicarNaEtapa(0)
    assert.match(w.aviso(), /link não é aberto/)
    await w.clicarNaEtapa(1)
    assert.match(w.aviso(), /indisponível neste destino/)
    assert.equal(w.tour().ativo, false)
    await w.clicarNaEtapa(2)
    assert.equal(w.tour().preview, true)

    assert.deepEqual(w.efeitos, { cliques: 0, abertas: 0, voltas: 0, ouvintesNoHost: 0 })
    assert.equal(w.conteudoReal().length, 0)
    assert.equal(w.local.size, 0)
    assert.deepEqual([...w.sessao.keys()].filter(k => k !== 'userpulse:previa_marca:v1'), [])
  })
})

test('sem parâmetro de prévia o fluxo normal não chama autorização nem é suprimido', async () => {
  const w = criarWidget()
  await w.init()
  assert.equal(w.autorizacoes().length, 0)
  assert.ok(w.conteudoReal().some(p => p.url.includes('/api/widget/candidatas')))
  assert.equal(w.aviso(), '')
})
