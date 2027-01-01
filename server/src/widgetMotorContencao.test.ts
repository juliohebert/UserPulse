import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// MOTOR-01A — contenção do gravador (privacidade) e do player (sem clique sintético, sem avanço por rota).
// widget.js real via vm sobre um HOST FICTÍCIO (DOM mínimo, relógio controlado, fetch simulado, sem rede).
// Não prova layout, roteador real, hit-test nem CSS: isso pede prova em navegador.
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const tick = () => new Promise<void>(resolve => setImmediate(resolve))

// ─── DOM fictício ──────────────────────────────────────────────────────────
class No {
  nodeType = 1
  tagName: string
  children: No[] = []
  parentElement: No | null = null
  textContent = ''
  isConnected = true
  cliquesSinteticos = 0
  ouvintes: Record<string, Array<(e: any) => void>> = {}
  constructor(tag: string, private attrs: Record<string, string> = {}, filhos: No[] = []) {
    this.tagName = tag.toUpperCase()
    for (const f of filhos) { f.parentElement = this; this.children.push(f) }
  }
  get id() { return this.attrs.id ?? '' }
  get className() { return this.attrs.class ?? '' }
  get isContentEditable() { return this.attrs.contenteditable === 'true' }
  getAttribute(n: string) { return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : null }
  hasAttribute(n: string) { return this.getAttribute(n) !== null }
  getBoundingClientRect() { return { top: 10, left: 10, width: 40, height: 20, bottom: 30, right: 50 } }
  scrollIntoView() {}
  click() { this.cliquesSinteticos++ }
  addEventListener(t: string, fn: (e: any) => void) { (this.ouvintes[t] ??= []).push(fn) }
  removeEventListener(t: string, fn: (e: any) => void) { this.ouvintes[t] = (this.ouvintes[t] ?? []).filter(f => f !== fn) }
  private casaSimples(seletor: string): boolean {
    const m = /^([a-zA-Z][\w-]*)?((?:#[\w-]+|\.[\w-]+|\[[^\]]*\]|:nth-of-type\(\d+\))*)$/.exec(seletor)
    if (!m || (m[1] && m[1].toUpperCase() !== this.tagName)) return false
    return (m[2].match(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:nth-of-type\(\d+\)/g) ?? []).every(p => {
      if (p[0] === '#') return this.id === p.slice(1)
      if (p[0] === '.') return this.className.split(' ').includes(p.slice(1))
      if (p[0] === ':') {
        const irmaos = this.parentElement?.children.filter(c => c.tagName === this.tagName) ?? [this]
        return irmaos.indexOf(this) + 1 === Number(/\d+/.exec(p)![0])
      }
      const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(p)
      return !!a && (a[2] === undefined ? this.hasAttribute(a[1]) : this.getAttribute(a[1]) === a[2])
    })
  }
  matches(seletor: string): boolean {
    return seletor.split(',').some(alternativa => {
      const partes = alternativa.trim().split(/\s+/)
      if (!this.casaSimples(partes.pop()!)) return false
      let no = this.parentElement
      while (partes.length && no) { if (no.casaSimples(partes[partes.length - 1])) partes.pop(); no = no.parentElement }
      return partes.length === 0
    })
  }
  closest(seletor: string): No | null {
    let no: No | null = this
    while (no && !no.matches(seletor)) no = no.parentElement
    return no
  }
}

const h = (tag: string, attrs: Record<string, string> = {}, filhos: No[] = [], texto = '') => {
  const no = new No(tag, attrs, filhos)
  no.textContent = texto
  return no
}
const todos = (no: No): No[] => [no, ...no.children.flatMap(todos)]

// ─── Harness ───────────────────────────────────────────────────────────────
interface Opcoes { jornada?: unknown; host?: No[]; sessao?: Map<string, string>; href?: string; tour?: unknown; previa?: { modo: string; passos: unknown[]; navegacao?: boolean; transicao?: boolean }; carga?: 'navigate' | 'reload' | 'back_forward'; referrer?: string }

function criar(opcoes: Opcoes = {}) {
  const body = h('body', {}, opcoes.host ?? [])
  const sessao = opcoes.sessao ?? new Map<string, string>()
  const pedidos: Array<{ url: string; corpo: any }> = []
  const doHost: Record<string, Array<(e: any) => void>> = {}
  const daJanela: Record<string, Array<() => void>> = {}
  const widgetEls: any[] = []
  let agora = Date.now()
  let sequencia = 0
  const logs: string[] = []
  const registrar = (...args: unknown[]) => { logs.push(args.map(a => JSON.stringify(a)).join(' ')) }
  const timers = new Map<number, { cb: () => void; em: number; intervalo?: number }>()
  let confirma = true

  const url = new URL(opcoes.href ?? 'http://host/app' + (opcoes.previa ? '#/x?userpulse_autorizacao_tour=tk.sintetico' : ''))
  const urlDaCarga = url.href
  const location = {
    origin: url.origin,
    get href() { return url.href }, get pathname() { return url.pathname },
    get search() { return url.search }, get hash() { return url.hash },
  }
  const ir = (destino?: string) => { if (destino) url.href = new URL(destino, url.href).href }
  const history = {
    state: null, back() {},
    pushState(_s: unknown, _t: unknown, destino?: string) { ir(destino) },
    replaceState(_s: unknown, _t: unknown, destino?: string) { ir(destino) },
  }
  const storage = (dados: Map<string, string>) => ({
    getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, String(v)) },
    removeItem: (k: string) => { dados.delete(k) },
  })
  const criarElemento = () => {
    const listeners: Record<string, (e: any) => void> = {}
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', offsetHeight: 200, offsetWidth: 300, listeners,
      style: { setProperty() {}, removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(t: string, fn: (e: any) => void) { listeners[t] = fn }, removeEventListener() {},
      setAttribute() {}, getAttribute: () => null, appendChild() {}, focus() {}, contains: () => false, closest: () => null,
      remove() { el.removido = true }, querySelector: () => null, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 300, height: 200, bottom: 200, right: 300 }),
    }
    widgetEls.push(el)
    return el
  }
  const doWidget = (id: string) => widgetEls.filter(e => e.id === id && !e.removido).at(-1) ?? null
  const buscar = (seletor: string) => todos(body).filter(n => n.isConnected && n.matches(seletor))
  const futuro = () => new Date(Date.now() + 3_600_000).toISOString()
  const responder = (corpo: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corpo), text: () => Promise.resolve('') })

  class DataFicticia extends Date { static now() { return agora } }
  const sandbox: Record<string, any> = {
    console: { log: registrar, warn: registrar, error: registrar, info: registrar, debug: registrar }, URL, URLSearchParams, history, Element: No, Date: DataFicticia,
    MutationObserver: class { observe() {} disconnect() {} },
    navigator: { userAgent: 'node:test' },
    fetch: (endereco: string, init?: { body?: string }) => {
      pedidos.push({ url: endereco, corpo: init?.body ? JSON.parse(init.body) : null })
      if (endereco.includes('/autorizacao/jornada')) {
        return responder({ modo_teste: true, sistema: 'erp', expira_em: futuro(), jornada: opcoes.jornada })
      }
      if (endereco.includes('/autorizacao/')) {
        const { modo, passos, navegacao, transicao } = opcoes.previa!
        return responder({
          modo, sistema: 'erp', expira_em: futuro(), ...(navegacao && { navegacao: true }), ...(transicao && { transicao: true }),
          rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos },
          sessao: { token: 'sessao.sintetica', expira_em: futuro() },
        })
      }
      if (endereco.includes('/api/widget/tour?')) return responder(opcoes.tour)
      if (endereco.includes('/api/widget/jornadas?') && opcoes.jornada) return responder([opcoes.jornada])
      return responder(endereco.includes('candidatas') ? [] : {})
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete', referrer: opcoes.referrer ?? '',
      body: Object.assign(body, { appendChild() {}, style: {} }),
      head: { appendChild() {} },
      documentElement: { style: { setProperty() {}, removeProperty() {} }, clientWidth: 1024, clientHeight: 768 },
      createElement: criarElemento,
      getElementById: (id: string) => doWidget(id) ?? buscar('[id="' + id + '"]')[0] ?? null,
      querySelectorAll: buscar,
      querySelector: (s: string) => buscar(s)[0] ?? null,
      addEventListener(t: string, fn: (e: any) => void) { (doHost[t] ??= []).push(fn) },
      removeEventListener(t: string, fn: (e: any) => void) { doHost[t] = (doHost[t] ?? []).filter(f => f !== fn) },
    },
  }
  sandbox.window = {
    location, history, sessionStorage: storage(sessao), localStorage: storage(new Map()), navigator: sandbox.navigator,
    addEventListener(t: string, fn: () => void) { (daJanela[t] ??= []).push(fn) }, removeEventListener() {},
    open() {}, confirm: () => confirma, scrollTo() {}, innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    setTimeout: (cb: () => void, ms = 0) => { timers.set(++sequencia, { cb, em: agora + ms }); return sequencia },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: (cb: () => void, ms = 1) => { timers.set(++sequencia, { cb, em: agora + ms, intervalo: ms }); return sequencia },
    clearInterval: (id: number) => { timers.delete(id) },
    requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    performance: { getEntriesByType: () => [{ type: opcoes.carga ?? 'navigate', name: urlDaCarga }] },
    getComputedStyle: (el?: any) => ({ display: 'block', visibility: el?.getAttribute?.('data-visibility') ?? 'visible' }),
    CSS: { escape: (v: string) => v },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  const up = sandbox.window.UserPulse

  const drenar = async () => { for (let i = 0; i < 8; i++) await tick() }
  const avancar = async (ms: number) => {
    const fim = agora + ms
    await drenar()
    for (;;) {
      const proximo = [...timers].filter(([, t]) => t.em <= fim).sort((a, b) => a[1].em - b[1].em)[0]
      if (!proximo) break
      const [id, t] = proximo
      agora = Math.max(agora, t.em)
      if (t.intervalo) t.em += t.intervalo
      else timers.delete(id)
      t.cb()
      await drenar()
    }
    agora = fim
  }
  // Evento do usuário no host: ouvintes do alvo, dos ancestrais e do document.
  const disparar = async (alvo: No, tipo: string, isTrusted = true) => {
    const evento = { type: tipo, target: alvo, isTrusted, preventDefault() {}, stopPropagation() {} }
    for (let no: No | null = alvo; no; no = no.parentElement) for (const fn of [...(no.ouvintes[tipo] ?? [])]) fn(evento)
    for (const fn of [...(doHost[tipo] ?? [])]) fn(evento)
    await drenar()
  }
  const botaoDoTour = async (seletor: string) => {
    const alvo: any = new No('button')
    alvo.closest = (s: string) => (s === seletor ? alvo : null)
    doWidget('userpulse-tour-root').listeners.click({ target: alvo, preventDefault() {}, stopPropagation() {} })
    await avancar(100)
  }

  const clicarNaEtapa = () => {
    const atributos: Record<string, string> = { 'data-up-jorn-jornada': 'j1', 'data-up-jorn-bloco': 'b1', 'data-up-jorn-etapa': '0' }
    const botao = { getAttribute: (n: string) => atributos[n] ?? null }
    doWidget('userpulse-jornada-painel').listeners.click({
      target: { closest: (s: string) => (s === '[data-up-jorn-etapa]' ? botao : null) }, preventDefault() {}, stopPropagation() {},
    })
  }

  return {
    up, sessao, pedidos, body, avancar, disparar, botaoDoTour, clicarNaEtapa,
    confirmar: (resposta: boolean) => { confirma = resposta },
    // SPA troca o endereço e a aba sai antes de o poll do gravador rodar.
    trocarEnderecoESair: (destino: string) => { ir(destino); for (const fn of daJanela.pagehide ?? []) fn() },
    sair: () => { for (const fn of daJanela.pagehide ?? []) fn() },
    // Volta do cache de Voltar/Avançar: mesmo documento, com o endereço dele de volta.
    restaurar: async (destino: string) => {
      ir(destino)
      for (const fn of (daJanela.pageshow ?? []) as Array<(e: unknown) => void>) fn({ persisted: true })
      await avancar(1000)
    },
    // Navega SEM passar tempo (ida e volta mais rápida que qualquer poll). 'silencioso' não avisa o widget.
    jaNavegar: (como: 'pushState' | 'popstate' | 'silencioso', destino: string) => {
      if (como === 'pushState') (history as any).pushState(null, '', destino)
      else { ir(destino); if (como === 'popstate') for (const fn of daJanela.popstate ?? []) fn() }
    },
    // Passa o tempo SEM rodar timers, como numa aba suspensa.
    saltar: (ms: number) => { agora += ms },
    // Tudo que o gravador persiste ou mostra: armazenamento, console, UI própria e requisições.
    vazamentos: () => JSON.stringify([[...sessao], logs, widgetEls.map(e => [e.innerHTML, e.textContent]), pedidos]),
    async init() { up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' }); await avancar(1000) },
    async iniciar() {
      up.iniciarTour('t1')
      await avancar(1000)
      await botaoDoTour('[data-up-tour-intro-comecar]')
      await avancar(1000)
    },
    navegar: async (como: 'pushState' | 'replaceState' | 'popstate' | 'hashchange', destino: string) => {
      if (como === 'pushState' || como === 'replaceState') (history as any)[como](null, '', destino)
      else { ir(destino); for (const fn of daJanela[como] ?? []) fn() }
      await avancar(1000)
    },
    painel: (id: string) => doWidget(id),
    snapshot: () => up._internal.tourGetTestSnapshot() as { ativo: boolean; indice: number; preview: boolean },
    html: () => doWidget('userpulse-tour-root')?.innerHTML ?? '',
    eventos: () => pedidos.map(p => p.corpo?.tipo_evento).filter(Boolean) as string[],
    gravado: () => JSON.parse(sessao.get('userpulse:recorder:v2')!).dados as { passos: any[]; meta: { url_contem: string } },
  }
}

// ─── Gravador ──────────────────────────────────────────────────────────────
async function gravador(host: No[], href?: string) {
  const w = criar({ host, previa: { modo: 'gravador', passos: [] }, ...(href ? { href: href + '#userpulse_autorizacao_tour=tk.sintetico' } : {}) })
  await w.init()
  return w
}

describe('gravador: nada digitado, nomeado ou dinâmico entra no passo', () => {
  test('contenteditable: título genérico, avanço por valor, sem conteúdo nem aria-label', async () => {
    const editor = h('div', { contenteditable: 'true', 'aria-label': 'Prontuário de Maria Souza' }, [], 'Dor lombar, retorno 123')
    const w = await gravador([editor])
    await w.disparar(editor, 'input')
    await w.avancar(2000)

    const [passo] = w.gravado().passos
    assert.equal(w.gravado().passos.length, 1)
    assert.equal(passo.titulo, 'Preencha o campo')
    assert.equal(passo.modo_avanco_interacao, 'ao_alterar_valor')
    assert.doesNotMatch(JSON.stringify(w.gravado().passos), /Maria|lombar|123/i)
  })

  test('nome listado em tabela: atributos da linha ignorados e ambiguidade marcada para recaptura', async () => {
    const linha = (slug: string, nome: string) =>
      h('tr', {}, [h('td', {}, [h('button', { 'data-cy': 'paciente-' + slug, 'aria-label': 'Abrir ' + nome }, [], nome)])])
    const tabela = h('table', {}, [h('tbody', {}, [linha('maria-souza', 'Maria Souza'), linha('joao-lima', 'João Lima')])])
    const w = await gravador([tabela])
    await w.disparar(tabela.children[0].children[0].children[0].children[0], 'click')

    const [passo] = w.gravado().passos
    assert.equal(passo.titulo, 'Clique no botão')
    assert.doesNotMatch(JSON.stringify(passo), /maria|souza/i)
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })

  test('href com query/fragmento e URL com ID não são persistidos', async () => {
    const perigoso = h('a', { href: '/pacientes/editar?nome=maria#aba' }, [], 'Maria')
    const seguro = h('a', { href: '/relatorios' }, [], 'Relatórios')
    const w = await gravador([perigoso, seguro], 'http://host/pacientes/123/agenda?cpf=999')
    await w.disparar(perigoso, 'click')
    await w.avancar(1000)
    await w.disparar(seguro, 'click')

    const { passos, meta } = w.gravado()
    assert.equal(passos.length, 2)
    assert.equal(passos[0].titulo, 'Abra o link')
    assert.doesNotMatch(passos[0].seletor, /\?|#aba|maria/i)
    assert.equal(passos[1].seletor, 'a[href="/relatorios"]')
    assert.equal(meta.url_contem, '')
  })

  test('menu gerado como clicar_elemento não copia o texto do item', async () => {
    const item = h('li', { role: 'menuitem', 'data-cy': 'menu-excluir' }, [], 'Excluir Maria Souza')
    const w = await gravador([h('ul', { role: 'menu' }, [item])])
    await w.disparar(item, 'click')

    const [passo] = w.gravado().passos
    assert.equal(passo.titulo, 'Selecione um item do menu')
    assert.equal(passo.seletor, 'menu-excluir')
  })
})

describe('gravador: nome fictício em qualquer atributo não sai da página', () => {
  const PII = /maria|souza/i

  test('data-cy, id, name, classe, aria, href, contenteditable e containers aninhados fora de lista', async () => {
    const alvos = [
      h('button', { 'data-cy': 'paciente-maria-souza' }, [], 'Maria Souza'),
      h('button', { 'data-testid': 'fichaMariaSouza' }, [], 'Maria Souza'),
      h('button', { id: 'maria-souza', 'aria-label': 'Maria Souza', title: 'Maria Souza' }),
      h('input', { name: 'obs_maria_souza', placeholder: 'Maria Souza' }),
      h('a', { href: '/pacientes/maria-souza', class: 'maria-souza' }, [], 'Maria Souza'),
      h('div', { contenteditable: 'true', 'data-qa': 'nota-maria', id: 'souza' }, [], 'Maria Souza'),
    ]
    const aninhado = h('button', {}, [], 'Abrir')
    const containers = h('div', { 'data-cy': 'ficha-maria-souza' }, [h('div', { id: 'maria', class: 'souza' }, [aninhado, h('button')])])
    const w = await gravador([...alvos, containers], 'http://host/pacientes/maria-souza')
    for (const alvo of [...alvos, aninhado]) {
      await w.disparar(alvo, alvo.tagName === 'INPUT' || alvo.getAttribute('contenteditable') ? 'change' : 'click')
      await w.avancar(1000)
    }

    const { passos, meta } = w.gravado()
    assert.equal(passos.length, alvos.length + 1)
    assert.doesNotMatch(JSON.stringify([passos, meta]), PII)
    assert.doesNotMatch(w.vazamentos(), PII)
    assert.equal(meta.url_contem, '')
  })

  test('nomes do vocabulário técnico continuam virando seletor', async () => {
    const botao = h('button', { 'data-cy': 'btnSalvarCadastro' })
    const w = await gravador([botao])
    await w.disparar(botao, 'click')
    assert.equal(w.gravado().passos[0].seletor, 'btnSalvarCadastro')
  })

  test('item de linha achado só por posição é marcado para recaptura', async () => {
    const botao = h('button', {}, [], 'Abrir')
    const w = await gravador([h('table', {}, [h('tbody', {}, [h('tr', {}, [h('td', {}, [botao])])])])])
    await w.disparar(botao, 'click')
    const [passo] = w.gravado().passos
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })
})

// ─── Player ────────────────────────────────────────────────────────────────
const passo = (alvo: string, extra: Record<string, unknown> = {}) =>
  ({ titulo: alvo, descricao: '', seletor_tipo: 'data_cy', seletor: alvo, ...extra })
const tourDe = (...passos: unknown[]) => ({ id: 't1', slug: 't1', titulo: 'Tour', sistema: 'erp', passos })
const excluir = () => h('li', { role: 'menuitem', 'data-cy': 'menu-excluir' }, [], 'Excluir')
const confirmar = () => h('button', { 'data-cy': 'confirmar' }, [], 'Confirmar')
const destrutivo = () => tourDe(passo('menu-excluir', { acao_ao_avancar: 'clicar_elemento' }), passo('confirmar'))
const simples = () => tourDe(passo('menu-excluir'), passo('confirmar'))

async function tocando(tour: unknown, host: No[], sessao?: Map<string, string>) {
  const w = criar({ host, tour, sessao })
  await w.init()
  await w.iniciar()
  assert.equal(w.snapshot().ativo, true, 'pré-condição: tour ativo')
  return w
}

describe('player: nunca clica pelo usuário', () => {
  test('menu Excluir: "Próximo" não clica nem avança; o clique real avança', async () => {
    const item = excluir()
    const w = await tocando(destrutivo(), [item, confirmar()])
    assert.doesNotMatch(w.html(), /data-up-tour-next|data-up-tour-skip-passo/)

    await w.botaoDoTour('[data-up-tour-next]') // forjado: o botão nem é renderizado
    await w.botaoDoTour('[data-up-tour-skip-passo]')
    await w.avancar(1000)
    assert.equal(item.cliquesSinteticos, 0)
    assert.equal(w.snapshot().indice, 0)

    await w.disparar(item, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.equal(item.cliquesSinteticos, 0)
  })

  test('elemento que aparece sem o usuário agir não avança', async () => {
    const tour = tourDe(passo('menu-excluir', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: '.pronto' }), passo('confirmar'))
    const item = excluir()
    const alvo = confirmar()
    const w = await tocando(tour, [item, alvo])
    await w.avancar(3000)
    assert.equal(w.snapshot().indice, 0)
    await w.disparar(item, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0, 'clique sem a confirmação não avança')
    anexar(w.body, h('div', { class: 'pronto' }))
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
  })
})

describe('player: clique direito no alvo em passos de aparecer/sumir', () => {
  test('menu de contexto real no alvo ou dentro dele avança; sintético e fora do alvo não', async () => {
    const dentro = h('span')
    const item = h('li', { role: 'menuitem', 'data-cy': 'menu-excluir' }, [dentro])
    const fora = confirmar()
    const tour = tourDe(passo('menu-excluir', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: '.pronto' }), passo('confirmar'))
    const w = await tocando(tour, [item, fora])
    await w.disparar(item, 'contextmenu', false)
    await w.disparar(fora, 'contextmenu')
    const menu = h('div', { class: 'pronto' })
    w.body.children.push(menu); menu.parentElement = w.body
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0)
    w.body.children.pop(); menu.parentElement = null

    await w.disparar(dentro, 'contextmenu')
    w.body.children.push(menu); menu.parentElement = w.body
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.equal((item.ouvintes.contextmenu ?? []).length, 0, 'listener removido ao trocar de passo')
  })

  test('confirmação já visível não avança; ao_sumir avança após o gesto; ao_clicar ignora', async () => {
    for (const [modo, esperado] of [['ao_aparecer_elemento', 0], ['ao_sumir_elemento', 1], ['ao_clicar', 0]] as const) {
      const item = excluir()
      const marca = h('div', { class: 'pronto' })
      const tour = tourDe(passo('menu-excluir', { modo_avanco_interacao: modo, seletor_confirmacao: '.pronto' }), passo('confirmar'))
      const w = await tocando(tour, [item, confirmar(), marca])
      await w.disparar(item, 'contextmenu')
      await w.avancar(1000)
      if (modo === 'ao_sumir_elemento') {
        w.body.children.splice(w.body.children.indexOf(marca), 1)
        marca.parentElement = null
      }
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, esperado, modo)
    }
  })
})

