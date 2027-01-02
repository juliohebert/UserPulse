import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// Conclusão do Tour (tourConcluir em widget.js) com resposta da API controlada pelo teste: retorno imediato ao
// clique, sem duplicar, erro com retry na mesma execução e descarte de resposta de tour já encerrado.
// Mesmo padrão de harness de widgetTourFeedback.test.ts; tudo é disparado pelo listener de clique real.

type Internos = {
  iniciarTour: (...args: unknown[]) => void
  tourGetTestClickListener: () => ((event: unknown) => void) | null
  tourGetTestSnapshot: () => { ativo: boolean }
  finalizarTour: (motivo: string) => void
}

class ElementStub {}

function elemento(attrs: Record<string, string> = {}) {
  const listeners: Record<string, Array<(event: unknown) => void>> = {}
  const el = {
    nodeType: 1,
    style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute(k: string, v: string) { attrs[k] = String(v) },
    getAttribute: (k: string) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k: string) => k in attrs,
    removeAttribute(k: string) { delete attrs[k] },
    appendChild: (c: unknown) => c,
    insertBefore: (c: unknown) => c,
    remove() {},
    addEventListener(type: string, cb: (event: unknown) => void) { (listeners[type] = listeners[type] || []).push(cb) },
    removeEventListener() {},
    listeners,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 100, height: 20, top: 0, left: 0, right: 0, bottom: 0 }),
    closest(selector: string) {
      const m = /^\[([a-zA-Z0-9_-]+)\]$/.exec(selector)
      return m && m[1] in attrs ? this : null
    },
    matches: () => false,
    parentElement: null,
    id: '',
    innerHTML: '',
    textContent: '',
    className: '',
  }
  Object.setPrototypeOf(el, ElementStub.prototype)
  return el
}

const TOUR = { id: 'tour-teste', slug: 'tour-teste', passos: [{ id: 'p0', seletor_tipo: 'css', seletor: 'body', titulo: 'Passo' }] }
const PRAZO_MS = 12000

function criarInstancia(opcoes: { continuacao?: Record<string, unknown>; semAbort?: boolean } = {}) {
  const armazenamento = (inicial: Array<[string, string]> = []) => {
    const m = new Map<string, string>(inicial)
    return {
      getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: (k: string, v: string) => { m.set(k, String(v)) },
      removeItem: (k: string) => { m.delete(k) },
    }
  }
  const criados: ReturnType<typeof elemento>[] = []
  const chamadas: any[] = []
  const pendentes: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = []
  const sinais: Array<AbortSignal | undefined> = []
  // Só os eventos de tour ficam controláveis; a busca do tour (retomada) responde na hora e o resto fica pendente.
  const fetchStub = (url: string, opts?: { body?: string; signal?: AbortSignal }) => {
    if (url.includes('/api/widget/tour/evento')) {
      chamadas.push(JSON.parse(opts!.body!))
      sinais.push(opts!.signal)
      return new Promise((resolve, reject) => { pendentes.push({ resolve, reject }) })
    }
    if (url.includes('/api/widget/tour?')) return Promise.resolve({ ok: true, json: () => Promise.resolve(TOUR) })
    return new Promise(() => {})
  }
  // Prazo da conclusão disparado pelo teste; os demais timers são reais.
  const prazos = new Map<object, () => void>()
  const agendar = (cb: () => void, ms?: number) => {
    if (ms !== PRAZO_MS) return setTimeout(cb, ms)
    const id = {}
    prazos.set(id, cb)
    return id
  }
  const cancelar = (id: any) => { if (!prazos.delete(id)) clearTimeout(id) }
  class MutationObserverStub { observe() {} disconnect() {} }
  const documentStub = {
    currentScript: { src: 'http://localhost/widget.js' },
    readyState: 'complete',
    documentElement: elemento(),
    body: elemento(),
    head: elemento(),
    createElement: () => { const el = elemento(); criados.push(el); return el },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  }
  const comum = { URL, URLSearchParams, Element: ElementStub, MutationObserver: MutationObserverStub, fetch: fetchStub }
  const window = {
    ...comum,
    location: { href: 'http://host/pagina', pathname: '/pagina', search: '', hash: '', origin: 'http://host' },
    history: { pushState() {}, replaceState() {}, back() {} },
    localStorage: armazenamento(),
    // Continuação salva antes do reload; o dono é [public_key, sistema, usuario_id, documento].
    sessionStorage: armazenamento(opcoes.continuacao ? [['userpulse:tour_resume:v1', JSON.stringify({
      savedAt: Date.now(), dono: JSON.stringify(['', 'erp', 'user-1', '']), ...opcoes.continuacao,
    })]] : []),
    AbortController: opcoes.semAbort ? undefined : AbortController,
    navigator: { userAgent: 'node-harness' },
    addEventListener() {},
    removeEventListener() {},
    setTimeout: agendar,
    clearTimeout: cancelar,
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 16),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  } as any
  const sandbox = { ...comum, console, document: documentStub, window, history: window.history }
  vm.createContext(sandbox)
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8'), sandbox)
  const internos = window.UserPulse._internal as Internos
  window.UserPulse.init({ usuario_id: 'user-1', tela: 'tela-teste', ...(opcoes.continuacao ? { sistema: 'erp' } : {}) })

  return {
    internos,
    chamadas,
    sinais,
    prazos,
    async estourarPrazo() {
      const pendentesDePrazo = [...prazos.values()]
      prazos.clear()
      pendentesDePrazo.forEach(cb => cb())
      await new Promise(r => setImmediate(r))
    },
    html: () => [...criados].reverse().find(el => el.innerHTML.includes('up-tour-tooltip'))?.innerHTML || '',
    // Abertura real (iniciarTour, já liberado pela fila), parada na introdução para não gerar outros eventos.
    abrir(extra: { preview?: boolean; jornadaContexto?: unknown } = {}) {
      internos.iniciarTour(TOUR, false, extra.preview, false, extra.jornadaContexto, undefined, false, null, null, true)
    },
    clicar(atributo: string) {
      const listener = internos.tourGetTestClickListener()
      assert.ok(listener)
      listener!({ target: elemento({ [atributo]: 'true' }), preventDefault() {}, stopPropagation() {} })
    },
    async responder(i: number, corpo: unknown, ok = true) {
      pendentes[i].resolve({ ok, json: () => Promise.resolve(corpo) })
      await new Promise(r => setImmediate(r))
    },
    async rejeitar(i: number) {
      pendentes[i].reject(new Error('rede indisponível'))
      await new Promise(r => setImmediate(r))
    },
  }
}

