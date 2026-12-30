import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// MOTOR-01C1 — semântica e contexto na captura do gravador. widget.js real via vm sobre um host fictício mínimo,
// sem rede. Não prova layout, shadow DOM nem componentes reais de biblioteca (ver web/scripts/motor01c1-browser.mjs).
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')

class No {
  nodeType = 1
  tagName: string
  children: No[] = []
  parentElement: No | null = null
  isConnected = true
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
  private casa(seletor: string): boolean {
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
      if (!this.casa(partes.pop()!)) return false
      let no = this.parentElement
      while (partes.length && no) {
        if (partes[partes.length - 1] === '>') {
          if (!no.casa(partes[partes.length - 2])) return false
          partes.length -= 2
        } else if (no.casa(partes[partes.length - 1])) partes.pop()
        no = no.parentElement
      }
      return partes.length === 0
    })
  }
  querySelectorAll(seletor: string): No[] {
    return this.children.flatMap(todos).filter(n => n.matches(seletor))
  }
  querySelector(seletor: string): No | null {
    return this.querySelectorAll(seletor)[0] ?? null
  }
  contains(outro: No | null): boolean {
    while (outro && outro !== this) outro = outro.parentElement
    return outro === this
  }
  closest(seletor: string): No | null {
    let no: No | null = this
    while (no && !no.matches(seletor)) no = no.parentElement
    return no
  }
}
const h = (tag: string, attrs: Record<string, string> = {}, filhos: No[] = []) => new No(tag, attrs, filhos)
const todos = (no: No): No[] => [no, ...no.children.flatMap(todos)]

async function gravador(host: No[], recursos: Record<string, unknown> = {}) {
  const body = h('body', {}, host)
  const sessao = new Map<string, string>()
  const ouvintes: Record<string, Array<(e: any) => void>> = {}
  const widgetEls: any[] = []
  const timers = new Map<number, () => void>()
  let sequencia = 0
  const drenar = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(r => setImmediate(r)) }
  const rodarTimers = async () => {
    await drenar()
    for (const [id, cb] of [...timers]) { timers.delete(id); cb(); await drenar() }
  }
  const url = new URL('http://host/app#/x?userpulse_autorizacao_tour=tk.sintetico')
  const location = { origin: url.origin, href: url.href, pathname: url.pathname, search: url.search, hash: url.hash }
  const history = { state: null, back() {}, pushState() {}, replaceState() {} }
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
  const buscar = (s: string) => todos(body).filter(n => n.matches(s))
  const futuro = new Date(Date.now() + 3_600_000).toISOString()
  const semEfeito = () => {}
  const sandbox: Record<string, any> = {
    console: { log: semEfeito, warn: semEfeito, error: semEfeito, info: semEfeito, debug: semEfeito },
    URL, URLSearchParams, history, Element: No,
    MutationObserver: class { observe() {} disconnect() {} },
    navigator: { userAgent: 'node:test' },
    fetch: (endereco: string) => {
      const corpo = endereco.includes('/autorizacao/')
        ? {
            modo: 'gravador', sistema: 'erp', expira_em: futuro,
            rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos: [] },
            sessao: { token: 'sessao.sintetica', expira_em: futuro },
            ...recursos,
          }
        : endereco.includes('candidatas') ? [] : {}
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corpo), text: () => Promise.resolve('') })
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
      addEventListener(t: string, fn: (e: any) => void) { (ouvintes[t] ??= []).push(fn) },
      removeEventListener(t: string, fn: (e: any) => void) { ouvintes[t] = (ouvintes[t] ?? []).filter(f => f !== fn) },
    },
  }
  sandbox.window = {
    location, history, sessionStorage: storage(sessao), localStorage: storage(new Map()), navigator: sandbox.navigator,
    addEventListener() {}, removeEventListener() {}, open() {}, confirm: () => true, scrollTo() {},
    innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    // Só os timers curtos (debounce, aviso, detecção de lista): a expiração da autorização não pode disparar.
    setTimeout: (cb: () => void, ms = 0) => {
      const id = ++sequencia
      if (ms <= 10_000) timers.set(id, cb)
      return id
    },
    clearTimeout: (id: number) => { timers.delete(id) },
    setInterval: () => ++sequencia, clearInterval() {},
    requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    CSS: { escape: (v: string) => v },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  sandbox.window.UserPulse.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' })
  for (let i = 0; i < 4; i++) await rodarTimers()

  const disparar = async (alvo: No, tipo = 'click', isTrusted = true) => {
    const evento = { type: tipo, target: alvo, isTrusted, preventDefault() {}, stopPropagation() {} }
    for (const fn of [...(ouvintes[tipo] ?? [])]) fn(evento)
    await rodarTimers()
  }
  const acionar = async (painel: string, seletor: string, attrs: Record<string, string> = {}) => {
    const alvo: any = new No('button', { 'data-rev-index': '0', 'data-esc-index': '0', ...attrs })
    alvo.closest = (s: string) => (s === seletor ? alvo : null)
    doWidget(painel).listeners.click({ target: alvo, preventDefault() {}, stopPropagation() {} })
    await rodarTimers()
  }
  const passos = (): any[] => JSON.parse(sessao.get('userpulse:recorder:v2') ?? '{"dados":{"passos":[]}}').dados.passos
  const editar = (campo: string, valor: string, indice = '0') => {
    const alvo: any = new No('select', { 'data-rev-campo': campo, 'data-rev-index': indice })
    alvo.value = valor
    doWidget('userpulse-recorder-painel').listeners.change({ type: 'change', target: alvo })
  }
  const html = (): string => doWidget('userpulse-recorder-painel')?.innerHTML ?? ''
  const fase = (): string => JSON.parse(sessao.get('userpulse:recorder:v2') ?? '{"dados":{}}').dados.fase
  const focar = (no: No) => { sandbox.document.activeElement = no }
  return { disparar, acionar, passos, editar, html, fase, location, focar }
}