// ─── Confirmação por transição visível e prévias que observam o gesto ──────
const anexar = (pai: No, filho: No) => { filho.parentElement = pai; pai.children.push(filho); return filho }
const FORA = { top: 10, left: 2000, width: 40, height: 20, bottom: 30, right: 2040 }
const ZERO = { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }
const DENTRO = { top: 10, left: 10, width: 40, height: 20, bottom: 30, right: 50 }

const aparece = (seletor: string) => passo('menu-excluir', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: seletor })

describe('confirmação: presença no DOM não basta', () => {
  test('gaveta fechada fora da tela, sem tamanho ou invisível não confirma; visível depois do gesto, sim', async () => {
    for (const [nome, esconder, mostrar] of [
      ['fora da tela', (g: No) => { g.getBoundingClientRect = () => FORA }, (g: No) => { g.getBoundingClientRect = () => DENTRO }],
      ['tamanho zero', (g: No) => { g.getBoundingClientRect = () => ZERO }, (g: No) => { g.getBoundingClientRect = () => DENTRO }],
      ['invisível', (g: No) => { (g as any).attrs['data-visibility'] = 'hidden' }, (g: No) => { delete (g as any).attrs['data-visibility'] }],
    ] as const) {
      const item = excluir()
      const gaveta = h('div', { class: 'ant-drawer-open' })
      esconder(gaveta)
      const w = await tocando(tourDe(aparece('.ant-drawer-open'), passo('confirmar')), [item, confirmar(), gaveta])
      await w.disparar(item, 'click')
      await w.avancar(2000)
      assert.equal(w.snapshot().indice, 0, nome)
      mostrar(gaveta)
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, 1, nome)
    }
  })

  test('campo já preenchido antes do gesto: abrir de novo não avança e "Próximo" continua', async () => {
    for (const [seletor, pronto] of [
      ['input.ng-dirty', () => h('input', { class: 'ng-valid ng-dirty', readonly: '' })],
      ['nz-select .selected-value', () => h('nz-select', {}, [h('div', { class: 'selected-value' })])],
    ] as const) {
      const item = excluir()
      const w = await tocando(tourDe(aparece(seletor), passo('confirmar')), [item, confirmar(), pronto()])
      await w.disparar(item, 'click')
      await w.avancar(3000)
      assert.equal(w.snapshot().indice, 0, seletor)
      assert.match(w.html(), /data-up-tour-next/)
    }
  })

  test('Voltar não reavança sem gesto novo', async () => {
    const item = excluir()
    const w = await tocando(tourDe(aparece('.pronto'), passo('confirmar')), [item, confirmar()])
    await w.disparar(item, 'click')
    anexar(w.body, h('div', { class: 'pronto' }))
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    await w.botaoDoTour('[data-up-tour-back]')
    await w.avancar(3000)
    assert.equal(w.snapshot().indice, 0)
  })
})

