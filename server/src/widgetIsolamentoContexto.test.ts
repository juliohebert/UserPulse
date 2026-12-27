import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// JORN-AUD01 — resposta assíncrona e continuação de tour nunca atravessam identidade (tenant/usuário). widget.js via
// vm; o teste prende respostas e libera depois. Cada criarWidget é um documento novo: compartilhar `sessao` simula o
// reload da mesma aba. Não prova DOM real nem rede/banco (isso é prova de navegador).
const CODIGO = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
const PAINEL = 'userpulse-jornada-painel'
const FAB = 'userpulse-jornada-fab'
const RETOMADA = 'userpulse:tour_resume:v1'
const PREVIA = 'userpulse:tour_preview_resume:v1'

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const resposta = (status: number, corpo: unknown) => ({
  ok: status < 300, status, json: () => Promise.resolve(corpo), text: () => Promise.resolve(JSON.stringify(corpo)),
})

const tour = {
  id: 't1', slug: 't1', titulo: 'Tour', sistema: 'erp',
  passos: [{ titulo: 'P1', descricao: 'D', seletor: 'alvo' }, { titulo: 'P2', descricao: 'D', seletor: 'alvo' }],
}

function jornadas(dono: string) {
  const etapas = [
    { id: 'e-link', tipo: 'link', titulo: 'Link', status: 'pendente', url: 'https://exemplo.test/x' },
    { id: 'e-tour', tipo: 'tour', titulo: 'Tour', status: 'pendente', tour },
  ]
  return [{
    id: 'j1', titulo: `Jornada de ${dono}`, progresso: { blocos_concluidos: 0, blocos_total: 1, concluida: false },
    blocos: [{ id: 'p1', titulo: 'P', ativo: true, progresso: { etapas_concluidas: 0, etapas_total: 2, concluido: false }, etapas }],
  }]
}

interface Retido { rota: string; usuario: string; corpo: any; responder: (corpo: unknown, status?: number) => void; falhar: () => void }