// Grava um passo no primeiro botão, abre a revisão e entra em "Apontar novamente".
async function recapturando(host: No[]) {
  const primeiro = h('button', { 'data-cy': 'btn-abrir' })
  const w = await gravador([primeiro, ...host])
  await w.disparar(primeiro)
  await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
  await w.acionar('userpulse-recorder-painel', '[data-rev-trocar]')
  return w
}

// <label> com a associação nativa (label.control) e o controle dentro.
function rotulado(tipo: 'checkbox' | 'radio', checked = false) {
  const controle = Object.assign(h('input', { type: tipo, name: 'status' }), { type: tipo, checked })
  const texto = h('span')
  const rotulo = Object.assign(h('label', {}, [controle, texto]), { control: controle })
  return { controle, texto, rotulo }
}

async function capturar(no: No, tipo = 'click', host: No[] = [no]) {
  const w = await gravador(host)
  await w.disparar(no, tipo)
  return w.passos()
}

describe('MOTOR-01C1: tag e role decidem antes do nome', () => {
  test('botão de busca/dropdown vira clique; elemento sem semântica mantém a heurística', async () => {
    for (const no of [
      h('button', { 'data-cy': 'btn-search' }), h('button', { class: 'dropdown' }), h('a', { id: 'busca' }),
      h('div', { role: 'button', 'data-cy': 'search' }),
    ]) {
      assert.equal((await capturar(no))[0].modo_avanco_interacao, 'ao_clicar')
    }
    assert.equal((await capturar(h('div', { 'data-cy': 'busca' })))[0].modo_avanco_interacao, 'ao_alterar_valor')
  })

  test('radio, switch, checkbox e summary são cliques; combobox mantém valor', async () => {
    for (const [no, titulo, modo] of [
      [h('div', { role: 'radio' }), 'Escolha uma opção', 'ao_clicar'],
      [h('div', { role: 'switch' }), 'Marque ou desmarque a opção', 'ao_clicar'],
      [h('div', { role: 'checkbox' }), 'Marque ou desmarque a opção', 'ao_clicar'],
      [h('summary'), 'Clique no botão', 'ao_clicar'],
      [h('div', { role: 'combobox' }), 'Escolha uma opção da lista', 'ao_alterar_valor'],
    ] as const) {
      const [passo] = await capturar(no)
      assert.deepEqual([passo.titulo, passo.modo_avanco_interacao], [titulo, modo])
    }
  })

  test('campos nativos seguem o evento; <input> botão é gravado no clique como manual', async () => {
    for (const no of [h('input', { type: 'checkbox' }), h('input', { type: 'radio' }), h('select', { name: 'status' })]) {
      assert.deepEqual(await capturar(no), [], 'clique em campo não grava')
      assert.equal((await capturar(no, 'change'))[0].modo_avanco_interacao, 'ao_alterar_valor')
    }
    const [passo] = await capturar(h('input', { type: 'submit', 'data-cy': 'btn-salvar' }))
    assert.deepEqual([passo.titulo, passo.modo_avanco_interacao, passo.seletor], ['Clique no botão', 'manual', 'btn-salvar'])
  })
})

describe('MOTOR-01C1: dado sensível', () => {
  test('botão que só cita e-mail é gravado, sem texto', async () => {
    const [passo] = await capturar(h('button', { 'data-cy': 'btn-enviar-email', 'aria-label': 'Enviar e-mail para Maria' }))
    assert.equal(passo.seletor, 'btn-enviar-email')
    assert.doesNotMatch(JSON.stringify(passo), /maria/i)
  })

  test('campo de e-mail, endereço no botão e botão de senha continuam ignorados', async () => {
    assert.deepEqual(await capturar(h('input', { name: 'email' }), 'change'), [])
    assert.deepEqual(await capturar(h('button', { 'aria-label': 'Copiar email maria@exemplo.test' })), [])
    assert.deepEqual(await capturar(h('button', { 'data-cy': 'btn-password' })), [])
    assert.deepEqual(await capturar(h('div', { 'data-cy': 'email' })), [])
  })
})

