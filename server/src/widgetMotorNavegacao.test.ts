import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { lerNavegacao } from './lib/tourNavegacao'

// MOTOR-01D1 — navegação durante a gravação: trechos, aviso na barra e destino inicial em rota por hash.
// widget.js real via vm sobre um NAVEGADOR FICTÍCIO (endereço, poll, pagehide, reload). Sem rede, DOM real ou layout.
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const CHAVE = 'userpulse:recorder:v2'
const BARRA = 'userpulse-recorder-bar'
const MSG = 'Você navegou: os próximos passos continuam nesta mesma gravação.'
const drenar = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(r => setImmediate(r)) }

class Alvo {
  nodeType = 1
  isConnected = true
  textContent = ''
  children: Alvo[] = []
  parentElement = null
  constructor(readonly tagName: string, private attrs: Record<string, string>) {}
  get id() { return this.attrs.id ?? '' }
  get className() { return '' }
  getAttribute(n: string) { return this.attrs[n] ?? null }
  hasAttribute(n: string) { return n in this.attrs }
  getBoundingClientRect() { return { top: 1, left: 1, width: 10, height: 10, bottom: 11, right: 11 } }
  matches(s: string): boolean { return s.split(',').some(p => p.trim() === `[data-cy="${this.attrs['data-cy']}"]`) }
  closest(s: string) { return this.matches(s) ? this : null }
}
const botao = (cy: string) => new Alvo('BUTTON', { 'data-cy': cy })

interface Opcoes { href?: string; sessao?: Map<string, string>; carga?: 'navigate' | 'reload'; passos?: unknown[]; alvos?: Alvo[]; navegacao?: boolean }