describe('prévia: observa o gesto real sem agir nem registrar', () => {
  const passosDe = (tour: ReturnType<typeof tourDe>) => tour.passos.map((p: any, ordem) => ({ ...p, ordem }))
  const semEfeito = (w: Widget, ...alvos: No[]) => {
    assert.deepEqual(w.eventos(), [])
    assert.deepEqual(alvos.map(a => a.cliquesSinteticos), alvos.map(() => 0))
    assert.deepEqual([...w.sessao.keys()].filter(k => /tour/.test(k)), [], 'sem continuação nem marca de visto')
  }
  async function comecar(w: Widget) {
    await w.avancar(1000)
    if (w.html().includes('data-up-tour-intro-comecar')) await w.botaoDoTour('[data-up-tour-intro-comecar]')
    await w.avancar(1000)
  }
  // Teste no sistema real (autorização do painel).
  async function testeReal(tour: ReturnType<typeof tourDe>, host: No[]) {
    const w = criar({ host, previa: { modo: 'previa', passos: passosDe(tour) } })
    await w.init()
    await comecar(w)
    assert.equal(w.snapshot().preview, true)
    return w
  }

  test('clique e alteração da pessoa avançam; clique de script, não', async () => {
    for (const [modo, tipo] of [['ao_clicar', 'click'], ['ao_alterar_valor', 'change'], ['manual', 'click']] as const) {
      const item = modo === 'ao_alterar_valor' ? h('input', { 'data-cy': 'menu-excluir' }) : excluir()
      const extra = { modo_avanco_interacao: modo, ...(modo === 'manual' && { acao_ao_avancar: 'clicar_elemento' }) }
      const w = await testeReal(tourDe(passo('menu-excluir', extra), passo('confirmar')), [item, confirmar()])
      assert.doesNotMatch(w.html(), /data-up-tour-next/, 'teste real não simula a ação')
      await w.botaoDoTour('[data-up-tour-next]')
      assert.equal(w.snapshot().indice, 0, modo + ': botão forjado')
      await w.disparar(item, tipo, false)
      await w.avancar(1000)
      if (modo !== 'ao_alterar_valor') assert.equal(w.snapshot().indice, 0, modo + ': script')
      if (w.snapshot().indice === 0) await w.disparar(item, tipo)
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, 1, modo)
      semEfeito(w, item)
    }
  })

  test('confirmação visível depois do gesto avança e a última etapa conclui sem eventos', async () => {
    const item = excluir()
    const botao = confirmar()
    const tour = tourDe(aparece('.ant-drawer-open'), passo('confirmar', { modo_avanco_interacao: 'ao_clicar' }))
    const w = await testeReal(tour, [item, botao])
    await w.disparar(item, 'click')
    anexar(w.body, h('div', { class: 'ant-drawer-open' }))
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    await w.disparar(botao, 'click')
    await w.avancar(1000)
    assert.match(w.html(), /Tour concluído/)
    semEfeito(w, item, botao)
  })

  test('prévia de revisão (e "Testar passo") continua só manual', async () => {
    const item = excluir()
    const w = criar({ host: [item, confirmar()] })
    await w.init()
    w.up._internal.iniciarTour(tourDe(passo('menu-excluir', { modo_avanco_interacao: 'ao_clicar' }), passo('confirmar')), true, true, false)
    await w.avancar(1000)
    await w.disparar(item, 'click')
    await w.avancar(2000)
    assert.equal(w.snapshot().indice, 0)
    semEfeito(w, item)
  })

  test('teste de jornada: gesto e navegação da pessoa avançam, sem progresso gravado', async () => {
    for (const navega of [false, true]) {
      const item = excluir()
      const extra = navega ? {} : { modo_avanco_interacao: 'ao_clicar' }
      const tour = tourDe(passo('menu-excluir', extra), passo('confirmar'))
      const jornada = {
        id: 'j1', titulo: 'Jornada', progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 1 },
        blocos: [{ id: 'b1', titulo: 'Pacote', ativo: true, ordem: 0, progresso: { concluido: false, etapas_concluidas: 0, etapas_total: 1 }, etapas: [{ id: 'e1', tipo: 'tour', titulo: 'Tour', tour }] }],
      }
      const w = criar({ host: [item, confirmar()], href: 'http://host/app#userpulse_autorizacao_jornada=tk.jornada', jornada })
      await w.init()
      w.clicarNaEtapa()
      await comecar(w)
      assert.equal(w.snapshot().preview, true)
      await w.disparar(item, 'click')
      if (navega) await w.navegar('pushState', '/destino')
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, 1, String(navega))
      assert.equal(w.snapshot().ativo, true)
      semEfeito(w, item)
    }
  })
})

describe('player: rota, replaceState, back e reload não avançam nem concluem', () => {
  for (const como of ['pushState', 'replaceState', 'popstate', 'hashchange'] as const) {
    test(como + ' sem ação mantém o passo, inclusive na última etapa, sem novos eventos', async () => {
      const w = await tocando(simples(), [excluir(), confirmar()])
      const antes = w.eventos().length
      await w.navegar(como, como === 'hashchange' ? '#/outra' : '/outra')
      await w.navegar(como, como === 'replaceState' ? '/outra' : '/mais')
      assert.equal(w.snapshot().indice, 0)
      assert.equal(w.eventos().length, antes)

      await w.botaoDoTour('[data-up-tour-next]')
      await w.avancar(1000)
      await w.navegar(como, como === 'hashchange' ? '#/fim' : '/fim')
      assert.equal(w.snapshot().indice, 1)
      assert.equal(w.snapshot().ativo, true)
      assert.equal(w.eventos().includes('concluido'), false)
    })
  }

  test('reload retoma o mesmo passo e não conclui a última etapa', async () => {
    const primeiro = await tocando(simples(), [excluir(), confirmar()])
    for (const indice of [0, 1]) {
      if (indice === 1) { await primeiro.botaoDoTour('[data-up-tour-next]'); await primeiro.avancar(1000) }
      const w = criar({ host: [excluir(), confirmar()], tour: simples(), sessao: new Map(primeiro.sessao) })
      await w.init()
      await w.avancar(2000)
      assert.equal(w.snapshot().indice, indice)
      assert.equal(w.eventos().includes('concluido'), false)
    }
  })

  test('clique real + navegação avança só se o próximo passo existir', async () => {
    for (const existeProximo of [true, false]) {
      const item = excluir()
      const w = await tocando(simples(), existeProximo ? [item, confirmar()] : [item])
      await w.disparar(item, 'click')
      await w.navegar('pushState', '/destino')
      await w.avancar(30_000)
      assert.equal(w.snapshot().indice, existeProximo ? 1 : 0)
      assert.equal(w.snapshot().ativo, true)
    }
  })

  test('back do navegador depois de um clique não consome a intenção', async () => {
    const item = excluir()
    const w = await tocando(simples(), [item, confirmar()])
    await w.disparar(item, 'click')
    await w.avancar(1000)
    await w.navegar('popstate', '/anterior')
    assert.equal(w.snapshot().indice, 0)
  })

  test('clique na última etapa + navegação não conclui passo sem ação configurada', async () => {
    const botao = confirmar()
    const w = await tocando(simples(), [excluir(), botao])
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    await w.disparar(botao, 'click')
    await w.navegar('pushState', '/destino')
    assert.equal(w.eventos().includes('concluido'), false)
    assert.equal(w.snapshot().indice, 1)
  })
})