describe('MOTOR-01C1: controle em vez do ícone', () => {
  const botaoComIcone = () => {
    const icone = h('i', { 'aria-label': 'search' })
    return { icone, botao: h('button', { 'data-cy': 'btn-salvar' }, [icone]) }
  }

  test('captura o botão, não o ícone filho', async () => {
    const { icone, botao } = botaoComIcone()
    assert.equal((await capturar(icone, 'click', [botao]))[0].seletor, 'btn-salvar')
  })

  test('apontar novamente no ícone grava o botão', async () => {
    const { icone, botao } = botaoComIcone()
    const w = await recapturando([botao])
    await w.disparar(icone)
    assert.equal(w.passos()[0].seletor, 'btn-salvar')
  })
})

describe('MOTOR-01C1: recaptura sem escolha técnica', () => {
  test('alvo comprovado é aplicado sem modal e preserva texto, posição e modos', async () => {
    const destino = h('button', { 'data-cy': 'btn-salvar' })
    const w = await recapturando([destino])
    await w.acionar('userpulse-recorder-troca-bar', '[data-troca-cancelar]')
    const escolhas = {
      titulo: 'Meu título', descricao: 'Minha descrição', tooltip_posicao: 'bottom',
      modo_avanco_interacao: 'manual', acao_ao_avancar: 'clicar_elemento',
    }
    for (const [campo, valor] of Object.entries(escolhas)) w.editar(campo, valor)
    await w.acionar('userpulse-recorder-painel', '[data-rev-trocar]')
    await w.disparar(destino)
    assert.doesNotMatch(w.html(), /up-rec-modal-escolha/)
    const passo = w.passos()[0]
    assert.equal(passo.seletor, 'btn-salvar')
    for (const [campo, valor] of Object.entries(escolhas)) assert.equal(passo[campo], valor, campo)
  })

  test('alvo incerto não é aplicado nem substituído pelo primeiro; um controle fixo resolve depois', async () => {
    const repetidos = [h('button', { 'data-cy': 'btn-salvar' }), h('button', { 'data-cy': 'btn-salvar' })]
    const opcao = h('div', { role: 'option' })
    const solto = h('div')
    const fixo = h('button', { 'data-cy': 'btn-selecionar' })
    const w = await recapturando([...repetidos, h('div', { role: 'listbox' }, [opcao]), solto, fixo])
    const antes = w.passos()[0]
    for (const alvo of [repetidos[1], opcao, solto]) {
      await w.disparar(alvo)
      assert.deepEqual(w.passos()[0], antes)
      assert.equal(w.html(), '', 'sem modal de escolha')
    }
    await w.disparar(fixo)
    assert.equal(w.passos()[0].seletor, 'btn-selecionar')
  })

  test('revisão mostra o técnico fechado em Avançado', async () => {
    const w = await recapturando([])
    await w.acionar('userpulse-recorder-troca-bar', '[data-troca-cancelar]')
    const [visivel, avancado] = w.html().split('<details class="up-rec-revisao-config">')
    for (const marca of ['"titulo"', '"descricao"', 'data-rev-localizar', 'data-rev-trocar', 'data-rev-remover', 'data-rev-subir']) {
      assert.ok(visivel.includes(marca), marca)
    }
    for (const marca of ['up-rec-revisao-codigo', 'tooltip_posicao', 'modo_avanco_interacao', 'acao_ao_avancar']) {
      assert.ok(!visivel.includes(marca) && avancado.includes(marca), marca)
    }
  })
})

describe('MOTOR-01C1: rótulo e controle viram um passo só', () => {
  test('clique no rótulo não grava; o change grava o controle', async () => {
    for (const tipo of ['checkbox', 'radio'] as const) {
      const { controle, texto, rotulo } = rotulado(tipo)
      const w = await gravador([rotulo])
      await w.disparar(texto)
      assert.deepEqual(w.passos(), [])
      await w.disparar(controle, 'change')
      assert.deepEqual(w.passos().map(p => p.seletor), ['input[name="status"]'])
    }
  })

  test('sem associação provada, ou radio já marcado, o clique no rótulo continua gravado', async () => {
    const semControle = h('label', { 'data-cy': 'btn-opcao' })
    assert.equal((await capturar(semControle)).length, 1)
    const { rotulo } = rotulado('radio', true)
    assert.equal((await capturar(rotulo)).length, 1)
  })

  test('apontar novamente no rótulo aponta o controle', async () => {
    const { texto, rotulo } = rotulado('checkbox')
    const w = await recapturando([rotulo])
    await w.disparar(texto)
    assert.equal(w.passos()[0].seletor, 'input[name="status"]')
  })
})