async function abrir(o: Opcoes = {}) {
  const retomando = Boolean(o.sessao)
  const url = new URL(o.href ?? 'http://host/app')
  // Como o painel anexa o token: '?' numa rota por hash sem query, '&' se já houver.
  if (!retomando) url.hash = url.hash ? `${url.hash}${url.hash.includes('?') ? '&' : '?'}userpulse_autorizacao_tour=tk` : 'userpulse_autorizacao_tour=tk'
  const carregada = url.href
  const sessao = new Map(o.sessao)
  const alvos = o.alvos ?? []
  const elementos: any[] = []
  const doDocumento: Record<string, Array<(e: unknown) => void>> = {}
  const daJanela: Record<string, Array<() => void>> = {}
  const timers = new Map<number, { cb: () => void; em: number; cada?: number }>()
  let agora = Date.now()
  let seq = 0

  // A barra ganha um nó de aviso de verdade; o resto da UI do gravador não é inspecionado aqui.
  const criarElemento = () => {
    const aviso = { textContent: '', classList: { add() {}, remove() {} } }
    const ouvintes: Record<string, (e: any) => void> = {}
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', offsetHeight: 200, offsetWidth: 300, aviso, ouvintes,
      style: { setProperty() {}, removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(t: string, fn: (e: any) => void) { ouvintes[t] = fn }, removeEventListener() {},
      setAttribute() {}, getAttribute: () => null, appendChild() {}, focus() {}, contains: () => false, closest: () => null,
      remove() { el.removido = true }, querySelector: (s: string) => (s === '[data-up-rec-aviso]' ? aviso : null), querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 300, height: 200, bottom: 200, right: 300 }),
    }
    elementos.push(el)
    return el
  }
  const doWidget = (id: string) => elementos.filter(e => e.id === id && !e.removido).at(-1) ?? null
  const buscar = (s: string) => alvos.filter(a => a.matches(s))
  const storage = (d: Map<string, string>) => ({
    getItem: (k: string) => d.get(k) ?? null, setItem: (k: string, v: string) => { d.set(k, String(v)) }, removeItem: (k: string) => { d.delete(k) },
  })
  const location = {
    origin: url.origin,
    get href() { return url.href }, get pathname() { return url.pathname },
    get search() { return url.search }, get hash() { return url.hash },
  }
  const ir = (destino?: string) => { if (destino) url.href = new URL(destino, url.href).href }
  const history = { state: null, back() {}, pushState(_s: unknown, _t: unknown, d?: string) { ir(d) }, replaceState(_s: unknown, _t: unknown, d?: string) { ir(d) } }
  const expira = new Date(Date.now() + 3_600_000).toISOString()
  class DataFicticia extends Date { static now() { return agora } }
  const nada = () => {}
  const sandbox: Record<string, any> = {
    console: { log: nada, warn: nada, error: nada, info: nada, debug: nada }, URL, URLSearchParams, history, Element: Alvo, Date: DataFicticia,
    MutationObserver: class { observe() {} disconnect() {} },
    navigator: { userAgent: 'node:test' },
    fetch: (endereco: string) => {
      const corpo = endereco.includes('/autorizacao/')
        ? { modo: 'gravador', ...(o.navegacao && { navegacao: true }), sistema: 'erp', expira_em: expira, rascunho: { titulo: 'R', descricao: '', prioridade: 0, passos: o.passos ?? [] }, sessao: { token: 's', expira_em: expira } }
        : endereco.includes('candidatas') ? [] : {}
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corpo), text: () => Promise.resolve('') })
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '', readyState: 'complete',
      body: { children: [], appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { setProperty() {}, removeProperty() {} }, clientWidth: 1024, clientHeight: 768 },
      createElement: criarElemento,
      getElementById: doWidget,
      querySelectorAll: buscar, querySelector: (s: string) => buscar(s)[0] ?? null,
      addEventListener(t: string, fn: (e: unknown) => void) { (doDocumento[t] ??= []).push(fn) }, removeEventListener() {},
    },
  }
  sandbox.window = {
    location, history, sessionStorage: storage(sessao), localStorage: storage(new Map()), navigator: sandbox.navigator,
    addEventListener(t: string, fn: () => void) { (daJanela[t] ??= []).push(fn) }, removeEventListener() {},
    open() {}, confirm: () => true, scrollTo() {}, innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    setTimeout: (cb: () => void, ms = 0) => { timers.set(++seq, { cb, em: agora + ms }); return seq },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: (cb: () => void, ms = 1) => { timers.set(++seq, { cb, em: agora + ms, cada: ms }); return seq },
    clearInterval: (id: number) => { timers.delete(id) },
    requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    performance: { getEntriesByType: () => [{ type: o.carga ?? 'navigate', name: carregada }] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    CSS: { escape: (v: string) => v },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })

  const avancar = async (ms: number) => {
    const fim = agora + ms
    await drenar()
    for (;;) {
      const proximo = [...timers].filter(([, t]) => t.em <= fim).sort((a, b) => a[1].em - b[1].em)[0]
      if (!proximo) break
      const [id, t] = proximo
      agora = Math.max(agora, t.em)
      if (t.cada) t.em += t.cada
      else timers.delete(id)
      t.cb()
      await drenar()
    }
    agora = fim
  }
  sandbox.window.UserPulse.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' })
  await avancar(1000)

  return {
    sessao, avancar,
    clicar: async (cy: string) => {
      const alvo = botao(cy)
      alvos.push(alvo)
      for (const fn of [...doDocumento.click]) fn({ type: 'click', target: alvo, isTrusted: true, preventDefault() {}, stopPropagation() {} })
      await avancar(1000) // fora da janela de duplo clique e com pelo menos um poll
    },
    navegar: async (destino: string) => { ir(destino); await avancar(1000) },
    sair: () => { for (const fn of daJanela.pagehide ?? []) fn() },
    acao: async (seletor: string) => {
      const alvo: any = botao('acao')
      alvo.closest = (s: string) => (s === seletor ? alvo : null)
      doWidget(BARRA).ouvintes.click({ target: alvo, preventDefault() {}, stopPropagation() {} })
      await avancar(100)
    },
    aviso: () => doWidget(BARRA).aviso.textContent as string,
    dados: () => JSON.parse(sessao.get(CHAVE)!).dados as { passos: any[]; meta: { url_contem: string } },
    secoes(): string[] { return this.dados().passos.map(p => p.secao) },
  }
}

