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
interface Opcoes { host?: No[]; sessao?: Map<string, string>; href?: string; tour?: unknown; previa?: { modo: string; passos: unknown[]; navegacao?: boolean }; carga?: 'navigate' | 'reload' | 'back_forward' }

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
      if (endereco.includes('/autorizacao/')) {
        const { modo, passos, navegacao } = opcoes.previa!
        return responder({
          modo, sistema: 'erp', expira_em: futuro(), ...(navegacao && { navegacao: true }),
          rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos },
          sessao: { token: 'sessao.sintetica', expira_em: futuro() },
        })
      }
      if (endereco.includes('/api/widget/tour?')) return responder(opcoes.tour)
      return responder(endereco.includes('candidatas') ? [] : {})
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete',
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
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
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

  return {
    up, sessao, pedidos, body, avancar, disparar, botaoDoTour,
    confirmar: (resposta: boolean) => { confirma = resposta },
    // SPA troca o endereço e a aba sai antes de o poll do gravador rodar.
    trocarEnderecoESair: (destino: string) => { ir(destino); for (const fn of daJanela.pagehide ?? []) fn() },
    sair: () => { for (const fn of daJanela.pagehide ?? []) fn() },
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
    assert.match(w.html(), /Pular passo/)
    assert.doesNotMatch(w.html(), /data-up-tour-next/)

    await w.botaoDoTour('[data-up-tour-next]') // forjado: o botão nem é renderizado
    await w.avancar(1000)
    assert.equal(item.cliquesSinteticos, 0)
    assert.equal(w.snapshot().indice, 0)

    await w.disparar(item, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
    assert.equal(item.cliquesSinteticos, 0)
  })

  test('elemento que aparece sem o usuário agir não avança', async () => {
    const tour = tourDe(passo('menu-excluir', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: '[data-cy="confirmar"]' }), passo('confirmar'))
    const item = excluir()
    const w = await tocando(tour, [item, confirmar()])
    await w.avancar(3000)
    assert.equal(w.snapshot().indice, 0)
    await w.disparar(item, 'click')
    await w.avancar(1000)
    assert.equal(w.snapshot().indice, 1)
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
    assert.equal(w.snapshot().indice, 1)
    await w.botaoDoTour('[data-up-tour-finish]')
    await w.avancar(1000)
    assert.equal(item.cliquesSinteticos, 0)
    assert.deepEqual(w.eventos(), [])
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
