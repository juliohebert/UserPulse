import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// Navegação assistida: widget.js real via vm sobre um host fictício mínimo (sem rede).
// Não prova layout, CSS nem hit-test real: isso é do web/scripts/tour-assistida-browser.mjs.
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const CAIXA = { top: 10, left: 10, width: 40, height: 20, bottom: 30, right: 50 }

class No {
  nodeType = 1
  tagName: string
  parentElement: No | null = null
  children: No[] = []
  textContent = ''
  isConnected = true
  cliques = 0
  aoClicar: () => void = () => {}
  ouvintes: Record<string, Array<(e: any) => void>> = {}
  constructor(tag: string, public attrs: Record<string, string> = {}) { this.tagName = tag.toUpperCase() }
  get id() { return this.attrs.id ?? '' }
  get disabled() { return 'disabled' in this.attrs }
  get isContentEditable() { return false }
  getAttribute(n: string) { return n in this.attrs ? this.attrs[n] : null }
  hasAttribute(n: string) { return n in this.attrs }
  getBoundingClientRect() { return CAIXA }
  scrollIntoView() {}
  addEventListener(t: string, fn: (e: any) => void) { (this.ouvintes[t] ??= []).push(fn) }
  removeEventListener(t: string, fn: (e: any) => void) { this.ouvintes[t] = (this.ouvintes[t] ?? []).filter(f => f !== fn) }
  // Só os formatos usados aqui: tag, .classe, [attr], [attr="v"] e tag[attr].
  matches(seletor: string) {
    return seletor.split(',').some(s => {
      const m = /^([a-z]*)(\.[\w-]+)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(s.trim())
      if (!m || (m[1] && m[1].toUpperCase() !== this.tagName)) return false
      if (m[2] && this.attrs.class !== m[2].slice(1)) return false
      return !m[3] || (m[4] === undefined ? m[3] in this.attrs : this.attrs[m[3]] === m[4])
    })
  }
  closest(seletor: string): No | null {
    let no: No | null = this
    while (no && !no.matches(seletor)) no = no.parentElement
    return no
  }
  // Clique de script: os ouvintes recebem isTrusted=false, como no navegador.
  click() { this.cliques++; this.disparar('click', false); this.aoClicar() }
  disparar(tipo: string, isTrusted = true) {
    for (const fn of [...(this.ouvintes[tipo] ?? [])]) fn({ type: tipo, target: this, isTrusted })
  }
}

const passo = (alvo: string, extra: Record<string, unknown> = {}) =>
  ({ titulo: alvo, descricao: '', seletor_tipo: 'data_cy', seletor: alvo, ...extra })
const assistido = (alvo = 'btn-novo', extra: Record<string, unknown> = {}) =>
  passo(alvo, { acao_ao_avancar: 'abrir_com_proximo', modo_avanco_interacao: 'ao_clicar', ...extra })
const REGISTRO = [{ alvo: '[data-cy="btn-novo"]', resultado: '.gaveta' }]

interface Opcoes { registro?: unknown; alvo?: No; extras?: No[]; passos?: unknown[]; previa?: 'revisao' | 'final'; abre?: boolean; coberto?: boolean }

