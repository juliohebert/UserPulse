import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// CAMP-AUD01 — resultado da confirmação de leitura no widget.js (IIFE carregado via vm, um sandbox por caso, mesmo
// padrão de widgetCampanhaModalReexibicao.test.ts). Cobre o contrato: sem identidade não há sucesso nem POST; falha
// nunca vira texto técnico. Não prova layout nem o comportamento nativo do checkbox (isso é prova de navegador).
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const MSG_FALHA = 'Não foi possível concluir a confirmação de leitura. Tente novamente.'

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

async function confirmar(opcoes: { usuarioId?: string; obrigatoria?: boolean; resposta?: () => Promise<unknown> } = {}) {
  const posts: string[] = []
  const elementos: any[] = []
  let timers: Array<() => void> = []
  class Element {
    constructor(private seletor: string) {}
    closest(seletor: string) { return seletor === this.seletor ? this : null }
  }
  const criarElemento = () => {
    const listeners: Record<string, (e: unknown) => void> = {}
    const el = {
      id: '', className: '', innerHTML: '', textContent: '', style: {}, listeners,
      addEventListener(tipo: string, fn: (e: unknown) => void) { listeners[tipo] = fn },
      removeEventListener() {}, setAttribute() {}, appendChild() {}, remove() {},
      querySelector: () => null, querySelectorAll: () => [],
    }
    elementos.push(el)
    return el
  }
  const campanha = {
    id: 'c1', modo_exibicao: 'modal_automatica', modo_identificacao: 'url_contem', gatilho: 'ao_abrir_tela', url_contem: '/app/home',
    tela: '', atraso_ms: 0, titulo: 'T', descricao: 'D', exige_confirmacao_leitura: true, permitir_fechar_modal: !opcoes.obrigatoria,
  }
  const history = { pushState() {}, replaceState() {} }
  const sandbox: Record<string, unknown> = {
    console, URL, URLSearchParams, Element, history,
    fetch: (url: string) => {
      if (url.includes('/api/widget/candidatas')) return Promise.resolve({ ok: true, json: () => Promise.resolve([campanha]) })
      if (url.includes('/api/widget/confirmacao')) { posts.push(url); return opcoes.resposta!() }
      return Promise.resolve({ ok: false, status: 404 })
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' },
      getElementById: () => null, createElement: criarElemento, querySelectorAll: () => [], querySelector: () => null,
      addEventListener() {}, removeEventListener() {},
      body: { appendChild() {}, style: {} }, head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty() {} } },
    },
    window: {
      location: { pathname: '/app/home', href: 'http://localhost/app/home', search: '', hash: '' },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener() {}, removeEventListener() {}, history,
      setTimeout: (cb: () => void) => { timers.push(cb); return timers.length }, clearTimeout() {},
      scrollTo() {}, requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
      CSS: { escape: (v: string) => v }, navigator: { userAgent: 'node:test' }, innerWidth: 1024, pageYOffset: 0,
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  const drenar = async () => {
    for (let i = 0; i < 5; i++) {
      await tick()
      const pendentes = timers; timers = []
      for (const cb of pendentes) cb()
    }
  }
  ;(sandbox.window as any).UserPulse.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: opcoes.usuarioId })
  await drenar()
  const modal = elementos.find(el => el.innerHTML.includes('data-up-confirm-check'))
  assert.ok(modal, 'a campanha com confirmação precisa abrir')
  modal.listeners.change({ target: { checked: true, matches: (s: string) => s === '[data-up-confirm-check]' } })
  modal.listeners.click({ target: new Element('[data-up-confirm]'), preventDefault() {}, stopPropagation() {} })
  await drenar()
  return { html: modal.innerHTML as string, posts }
}

const json = (status: number, corpo: unknown) => () => Promise.resolve({
  ok: status < 300, status, json: () => Promise.resolve(corpo), text: () => Promise.resolve(JSON.stringify(corpo)),
})
const HTML_BRUTO = '<!doctype html><title>Bad gateway</title>'

describe('widget: confirmação de leitura', () => {
  test('sem identidade: avisa, mantém a campanha e não registra nem mostra sucesso', async () => {
    const r = await confirmar()
    assert.equal(r.posts.length, 0)
    assert.match(r.html, /não identificou o seu usuário\. Nada foi registrado\./)
    assert.match(r.html, /data-up-confirm-check/)
    assert.doesNotMatch(r.html, /up-thanks/)
    assert.doesNotMatch(r.html, /data-up-close/)
  })

  test('sem identidade em modal obrigatório: oferece saída sem registrar', async () => {
    const r = await confirmar({ obrigatoria: true })
    assert.equal(r.posts.length, 0)
    assert.match(r.html, /data-up-close/)
    assert.doesNotMatch(r.html, /up-thanks/)
  })

  test('sucesso fala em confirmação de leitura, sem feedback nem telefone', async () => {
    const r = await confirmar({ usuarioId: 'u1', resposta: json(201, { id: 'x', etapa_concluida: false }) })
    assert.equal(r.posts.length, 1)
    assert.match(r.html, /Sua confirmação de leitura foi registrada\./)
    assert.doesNotMatch(r.html, /feedback foi registrado|data-up-telefone/)
  })

  test('falha de rede, HTML de proxy ou resposta ilegível: mensagem própria e campanha continua', async () => {
    const respostas = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.resolve({ ok: false, status: 502, text: () => Promise.resolve(HTML_BRUTO) }),
      () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError(HTML_BRUTO)) }),
    ]
    for (const resposta of respostas) {
      const r = await confirmar({ usuarioId: 'u1', resposta })
      assert.ok(r.html.includes(MSG_FALHA))
      assert.doesNotMatch(r.html, /Failed to fetch|doctype|up-thanks/)
    }
  })

  test('mensagem `erro` da API continua sendo exibida', async () => {
    const r = await confirmar({ usuarioId: 'u1', resposta: json(409, { erro: 'Indisponível para novas respostas.' }) })
    assert.match(r.html, /Indisponível para novas respostas\./)
    assert.doesNotMatch(r.html, /up-thanks/)
  })
})
