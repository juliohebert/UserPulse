import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// Passo de clique com o alvo sob outra camada do host: widget.js real via vm sobre um host fictício mínimo.
// Não prova layout nem hit-test real do navegador.
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const AVISO_COBERTO = /O item destacado está coberto/
const PEDE_CLIQUE = /Clique no elemento destacado/

class No {
  nodeType = 1
  tagName: string
  parentElement: No | null = null
  textContent = ''
  isConnected = true
  cliques = 0
  rolagens = 0
  caixa = { top: 10, left: 10, width: 40, height: 20, bottom: 30, right: 50 }
  ouvintes: Record<string, Array<(e: any) => void>> = {}
  constructor(tag: string, public attrs: Record<string, string> = {}) { this.tagName = tag.toUpperCase() }
  get id() { return this.attrs.id ?? '' }
  get disabled() { return false }
  get isContentEditable() { return false }
  getAttribute(n: string) { return n in this.attrs ? this.attrs[n] : null }
  hasAttribute(n: string) { return n in this.attrs }
  getBoundingClientRect() { return this.caixa }
  scrollIntoView() { this.rolagens++ }
  contains(no: unknown) { return no === this }
  addEventListener(t: string, fn: (e: any) => void) { (this.ouvintes[t] ??= []).push(fn) }
  removeEventListener(t: string, fn: (e: any) => void) { this.ouvintes[t] = (this.ouvintes[t] ?? []).filter(f => f !== fn) }
  matches(seletor: string) {
    const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(seletor.trim())
    return Boolean(m && this.attrs[m[1]] === m[2])
  }
  closest(seletor: string): No | null { return this.matches(seletor) ? this : null }
  click() { this.cliques++ }
  disparar(tipo: string) {
    for (const fn of [...(this.ouvintes[tipo] ?? [])]) fn({ type: tipo, target: this, isTrusted: true })
  }
}