describe('player: só ação intencional no alvo leva ao próximo passo', () => {
  async function aposClique(agir: (w: ReturnType<typeof criar>, item: No, outro: No) => Promise<void>) {
    const item = excluir()
    const outro = h('a', { href: '/x' })
    const w = await tocando(simples(), [item, confirmar(), outro])
    await agir(w, item, outro)
    await w.avancar(1000)
    return w
  }

  test('replaceState depois do clique não é navegação', async () => {
    const w = await aposClique(async (w, item) => { await w.disparar(item, 'click'); await w.navegar('replaceState', '/app?filtro=1') })
    assert.equal(w.snapshot().indice, 0)
  })

  test('link "#" (popstate síncrono ao clique) avança', async () => {
    const item = excluir()
    const w = await tocando(simples(), [item, confirmar()])
    await w.disparar(item, 'click')
    await w.navegar('popstate', '#/destino')
    assert.equal(w.snapshot().indice, 1)
  })

  test('clique em outro lugar cancela a intenção', async () => {
    const w = await aposClique(async (w, item, outro) => {
      await w.disparar(item, 'click'); await w.disparar(outro, 'click'); await w.navegar('pushState', '/x')
    })
    assert.equal(w.snapshot().indice, 0)
  })

  test('clique disparado por script do host não conta', async () => {
    for (const tour of [simples(), destrutivo()]) {
      const item = excluir()
      const w = await tocando(tour, [item, confirmar()])
      await w.disparar(item, 'click', false)
      await w.navegar('pushState', '/destino')
      assert.equal(w.snapshot().indice, 0)
    }
  })

  test('recarregar ou voltar depois de clique sem navegação mantém o passo; carga por link avança', async () => {
    for (const [carga, indice] of [['reload', 0], ['back_forward', 0], ['navigate', 1]] as const) {
      const item = excluir()
      const primeiro = await tocando(simples(), [item, confirmar()])
      await primeiro.disparar(item, 'click')
      const w = criar({ host: [excluir(), confirmar()], tour: simples(), sessao: new Map(primeiro.sessao), carga })
      await w.init()
      await w.avancar(2000)
      assert.equal(w.snapshot().indice, indice, carga)
    }
  })
})

describe('prévia', () => {
  test('avançar e concluir na prévia não gera evento nem clica no host', async () => {
    const item = excluir()
    const w = criar({
      host: [item, confirmar()],
      previa: { modo: 'previa', passos: destrutivo().passos.map((p: any, ordem) => ({ ...p, ordem })) },
    })
    await w.init()
    await w.avancar(1000)
    if (w.html().includes('data-up-tour-intro-comecar')) await w.botaoDoTour('[data-up-tour-intro-comecar]')
    await w.avancar(1000)
    assert.equal(w.snapshot().preview, true)
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0, 'teste real exige o gesto')
    await w.disparar(item, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    await w.botaoDoTour('[data-up-tour-finish]')
    await w.avancar(1000)
    assert.equal(item.cliquesSinteticos, 0)
    assert.deepEqual(w.eventos(), [])
  })

  test('alvo único: o clique real avança o teste real; sem clique ou com clique de script, "Próximo" não passa sem alvo', async () => {
    for (const [isTrusted, esperado] of [[true, 1], [false, 0], [null, 0]] as const) {
      const item = excluir()
      const w = criar({
        host: [item, confirmar()],
        previa: { modo: 'previa', passos: simples().passos.map((p: any, ordem) => ({ ...p, ordem, politica_alvo: 1, modo_avanco_interacao: 'ao_clicar' })) },
      })
      await w.init()
      await w.avancar(1000)
      if (w.html().includes('data-up-tour-intro-comecar')) await w.botaoDoTour('[data-up-tour-intro-comecar]')
      await w.avancar(6000)
      if (isTrusted !== null) await w.disparar(item, 'click', isTrusted)
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, esperado, 'só o gesto real avança')
      item.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 })
      await w.botaoDoTour('[data-up-tour-next]')
      assert.equal(w.snapshot().indice, esperado, String(isTrusted))
      assert.equal(item.cliquesSinteticos, 0)
      assert.deepEqual(w.eventos(), [])
    }
  })
})

// ─── Destino, alvo ambíguo e último passo ──────────────────────────────────
type Widget = ReturnType<typeof criar>
const BARRA = 'userpulse-recorder-bar'
const PAINEL = 'userpulse-recorder-painel'
const LATERAL = 'userpulse-recorder-painel-lateral'

// Painéis do gravador: o DOM fictício não interpreta innerHTML, então o clique entrega um alvo que casa o seletor.
async function acionar(w: Widget, id: string, seletor: string, indice = 0) {
  const painel: any = w.painel(id)
  assert.ok(painel?.listeners.click, 'painel aberto: ' + id)
  const alvo: any = new No('button', { 'data-rev-index': String(indice), 'data-esc-index': String(indice) })
  alvo.closest = (s: string) => (s === seletor ? alvo : null)
  painel.listeners.click({ target: alvo, preventDefault() {}, stopPropagation() {} })
  await w.avancar(100)
}
const finalizar = (w: Widget) => acionar(w, BARRA, '[data-up-rec-finish]')
const revisao = (w: Widget): string => w.painel(PAINEL)!.innerHTML
const exportado = (w: Widget) => /data-up-rec-json>([\s\S]*?)<\/textarea>/.exec(revisao(w))?.[1]
  .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function listaEmOverlay() {
  const opcoes = ['Maria Souza', 'João Lima'].map(nome => h('div', { role: 'option' }, [], nome))
  return { opcoes, overlay: h('div', { class: 'cdk-overlay-container' }, opcoes), campo: h('button', { 'data-cy': 'btn-selecionar' }) }
}

describe('gravador: destino só com caminho inteiro e seguro', () => {
  test('ID, nome ou raiz deixam vazio e avisam para revisar; rota legítima é mantida', async () => {
    for (const [caminho, esperado] of [
      ['/pacientes/123/agenda', ''], ['/app/987', ''], ['/pacientes/maria-souza', ''], ['/', ''],
      ['/pacientes/agenda', '/pacientes/agenda'], ['/pacientes/', '/pacientes/'],
    ]) {
      const botao = h('button', { 'data-cy': 'btn-salvar' })
      const w = await gravador([botao], 'http://host' + caminho)
      await w.disparar(botao, 'click')
      await finalizar(w)
      await acionar(w, PAINEL, '[data-rev-gerar]')
      assert.equal(JSON.parse(exportado(w)!).tour.url_contem, esperado, caminho)
      assert.equal(revisao(w).includes('data-up-rec-aviso-destino'), esperado === '', caminho)
    }
  })
})

describe('gravador: alvo ambíguo não gera nem exporta JSON', () => {
  test('opção repetida em overlay bloqueia; recaptura num campo fixo libera, sem nome no JSON', async () => {
    const { opcoes, overlay, campo } = listaEmOverlay()
    const w = await gravador([overlay, campo])
    await w.disparar(opcoes[1], 'click')
    assert.equal(w.gravado().passos[0].seletor, '.cdk-overlay-container [role="option"]')

    await finalizar(w)
    assert.match(revisao(w), /data-rev-bloqueio/)
    assert.match(revisao(w), /data-rev-gerar disabled/)
    await acionar(w, PAINEL, '[data-rev-gerar]') // forjado: botão desabilitado
    assert.equal(exportado(w), undefined)

    await acionar(w, PAINEL, '[data-rev-trocar]')
    await w.disparar(campo, 'click') // alvo comprovado: aplicado sem escolha de seletor
    assert.doesNotMatch(revisao(w), /data-rev-bloqueio|data-rev-gerar disabled/)
    await acionar(w, PAINEL, '[data-rev-gerar]')
    assert.equal(JSON.parse(exportado(w)!).tour.passos[0].seletor, 'btn-selecionar')
    assert.doesNotMatch(w.vazamentos(), /Maria|Souza|João/i)
  })

  test('recapturar na própria opção continua bloqueado; remover libera', async () => {
    const { opcoes, overlay, campo } = listaEmOverlay()
    const w = await gravador([overlay, campo])
    await w.disparar(campo, 'click')
    await w.avancar(1000)
    await w.disparar(opcoes[0], 'click')
    await finalizar(w)

    await acionar(w, PAINEL, '[data-rev-trocar]', 1)
    const antes = w.gravado().passos[1]
    await w.disparar(opcoes[1], 'click') // alvo incerto: nada é aplicado e a troca continua aberta
    await acionar(w, 'userpulse-recorder-troca-bar', '[data-troca-cancelar]')
    assert.deepEqual(w.gravado().passos[1], antes)
    assert.match(revisao(w), /passo\(s\) 2:/)

    await acionar(w, PAINEL, '[data-rev-remover]', 1)
    assert.doesNotMatch(revisao(w), /data-rev-bloqueio|data-rev-gerar disabled/)
  })

  test('"Criar próximo passo" da lista dinâmica nasce bloqueado', async () => {
    const { overlay, campo } = listaEmOverlay()
    const w = criar({ host: [campo, overlay], previa: { modo: 'gravador', passos: [{ ...passo('btn-selecionar'), titulo: 'Abrir' }] } })
    await w.init()
    await w.disparar(campo, 'click')
    await acionar(w, LATERAL, '[data-lat-lista-novo-passo]')
    const novo = w.gravado().passos.at(-1)
    assert.equal(novo.seletor, '.cdk-overlay-container [role="option"]')
    assert.equal(novo.alvo_ambiguo, novo.seletor)

    await finalizar(w)
    assert.match(revisao(w), /data-rev-gerar disabled/)
  })

  test('passo reaberto com seletor genérico de lista também bloqueia', async () => {
    const w = criar({ host: [], previa: { modo: 'gravador', passos: [
      { titulo: 'Item', seletor_tipo: 'css', seletor: '[data-cy^="paciente-"]' },
    ] } })
    await w.init()
    await finalizar(w)
    assert.match(revisao(w), /data-rev-gerar disabled/)
  })

  test('autorização expirada não mostra JSON até remover o passo ambíguo', async () => {
    const { opcoes, overlay, campo } = listaEmOverlay()
    const w = await gravador([overlay, campo])
    await w.disparar(campo, 'click')
    await w.avancar(1000)
    await w.disparar(opcoes[0], 'click')
    await w.avancar(3_700_000)

    assert.match(revisao(w), /Passos ainda não liberados/)
    assert.equal(exportado(w), undefined)
    await acionar(w, PAINEL, '[data-up-rec-remover-ambiguos]')
    assert.deepEqual(JSON.parse(exportado(w)!).tour.passos.map((p: any) => p.seletor), ['btn-selecionar'])
  })
})

// ─── MOTOR-01B: gravação pronta persiste; recaptura sem perder trabalho ─────
const CHAVE = 'userpulse:recorder:v2'
const salvo = (w: Widget) => JSON.parse(w.sessao.get(CHAVE)!)
const concluir = async (w: Widget) => { await finalizar(w); await acionar(w, PAINEL, '[data-rev-gerar]') }
const seletores = (w: Widget): string[] => w.gravado().passos.map(p => p.seletor)
const titulos = (w: Widget): string[] => JSON.parse(exportado(w)!).tour.passos.map((p: any) => p.titulo)
const botaoSalvar = () => h('button', { 'data-cy': 'btn-salvar' })
const campoNome = () => h('input', { name: 'nome' })
const recarregar = async (anterior: Widget, host: No[], carga: Opcoes['carga'] = 'reload') => {
  // href sem token: recarregar não traz link novo, só a sessão salva na aba.
  const w = criar({ host, sessao: new Map(anterior.sessao), carga, href: 'http://host/app', previa: { modo: 'gravador', passos: [] } })
  await w.init()
  await w.avancar(1000)
  return w
}
async function gravarDois() {
  const botao = botaoSalvar()
  const campo = campoNome()
  const w = await gravador([botao, campo])
  await w.disparar(botao, 'click')
  await w.avancar(1000)
  await w.disparar(campo, 'change')
  return { w, botao, campo }
}
function editarTitulo(w: Widget, indice: number, valor: string) {
  const alvo: any = new No('input', { 'data-rev-campo': 'titulo', 'data-rev-index': String(indice) })
  ;(w.painel(PAINEL) as any).listeners.input({ target: Object.assign(alvo, { value: valor }) })
}