function criarWidget(opcoes: { sessao?: Map<string, string>; search?: string } = {}) {
  const sessao = opcoes.sessao ?? new Map<string, string>()
  const pedidos: Array<{ rota: string; usuario: string; corpo: any }> = []
  const retidos: Retido[] = []
  const presos = new Set<string>()
  const anexados: any[] = []
  const cores: string[] = []
  const timers = new Map<number, () => void>()
  let sequencia = 0
  class Element {
    disabled = false
    constructor(private seletor: string, private atributos: Record<string, string> = {}) {}
    closest(seletor: string) { return seletor === this.seletor ? this : null }
    getAttribute(nome: string) { return this.atributos[nome] ?? null }
  }
  const criarElemento = () => {
    const listeners: Record<string, (e: unknown) => void> = {}
    const el: any = {
      id: '', className: '', innerHTML: '', textContent: '', style: {}, listeners,
      addEventListener(tipo: string, fn: (e: unknown) => void) { listeners[tipo] = fn },
      removeEventListener() {}, setAttribute() {}, appendChild() {}, focus() {}, contains: () => false,
      remove() { const i = anexados.indexOf(el); if (i >= 0) anexados.splice(i, 1) },
      querySelector: () => null, querySelectorAll: () => [],
    }
    return el
  }
  const alvoDoTour = {
    getAttribute: () => null, hasAttribute: () => false, addEventListener() {}, removeEventListener() {}, scrollIntoView() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 10, bottom: 10, width: 10, height: 10 }),
  }
  const local = { pathname: '/app/home', href: 'http://localhost/app/home', search: opcoes.search ?? '', hash: '' }
  const history = { state: null, pushState() {}, replaceState() {} }
  const storage = (dados: Map<string, string>) => ({
    getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v) }, removeItem: (k: string) => { dados.delete(k) },
  })
  const padrao = (rota: string, usuario: string): unknown => {
    if (rota === '/jornadas') return jornadas(usuario)
    if (rota === '/tour') return tour
    if (rota.endsWith('candidatas')) return []
    return {}
  }
  const sandbox: Record<string, any> = {
    console, URL, URLSearchParams, Element, history,
    fetch: (url: string, init?: { body?: string }) => {
      const alvo = new URL(url)
      const corpo = init?.body ? JSON.parse(init.body) : null
      const rota = alvo.pathname.replace('/api/widget', '')
      const usuario = corpo?.usuario_id ?? alvo.searchParams.get('usuario_id') ?? ''
      pedidos.push({ rota, usuario, corpo })
      if (!presos.has(rota)) return Promise.resolve(resposta(200, padrao(rota, usuario)))
      return new Promise((resolve, reject) => retidos.push({
        rota, usuario, corpo,
        responder: (dados, status = 200) => resolve(resposta(status, dados)),
        falhar: () => reject(new Error('rede')),
      }))
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' }, title: '',
      getElementById: (id: string) => anexados.find(el => el.id === id) ?? null,
      createElement: criarElemento,
      querySelector: () => null,
      querySelectorAll: (seletor: string) => (seletor === '[data-cy="alvo"]' ? [alvoDoTour] : []),
      addEventListener() {}, removeEventListener() {},
      body: { appendChild(el: unknown) { anexados.push(el) }, style: {} }, head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty(nome: string, valor: string) { if (nome === '--up-primary') cores.push(valor) } } },
    },
    window: {
      location: local, history, localStorage: storage(new Map()), sessionStorage: storage(sessao),
      addEventListener() {}, removeEventListener() {}, open() {},
      setTimeout: (cb: () => void) => { timers.set(++sequencia, cb); return sequencia }, clearTimeout: (id: number) => { timers.delete(id) },
      scrollTo() {}, requestAnimationFrame: (cb: () => void) => { cb(); return 0 },
      CSS: { escape: (v: string) => v }, navigator: { userAgent: 'node:test' }, innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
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
  const porId = (id: string) => anexados.find(el => el.id === id) ?? null
  const clicar = async (id: string, seletor: string, atributos?: Record<string, string>) => {
    const el = porId(id)
    assert.ok(el, `${id} precisa estar na tela`)
    el.listeners.click({ target: new Element(seletor, atributos), preventDefault() {}, stopPropagation() {} })
    await drenar()
  }

  return {
    up, sessao, pedidos, retidos, cores, local, history, drenar, porId, clicar,
    segurar(...rotas: string[]) { for (const r of rotas) presos.add(r) },
    tourAtivo: () => up._internal.tourGetTestSnapshot().ativo as boolean,
    tourIndice: () => up._internal.tourGetTestSnapshot().indice as number,
    async init(usuario: string, extra: Record<string, unknown> = {}) {
      up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: usuario, ...extra })
      await drenar()
    },
    async abrir() { up.abrirJornadas(); await drenar() },
    async etapa(indice: number) {
      await clicar(PAINEL, '[data-up-jorn-etapa]', { 'data-up-jorn-jornada': 'j1', 'data-up-jorn-bloco': 'p1', 'data-up-jorn-etapa': String(indice) })
    },
    async comecarTour() { await clicar('userpulse-tour-root', '[data-up-tour-intro-comecar]') },
  }
}

type Widget = ReturnType<typeof criarWidget>

const aberturas = (w: Widget) => w.pedidos.filter(p => p.corpo?.tipo_evento === 'jornada_aberta').map(p => p.usuario)

// Documento 1: tour manual no 1º passo, o que grava a continuação pelo caminho real.
async function tourEmAndamento(usuario: string) {
  const w = criarWidget()
  await w.init(usuario)
  w.up.iniciarTour('t1')
  await w.drenar()
  await w.comecarTour()
  assert.ok(w.sessao.has(RETOMADA), 'continuação gravada')
  return w.sessao
}