describe('MOTOR-01C1: contexto fixo', () => {
  test('dialog/form/nav nativos desambiguam sem posição', async () => {
    for (const tag of ['dialog', 'form', 'nav']) {
      const botao = h('button')
      const [passo] = await capturar(botao, 'click', [h(tag, {}, [botao]), h('div', {}, [h('button')])])
      assert.deepEqual([passo.seletor, passo.alvo_ambiguo], [`${tag} button`, undefined])
    }
  })

  test('contexto repetido continua ambíguo, sem escolher o primeiro', async () => {
    const botao = h('button')
    const [passo] = await capturar(botao, 'click', [h('form', {}, [botao]), h('form', {}, [h('button')])])
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })

  test('item sem identificador dentro de listbox é ambíguo mesmo sendo o único', async () => {
    const item = h('button')
    const [passo] = await capturar(item, 'click', [h('div', { role: 'listbox' }, [item])])
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })
})

describe('MOTOR-01C2: captura com alvo único (só com o recurso ligado)', () => {
  const capturarCom = async (no: No, host: No[], alvo_unico: boolean) => {
    const w = await gravador(host, alvo_unico ? { alvo_unico: true } : {})
    await w.disparar(no)
    return { w, passo: w.passos()[0] }
  }
  const salvar = () => h('button', { 'data-cy': 'btn-salvar' })

  test('desligado: passo sem política e atributo repetido como antes', async () => {
    const botao = salvar()
    const { passo } = await capturarCom(botao, [h('div', { role: 'dialog' }, [botao]), salvar()], false)
    assert.deepEqual([passo.politica_alvo, passo.seletor, passo.alvo_ambiguo], [undefined, 'btn-salvar', 'btn-salvar'])
  })

  test('ligado: modal e formulário desambiguam o atributo repetido; JSON sai v3', async () => {
    for (const [container, ancora] of [
      [(no: No) => h('div', { role: 'dialog' }, [no]), '[role="dialog"]'],
      [(no: No) => h('form', { 'data-cy': 'form-cadastro' }, [no]), '[data-cy="form-cadastro"]'],
    ] as const) {
      const botao = salvar()
      const { w, passo } = await capturarCom(botao, [container(botao), salvar()], true)
      assert.deepEqual(
        [passo.politica_alvo, passo.seletor_tipo, passo.seletor, passo.alvo_ambiguo],
        [1, 'css', `${ancora} [data-cy="btn-salvar"]`, undefined],
      )
      await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
      await w.acionar('userpulse-recorder-painel', '[data-rev-gerar]')
      assert.match(w.html(), /userpulse\.tour\.v3/)
      assert.match(w.html(), /passos_v3/)
      // UXR-TOUR-02: fluxo aberto pelo editor volta ao editor, sem o atalho de importação.
      assert.match(w.html(), /Copiar passos para o editor/)
      assert.doesNotMatch(w.html(), /data-up-rec-importar|abrir importação/)
    }
  })

  test('ligado: item repetido em lista ou com role repetido pede recaptura', async () => {
    const naLista = salvar()
    const lista = h('ul', {}, [h('li', {}, [naLista]), h('li', {}, [salvar()])])
    const comRole = h('div', { role: 'button' })
    for (const [no, host] of [[naLista, [lista]], [comRole, [h('div', {}, [h('div', { role: 'button' }), comRole])]]] as const) {
      const { passo } = await capturarCom(no, [...host], true)
      assert.equal(passo.alvo_ambiguo, passo.seletor)
    }
  })
})