describe('gravador: resultado sobrevive a fechar e recarregar', () => {
  test('revisão e resultado não capturam, não apagam e não pedem nada por passo', async () => {
    const { w, botao, campo } = await gravarDois()
    const pedidos = w.pedidos.length

    await finalizar(w)
    await w.disparar(botao, 'click')
    assert.equal(salvo(w).dados.fase, 'revisao')
    await acionar(w, PAINEL, '[data-rev-gerar]')
    await w.disparar(botao, 'click')
    await w.disparar(campo, 'change')

    assert.equal(salvo(w).dados.fase, 'final')
    assert.deepEqual(seletores(w), ['btn-salvar', 'input[name="nome"]'])
    assert.equal(titulos(w).length, 2)
    assert.equal(w.pedidos.length, pedidos)
    assert.equal(botao.cliquesSinteticos, 0)
  })

  test('fechar oferece reabrir; edição feita na revisão reaberta vai para o resultado, sem duplicar', async () => {
    const { w } = await gravarDois()
    await concluir(w)
    await acionar(w, PAINEL, '[data-up-rec-fechar]')
    assert.equal(salvo(w).dados.fase, 'recolhido')
    assert.match((w.painel(BARRA) as any).innerHTML, /Reabrir revisão/)

    await acionar(w, BARRA, '[data-up-rec-reabrir]')
    editarTitulo(w, 0, 'Salvar o cadastro')
    await acionar(w, PAINEL, '[data-rev-gerar]')
    assert.deepEqual(titulos(w), ['Salvar o cadastro', 'Preencha o campo'])
  })

  test('reload na captura, na revisão, no resultado e recolhido recupera a mesma fase e a edição', async () => {
    const { w } = await gravarDois()
    const captura = await recarregar(w, [botaoSalvar(), campoNome()])
    assert.match((captura.painel(BARRA) as any).innerHTML, /data-up-rec-finish/)
    assert.equal(captura.gravado().passos.length, 2)

    await finalizar(w)
    editarTitulo(w, 0, 'Editado')
    const emRevisao = await recarregar(w, [botaoSalvar()])
    assert.match(revisao(emRevisao), /Revisar passos/)
    assert.match(revisao(emRevisao), /Editado/)

    await acionar(w, PAINEL, '[data-rev-gerar]')
    const emResultado = await recarregar(w, [])
    assert.deepEqual(titulos(emResultado), ['Editado', 'Preencha o campo'])

    await acionar(w, PAINEL, '[data-up-rec-fechar]')
    const recolhido = await recarregar(w, [])
    assert.match((recolhido.painel(BARRA) as any).innerHTML, /Reabrir revisão/)
    assert.equal(recolhido.painel(PAINEL), null)
    assert.equal(salvo(recolhido).expira_em, salvo(w).expira_em, 'o prazo nunca aumenta')
  })

  test('descarte cancelado mantém; confirmado apaga e não volta no reload', async () => {
    const { w } = await gravarDois()
    await concluir(w)
    await acionar(w, PAINEL, '[data-up-rec-fechar]')

    w.confirmar(false)
    await acionar(w, BARRA, '[data-up-rec-descartar]')
    assert.equal(w.gravado().passos.length, 2)
    w.confirmar(true)
    await acionar(w, BARRA, '[data-up-rec-descartar]')
    assert.equal(w.sessao.has(CHAVE), false)
    assert.equal(w.painel(BARRA), null)

    const depois = await recarregar(w, [])
    assert.equal(depois.painel(BARRA), null)
    assert.equal(depois.painel(PAINEL), null)
  })

  test('resultado expirado, de outro usuário ou sistema não é restaurado', async () => {
    const { w } = await gravarDois()
    await concluir(w)
    const base = salvo(w)
    for (const troca of [{ usuario: 'u2' }, { sistema: 'crm' }, { public_key: 'pk2' }, { origem: 'http://outro' }, { expira_em: new Date(Date.now() - 1000).toISOString() }]) {
      const outro = criar({ host: [], sessao: new Map([[CHAVE, JSON.stringify({ ...base, ...troca })]]), href: 'http://host/app' })
      await outro.init()
      await outro.avancar(1000)
      assert.equal(outro.painel(PAINEL), null, JSON.stringify(troca))
      assert.equal(outro.sessao.has(CHAVE), false, JSON.stringify(troca))
      assert.equal(outro.pedidos.some(p => p.url.includes('/autorizacao/')), false, JSON.stringify(troca))
    }
  })

  test('expirar com o resultado aberto tira os passos da sessionStorage', async () => {
    const { w } = await gravarDois()
    await concluir(w)
    await w.avancar(3_700_000)
    assert.equal(w.sessao.has(CHAVE), false)
    assert.match(revisao(w), /Autorização expirada/)
  })

  test('prazo vencido com o timer atrasado: sair não regrava e o reload não restaura', async () => {
    const { w } = await gravarDois()
    await concluir(w)
    assert.equal(w.sessao.has(CHAVE), true)
    w.saltar(3_700_000)
    w.sair()
    assert.equal(w.sessao.has(CHAVE), false)

    const depois = await recarregar(w, [])
    assert.equal(depois.painel(PAINEL), null)
    assert.equal(depois.pedidos.some(p => p.url.includes('/autorizacao/')), false)
  })
})

describe('gravador: desfazer e remover liberam o campo', () => {
  async function doisCampos() {
    const nome = campoNome()
    const busca = h('input', { name: 'busca' })
    const w = await gravador([nome, busca])
    await w.disparar(nome, 'change')
    await w.disparar(busca, 'change')
    return { w, nome, busca }
  }

  test('o mesmo campo não duplica; desfeito, volta a ser gravado no fim', async () => {
    const { w, nome, busca } = await doisCampos()
    await w.disparar(busca, 'change')
    assert.equal(w.gravado().passos.length, 2)
    await acionar(w, BARRA, '[data-up-rec-undo]')
    await w.disparar(busca, 'input')
    await w.disparar(busca, 'change')
    await w.disparar(nome, 'change')
    assert.deepEqual(seletores(w), ['input[name="nome"]', 'input[name="busca"]'])
  })

  test('removido na revisão, "Voltar a gravar" permite regravar, preservando a ordem', async () => {
    const { w, nome } = await doisCampos()
    await finalizar(w)
    await acionar(w, PAINEL, '[data-rev-remover]', 0)
    await acionar(w, PAINEL, '[data-rev-fechar]')
    await w.disparar(nome, 'change')
    assert.deepEqual(seletores(w), ['input[name="busca"]', 'input[name="nome"]'])
  })

  test('depois de recarregar a mesma página, o campo já gravado não duplica e o removido regrava', async () => {
    const { w } = await doisCampos()
    const nome = campoNome()
    const depois = await recarregar(w, [nome, h('input', { name: 'busca' })])
    await depois.disparar(nome, 'change')
    assert.equal(depois.gravado().passos.length, 2)
    await acionar(depois, BARRA, '[data-up-rec-undo]')
    await acionar(depois, BARRA, '[data-up-rec-undo]')
    await depois.disparar(nome, 'change')
    assert.deepEqual(seletores(depois), ['input[name="nome"]'])
  })

  test('em outra página, um campo de mesmo seletor continua podendo ser gravado', async () => {
    const { w } = await doisCampos()
    const nome = campoNome()
    const depois = await recarregar(w, [nome], 'navigate')
    await depois.disparar(nome, 'change')
    assert.equal(depois.gravado().passos.length, 3)
  })

  test('troca de endereço na SPA + reload não religa passo da página anterior; o da página nova religa', async () => {
    const { w } = await doisCampos()
    w.trocarEnderecoESair('/outra')
    const nome = campoNome()
    const outra = await recarregar(w, [nome])
    await outra.disparar(nome, 'change')
    assert.equal(outra.gravado().passos.length, 3)

    outra.sair()
    const mesmo = campoNome()
    const depois = await recarregar(outra, [mesmo])
    await depois.disparar(mesmo, 'change')
    assert.equal(depois.gravado().passos.length, 3)
  })

  test('passo herdado do tour nunca é religado e a proveniência não sai no JSON nem guarda endereço', async () => {
    const w = criar({ host: [], previa: { modo: 'gravador', passos: [{ titulo: 'Nome', seletor_tipo: 'css', seletor: 'input[name="nome"]' }] } })
    await w.init()
    const nome = campoNome()
    const depois = await recarregar(w, [nome])
    await depois.disparar(nome, 'change')
    assert.equal(depois.gravado().passos.length, 2)
    assert.doesNotMatch(JSON.stringify(depois.gravado()), /http:|paginaHref/)
    await concluir(depois)
    assert.doesNotMatch(exportado(depois)!, /"pagina"/)
  })
})