async function montar(o: Opcoes = {}) {
  const alvo = o.alvo ?? new No('button', { 'data-cy': 'btn-novo' })
  const proximo = new No('button', { 'data-cy': 'confirmar' })
  const gaveta = new No('div', { class: 'gaveta' })
  const nos = [alvo, proximo, ...(o.extras ?? [])]
  if (o.abre !== false) alvo.aoClicar = () => { if (!nos.includes(gaveta)) nos.push(gaveta) }
  const timers = new Map<number, { cb: () => void; em: number; intervalo?: number }>()
  const eventos: string[] = []
  const els: any[] = []
  let agora = Date.now(), seq = 0
  const buscar = (s: string) => nos.filter(n => n.isConnected && n.matches(s))
  const criarElemento = () => {
    const listeners: Record<string, (e: any) => void> = {}
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', offsetHeight: 200, offsetWidth: 300, listeners,
      style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(t: string, fn: (e: any) => void) { listeners[t] = fn }, removeEventListener() {},
      setAttribute() {}, getAttribute: () => null, appendChild() {}, focus() {}, contains: () => false, closest: () => null,
      remove() { el.removido = true }, querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => CAIXA,
    }
    els.push(el)
    return el
  }
  const url = new URL('http://host/app')
  const storage = () => { const d = new Map<string, string>(); return { getItem: (k: string) => d.get(k) ?? null, setItem: (k: string, v: string) => { d.set(k, v) }, removeItem: (k: string) => { d.delete(k) } } }
  class Data extends Date { static now() { return agora } }
  const history = { state: null, back() {}, pushState() {}, replaceState() {} }
  const sandbox: any = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, URL, URLSearchParams, history, Element: No, Date: Data,
    MutationObserver: class { observe() {} disconnect() {} }, navigator: { userAgent: 'node:test' },
    fetch: (_u: string, init?: { body?: string }) => {
      const tipo = init?.body ? JSON.parse(init.body).tipo_evento : null
      if (tipo) eventos.push(tipo)
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(_u.includes('candidatas') ? [] : {}), text: () => Promise.resolve('') })
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete', referrer: '',
      body: { appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { setProperty() {}, removeProperty() {} }, clientWidth: 1024, clientHeight: 768 },
      createElement: criarElemento, addEventListener() {}, removeEventListener() {},
      getElementById: (id: string) => els.filter(e => e.id === id && !e.removido).at(-1) ?? null,
      querySelector: (s: string) => buscar(s)[0] ?? null, querySelectorAll: buscar,
      elementFromPoint: () => (o.coberto ? proximo : alvo),
    },
  }
  sandbox.window = {
    location: url, history, sessionStorage: storage(), localStorage: storage(), navigator: sandbox.navigator,
    addEventListener() {}, removeEventListener() {}, innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    setTimeout: (cb: () => void, ms = 0) => { timers.set(++seq, { cb, em: agora + ms }); return seq },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: (cb: () => void, ms = 1) => { timers.set(++seq, { cb, em: agora + ms, intervalo: ms }); return seq },
    clearInterval: (id: number) => { timers.delete(id) },
    requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', pointerEvents: 'auto' }),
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
  const root = () => els.filter(e => e.id === 'userpulse-tour-root' && !e.removido).at(-1)
  // null = evento sem a marca de confiança.
  const botao = async (seletor: string, isTrusted: boolean | null = true) => {
    const b: any = new No('button')
    b.closest = (s: string) => (s === seletor ? b : null)
    root().listeners.click({ target: b, isTrusted, preventDefault() {}, stopPropagation() {} })
    await avancar(100)
  }

  up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1', acoes_seguras: 'registro' in o ? o.registro : REGISTRO })
  await avancar(1000)
  const tour = { id: 't1', slug: 't1', titulo: 'Tour', sistema: 'erp', passos: o.passos ?? [assistido(), passo('confirmar')] }
  up._internal.iniciarTour(tour, true, Boolean(o.previa), o.previa === 'final')
  await avancar(1000)

  return {
    up, alvo, gaveta, nos, eventos, avancar, botao,
    html: () => root()?.innerHTML ?? '',
    indice: () => up._internal.tourGetTestSnapshot().indice as number,
    temProximo: () => /data-up-tour-next/.test(root()?.innerHTML ?? ''),
    async proximo(isTrusted: boolean | null = true) { await botao('[data-up-tour-next]', isTrusted); await avancar(1000) },
  }
}