describe('gravador: trechos da navegação', () => {
  test('uma só navegação não ganha seção; a segunda rotula as duas e voltar abre outro trecho', async () => {
    const w = await abrir()
    await w.clicar('btn-novo')
    await w.clicar('btn-salvar')
    assert.deepEqual(w.secoes(), ['', ''])
    assert.equal(w.aviso(), '')

    await w.navegar('/app/agenda')
    assert.equal(w.aviso(), MSG)
    await w.clicar('btn-editar')
    assert.deepEqual(w.secoes(), ['Trecho da navegação 1', 'Trecho da navegação 1', 'Trecho da navegação 2'])

    await w.navegar('/app') // não há prova de "voltar": é a sequência que conta
    await w.clicar('btn-fechar')
    assert.equal(w.secoes()[3], 'Trecho da navegação 3')
    assert.doesNotMatch(JSON.stringify(w.dados().passos), /http|agenda/)
  })

  test('com a navegação habilitada: trechos iguais; rota estática só no campo navegacao', async () => {
    const w = await abrir({ navegacao: true })
    await w.clicar('btn-novo')
    await w.navegar('/app/agenda')
    await w.clicar('btn-editar')
    await w.navegar('/pacientes/123?cpf=999') // ID e query: rota nula, nada do endereço sai
    await w.clicar('btn-fechar')

    const passos = w.dados().passos
    assert.deepEqual(w.secoes(), ['Trecho da navegação 1', 'Trecho da navegação 2', 'Trecho da navegação 3'])
    assert.deepEqual(passos.map(p => p.navegacao ?? null), [{ v: 1, rota: '/app/agenda' }, { v: 1, rota: null }, null])
    assert.doesNotMatch(JSON.stringify(passos.map(({ navegacao, ...resto }) => resto)), /http|agenda|pacientes|123|999/)
    assert.doesNotMatch(w.sessao.get(CHAVE)!, /\/pacientes|\/123|cpf=/)
  })

  test('rota com o módulo atendimento é capturada e aceita pelo servidor; nome no caminho não', async () => {
    const w = await abrir({ href: 'http://host/app/home', navegacao: true })
    await w.clicar('btn-novo')
    await w.navegar('/app/atendimento/agendamentos')
    await w.clicar('btn-editar')
    await w.navegar('/app/atendimento/maria')

    const navegacoes = w.dados().passos.map(p => p.navegacao)
    assert.deepEqual(navegacoes, [{ v: 1, rota: '/app/atendimento/agendamentos' }, { v: 1, rota: null }])
    assert.deepEqual(navegacoes.map(lerNavegacao), navegacoes)
  })

  test('navegação sem passo nenhum não pula número', async () => {
    const w = await abrir()
    await w.clicar('btn-novo')
    await w.navegar('/app/agenda')
    await w.navegar('/app/clientes')
    await w.clicar('btn-editar')
    assert.deepEqual(w.secoes(), ['Trecho da navegação 1', 'Trecho da navegação 2'])
  })

  test('seção escrita pelo admin é preservada, no gravado antes e no herdado do tour', async () => {
    const herdado = { titulo: 'Entrar', seletor_tipo: 'data_cy', seletor: 'btn-login', secao: 'Login' }
    const w = await abrir({ passos: [herdado] })
    await w.clicar('btn-novo')
    await w.navegar('/app/agenda')
    await w.clicar('btn-editar')
    assert.deepEqual(w.secoes(), ['Login', 'Trecho da navegação 1', 'Trecho da navegação 2'])

    const manual = w.dados()
    const salvo = JSON.parse(w.sessao.get(CHAVE)!)
    manual.passos[1].secao = 'Cadastro'
    manual.passos[2].secao = ''
    w.sessao.set(CHAVE, JSON.stringify({ ...salvo, dados: manual }))
    const depois = await abrir({ sessao: w.sessao, href: 'http://host/app/agenda', carga: 'reload' })
    await depois.clicar('btn-salvar')
    assert.deepEqual(depois.secoes(), ['Login', 'Cadastro', '', 'Trecho da navegação 2'])
  })

  test('tour reaberto com trechos continua a numeração, sem juntar com os antigos', async () => {
    const antigo = (n: number) => ({ titulo: 'Passo', seletor_tipo: 'data_cy', seletor: 'btn-' + n, secao: `Trecho da navegação ${n}` })
    const w = await abrir({ passos: [antigo(1), antigo(2)] })
    await w.clicar('btn-novo')
    assert.equal(w.secoes()[2], 'Trecho da navegação 3')
  })

  test('recarregar o mesmo endereço não abre trecho nem avisa; carga nova abre e avisa', async () => {
    const w = await abrir()
    await w.clicar('btn-novo')
    w.sair()

    const recarga = await abrir({ sessao: w.sessao, carga: 'reload' })
    assert.equal(recarga.aviso(), '')
    await recarga.clicar('btn-salvar')
    assert.deepEqual(recarga.secoes(), ['', ''])

    const outra = await abrir({ sessao: recarga.sessao, href: 'http://host/app/agenda' })
    assert.equal(outra.aviso(), MSG)
    await outra.clicar('btn-editar')
    assert.deepEqual(outra.secoes(), ['Trecho da navegação 1', 'Trecho da navegação 1', 'Trecho da navegação 2'])
  })

  test('pausado não avisa; ao continuar, o endereço novo é informado', async () => {
    const w = await abrir()
    await w.clicar('btn-novo')
    await w.acao('[data-up-rec-pause]')
    await w.navegar('/app/agenda')
    assert.equal(w.aviso(), '')
    await w.acao('[data-up-rec-pause]')
    await w.avancar(1000)
    assert.equal(w.aviso(), MSG)
  })

  test('o aviso da navegação não apaga o aviso que já estava na barra', async () => {
    const w = await abrir()
    await w.acao('[data-up-rec-finish]') // sem passos: aviso próprio na barra
    const anterior = w.aviso()
    assert.notEqual(anterior, '')
    await w.navegar('/app/agenda')
    assert.equal(w.aviso(), `${anterior} ${MSG}`)
  })
})

describe('gravador: destino inicial em rota por hash', () => {
  // Gatilho real do player: location.href.indexOf(url_contem). A sugestão anterior era só o caminho.
  const casos: Array<[string, string]> = [
    ['/app/#/agenda', '/app/#/agenda'],
    ['/app/#/pacientes/agenda', '/app/#/pacientes/agenda'],
    ['/app/#/pacientes/123', ''], // nunca cortar para '/app/' nem '#/pacientes/'
    ['/app/#/pacientes/maria-souza', ''],
    ['/app/#/agenda?cliente=123', ''],
    ['/app/#/', ''],
    ['/app/#!/agenda', ''],
    ['/app/?aba=1#/agenda', ''],
    ['/#/agenda', ''], // o caminho já vinha vazio: não passa a criar gatilho
    ['/clientes/123#/agenda', ''],
    ['/app/agenda', '/app/agenda'],
    ['/app/agenda#topo', '/app/agenda'], // âncora comum: comportamento anterior
  ]
  for (const [endereco, esperado] of casos) {
    test(`${endereco} → ${esperado || '(vazio)'}`, async () => {
      const w = await abrir({ href: 'http://host' + endereco })
      assert.equal(w.dados().meta.url_contem, esperado)
    })
  }
})