describe('gravador: debounce pendente não vira passo fantasma', () => {
  async function digitando() {
    const botao = botaoSalvar()
    const editor = h('div', { contenteditable: 'true', 'data-cy': 'campo-nome' })
    const w = await gravador([botao, editor])
    await w.disparar(botao, 'click')
    await w.avancar(1000)
    await w.disparar(editor, 'input')
    return { w, editor }
  }

  test('finalizar e voltar rápido descarta o pendente; digitar de novo grava', async () => {
    const { w, editor } = await digitando()
    await finalizar(w)
    await acionar(w, PAINEL, '[data-rev-fechar]')
    await w.avancar(2000)
    assert.equal(w.gravado().passos.length, 1)
    await w.disparar(editor, 'input')
    await w.avancar(2000)
    assert.equal(w.gravado().passos.length, 2)
  })

  test('pausar e continuar rápido descarta o pendente', async () => {
    const { w } = await digitando()
    await acionar(w, BARRA, '[data-up-rec-pause]')
    await acionar(w, BARRA, '[data-up-rec-pause]')
    await w.avancar(2000)
    assert.equal(w.gravado().passos.length, 1)
  })

  test('descarte e troca de usuário não deixam passo nem armazenamento', async () => {
    for (const encerrar of [
      (w: Widget) => acionar(w, BARRA, '[data-up-rec-cancel]'),
      async (w: Widget) => { w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' }); await w.avancar(100) },
    ]) {
      const { w } = await digitando()
      await encerrar(w)
      await w.avancar(2000)
      assert.equal(w.sessao.has(CHAVE), false)
    }
  })
})

describe('gravador: dono da gravação', () => {
  test('1º init anônimo + identificação com o resultado pronto: outro usuário não restaura', async () => {
    const botao = botaoSalvar()
    const w = criar({ host: [botao], previa: { modo: 'gravador', passos: [] } })
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home' })
    await w.avancar(1000)
    await w.disparar(botao, 'click')
    await concluir(w)
    assert.equal(salvo(w).usuario, '')
    await w.init() // u1
    assert.equal(salvo(w).usuario, 'u1')

    const outro = criar({ host: [], sessao: new Map(w.sessao), href: 'http://host/app' })
    outro.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' })
    await outro.avancar(1000)
    assert.equal(outro.sessao.has(CHAVE), false)
    assert.equal(outro.painel(PAINEL), null)
  })
})

describe('player: último passo que navega', () => {
  test('mantém "Concluir" manual, sem clique sintético nem conclusão sozinha', async () => {
    const botao = confirmar()
    const w = await tocando(tourDe(passo('confirmar')), [botao])
    await w.disparar(botao, 'click')
    botao.isConnected = false
    await w.navegar('pushState', '/destino')
    await w.avancar(30_000)

    assert.match(w.html(), /data-up-tour-finish/)
    assert.doesNotMatch(w.html(), /data-up-tour-skip-passo/)
    assert.equal(w.eventos().includes('concluido'), false)
    assert.equal(botao.cliquesSinteticos, 0)

    await w.botaoDoTour('[data-up-tour-finish]')
    await w.avancar(1000)
    assert.equal(w.eventos().filter(e => e === 'concluido').length, 1)
  })

  test('alvo que nunca apareceu não oferece "Concluir"', async () => {
    const w = await tocando(tourDe(passo('confirmar')), [])
    await w.avancar(30_000)
    assert.match(w.html(), /data-up-tour-skip-passo/)
    assert.doesNotMatch(w.html(), /data-up-tour-finish/)
  })
})

// ─── MOTOR-01D2: passo de navegação ─────────────────────────────────────────
const nav = (rota: string | null = '/app/agenda') =>
  ({ titulo: 'Ir', descricao: '', seletor_tipo: 'data_cy', seletor: '', navegacao: { v: 1, rota } })
const comNav = (rota?: string | null) => tourDe(nav(rota), passo('confirmar'))
const retomada = (sessao: Map<string, string>) => [...sessao.keys()].find(k => k.includes('tour_resume'))!

describe('player: chegada só com rota exata e alvo único', () => {
  test('rota parecida, com ID ou query não comprova; a exata avança sem clicar', async () => {
    const alvo = confirmar()
    const w = await tocando(comNav(), [alvo])
    for (const destino of ['/app/agenda-x', '/app/agenda/7', '/app/agenda?x=1', '/outra/app/agenda']) {
      await w.navegar('pushState', destino)
      assert.equal(w.snapshot().indice, 0, destino)
      assert.doesNotMatch(w.html(), /data-up-tour-next|data-up-tour-finish|data-up-tour-skip-passo/, destino)
    }
    await w.navegar('popstate', '/app/agenda')
    assert.equal(w.snapshot().indice, 1)
    assert.equal(alvo.cliquesSinteticos, 0)
    assert.doesNotMatch(JSON.stringify(w.pedidos.map(p => p.corpo)), /\/app\//)
  })

  test('rota por hash: query no hash não comprova', async () => {
    const w = await tocando(comNav('/app#/agenda'), [confirmar()])
    await w.navegar('hashchange', '#/agenda?cliente=1')
    assert.equal(w.snapshot().indice, 0)
    await w.navegar('hashchange', '#/agenda')
    assert.equal(w.snapshot().indice, 1)
  })

  test('alvo ausente ou duplicado não comprova; o único comprova', async () => {
    for (const [host, indice] of [[[], 0], [[confirmar(), confirmar()], 0], [[confirmar()], 1]] as const) {
      const w = await tocando(comNav(), [...host])
      await w.navegar('pushState', '/app/agenda')
      assert.equal(w.snapshot().indice, indice, String(host.length))
    }
  })

  test('rota não verificável não oferece continuação nem conclui', async () => {
    const w = await tocando(comNav(null), [confirmar()])
    await w.navegar('pushState', '/app/agenda')
    assert.doesNotMatch(w.html(), /data-up-tour-next|data-up-tour-finish|data-up-tour-skip-passo/)
    await w.botaoDoTour('[data-up-tour-next]') // forjado
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0)
    assert.equal(w.eventos().includes('concluido'), false)
  })

  test('10 minutos vencem só o passo de navegação', async () => {
    const w = await tocando(comNav(), [confirmar()])
    w.saltar(600_000)
    await w.avancar(500)
    assert.match(w.html(), /data-up-tour-retry/)
    await w.navegar('pushState', '/app/agenda')
    assert.equal(w.snapshot().indice, 0)
    assert.equal(w.eventos().includes('concluido'), false)

    const comum = await tocando(simples(), [excluir(), confirmar()])
    comum.saltar(700_000)
    await comum.avancar(500)
    assert.doesNotMatch(comum.html(), /data-up-tour-retry/)
  })

  test('reload e carga completa retomam; continuação vencida não', async () => {
    const primeiro = await tocando(comNav(), [confirmar()])
    const abrir = async (sessao: Map<string, string>, caminho: string, carga: Opcoes['carga']) => {
      const w = criar({ host: [confirmar()], tour: comNav(), sessao, href: 'http://host' + caminho, carga })
      await w.init()
      await w.avancar(2000)
      return w
    }
    assert.equal((await abrir(new Map(primeiro.sessao), '/app', 'reload')).snapshot().indice, 0)
    assert.equal((await abrir(new Map(primeiro.sessao), '/app/agenda', 'navigate')).snapshot().indice, 1)

    const vencida = new Map(primeiro.sessao)
    const chave = retomada(vencida)
    const dados = JSON.parse(vencida.get(chave)!)
    vencida.set(chave, JSON.stringify({ ...dados, savedAt: dados.savedAt - 660_000, navDesde: dados.navDesde - 660_000 }))
    assert.equal((await abrir(vencida, '/app/agenda', 'navigate')).snapshot().ativo, false)
  })

  test('outro usuário ou tenant não herda o passo; outra aba não é afetada', async () => {
    const primeiro = await tocando(comNav(), [confirmar()])
    for (const troca of [{ usuario_id: 'u2' }, { public_key: 'pk2' }]) {
      const w = criar({ host: [confirmar()], tour: comNav(), sessao: new Map(primeiro.sessao), href: 'http://host/app/agenda' })
      w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1', ...troca })
      await w.avancar(2000)
      assert.equal(w.snapshot().ativo, false, JSON.stringify(troca))
    }
    const outraAba = await tocando(comNav(), [confirmar()])
    await primeiro.navegar('pushState', '/app/agenda')
    assert.equal(primeiro.snapshot().indice, 1)
    assert.equal(outraAba.snapshot().indice, 0)

    outraAba.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u2' })
    await outraAba.avancar(1000)
    await outraAba.navegar('pushState', '/app/agenda')
    assert.equal(outraAba.snapshot().ativo, false)
  })

  test('prévia simula a navegação sem nenhum evento', async () => {
    const w = criar({ host: [confirmar()], previa: { modo: 'previa', passos: [{ ...nav(), ordem: 0 }, { ...passo('confirmar'), ordem: 1 }] } })
    await w.init()
    await w.avancar(1000)
    if (w.html().includes('data-up-tour-intro-comecar')) await w.botaoDoTour('[data-up-tour-intro-comecar]')
    await w.avancar(1000)
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.deepEqual(w.eventos(), [])
  })
})

describe('gravador: sugestão de navegação sem atribuir ao clique errado', () => {
  const novo = () => h('button', { 'data-cy': 'btn-novo' })
  const filtros = () => h('button', { 'data-cy': 'btn-filtros' })
  const abrir = async (host: No[], opcoes: Partial<Opcoes> = {}) => {
    const w = criar({ host, href: 'http://host/app#userpulse_autorizacao_tour=tk.sintetico', previa: { modo: 'gravador', passos: [], navegacao: true }, ...opcoes })
    await w.init()
    return w
  }
  const rotas = (w: Widget) => w.gravado().passos.map(p => [p.seletor, p.navegacao?.rota])

  test('pushState logo após o clique fica no passo; cada clique recebe a sua tela', async () => {
    const [a, b] = [novo(), filtros()]
    const w = await abrir([a, b])
    await w.disparar(a, 'click')
    await w.navegar('pushState', '/app/agenda')
    await w.disparar(b, 'click')
    await w.navegar('pushState', '/app')
    assert.deepEqual(rotas(w), [['btn-novo', '/app/agenda'], ['btn-filtros', '/app']])
  })

  test('voltar e avançar do navegador nunca entram no clique, nem logo depois dele', async () => {
    const a = novo()
    const w = await abrir([a])
    await w.disparar(a, 'click')
    await w.navegar('popstate', '/app/inicio')
    assert.deepEqual(rotas(w), [['btn-novo', undefined], ['', '/app/inicio']])
    assert.equal(w.gravado().passos[1].titulo, 'Mude de tela')
    await w.navegar('popstate', '/app') // avançar em seguida: a mesma espera, não duas
    assert.deepEqual(rotas(w), [['btn-novo', undefined], ['', '/app']])
  })

  test('clique não gravado ou antigo não recebe a navegação', async () => {
    const [a, solto] = [novo(), h('div')]
    const w = await abrir([a, solto])
    await w.disparar(a, 'click')
    await w.disparar(solto, 'click')
    await w.navegar('pushState', '/app/agenda')
    assert.deepEqual(rotas(w), [['btn-novo', undefined], ['', '/app/agenda']])

    const antigo = novo()
    const depois = await abrir([antigo])
    await depois.disparar(antigo, 'click')
    await depois.avancar(4000)
    await depois.navegar('pushState', '/app/agenda')
    assert.deepEqual(rotas(depois), [['btn-novo', undefined], ['', '/app/agenda']])
  })

  test('carga completa: por link fica no clique; voltar/avançar não', async () => {
    for (const [carga, esperado] of [
      ['navigate', [['btn-novo', '/app/agenda']]], ['back_forward', [['btn-novo', undefined], ['', '/app/agenda']]],
    ] as const) {
      const a = novo()
      const antes = await abrir([a])
      await antes.disparar(a, 'click')
      antes.sair()
      const depois = await abrir([], { sessao: new Map(antes.sessao), carga, href: 'http://host/app/agenda' })
      await depois.avancar(1000)
      assert.deepEqual(rotas(depois), esperado, carga)
    }
  })

  test('endereço com nome ou ID vira rota nula, sem vazar', async () => {
    const a = novo()
    const w = await abrir([a])
    await w.disparar(a, 'click')
    await w.navegar('pushState', '/pacientes/maria-souza')
    assert.deepEqual(w.gravado().passos[0].navegacao, { v: 1, rota: null })
    assert.doesNotMatch(JSON.stringify([...w.sessao]), /maria|souza/i)
  })

  test('recurso desligado (servidor não anuncia): nenhum passo nem campo novo', async () => {
    const a = novo()
    const w = await abrir([a], { previa: { modo: 'gravador', passos: [] } })
    await w.disparar(a, 'click')
    await w.navegar('pushState', '/app/agenda')
    await w.navegar('popstate', '/app')
    assert.deepEqual(rotas(w), [['btn-novo', undefined]])
  })
})

// ─── MOTOR-01D3: navegações consecutivas comprovadas pela transição ─────────
// Cenário do relato: Relatórios > Dashboard > item que navega, Voltar imediato e Atendimento.
const HOME = '/app/home'
const DASH = '/app/relatorios/dashboard'
const transicao = (origem: string | null, rota: string | null, seletor = '') =>
  ({ titulo: 'Ir', descricao: '', seletor_tipo: 'data_cy', seletor, navegacao: { v: 2, origem, rota } })
const ida = () => transicao(HOME, DASH, 'geral')
const volta = () => transicao(DASH, HOME)
const relato = () => tourDe(passo('menu-relatorios', { acao_ao_avancar: 'clicar_elemento' }), ida(), volta(), passo('atendimento', { politica_alvo: 1 }))
const cadeia = () => tourDe(ida(), volta(), passo('atendimento', { politica_alvo: 1 }))
const botaoCy = (cy: string) => h('button', { 'data-cy': cy })
const telaRelato = () => ['menu-relatorios', 'geral', 'atendimento'].map(botaoCy)

async function noTour(tour: unknown, opcoes: Partial<Opcoes> = {}) {
  const w = criar({ host: telaRelato(), tour, href: 'http://host' + HOME, ...opcoes })
  await w.init()
  await w.iniciar()
  assert.equal(w.snapshot().ativo, true, 'pré-condição: tour ativo')
  return w
}
const semConclusao = (w: Widget) => {
  assert.equal(w.eventos().includes('concluido'), false)
  assert.doesNotMatch(w.html(), /data-up-tour-finish|data-up-tour-skip-passo/)
}

describe('player: navegações consecutivas (MOTOR-01D3)', () => {
  test('ida e volta imediata, sem alvo intermediário, chega ao Atendimento sem clique sintético', async () => {
    const host = telaRelato()
    const w = await noTour(relato(), { host })
    await w.disparar(host[0], 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    w.jaNavegar('pushState', DASH)
    w.jaNavegar('popstate', HOME)
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 3)
    assert.deepEqual(host.map(n => n.cliquesSinteticos), [0, 0, 0])
    assert.equal(w.eventos().includes('concluido'), false)
    assert.doesNotMatch(JSON.stringify(w.pedidos.map(p => p.corpo)), /\/app\//)
  })

  test('cada transição exige a própria prova: a primeira não vale para a segunda', async () => {
    const w = await noTour(cadeia())
    await w.navegar('pushState', DASH)
    assert.equal(w.snapshot().indice, 1)
    await w.navegar('pushState', '/app/agenda')
    await w.navegar('pushState', HOME) // chegou à tela certa por outro caminho
    assert.equal(w.snapshot().indice, 1)
    assert.match(w.html(), /não vi a mudança acontecer/)
    semConclusao(w)
    await w.navegar('pushState', DASH)
    await w.navegar('popstate', HOME)
    assert.equal(w.snapshot().indice, 2)
  })

  test('já estar no destino não avança; refazer o caminho recupera', async () => {
    const w = await noTour(cadeia(), { href: 'http://host' + DASH })
    await w.avancar(2000)
    assert.equal(w.snapshot().indice, 0)
    assert.match(w.html(), /não vi a mudança acontecer/)
    semConclusao(w)
    await w.navegar('popstate', HOME)
    await w.navegar('pushState', DASH)
    assert.equal(w.snapshot().indice, 1)
  })

  test('rota errada, parecida, com query, com ID ou só replaceState não comprovam', async () => {
    for (const caminho of [['/app/agenda', DASH], [DASH + '-x'], [DASH + '?x=1'], [DASH + '/7']]) {
      const w = await noTour(cadeia())
      for (const destino of caminho) await w.navegar('pushState', destino)
      assert.equal(w.snapshot().indice, 0, caminho.join(' > '))
      semConclusao(w)
    }
    const w = await noTour(cadeia())
    await w.navegar('replaceState', DASH)
    assert.equal(w.snapshot().indice, 0)
  })

  test('redirecionamento (push + replace) e rota por hash contam como uma transição', async () => {
    const w = await noTour(cadeia())
    w.jaNavegar('pushState', '/app/relatorios')
    await w.navegar('replaceState', DASH)
    assert.equal(w.snapshot().indice, 1)

    const hash = await noTour(tourDe(transicao('/app#/home', '/app#/dashboard'), transicao('/app#/dashboard', '/app#/home'), passo('atendimento')),
      { href: 'http://host/app#/home' })
    hash.jaNavegar('popstate', '/app#/dashboard')
    hash.jaNavegar('popstate', '/app#/home')
    await hash.avancar(1000)
    assert.equal(hash.snapshot().indice, 2)
  })

  test('roteador que o widget não intercepta: ida e volta rápida não avança; devagar o poll enxerga', async () => {
    const w = await noTour(cadeia())
    w.jaNavegar('silencioso', DASH)
    w.jaNavegar('silencioso', HOME)
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0)
    w.jaNavegar('silencioso', DASH)
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
  })

  test('alvo final ausente ou duplicado não é pulado; prazo vencido não avança', async () => {
    for (const alvos of [[botaoCy('geral')], [botaoCy('geral'), botaoCy('atendimento'), botaoCy('atendimento')]]) {
      const w = await noTour(cadeia(), { host: alvos })
      await w.navegar('pushState', DASH)
      await w.navegar('popstate', HOME)
      assert.equal(w.snapshot().indice, 1)
      semConclusao(w)
    }
    const vencido = await noTour(cadeia())
    vencido.saltar(600_000)
    await vencido.avancar(500)
    await vencido.navegar('pushState', DASH)
    assert.equal(vencido.snapshot().indice, 0)
    assert.match(vencido.html(), /data-up-tour-retry/)
  })

  test('carga completa: só com saída registrada da origem, recente, e nunca em reload ou aba copiada', async () => {
    const primeiro = await noTour(cadeia())
    const copiada = new Map(primeiro.sessao) // aba duplicada: não houve pagehide
    primeiro.sair()
    const abrir = async (sessao: Map<string, string>, caminho: string, carga: Opcoes['carga'], referrer = 'http://host' + HOME) => {
      const w = criar({ host: telaRelato(), tour: cadeia(), sessao, href: 'http://host' + caminho, carga, referrer })
      await w.init()
      await w.avancar(2000)
      return w
    }
    const chave = retomada(primeiro.sessao)
    const velha = new Map(primeiro.sessao)
    const dados = JSON.parse(velha.get(chave)!)
    velha.set(chave, JSON.stringify({ ...dados, navSaida: { ...dados.navSaida, em: dados.navSaida.em - 30_000 } }))

    assert.equal((await abrir(copiada, DASH, 'navigate')).snapshot().indice, 0, 'aba copiada')
    assert.equal((await abrir(velha, DASH, 'navigate')).snapshot().indice, 0, 'saída antiga')
    assert.equal((await abrir(new Map(primeiro.sessao), DASH, 'reload')).snapshot().indice, 0, 'reload')
    assert.equal((await abrir(new Map(primeiro.sessao), '/app/agenda', 'navigate')).snapshot().indice, 0, 'destino errado')

    // Página sem o widget no meio, referrer ausente, reduzido ou com query: não comprova.
    for (const referrer of ['http://host/app/agenda', '', 'http://host/', 'http://host' + HOME + '?x=1', 'http://outro' + HOME]) {
      assert.equal((await abrir(new Map(primeiro.sessao), DASH, 'navigate', referrer)).snapshot().indice, 0, 'referrer ' + referrer)
    }
    const outroSistema = criar({ host: telaRelato(), tour: cadeia(), sessao: new Map(primeiro.sessao), href: 'http://host' + DASH, referrer: 'http://host' + HOME })
    outroSistema.up.init({ public_key: 'pk', sistema: 'crm', tela: 'home', usuario_id: 'u1' })
    await outroSistema.avancar(2000)
    assert.equal(outroSistema.snapshot().indice, 0, 'outro sistema')

    const segundo = await abrir(new Map(primeiro.sessao), DASH, 'navigate')
    assert.equal(segundo.snapshot().indice, 1)
    assert.doesNotMatch(JSON.stringify([...segundo.sessao]), /navSaida|http:\/\/host/)
    segundo.sair()
    assert.equal((await abrir(new Map(segundo.sessao), HOME, 'back_forward', 'http://host' + DASH)).snapshot().indice, 1, 'Voltar não comprova')
    assert.equal((await abrir(new Map(segundo.sessao), HOME, 'navigate', 'http://host' + DASH)).snapshot().indice, 2)
  })

  test('restaurada do cache: não comprova transição e não ressuscita progresso encerrado', async () => {
    const primeiro = await noTour(cadeia())
    primeiro.sair()
    const segundo = criar({ host: telaRelato(), tour: cadeia(), sessao: primeiro.sessao, href: 'http://host' + DASH, referrer: 'http://host' + HOME })
    await segundo.init()
    await segundo.avancar(2000)
    assert.equal(segundo.snapshot().indice, 1)
    segundo.sair()
    await primeiro.restaurar(HOME)
    assert.equal(primeiro.snapshot().indice, 1)
    assert.match(primeiro.html(), /não vi a mudança acontecer/)

    primeiro.sessao.delete(retomada(primeiro.sessao))
    await primeiro.restaurar(HOME)
    assert.equal(primeiro.snapshot().ativo, false)
  })

  const comAcao = () => tourDe(passo('menu-relatorios'), transicao(HOME, DASH), passo('atendimento'))

  test('rota visitada antes da ação no passo anterior não vale', async () => {
    const w = await noTour(comAcao())
    await w.navegar('pushState', DASH)
    await w.navegar('pushState', HOME)
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    await w.navegar('pushState', DASH)
    assert.equal(w.snapshot().indice, 2)
  })

  test('navegação logo após a ação vale; atrasada em relação a ela, não', async () => {
    const rapido = telaRelato()
    const w = await noTour(comAcao(), { host: rapido })
    await w.disparar(rapido[0], 'click')
    await w.navegar('pushState', DASH)
    assert.equal(w.snapshot().indice, 2)

    const lento = telaRelato()
    const atrasado = await noTour(comAcao(), { host: lento })
    await atrasado.disparar(lento[0], 'click')
    atrasado.saltar(6000)
    await atrasado.navegar('pushState', DASH)
    await atrasado.botaoDoTour('[data-up-tour-next]')
    await atrasado.avancar(1000)
    assert.equal(atrasado.snapshot().indice, 1)
    assert.match(atrasado.html(), /não vi a mudança acontecer/)
  })

  test('prova vence e é perdida ao sair do destino antes de ser usada', async () => {
    for (const depois of ['vencer', 'sair']) {
      const alvos = [botaoCy('atendimento'), botaoCy('atendimento')]
      const w = await noTour(tourDe(transicao(HOME, DASH), passo('atendimento', { politica_alvo: 1 })), { host: alvos })
      await w.navegar('pushState', DASH)
      assert.equal(w.snapshot().indice, 0, 'alvo repetido')
      if (depois === 'vencer') w.saltar(16_000)
      else { await w.navegar('pushState', '/app/agenda'); await w.navegar('pushState', DASH) }
      alvos[1].isConnected = false
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, 0, depois)
    }
  })

  test('transição já usada não vale de novo; replaceState tardio não completa outra', async () => {
    const w = await noTour(tourDe(transicao(HOME, DASH), transicao(DASH, HOME), transicao(HOME, DASH), passo('atendimento')))
    await w.navegar('pushState', DASH)
    await w.navegar('popstate', HOME)
    assert.equal(w.snapshot().indice, 2)
    await w.navegar('pushState', DASH)
    assert.equal(w.snapshot().indice, 3)

    const tardio = await noTour(cadeia())
    await tardio.navegar('pushState', '/app/agenda')
    tardio.saltar(5000)
    await tardio.navegar('replaceState', DASH)
    assert.equal(tardio.snapshot().indice, 0)
  })
})