describe('MOTOR-01B + 01C1: recaptura dentro da revisão recuperável', () => {
  test('passo bloqueado orienta com os nomes atuais; apontar um controle fixo libera Passos prontos', async () => {
    const opcao = h('div', { role: 'option' })
    const fixo = h('button', { 'data-cy': 'btn-selecionar' })
    const w = await gravador([h('div', { role: 'listbox' }, [opcao]), fixo])
    await w.disparar(opcao)
    await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
    for (const texto of ['Ainda não dá para concluir', 'Apontar novamente', 'Voltar a gravar', 'Passos prontos']) {
      assert.ok(w.html().includes(texto), texto)
    }
    assert.doesNotMatch(w.html(), /Gerar JSON|"Trocar"/)

    await w.acionar('userpulse-recorder-painel', '[data-rev-trocar]')
    await w.disparar(fixo)
    assert.equal(w.passos()[0].seletor, 'btn-selecionar')
    assert.doesNotMatch(w.html(), /data-rev-bloqueio/)
    assert.equal(w.fase(), 'revisao')
    await w.acionar('userpulse-recorder-painel', '[data-rev-gerar]')
    assert.equal(w.fase(), 'final')
    assert.equal(w.passos()[0].seletor, 'btn-selecionar')
  })

  test('outro tipo de item: avisa, preserva as escolhas e só muda o modo quando o autor toca', async () => {
    const campo = h('input', { name: 'status' })
    const w = await recapturando([campo])
    await w.acionar('userpulse-recorder-troca-bar', '[data-troca-cancelar]')
    w.editar('titulo', 'Meu título')
    w.editar('acao_ao_avancar', 'clicar_elemento')
    assert.doesNotMatch(w.html(), /continua avançando por/)
    await w.acionar('userpulse-recorder-painel', '[data-rev-trocar]')
    await w.disparar(campo)

    const antes = w.passos()[0]
    assert.deepEqual(
      [antes.seletor, antes.titulo, antes.acao_ao_avancar, antes.modo_avanco_interacao],
      ['input[name="status"]', 'Meu título', 'clicar_elemento', 'ao_clicar'],
    )
    assert.match(w.html(), /data-rev-acao-rapida="ao_alterar_valor"/)
    assert.match(w.html(), /continua avançando por/)

    await w.acionar('userpulse-recorder-painel', '[data-rev-acao-rapida]', { 'data-rev-acao-rapida': 'ao_alterar_valor' })
    assert.deepEqual(w.passos()[0], { ...antes, modo_avanco_interacao: 'ao_alterar_valor' })
    assert.doesNotMatch(w.html(), /continua avançando por/)
    await w.acionar('userpulse-recorder-painel', '[data-rev-gerar]')
    assert.doesNotMatch(w.html(), /modo_sugerido|alvo_ambiguo/, 'marcas internas fora do JSON')
  })

  test('mesmo tipo de item não gera aviso', async () => {
    const destino = h('button', { 'data-cy': 'btn-salvar' })
    const w = await recapturando([destino])
    await w.disparar(destino)
    assert.equal(w.passos()[0].seletor, 'btn-salvar')
    assert.doesNotMatch(w.html(), /continua avançando por/)
  })

  test('apontar novamente em outro endereço atualiza a página de origem do passo', async () => {
    const destino = h('button', { 'data-cy': 'btn-salvar' })
    const w = await recapturando([destino])
    const antes = w.passos()[0].pagina
    w.location.href = 'http://host/app/outra'
    await w.disparar(destino)
    assert.equal(w.passos()[0].pagina, antes + 1)
  })

  test('data-testid e name em linha de tabela não são exportados nem aplicados na recaptura', async () => {
    const linhaDeTabela = (no: No) => h('tbody', {}, [h('tr', {}, [no])])
    for (const no of [h('button', { 'data-testid': 'btn-editar' }), h('input', { name: 'status' })]) {
      const [passo] = await capturar(no, no.tagName === 'INPUT' ? 'change' : 'click', [linhaDeTabela(no)])
      assert.equal(passo.alvo_ambiguo, passo.seletor)
      assert.doesNotMatch(passo.seletor, /data-testid|name=/)

      const w = await recapturando([linhaDeTabela(no)])
      const antes = w.passos()[0]
      await w.disparar(no)
      assert.deepEqual(w.passos()[0], antes)
    }
  })
})