describe('F1: GET de jornadas atrasado', () => {
  for (const [nome, extra] of [['mesmo tenant', {}], ['outro tenant', { public_key: 'pk2' }]] as const) {
    test(`de A não abre painel para B (${nome}), no sucesso nem no erro`, async () => {
      for (const desfecho of ['sucesso', 'erro']) {
        const w = criarWidget()
        await w.init('a')
        w.segurar('/jornadas')
        await w.abrir()
        const [deA] = w.retidos
        await w.init('b', extra)
        if (desfecho === 'erro') deA.falhar()
        else deA.responder(jornadas('a'))
        await w.drenar()
        assert.equal(w.porId(PAINEL), null, desfecho)
        assert.deepEqual(aberturas(w), [], desfecho)
      }
    })
  }

  test('A→B→A invalida o clique antigo', async () => {
    const w = criarWidget()
    await w.init('a')
    w.segurar('/jornadas')
    await w.abrir()
    const [antigo] = w.retidos
    await w.init('b')
    await w.init('a')
    antigo.responder(jornadas('a'))
    await w.drenar()
    assert.equal(w.porId(PAINEL), null)
    assert.deepEqual(aberturas(w), [])
  })

  test('troca de conta antes do GET (tour do botão Ajuda ainda em consulta) não abre painel para B', async () => {
    const w = criarWidget()
    await w.init('a')
    w.segurar('/tour/candidatas')
    await w.abrir()
    const [deA] = w.retidos
    await w.init('b')
    deA.responder([])
    await w.drenar()
    assert.equal(w.porId(PAINEL), null)
    assert.deepEqual(aberturas(w), [])
  })

  const irParaLogin = async (w: Widget) => {
    w.local.pathname = '/login'
    w.local.href = 'http://localhost/login'
    ;(w.history.pushState as any)(null, '', '/login')
    await w.drenar()
  }

  test('rota de pré-login sem novo init descarta o GET, no sucesso e no erro', async () => {
    for (const desfecho of ['sucesso', 'erro']) {
      const w = criarWidget()
      await w.init('a')
      w.segurar('/jornadas')
      await w.abrir()
      const [clique] = w.retidos
      await irParaLogin(w)
      if (desfecho === 'erro') clique.falhar()
      else clique.responder(jornadas('a'))
      await w.drenar()
      assert.equal(w.porId(PAINEL), null, desfecho)
      assert.deepEqual(aberturas(w), [], desfecho)
    }
  })

  test('resposta de tour do clique após pré-login não abre painel', async () => {
    const w = criarWidget()
    await w.init('a')
    w.segurar('/tour/candidatas')
    await w.abrir()
    const [clique] = w.retidos
    await irParaLogin(w)
    clique.responder([])
    await w.drenar()
    assert.equal(w.porId(PAINEL), null)
    assert.deepEqual(aberturas(w), [])
  })

  test('mesma identidade: re-init, navegação e updateContext preservam o clique', async () => {
    const w = criarWidget()
    await w.init('a')
    w.segurar('/jornadas')
    await w.abrir()
    const [clique] = w.retidos
    await w.init('a')
    w.local.pathname = '/app/outra'
    w.local.href = 'http://localhost/app/outra'
    ;(w.history.pushState as any)(null, '', '/app/outra')
    w.up.updateContext({ cliente_id: '2' })
    await w.init('a', { tela: 'outra' })
    clique.responder(jornadas('a'))
    await w.drenar()
    assert.match(w.porId(PAINEL).innerHTML, /Jornada de a/)
    assert.deepEqual(aberturas(w), ['a'])
  })
})

describe('F2: resposta de evento de jornada atrasada', () => {
  test('não grava a execução de A na conta B', async () => {
    const w = criarWidget()
    await w.init('a')
    w.segurar('/jornada/evento')
    await w.abrir()
    const [deA] = w.retidos
    const execucao = deA.corpo.execucao_jornada_id
    await w.init('b')
    deA.responder({ execucao_jornada_id: execucao }, 201)
    await w.drenar()
    assert.equal(w.sessao.get('userpulse:jornada_execucao:v1:pk:a:j1'), execucao)
    assert.equal(w.sessao.has('userpulse:jornada_execucao:v1:pk:b:j1'), false)
    await w.abrir()
    assert.notEqual(w.retidos.at(-1)!.corpo.execucao_jornada_id, execucao)
  })

  test('mesma conta: a conclusão autoritativa de link continua marcando a etapa', async () => {
    const w = criarWidget()
    await w.init('a')
    await w.abrir()
    w.segurar('/jornada/evento')
    await w.etapa(0)
    const conclusao = w.retidos.find(r => r.corpo.tipo_evento === 'etapa_concluida')!
    await w.init('a')
    w.up.updateContext({ cliente_id: '2' })
    conclusao.responder({ etapa_concluida: true }, 201)
    await w.drenar()
    assert.match(w.porId(PAINEL).innerHTML, /1 de 2 etapas concluídas/)
    assert.equal(w.sessao.get('userpulse:jornada_execucao:v1:pk:a:j1'), conclusao.corpo.execucao_jornada_id)
  })
})