describe('gravador e player: o relato de ponta a ponta (MOTOR-01D3)', () => {
  const tela = () => ['menu-relatorios', 'menu-dashboard', 'btn-dashboard', 'menu-pacientes'].map(botaoCy)
  const gravadorNav = async (host: No[], transicaoLigada = true, caminho = HOME) => {
    const w = criar({
      host, href: 'http://host' + caminho + '#userpulse_autorizacao_tour=tk.sintetico',
      previa: { modo: 'gravador', passos: [], navegacao: true, transicao: transicaoLigada },
    })
    await w.init()
    return w
  }
  const exportar = async (w: Widget) => { await concluir(w); return JSON.parse(exportado(w)!).tour.passos as any[] }
  async function gravarRelato(transicaoLigada = true) {
    const host = tela()
    const w = await gravadorNav(host, transicaoLigada)
    for (const item of host.slice(0, 3)) { await w.disparar(item, 'click'); await w.avancar(1000) }
    w.jaNavegar('pushState', DASH)
    await w.avancar(1) // bem antes do poll de 500 ms
    w.jaNavegar('popstate', HOME)
    await w.avancar(1000)
    await w.disparar(host[3], 'click')
    await w.avancar(1000)
    return exportar(w)
  }

  test('grava navegando normalmente, exporta v2 e o player reproduz', async () => {
    const passos = await gravarRelato()
    assert.deepEqual(passos.map(p => p.navegacao ?? null),
      [null, null, { v: 2, origem: HOME, rota: DASH }, { v: 2, origem: DASH, rota: HOME }, null])

    const host = tela()
    const w = await noTour(tourDe(...passos), { host })
    for (const [i, item] of host.slice(0, 2).entries()) {
      await w.disparar(item, 'click')
      await w.avancar(1000)
      if (w.snapshot().indice === i) { await w.botaoDoTour('[data-up-tour-next]'); await w.avancar(1000) }
    }
    assert.equal(w.snapshot().indice, 2)
    w.jaNavegar('pushState', DASH)
    w.jaNavegar('popstate', HOME)
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 4)
    assert.deepEqual(host.map(n => n.cliquesSinteticos), [0, 0, 0, 0])
  })

  test('servidor sem a capacidade anunciada: o gravador continua emitindo v1', async () => {
    const passos = await gravarRelato(false)
    assert.deepEqual(passos.map(p => p.navegacao?.v), [undefined, undefined, 1, 1, undefined])
  })

  test('link de hash (popstate): ida e volta não se fundem em uma espera só', async () => {
    const [a, b] = [botaoCy('menu-relatorios'), botaoCy('menu-pacientes')]
    const w = await gravadorNav([a, b])
    await w.disparar(a, 'click')
    await w.navegar('popstate', DASH)
    await w.navegar('popstate', HOME)
    await w.disparar(b, 'click')
    assert.deepEqual((await exportar(w)).map(p => p.navegacao ?? null),
      [null, { v: 2, origem: HOME, rota: DASH }, { v: 2, origem: DASH, rota: HOME }, null])
  })

  test('A>B>C separados continuam três navegações; redirecionamento e replaceState não viram etapa', async () => {
    const [a, b] = [botaoCy('menu-relatorios'), botaoCy('menu-pacientes')]
    const w = await gravadorNav([a, b])
    await w.disparar(a, 'click')
    await w.navegar('pushState', DASH)
    await w.navegar('pushState', '/app/agenda')
    await w.navegar('pushState', HOME)
    await w.disparar(b, 'click')
    assert.deepEqual((await exportar(w)).map(p => p.navegacao ?? null), [
      { v: 2, origem: HOME, rota: DASH }, { v: 2, origem: DASH, rota: '/app/agenda' }, { v: 2, origem: '/app/agenda', rota: HOME }, null])

    for (const mesmoCiclo of [true, false]) {
      const [c, d] = [botaoCy('menu-relatorios'), botaoCy('menu-pacientes')]
      const r = await gravadorNav([c, d])
      await r.disparar(c, 'click')
      if (mesmoCiclo) r.jaNavegar('pushState', '/app/relatorios')
      else await r.navegar('pushState', '/app/relatorios')
      await r.navegar('replaceState', DASH)
      await r.navegar('pushState', HOME)
      await r.disparar(d, 'click')
      assert.deepEqual((await exportar(r)).map(p => p.navegacao ?? null),
        [{ v: 2, origem: HOME, rota: DASH }, { v: 2, origem: DASH, rota: HOME }, null], String(mesmoCiclo))
    }

    const [e, f] = [botaoCy('menu-relatorios'), botaoCy('menu-pacientes')]
    const tardio = await gravadorNav([e, f])
    await tardio.disparar(e, 'click')
    await tardio.navegar('pushState', DASH)
    await tardio.avancar(5000)
    await tardio.navegar('replaceState', '/app/agenda')
    await tardio.disparar(f, 'click')
    assert.deepEqual((await exportar(tardio)).map(p => p.navegacao ?? null), [{ v: 1, rota: DASH }, null])
  })

  test('origem com nome ou ID vira null, sem vazar', async () => {
    const [a, b] = [botaoCy('menu-relatorios'), botaoCy('menu-pacientes')]
    const w = await gravadorNav([a, b], true, '/pacientes/maria-souza')
    await w.disparar(a, 'click')
    await w.navegar('pushState', DASH)
    await w.navegar('popstate', HOME)
    await w.disparar(b, 'click')
    const passos = await exportar(w)
    assert.deepEqual(passos[0].navegacao, { v: 2, origem: null, rota: DASH })
    assert.doesNotMatch(JSON.stringify([passos, [...w.sessao]]), /maria|souza/i)
  })
})