describe('MOTOR-01C4: select customizado e opção temporária', () => {
  const select = (cy: string) => {
    const miolo = h('div', { class: 'ant-select-selection__placeholder' })
    const no = h('nz-select', { 'data-cy': cy, 'aria-label': 'Maria Souza', class: 'ant-select' },
      [h('div', { class: 'ant-select-selection', tabindex: '0' }, [miolo])])
    return { no, miolo }
  }
  const opcaoTemporaria = () => {
    const opcao = h('li', { class: 'ant-select-dropdown-menu-item', title: 'PARTICULAR', 'data-value': 'PARTICULAR' })
    return { opcao, overlay: h('div', { class: 'cdk-overlay-container' }, [h('ul', {}, [opcao])]) }
  }

  test('clique dentro de cada select grava o próprio controle, sem copiar o rótulo', async () => {
    const profissional = select('agendamento-select-profissional')
    const convenios = select('convenios-agendamento')
    const w = await gravador([profissional.no, convenios.no], { alvo_unico: true })
    for (const alvo of [profissional.miolo, convenios.miolo]) await w.disparar(alvo)

    assert.deepEqual(w.passos().map(p => [p.seletor, p.modo_avanco_interacao, p.alvo_ambiguo]), [
      ['agendamento-select-profissional', 'manual', undefined],
      ['convenios-agendamento', 'manual', undefined],
    ])
    assert.doesNotMatch(JSON.stringify(w.passos()), /maria/i)
  })

  test('com a lista do select aberta, a opção não vira passo', async () => {
    const convenios = select('convenios-agendamento')
    const aberto = h('nz-select', { 'data-cy': 'convenios-agendamento', class: 'ant-select ant-select-open' }, [convenios.miolo])
    const opcao = h('li', { class: 'ant-select-dropdown-menu-item' })
    const overlay = h('div', { class: 'ant-select-dropdown' }, [opcao])
    const w = await gravador([aberto, overlay], { alvo_unico: true })
    for (const alvo of [convenios.miolo, opcao]) await w.disparar(alvo)

    assert.deepEqual(w.passos().map(p => [p.seletor, p.descricao]), [['convenios-agendamento', 'Escolha uma opção e continue.']])
  })

  test('a opção bloqueia até sair, e o autor deixa o campo que a abriu no botão Próximo', async () => {
    const convenios = select('convenios-agendamento')
    const { opcao, overlay } = opcaoTemporaria()
    const w = await gravador([convenios.no, overlay], { alvo_unico: true })
    for (const alvo of [convenios.miolo, opcao]) await w.disparar(alvo)
    assert.equal(w.passos()[1].alvo_ambiguo, w.passos()[1].seletor)

    await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
    assert.match(w.html(), /data-rev-bloqueio/)
    await w.acionar('userpulse-recorder-painel', '[data-rev-remover]', { 'data-rev-index': '1' })
    w.editar('modo_avanco_interacao', 'manual')
    w.editar('descricao', 'Escolha uma opção e continue.')
    await w.acionar('userpulse-recorder-painel', '[data-rev-gerar]')
    assert.equal(w.fase(), 'final')
    assert.deepEqual(w.passos().map(p => [p.seletor, p.modo_avanco_interacao]), [['convenios-agendamento', 'manual']])
    assert.doesNotMatch(JSON.stringify(w.passos()), /maria|particular/i)
  })

  const oferta = /data-rev-acao-rapida="orientar_escolha" data-rev-index="(\d+)"/
  const orientar = { 'data-rev-acao-rapida': 'orientar_escolha', 'data-rev-index': '1' }

  test('MOTOR-01C5: o autor confirma a orientação no campo, sem perder texto nem copiar a opção', async () => {
    for (const escrita of ['', 'Texto do autor']) {
      const convenios = select('convenios-agendamento')
      const { opcao, overlay } = opcaoTemporaria()
      const salvar = h('button', { 'data-cy': 'btn-salvar' })
      const w = await gravador([convenios.no, overlay, salvar], { alvo_unico: true })
      for (const alvo of [convenios.miolo, opcao, salvar]) await w.disparar(alvo)
      await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
      if (escrita) {
        w.editar('descricao', escrita)
        w.editar('tooltip_posicao', 'right')
      }
      assert.equal(oferta.exec(w.html())?.[1], '1')
      const [campo, , seguinte] = w.passos()

      await w.acionar('userpulse-recorder-painel', '[data-rev-acao-rapida]', orientar)
      assert.deepEqual(w.passos(), [{
        ...campo, modo_avanco_interacao: 'manual', acao_ao_avancar: 'apenas_avancar',
        descricao: escrita || 'Escolha uma opção e continue.',
        tooltip_posicao: escrita ? 'right' : 'top',
      }, seguinte])
      await w.acionar('userpulse-recorder-painel', '[data-rev-gerar]')
      assert.equal(w.fase(), 'final')
      assert.doesNotMatch(JSON.stringify(w.passos()), /maria|particular/i)
    }
  })

  test('MOTOR-01C5: sem campo de lista logo antes, na mesma tela, a opção continua bloqueada', async () => {
    const semRelacao = async (antes: No, miolo: No, mudarTela = false) => {
      const { opcao, overlay } = opcaoTemporaria()
      const w = await gravador([antes, overlay], { alvo_unico: true })
      await w.disparar(miolo)
      if (mudarTela) w.location.href += '/outra'
      await w.disparar(opcao)
      await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
      assert.equal(w.passos().length, 2)
      assert.doesNotMatch(w.html(), oferta)
      assert.match(w.html(), /data-rev-bloqueio/)
    }
    const botao = h('button', { 'data-cy': 'btn-abrir' })
    await semRelacao(botao, botao)
    const campo = select('convenios-agendamento')
    await semRelacao(campo.no, campo.miolo, true)
  })

  test('MOTOR-01C5: texto do autor na opção impede a remoção', async () => {
    for (const [campoEditado, texto] of [['titulo', 'Texto do autor'], ['titulo', 'Preencha: preferência do usuário'], ['descricao', 'Texto do autor']]) {
      const convenios = select('convenios-agendamento')
      const { opcao, overlay } = opcaoTemporaria()
      const w = await gravador([convenios.no, overlay], { alvo_unico: true })
      for (const alvo of [convenios.miolo, opcao]) await w.disparar(alvo)
      await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
      w.editar(campoEditado, texto, '1')
      await w.acionar('userpulse-recorder-painel', '[data-rev-analisar]')
      assert.doesNotMatch(w.html(), oferta)
      assert.match(w.html(), /Este passo tem texto seu/)

      const antes = w.passos()
      await w.acionar('userpulse-recorder-painel', '[data-rev-acao-rapida]', orientar)
      assert.deepEqual(w.passos(), antes)
    }
  })

  test('MOTOR-01C5: uma opção não herda o campo da opção anterior', async () => {
    const convenios = select('convenios-agendamento')
    const primeira = opcaoTemporaria()
    const segunda = opcaoTemporaria()
    const w = await gravador([convenios.no, primeira.overlay, segunda.overlay], { alvo_unico: true })
    for (const alvo of [convenios.miolo, primeira.opcao, segunda.opcao]) await w.disparar(alvo)
    await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')

    await w.acionar('userpulse-recorder-painel', '[data-rev-acao-rapida]', orientar)
    assert.equal(w.passos().length, 2)
    assert.doesNotMatch(w.html(), oferta)
    assert.match(w.html(), /data-rev-bloqueio/)
  })

  test('MOTOR-01C5: reordenar não transfere a opção para outro campo', async () => {
    const profissional = select('agendamento-select-profissional')
    const convenios = select('convenios-agendamento')
    const { opcao, overlay } = opcaoTemporaria()
    const w = await gravador([profissional.no, convenios.no, overlay], { alvo_unico: true })
    for (const alvo of [profissional.miolo, convenios.miolo, opcao]) await w.disparar(alvo)
    await w.acionar('userpulse-recorder-bar', '[data-up-rec-finish]')
    assert.equal(oferta.exec(w.html())?.[1], '2')

    await w.acionar('userpulse-recorder-painel', '[data-rev-subir]', { 'data-rev-index': '2' })
    assert.doesNotMatch(w.html(), oferta)
    await w.acionar('userpulse-recorder-painel', '[data-rev-acao-rapida]', orientar)
    assert.equal(w.passos().length, 3)
  })

  test('data-cy repetido, mesmo com a cópia oculta, continua bloqueado', async () => {
    const alvo = select('agendamento-select-profissional')
    const copia = select('agendamento-select-profissional').no
    const w = await gravador([alvo.no, h('div', { style: 'display:none' }, [copia])], { alvo_unico: true })
    await w.disparar(alvo.miolo)
    assert.equal(w.passos()[0].alvo_ambiguo, w.passos()[0].seletor)
  })

  test('nome, código ou dado de linha no data-cy continuam descartados', async () => {
    const naTabela = select('convenio-select')
    const casos = [select('profissional-maria'), select('convenio-unimed'), select('profissional-123'), naTabela]
    for (const { no, miolo } of casos) {
      const host = no === naTabela.no ? [h('tbody', {}, [h('tr', {}, [no])])] : [no]
      const [passo] = await capturar(miolo, 'click', host)
      assert.notEqual(passo.seletor_tipo, 'data_cy')
      assert.doesNotMatch(JSON.stringify(passo), /maria|unimed|123|convenio-select/i)
    }
  })
})