describe('F3: continuação de tour após reload', () => {
  test('mesma conta retoma no passo seguinte, inclusive em outro sistema com a mesma public_key', async () => {
    for (const extra of [{}, { sistema: 'crm' }]) {
      const w = criarWidget({ sessao: await tourEmAndamento('a') })
      await w.init('a', extra)
      assert.equal(w.tourAtivo(), true)
      assert.equal(w.tourIndice(), 1)
    }
  })

  test('outra conta ou outro tenant não retoma e descarta', async () => {
    for (const [usuario, extra] of [['b', {}], ['a', { public_key: 'pk2' }]] as const) {
      const w = criarWidget({ sessao: await tourEmAndamento('a') })
      await w.init(usuario, extra)
      assert.equal(w.tourAtivo(), false)
      assert.equal(w.sessao.has(RETOMADA), false)
    }
  })

  test('init sem usuario_id preserva; a identificação posterior retoma', async () => {
    const w = criarWidget({ sessao: await tourEmAndamento('a') })
    await w.init('')
    assert.equal(w.tourAtivo(), false)
    assert.ok(w.sessao.has(RETOMADA))
    await w.init('a')
    assert.equal(w.tourAtivo(), true)
  })

  test('tour autônomo anônimo continua retomando', async () => {
    const w = criarWidget({ sessao: await tourEmAndamento('') })
    await w.init('')
    assert.equal(w.tourAtivo(), true)
  })

  test('continuação sem dono (formato anterior) não retoma', async () => {
    const sessao = new Map([[RETOMADA, JSON.stringify({ v: 1, modo: 'runtime', tourSlug: 't1', indiceProximo: 1, savedAt: Date.now() })]])
    const w = criarWidget({ sessao })
    await w.init('a')
    assert.equal(w.tourAtivo(), false)
  })

  test('prévia do gravador retoma sem dono, como antes', async () => {
    const previa = { v: 1, modo: 'preview_usuario', tourInline: tour, indiceProximo: 1, savedAt: Date.now() }
    const w = criarWidget({ sessao: new Map([[PREVIA, JSON.stringify(previa)]]), search: '?userpulse_preview=1' })
    await w.init('b')
    assert.equal(w.tourAtivo(), true)
  })

  test('tour de jornada: troca de conta durante o GET de resumo não retoma nem dispara o callback antigo', async () => {
    const primeiro = criarWidget()
    await primeiro.init('a')
    await primeiro.abrir()
    await primeiro.etapa(1)
    await primeiro.comecarTour()
    const salvo = primeiro.sessao.get(RETOMADA)!
    assert.ok(JSON.parse(salvo).jornadaContexto)

    for (const troca of [false, true]) {
      const w = criarWidget({ sessao: new Map([[RETOMADA, salvo]]) })
      w.segurar('/jornadas')
      await w.init('a')
      const deA = w.retidos.filter(r => r.usuario === 'a')
      const marca = w.pedidos.length
      if (troca) await w.init('b')
      for (const r of deA) r.responder(jornadas('a'))
      await w.drenar()
      assert.equal(w.tourAtivo(), !troca)
      if (troca) {
        assert.equal(w.pedidos.slice(marca).some(p => p.usuario === 'a'), false)
        assert.equal(w.sessao.has(RETOMADA), false)
      }
    }
  })
})

describe('F4: botão Ajuda e aparência', () => {
  test('troca de conta retira o botão e a resposta atrasada de A não o traz de volta', async () => {
    const w = criarWidget()
    await w.init('a')
    assert.ok(w.porId(FAB))
    w.segurar('/jornadas')
    await w.init('a', { tela: 'outra' })
    await w.init('b')
    assert.equal(w.porId(FAB), null)
    for (const r of w.retidos.filter(p => p.usuario === 'a')) r.responder(jornadas('a'))
    await w.drenar()
    assert.equal(w.porId(FAB), null)
  })

  test('cor de A que chega atrasada não é aplicada na sessão de B', async () => {
    const w = criarWidget()
    w.segurar('/aparencia')
    await w.init('a')
    await w.init('b', { public_key: 'pk2' })
    w.retidos[0].responder({ cor_principal: '#aa0000' })
    await w.drenar()
    assert.deepEqual(w.cores, [])
    w.retidos[1].responder({ cor_principal: '#00bb00' })
    await w.drenar()
    assert.deepEqual(w.cores, ['#00bb00'])
  })
})