// ─── Jornada ativa: passo de interação não se pula ──────────────────────────
describe('jornada ativa: Próximo não substitui a ação da pessoa', () => {
  const novo = () => h('button', { 'data-cy': 'btn-novo' }, [], 'Novo agendamento')
  const profissional = () => h('div', { 'data-cy': 'profissional' })
  const agendamento = () => tourDe(
    passo('btn-novo', { modo_avanco_interacao: 'ao_clicar' }),
    passo('profissional', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: '.escolhido' }),
    passo('confirmar'),
  )

  // Entrada real: abrirJornadas() → clique na etapa. Sem autorização nem modo de teste.
  async function naJornada(tour: ReturnType<typeof tourDe>, host: No[]) {
    const jornada = {
      id: 'j1', titulo: 'Jornada', progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 1 },
      blocos: [{ id: 'b1', titulo: 'Pacote', ativo: true, ordem: 0, progresso: { concluido: false, etapas_concluidas: 0, etapas_total: 1 }, etapas: [{ id: 'e1', tipo: 'tour', titulo: 'Tour', status: 'pendente', tour }] }],
    }
    const w = criar({ host, jornada })
    await w.init()
    w.up.abrirJornadas()
    await w.avancar(1000)
    w.clicarNaEtapa()
    await w.avancar(1000)
    if (w.html().includes('data-up-tour-intro-comecar')) await w.botaoDoTour('[data-up-tour-intro-comecar]')
    await w.avancar(1000)
    assert.equal(w.snapshot().ativo, true, 'pré-condição: tour da jornada ativo')
    assert.equal(w.snapshot().preview, false)
    return w
  }
  const LIBERA = /data-up-tour-next|data-up-tour-finish|data-up-tour-skip-passo/
  const forcar = async (w: Widget) => {
    for (const botao of ['next', 'finish', 'skip-passo']) await w.botaoDoTour(`[data-up-tour-${botao}]`)
    await w.avancar(1000)
  }

  test('sem o clique real não passa; depois dele avança; Voltar pede a ação de novo', async () => {
    const botao = novo()
    const w = await naJornada(agendamento(), [botao, profissional(), confirmar()])
    assert.doesNotMatch(w.html(), LIBERA)
    assert.match(w.html(), /Clique no elemento destacado/)
    await forcar(w)
    await w.disparar(botao, 'click', false)
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 0)

    await w.disparar(botao, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.doesNotMatch(w.html(), LIBERA)

    await w.botaoDoTour('[data-up-tour-back]')
    await w.avancar(3000)
    assert.equal(w.snapshot().indice, 0)
    assert.doesNotMatch(w.html(), LIBERA)
    await forcar(w)
    assert.equal(w.snapshot().indice, 0)

    await w.disparar(botao, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.equal(botao.cliquesSinteticos, 0)
    assert.equal(w.eventos().includes('concluido'), false)
  })

  test('confirmação já visível sem gesto não libera; com gesto libera "Próximo" sem avançar sozinho', async () => {
    const [botao, campo] = [novo(), profissional()]
    const w = await naJornada(agendamento(), [botao, campo, confirmar(), h('div', { class: 'escolhido' })])
    await w.disparar(botao, 'click')
    await w.avancar(3000)
    assert.equal(w.snapshot().indice, 1)
    assert.doesNotMatch(w.html(), LIBERA)
    await forcar(w)
    assert.equal(w.snapshot().indice, 1)

    await w.disparar(campo, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.match(w.html(), /data-up-tour-next/)
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 2)
  })

  test('alvo ausente não oferece pular para o passo dependente', async () => {
    const w = await naJornada(agendamento(), [profissional(), confirmar()])
    await w.avancar(30_000)
    assert.doesNotMatch(w.html(), LIBERA)
    await forcar(w)
    assert.equal(w.snapshot().indice, 0)
  })

  test('última etapa não conclui sem a ação; "Pular" encerra sem contar conclusão', async () => {
    const w = await naJornada(tourDe(passo('btn-novo', { modo_avanco_interacao: 'ao_clicar' })), [novo()])
    assert.doesNotMatch(w.html(), LIBERA)
    await forcar(w)
    await w.botaoDoTour('[data-up-tour-skip]')
    assert.equal(w.snapshot().ativo, false)
    assert.equal(w.eventos().includes('concluido'), false)
    assert.ok(w.eventos().includes('pulado'))
  })

  test('ao_alterar_valor e ao_sumir esperam a ação', async () => {
    const campo = h('input', { 'data-cy': 'btn-novo' })
    const valor = await naJornada(tourDe(passo('btn-novo', { modo_avanco_interacao: 'ao_alterar_valor' }), passo('confirmar')), [campo, confirmar()])
    assert.doesNotMatch(valor.html(), LIBERA)
    await forcar(valor)
    assert.equal(valor.snapshot().indice, 0)
    await valor.disparar(campo, 'change')
    await valor.avancar(1000)
    assert.equal(valor.snapshot().indice, 1)

    const botao = novo()
    const carregando = h('div', { class: 'carregando' })
    const sumir = await naJornada(tourDe(passo('btn-novo', { modo_avanco_interacao: 'ao_sumir_elemento', seletor_confirmacao: '.carregando' }), passo('confirmar')), [botao, carregando, confirmar()])
    await forcar(sumir)
    await sumir.disparar(botao, 'click')
    await sumir.avancar(1000)
    assert.equal(sumir.snapshot().indice, 0)
    assert.doesNotMatch(sumir.html(), LIBERA)
    carregando.isConnected = false
    await sumir.avancar(1000)
    assert.equal(sumir.snapshot().indice, 1)
  })

  test('configuração legada que o alvo não observa continua manual', async () => {
    for (const extra of [{ modo_avanco_interacao: 'ao_clicar' }, { modo_avanco_interacao: 'ao_aparecer_elemento' }, {}]) {
      const campo = h('input', { 'data-cy': 'btn-novo' })
      const w = await naJornada(tourDe(passo('btn-novo', extra), passo('confirmar')), [campo, confirmar()])
      await w.botaoDoTour('[data-up-tour-next]')
      await w.avancar(1000)
      assert.equal(w.snapshot().indice, 1, JSON.stringify(extra))
    }
  })

  test('prévia de revisão simula, com rótulo explícito', async () => {
    const w = criar({ host: [novo(), profissional(), confirmar()] })
    await w.init()
    w.up._internal.iniciarTour(agendamento(), true, true, false)
    await w.avancar(1000)
    assert.match(w.html(), /Simular avanço/)
    assert.match(w.html(), /nada é feito no sistema/)
    await w.botaoDoTour('[data-up-tour-next]')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.deepEqual(w.eventos(), [])
  })
})