describe('campo de escolha e menu: o que pode e o que não pode entrar no seletor', () => {
  const campo = (attrs: Record<string, string> = {}) => {
    const miolo = h('div')
    return { miolo, no: h('nz-select', attrs, [miolo]) }
  }
  const noForm = (...filhos: No[]) => h('form', { id: 'agendamentoForm' }, filhos)
  const gravar = async (alvo: No, host: No[]) => {
    const w = await gravador(host, { alvo_unico: true })
    await w.disparar(alvo)
    return w.passos()
  }

  test('nome de campo fora do vocabulário, sem nome ou em dado: bloqueado e não copiado', async () => {
    const identificado = campo({ formcontrolname: 'maria' })
    const anonimo = campo()
    const rotulado = campo()
    const emTabela = campo({ formcontrolname: 'procedimento' })
    for (const [alvo, host] of [
      [identificado.miolo, noForm(identificado.no)],
      [anonimo.miolo, noForm(anonimo.no)],
      [rotulado.miolo, noForm(h('nz-form-item', {}, [h('label', { for: 'maria' }), rotulado.no]))],
      [emTabela.miolo, noForm(h('table', {}, [h('tbody', {}, [h('tr', {}, [emTabela.no])])]))],
    ] as const) {
      const [passo] = await gravar(alvo, [host])
      assert.equal(passo.alvo_ambiguo, passo.seletor)
      assert.doesNotMatch(passo.seletor, /maria|formcontrolname|:not/i)
    }
  })

  test('termos de campo permitidos identificam por formcontrolname ou componente, só dentro do formulário', async () => {
    const procedimento = campo({ formcontrolname: 'procedimento' })
    const hora = campo()
    for (const [alvo, host, seletor] of [
      [procedimento.miolo, noForm(procedimento.no), 'form#agendamentoForm nz-select[formcontrolname="procedimento"]'],
      [hora.miolo, noForm(h('app-time-picker-agendamento', {}, [hora.no])), 'form#agendamentoForm app-time-picker-agendamento nz-select'],
    ] as const) {
      const [passo] = await gravar(alvo, [host])
      assert.deepEqual([passo.seletor, passo.alvo_ambiguo, passo.modo_avanco_interacao], [seletor, undefined, 'manual'])
    }
    const solto = campo({ formcontrolname: 'procedimento' })
    const [passo] = await gravar(solto.miolo, [solto.no])
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })

  test('componente que envolve mais de um campo não identifica nenhum deles', async () => {
    const hora = campo()
    const outro = campo()
    const [passo] = await gravar(hora.miolo, [noForm(h('app-agendamento', {}, [hora.no, outro.no]))])
    assert.equal(passo.alvo_ambiguo, passo.seletor)
  })

  test('opção de outro popup não é atribuída ao último campo', async () => {
    const meu = campo({ 'data-cy': 'agendamento-select-profissional' })
    const outro = campo({ class: 'ant-select-open' })
    const opcao = h('li', { class: 'ant-select-dropdown-menu-item' })
    const w = await gravador([meu.no, outro.no, h('div', { class: 'ant-select-dropdown' }, [opcao])], { alvo_unico: true })
    for (const alvo of [meu.miolo, opcao]) await w.disparar(alvo)
    assert.equal(w.passos().length, 2)
    assert.equal(w.passos()[1].alvo_ambiguo, w.passos()[1].seletor)
  })

  test('dia de calendário sem campo dono vira um único passo bloqueado, sem data', async () => {
    const dia = h('td', { role: 'gridcell', title: '2031-05-17' })
    const w = await gravador([h('div', { class: 'ant-calendar-picker-container' }, [dia])], { alvo_unico: true })
    for (const alvo of [dia, dia]) await w.disparar(alvo)
    assert.equal(w.passos().length, 1)
    assert.equal(w.passos()[0].alvo_ambiguo, w.passos()[0].seletor)
    assert.doesNotMatch(JSON.stringify(w.passos()), /2031/)
  })

  test('calendário só é do campo com um popup, foco nele e sem clique fora no meio', async () => {
    const cenario = async (preparar: (w: any, x: { fora: No; input: No }) => Promise<void>, popups = 1) => {
      const input = h('input', { 'data-cy': 'agendamento-data' })
      const data = h('nz-date-picker', {}, [input])
      const dia = h('td')
      const interno = h('input', { class: 'ant-calendar-input' })
      const popup = h('div', { class: 'ant-calendar-picker-container' }, [interno, dia])
      const outros = popups > 1 ? [h('div', { class: 'ant-calendar-picker-container' })] : []
      const fora = h('div')
      const w = await gravador([data, popup, fora, ...outros], { alvo_unico: true })
      await w.disparar(input)
      w.focar(interno)
      await preparar(w, { fora, input })
      await w.disparar(dia)
      return w.passos().map(p => Boolean(p.alvo_ambiguo))
    }
    assert.deepEqual(await cenario(async () => {}), [false])
    assert.deepEqual(await cenario(async (w, x) => { await w.disparar(x.fora); await w.disparar(x.input) }), [false], 'reabriu o mesmo campo')
    assert.deepEqual(await cenario(async (w, x) => { await w.disparar(x.fora) }), [false, true], 'clique fora')
    assert.deepEqual(await cenario(async (w, x) => { w.focar(x.fora) }), [false, true], 'foco fora do popup')
    assert.deepEqual(await cenario(async () => {}, 2), [false, true], 'dois popups')
  })

  test('clique de script não grava passo', async () => {
    const salvar = h('button', { 'data-cy': 'btn-salvar' })
    const w = await gravador([salvar], { alvo_unico: true })
    await w.disparar(salvar, 'click', false)
    assert.deepEqual(w.passos(), [])
  })

  test('"Tratamentos" só vale como rótulo na navegação, nunca em dado, fora dela ou junto de nome', async () => {
    const item = (title: string) => h('div', { title })
    const menu = (no: No) => h('aside', { id: 'featurePanel' }, [no])
    const ok = item('Tratamentos')
    const [passo] = await gravar(ok, [menu(ok)])
    assert.equal(passo.seletor, 'aside#featurePanel > div[title="Tratamentos"]')
    assert.equal(passo.alvo_ambiguo, undefined)

    const fora = item('Tratamentos')
    const dado = item('Tratamentos')
    const pessoa = item('Maria Souza')
    const composto = item('Tratamentos de Maria')
    for (const [alvo, host] of [
      [fora, fora],
      [dado, menu(h('table', {}, [h('tbody', {}, [h('tr', {}, [dado])])]))],
      [pessoa, menu(pessoa)],
      [composto, menu(composto)],
    ] as const) {
      const passos = await gravar(alvo, [host])
      assert.doesNotMatch(JSON.stringify(passos), /title=|maria/i)
    }
  })
})