// O passo "Passo" é o último e manual: o footer normal oferece Concluir (ou, sem elemento, o clique é delegado igual).
const concluir = (i: ReturnType<typeof criarInstancia>) => i.clicar('data-up-tour-finish')

describe('conclusão do Tour (widget.js)', () => {
  test('resposta lenta: mostra "Salvando" já no clique, sem anunciar conclusão; duplo clique envia uma vez', async () => {
    const i = criarInstancia()
    i.abrir()
    concluir(i)
    concluir(i)

    assert.equal(i.chamadas.length, 1)
    assert.equal(i.chamadas[0].tipo_evento, 'concluido')
    assert.match(i.html(), /Salvando sua conclusão/)
    assert.doesNotMatch(i.html(), /Tour concluído|data-up-tour-feedback|data-up-tour-finish/)

    await i.responder(0, { ok: true })
    assert.match(i.html(), /Tour concluído/)
    assert.match(i.html(), /data-up-tour-feedback/)
    i.internos.finalizarTour('fim_do_teste')
  })

  for (const [nome, falhar] of [
    ['rejeição de rede', (i: ReturnType<typeof criarInstancia>) => i.rejeitar(0)],
    ['HTTP de erro', (i: ReturnType<typeof criarInstancia>) => i.responder(0, { erro: 'x' }, false)],
  ] as const) {
    test(`${nome}: erro recuperável e retry com o mesmo evento`, async () => {
      const i = criarInstancia()
      i.abrir()
      concluir(i)
      await falhar(i)

      assert.match(i.html(), /Não foi possível confirmar/)
      assert.doesNotMatch(i.html(), /Tour concluído/)

      i.clicar('data-up-tour-concluir-novamente')
      i.clicar('data-up-tour-concluir-novamente')
      assert.equal(i.chamadas.length, 2)
      assert.ok(i.chamadas[0].execucao_id)
      assert.equal(i.chamadas[1].execucao_id, i.chamadas[0].execucao_id)
      assert.equal(i.chamadas[1].passo_ordem, i.chamadas[0].passo_ordem)

      await i.responder(1, { ok: true, deduplicado: true })
      assert.match(i.html(), /Tour concluído/)
      i.internos.finalizarTour('fim_do_teste')
    })
  }

  test('fechar durante a espera: não registra "pulado" e a resposta tardia não atinge o tour seguinte', async () => {
    const i = criarInstancia()
    i.abrir()
    concluir(i)
    i.clicar('data-up-tour-fim-fechar')
    assert.equal(i.internos.tourGetTestSnapshot().ativo, false)
    assert.equal(i.chamadas.length, 1)

    i.abrir()
    concluir(i)
    await i.responder(0, { ok: true })
    assert.match(i.html(), /Salvando sua conclusão/, 'resposta do pedido anterior é descartada')
    await i.responder(1, { ok: true })
    assert.match(i.html(), /Tour concluído/)
    i.internos.finalizarTour('fim_do_teste')
  })

  test('Jornada: sem etapa_concluida não confirma; retry e feedback mantêm o vínculo', async () => {
    const i = criarInstancia()
    i.abrir({ jornadaContexto: { jornadaId: 'j1', blocoId: 'b1', etapaId: 'e1', execucaoJornadaId: 'xj1' } })
    concluir(i)
    await i.responder(0, { ok: true, etapa_concluida: false })
    assert.match(i.html(), /Não foi possível confirmar/)

    i.clicar('data-up-tour-concluir-novamente')
    await i.responder(1, { ok: true, deduplicado: true, etapa_concluida: true })
    assert.match(i.html(), /Tour concluído/)
    i.clicar('data-up-tour-feedback')

    for (const chamada of i.chamadas) {
      assert.equal(chamada.jornada_id, 'j1')
      assert.equal(chamada.etapa_id, 'e1')
      assert.equal(chamada.execucao_jornada_id, 'xj1')
    }
    i.internos.finalizarTour('fim_do_teste')
  })

  for (const semAbort of [false, true]) {
    test(`atraso até o prazo (${semAbort ? 'sem' : 'com'} AbortController): erro, retry único e resposta original ignorada`, async () => {
      const i = criarInstancia({ semAbort })
      i.abrir()
      concluir(i)
      assert.match(i.html(), /Salvando sua conclusão/)
      assert.equal(i.prazos.size, 1)

      await i.estourarPrazo()
      assert.match(i.html(), /Não foi possível confirmar/)
      if (!semAbort) assert.equal(i.sinais[0]?.aborted, true)

      i.clicar('data-up-tour-concluir-novamente')
      i.clicar('data-up-tour-concluir-novamente')
      assert.equal(i.chamadas.length, 2)
      assert.equal(i.chamadas[1].execucao_id, i.chamadas[0].execucao_id)
      assert.equal(i.chamadas[1].passo_ordem, i.chamadas[0].passo_ordem)

      await i.responder(0, { ok: true })
      assert.match(i.html(), /Salvando sua conclusão/, 'resposta original tardia não confirma')

      await i.responder(1, { ok: true, deduplicado: true })
      assert.match(i.html(), /Tour concluído/)
      assert.equal(i.prazos.size, 0)
      i.internos.finalizarTour('fim_do_teste')
    })
  }

  test('retomada após reload: timeout e retry mantêm a execução salva', async () => {
    const i = criarInstancia({ continuacao: { modo: 'runtime', tourSlug: TOUR.slug, concluir: true, execucao_id: 'exec-retomada' } })
    await new Promise(r => setImmediate(r))
    assert.equal(i.chamadas.length, 1)
    assert.equal(i.chamadas[0].execucao_id, 'exec-retomada')

    await i.estourarPrazo()
    assert.match(i.html(), /Não foi possível confirmar/)
    i.clicar('data-up-tour-concluir-novamente')
    assert.equal(i.chamadas.length, 2)
    assert.equal(i.chamadas[1].execucao_id, 'exec-retomada')

    await i.responder(1, { ok: true, deduplicado: true })
    assert.match(i.html(), /Tour concluído/)
    i.internos.finalizarTour('fim_do_teste')
  })

  test('prévia conclui sem chamar a API', async () => {
    const i = criarInstancia()
    i.abrir({ preview: true })
    concluir(i)
    await new Promise(r => setImmediate(r))
    assert.equal(i.chamadas.length, 0)
    assert.match(i.html(), /Tour concluído/)
    i.internos.finalizarTour('fim_do_teste')
  })
})