describe('navegação assistida', () => {
  test('nada é acionado ao abrir; Próximo clica uma vez e avança quando o resultado aparece', async () => {
    const w = await montar()
    assert.equal(w.alvo.cliques, 0)
    assert.equal(w.temProximo(), true)
    await w.proximo()
    assert.equal(w.alvo.cliques, 1)
    assert.equal(w.indice(), 1)
  })

  test('final (prévia de usuário final) age; revisão só simula', async () => {
    const final = await montar({ previa: 'final' })
    await final.proximo()
    assert.deepEqual([final.alvo.cliques, final.indice(), final.eventos], [1, 1, []])

    const revisao = await montar({ previa: 'revisao' })
    assert.match(revisao.html(), /Simular avanço/)
    await revisao.proximo()
    assert.equal(revisao.alvo.cliques, 0)
  })

  test('sem resultado: não avança, não repete e pede o clique real', async () => {
    const w = await montar({ abre: false })
    await w.proximo()
    assert.equal(w.indice(), 0)
    assert.equal(w.temProximo(), false)
    await w.proximo() // forjado durante a espera
    await w.avancar(10_000)
    await w.proximo() // forjado depois do prazo
    assert.deepEqual([w.alvo.cliques, w.indice()], [1, 0])
    assert.match(w.html(), /Não foi possível confirmar/)
    w.alvo.disparar('click')
    await w.avancar(1000)
    assert.equal(w.indice(), 1)
  })

  test('Voltar não aciona; com o resultado na tela Próximo segue sem clicar, sem ele pede o clique', async () => {
    for (const fechou of [false, true]) {
      const w = await montar()
      await w.proximo()
      if (fechou) w.nos.splice(w.nos.indexOf(w.gaveta), 1)
      await w.botao('[data-up-tour-back]')
      await w.avancar(2000)
      assert.deepEqual([w.alvo.cliques, w.indice()], [1, 0])
      assert.equal(w.temProximo(), !fechou)
      await w.proximo()
      assert.deepEqual([w.alvo.cliques, w.indice()], [1, fechou ? 0 : 1])
    }
  })

  test('clique de script ou sem isTrusted no botão do tour não aciona o sistema', async () => {
    for (const isTrusted of [false, null]) {
      const w = await montar()
      await w.proximo(isTrusted)
      assert.deepEqual([w.alvo.cliques, w.indice()], [0, 0], String(isTrusted))
    }
  })

  test('init() sem a lista revoga a liberação no tour em andamento', async () => {
    const w = await montar()
    assert.equal(w.temProximo(), true)
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' })
    await w.avancar(1000)
    await w.proximo()
    assert.deepEqual([w.alvo.cliques, w.indice(), w.temProximo()], [0, 0, false])
  })

  test('resultado já aberto: Próximo segue sem clicar', async () => {
    const w = await montar({ extras: [new No('div', { class: 'gaveta' })] })
    await w.proximo()
    assert.deepEqual([w.alvo.cliques, w.indice()], [0, 1])
  })

  test('item coberto por outra camada não é clicado', async () => {
    const w = await montar({ coberto: true })
    await w.proximo()
    assert.deepEqual([w.alvo.cliques, w.indice()], [0, 0])
    assert.match(w.html(), /está coberto/)
  })

  test('campo nunca é clicado: segue o passo manual de sempre', async () => {
    const campo = new No('input', { 'data-cy': 'btn-novo' })
    const w = await montar({ alvo: campo })
    await w.proximo()
    assert.equal(campo.cliques, 0)
  })

  test('fail-closed: sem registro, registro inválido ou alvo não permitido', async () => {
    const btn = (attrs: Record<string, string> = {}, tag = 'button', texto = 'Novo') => {
      const no = new No(tag, { 'data-cy': 'btn-novo', ...attrs })
      no.textContent = texto
      return no
    }
    const emForm = btn()
    emForm.parentElement = new No('form')
    const casos: Array<[string, Opcoes]> = [
      ['sem registro', { registro: undefined }],
      ['registro sem resultado', { registro: [{ alvo: '[data-cy="btn-novo"]' }] }],
      ['outro alvo registrado', { registro: [{ alvo: '[data-cy="confirmar"]', resultado: '.gaveta' }] }],
      ['registro duplicado', { registro: [...REGISTRO, ...REGISTRO] }],
      ['alvo repetido', { extras: [btn()] }],
      ['ação não pedida no passo', { passos: [passo('btn-novo', { modo_avanco_interacao: 'ao_clicar' }), passo('confirmar')] }],
      ['salvar', { alvo: btn({}, 'button', 'Salvar') }],
      ['fechar', { alvo: btn({ 'aria-label': 'Fechar' }) }],
      ['executar', { alvo: btn({}, 'button', 'Executar código') }],
      ['link', { alvo: btn({ href: 'https://exemplo.invalid' }, 'a') }],
      ['envio', { alvo: btn({ type: 'submit' }) }],
      ['dentro de formulário', { alvo: emForm }],
      ['desabilitado', { alvo: btn({ disabled: '' }) }],
      ['seleção', { alvo: btn({ role: 'option' }, 'div') }],
    ]
    for (const [nome, opcoes] of casos) {
      const w = await montar(opcoes)
      assert.equal(w.temProximo(), false, nome)
      await w.proximo() // forjado
      assert.deepEqual([w.alvo.cliques, w.indice()], [0, 0], nome)
    }
  })
})