async function montar(o: { coberto?: boolean; foraDaTela?: boolean } = {}) {
  const alvo = new No('button', { 'data-cy': 'btn-novo' })
  if (o.foraDaTela) alvo.caixa = { top: 2000, left: 10, width: 40, height: 20, bottom: 2020, right: 50 }
  const breadcrumb = new No('nz-breadcrumb')
  const estado = { coberto: Boolean(o.coberto) }
  const timers = new Map<number, { cb: () => void; em: number; intervalo?: number }>()
  const ouvintesJanela: Record<string, Array<() => void>> = {}
  const els: any[] = []
  let agora = Date.now(), seq = 0
  const buscar = (s: string) => [alvo].filter(n => n.matches(s))
  const criarElemento = () => {
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', offsetHeight: 200, offsetWidth: 300,
      style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, appendChild() {},
      focus() {}, contains: () => false, closest: () => null, remove() { el.removido = true },
      querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => alvo.caixa,
    }
    els.push(el)
    return el
  }
  const root = () => els.filter(e => e.id === 'userpulse-tour-root' && !e.removido).at(-1)
  const url = new URL('http://host/app')
  const storage = () => { const d = new Map<string, string>(); return { getItem: (k: string) => d.get(k) ?? null, setItem: (k: string, v: string) => { d.set(k, v) }, removeItem: (k: string) => { d.delete(k) } } }
  class Data extends Date { static now() { return agora } }
  const history = { state: null, back() {}, pushState() {}, replaceState() {} }
  const sandbox: any = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, URL, URLSearchParams, history, Element: No, Date: Data,
    MutationObserver: class { observe() {} disconnect() {} }, navigator: { userAgent: 'node:test' },
    fetch: (u: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.includes('candidatas') ? [] : {}), text: () => Promise.resolve('') }),
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete', referrer: '',
      body: { appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { setProperty() {}, removeProperty() {} }, clientWidth: 1024, clientHeight: 768 },
      createElement: criarElemento, addEventListener() {}, removeEventListener() {},
      getElementById: (id: string) => els.filter(e => e.id === id && !e.removido).at(-1) ?? null,
      querySelector: (s: string) => buscar(s)[0] ?? null, querySelectorAll: buscar,
      // O overlay do próprio tour fica sempre no topo, como no navegador; fora da viewport não há nada sob o ponto.
      elementsFromPoint: (_x: number, y: number) => {
        if (y > 768) return []
        const proprio = root()
        return [...(proprio ? [proprio] : []), ...(estado.coberto ? [breadcrumb] : []), alvo]
      },
    },
  }
  sandbox.window = {
    location: url, history, sessionStorage: storage(), localStorage: storage(), navigator: sandbox.navigator,
    addEventListener(t: string, fn: () => void) { (ouvintesJanela[t] ??= []).push(fn) }, removeEventListener() {},
    innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    setTimeout: (cb: () => void, ms = 0) => { timers.set(++seq, { cb, em: agora + ms }); return seq },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: (cb: () => void, ms = 1) => { timers.set(++seq, { cb, em: agora + ms, intervalo: ms }); return seq },
    clearInterval: (id: number) => { timers.delete(id) },
    requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto', position: 'static' }),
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
      const prox = [...timers].filter(([, t]) => t.em <= fim).sort((a, b) => a[1].em - b[1].em)[0]
      if (!prox) break
      const [id, t] = prox
      agora = Math.max(agora, t.em)
      if (t.intervalo) t.em += t.intervalo; else timers.delete(id)
      t.cb()
      await drenar()
    }
    agora = fim
  }

  up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' })
  await avancar(1000)
  const passo = (titulo: string) => ({ titulo, descricao: '', seletor_tipo: 'data_cy', seletor: 'btn-novo', modo_avanco_interacao: 'ao_clicar' })
  up._internal.iniciarTour({ id: 't1', slug: 't1', titulo: 'Tour', sistema: 'erp', passos: [passo('um'), passo('dois')] }, true, false, false)
  await avancar(1000)

  return {
    alvo, estado, avancar,
    html: () => (root()?.innerHTML ?? '') as string,
    indice: () => up._internal.tourGetTestSnapshot().indice as number,
    async redimensionar() { for (const fn of ouvintesJanela.resize ?? []) fn(); await drenar() },
  }
}

describe('tour: alvo de clique coberto', () => {
  test('alvo livre (o overlay do tour não conta) pede o clique e avança com ele', async () => {
    const w = await montar()
    assert.match(w.html(), PEDE_CLIQUE)
    assert.doesNotMatch(w.html(), AVISO_COBERTO)
    w.alvo.disparar('click')
    await w.avancar(1000)
    assert.equal(w.indice(), 1)
  })

  test('alvo coberto não pede clique, não clica e não avança, mesmo depois da janela de vigia', async () => {
    const w = await montar({ coberto: true })
    await w.avancar(20_000)
    assert.match(w.html(), AVISO_COBERTO)
    assert.doesNotMatch(w.html(), PEDE_CLIQUE)
    assert.deepEqual([w.alvo.cliques, w.indice()], [0, 0])
  })

  test('liberado sem o alvo se mexer: volta a pedir o clique', async () => {
    const w = await montar({ coberto: true })
    await w.avancar(20_000)
    w.estado.coberto = false
    await w.avancar(5000)
    assert.match(w.html(), PEDE_CLIQUE)
    assert.doesNotMatch(w.html(), AVISO_COBERTO)
  })

  test('redimensionar cobre e libera o aviso', async () => {
    const w = await montar()
    for (const coberto of [true, false]) {
      w.estado.coberto = coberto
      await w.redimensionar()
      assert.equal(AVISO_COBERTO.test(w.html()), coberto)
    }
  })

  test('alvo fora da viewport não é tratado como coberto e continua sendo rolado', async () => {
    const w = await montar({ coberto: true, foraDaTela: true })
    assert.doesNotMatch(w.html(), AVISO_COBERTO)
    assert.ok(w.alvo.rolagens > 0)
  })
})
