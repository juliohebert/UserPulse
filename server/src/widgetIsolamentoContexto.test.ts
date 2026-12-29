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

interface Retido { rota: string; usuario: string; corpo: any; signal?: AbortSignal; responder: (corpo: unknown, status?: number) => void; falhar: () => void }

function criarWidget(opcoes: { sessao?: Map<string, string>; search?: string; abortController?: typeof AbortController } = {}) {
  const sessao = opcoes.sessao ?? new Map<string, string>()
  const pedidos: Array<{ rota: string; usuario: string; corpo: any; signal?: AbortSignal }> = []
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
    fetch: (url: string, init?: { body?: string; signal?: AbortSignal }) => {
      const alvo = new URL(url)
      const corpo = init?.body ? JSON.parse(init.body) : null
      const rota = alvo.pathname.replace('/api/widget', '')
      const usuario = corpo?.usuario_id ?? alvo.searchParams.get('usuario_id') ?? ''
      const signal = init?.signal
      pedidos.push({ rota, usuario, corpo, signal })
      if (!presos.has(rota)) return Promise.resolve(resposta(200, padrao(rota, usuario)))
      return new Promise((resolve, reject) => retidos.push({
        rota, usuario, corpo, signal,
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
      scrollTo() {}, requestAnimationFrame: (cb: () => void) => { cb(); return 0 }, AbortController: opcoes.abortController,
      CSS: { escape: (v: string) => v }, navigator: { userAgent: 'node:test' }, innerWidth: 1024, innerHeight: 768, pageYOffset: 0,
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(CODIGO, sandbox, { filename: 'widget.js' })
  const up = sandbox.window.UserPulse

  const drenar = async () => {
    for (let i = 0; i < 5; i++) {
      await tick()
      // O timeout da retomada não dispara sozinho: o teste decide quando a rede "estoura".
      const pendentes = [...timers].filter(([, cb]) => cb.name !== 'tourRetomadaEstourou')
      for (const [id] of pendentes) timers.delete(id)
      for (const [, cb] of pendentes) cb()
    }
  }
  const estourarRetomada = async () => {
    const alvos = [...timers].filter(([, cb]) => cb.name === 'tourRetomadaEstourou')
    assert.equal(alvos.length, 1, 'um timeout de retomada ativo')
    timers.delete(alvos[0][0])
    alvos[0][1]()
    await drenar()
  }
  const porId = (id: string) => anexados.find(el => el.id === id) ?? null
  const clicar = async (id: string, seletor: string, atributos?: Record<string, string>) => {
    const el = porId(id)
    assert.ok(el, `${id} precisa estar na tela`)
    el.listeners.click({ target: new Element(seletor, atributos), preventDefault() {}, stopPropagation() {} })
    await drenar()
  }

  return {
    up, sessao, pedidos, retidos, cores, local, history, drenar, estourarRetomada, porId, clicar,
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
  // MOTOR-01A: reload sem ação do usuário retoma o MESMO passo (antes avançava sozinho).
  test('mesma conta retoma no mesmo passo, inclusive em outro sistema com a mesma public_key', async () => {
    for (const extra of [{}, { sistema: 'crm' }]) {
      const w = criarWidget({ sessao: await tourEmAndamento('a') })
      await w.init('a', extra)
      assert.equal(w.tourAtivo(), true)
      assert.equal(w.tourIndice(), 0)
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

  test('prévia antiga no armazenamento nunca é retomada sem autorização', async () => {
    const previa = { v: 1, modo: 'preview_usuario', tourInline: tour, indiceProximo: 1, savedAt: Date.now() }
    const w = criarWidget({ sessao: new Map([[PREVIA, JSON.stringify(previa)]]), search: '?userpulse_preview=1' })
    await w.init('b')
    assert.equal(w.tourAtivo(), false)
    assert.equal(w.sessao.has(PREVIA), false)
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

describe('JORN-AUD02: retomada de tour de jornada', () => {
  // Grava a continuação pelo caminho real: etapa da Jornada → "Começar tour".
  async function continuacaoDeJornada() {
    const w = criarWidget()
    await w.init('a')
    await w.abrir()
    await w.etapa(1)
    await w.comecarTour()
    return JSON.parse(w.sessao.get(RETOMADA)!)
  }
  const recarregar = (dados: unknown) => criarWidget({ sessao: new Map([[RETOMADA, JSON.stringify(dados)]]) })
  const consultas = (w: Widget, rota: string) => w.pedidos.filter(p => p.rota === rota).length
  // Reload com o GET preso: o 1º retido é o da retomada (o do FAB legado só sai depois da aparência).
  async function reloadPreso(dados: unknown) {
    const w = recarregar(dados)
    w.segurar('/jornadas')
    await w.init('a')
    return { w, retomada: w.retidos[0] }
  }

  test('tour exclusivo retoma com uma consulta a /jornadas e nenhuma a /tour', async () => {
    const salvo = await continuacaoDeJornada()
    assert.equal(salvo.tourId, 't1')
    const w = recarregar(salvo)
    w.up.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'a' })
    assert.equal(consultas(w, '/jornadas'), 1)
    await w.drenar()
    assert.equal(w.tourAtivo(), true)
    assert.equal(w.tourIndice(), 0)
    assert.equal(consultas(w, '/tour'), 0)
    assert.equal(consultas(w, '/jornadas'), 2, '1 da retomada + 1 do FAB legado')
  })

  test('conclusão retomada mantém os IDs de execução', async () => {
    const salvo = await continuacaoDeJornada()
    const w = recarregar({ ...salvo, concluir: true, indiceProximo: null })
    await w.init('a')
    const evento = w.pedidos.find(p => p.corpo?.tipo_evento === 'concluido')!.corpo
    assert.equal(evento.execucao_id, salvo.execucao_id)
    assert.equal(evento.execucao_jornada_id, salvo.jornadaContexto.execucaoJornadaId)
    assert.deepEqual([evento.jornada_id, evento.bloco_id, evento.etapa_id], ['j1', 'p1', 'e-tour'])
  })

  const refazer = (dados: any) => ({ ...dados, jornadaContexto: { ...dados.jornadaContexto, contextoExtra: { refazer: true } } })
  const etapaTour = (lista: any) => lista[0].blocos[0].etapas[1]
  const inelegiveis: Array<[string, (lista: any) => void, ((dados: any) => any)?]> = [
    ['jornada ausente', lista => { lista.length = 0 }],
    ['etapa excluída', lista => { lista[0].blocos[0].etapas.pop() }],
    ['pacote inativo', lista => { lista[0].blocos[0].ativo = false }],
    ['etapa deixou de ser tour', lista => { etapaTour(lista).tipo = 'link' }],
    ['tour trocado (id)', lista => { etapaTour(lista).tour = { ...tour, id: 't2' } }],
    ['tour trocado (slug)', lista => { etapaTour(lista).tour = { ...tour, slug: 't2' } }],
    ['pacote fora de ordem', lista => {
      lista[0].permitir_pacotes_fora_ordem = false
      lista[0].blocos[0].obrigatorio = true
      lista[0].blocos.unshift({ id: 'p0', obrigatorio: true, progresso: { concluido: false }, etapas: [] })
    }],
    ['etapa já concluída', lista => { etapaTour(lista).status = 'concluida' }],
    ['refazer revogado', lista => { etapaTour(lista).status = 'concluida'; lista[0].permitir_refazer = false }, refazer],
  ]

  for (const [nome, alterar, ajustar] of inelegiveis) {
    test(`200 inelegível descarta sem repetir: ${nome}`, async () => {
      const salvo = await continuacaoDeJornada()
      const { w, retomada } = await reloadPreso(ajustar ? ajustar(salvo) : salvo)
      const lista = structuredClone(jornadas('a'))
      alterar(lista)
      const antes = consultas(w, '/jornadas')
      retomada.responder(lista)
      await w.drenar()
      assert.equal(w.tourAtivo(), false)
      assert.equal(w.sessao.has(RETOMADA), false)
      assert.equal(consultas(w, '/jornadas'), antes)
    })
  }

  test('refazer ainda permitido retoma etapa concluída', async () => {
    const { w, retomada } = await reloadPreso(refazer(await continuacaoDeJornada()))
    const lista: any = structuredClone(jornadas('a'))
    lista[0].permitir_refazer = true
    etapaTour(lista).status = 'concluida'
    retomada.responder(lista)
    await w.drenar()
    assert.equal(w.tourIndice(), 0)
    assert.equal(w.tourAtivo(), true)
  })

  test('continuação de jornada sem tourId é descartada sem consulta de retomada', async () => {
    const salvo = await continuacaoDeJornada()
    delete salvo.tourId
    const w = recarregar(salvo)
    await w.init('a')
    assert.equal(w.tourAtivo(), false)
    assert.equal(w.sessao.has(RETOMADA), false)
    assert.equal(consultas(w, '/jornadas'), 1, 'só o FAB legado')
  })

  test('500, rede e corpo inválido repetem e depois retomam', async () => {
    const salvo = await continuacaoDeJornada()
    for (const falha of [(r: Retido) => r.responder({}, 500), (r: Retido) => r.falhar(), (r: Retido) => r.responder({})]) {
      const { w, retomada } = await reloadPreso(salvo)
      falha(retomada)
      await w.drenar()
      assert.ok(w.sessao.has(RETOMADA))
      w.retidos.at(-1)!.responder(jornadas('a'))
      await w.drenar()
      assert.equal(w.tourAtivo(), true)
      assert.equal(w.tourIndice(), 0)
    }
  })

  test('4xx definitivo encerra sem repetir nem mostrar o tour', async () => {
    const salvo = await continuacaoDeJornada()
    for (const status of [401, 403, 404, 409]) {
      const { w, retomada } = await reloadPreso(salvo)
      const antes = consultas(w, '/jornadas')
      retomada.responder({}, status)
      await w.drenar()
      assert.equal(w.tourAtivo(), false, String(status))
      assert.equal(w.porId('userpulse-tour-root'), null, String(status))
      assert.equal(w.sessao.has(RETOMADA), false, String(status))
      assert.equal(consultas(w, '/jornadas'), antes, String(status))
    }
  })

  test('sem tempo para nova tentativa mostra o aviso e não chama de novo', async () => {
    const salvo = await continuacaoDeJornada()
    const { w, retomada } = await reloadPreso({ ...salvo, savedAt: Date.now() - 59_600 })
    const antes = consultas(w, '/jornadas')
    retomada.responder({}, 500)
    await w.drenar()
    assert.ok(w.porId('userpulse-tour-root'))
    assert.equal(w.sessao.has(RETOMADA), false)
    assert.equal(consultas(w, '/jornadas'), antes)
  })

  test('timeout: com abort repete, sem abort encerra; resposta tardia não age', async () => {
    const salvo = await continuacaoDeJornada()
    for (const abortController of [AbortController, undefined]) {
      const w = criarWidget({ sessao: new Map([[RETOMADA, JSON.stringify(salvo)]]), abortController })
      w.segurar('/jornadas')
      await w.init('a')
      const [presa] = w.retidos
      await w.estourarRetomada()
      // Só a retomada envia signal (com AbortController); o GET do FAB legado nunca envia.
      const gets = () => w.pedidos.filter(p => p.rota === '/jornadas')
      const comSignal = () => gets().filter(p => p.signal)
      const conferirPedidos = () => {
        assert.equal(gets().length, abortController ? 3 : 2)
        assert.equal(comSignal().length, abortController ? 2 : 0, 'tentativas de retomada com signal')
        assert.equal(gets().length - comSignal().length, abortController ? 1 : 2,
          abortController ? '1 do FAB legado' : '1 da retomada + 1 do FAB legado')
        if (abortController) assert.deepEqual(comSignal().map(p => p.signal!.aborted), [true, false])
      }
      conferirPedidos()
      presa.responder([]) // se agisse, descartaria a continuação ou encerraria o tour
      await w.drenar()
      conferirPedidos()
      if (abortController) {
        assert.equal(w.tourAtivo(), false)
        assert.ok(w.sessao.has(RETOMADA))
        const [, retry] = w.retidos.filter(r => r.rota === '/jornadas' && r.signal)
        retry.responder(jornadas('a'))
        await w.drenar()
        assert.equal(w.tourIndice(), 0)
      } else {
        assert.ok(w.porId('userpulse-tour-root'), 'aviso amigável')
        assert.equal(w.sessao.has(RETOMADA), false)
      }
    }
  })

  test('contexto novo ou outro tour durante a consulta: resposta antiga não age', async () => {
    const salvo = await continuacaoDeJornada()

    const contexto = await reloadPreso(salvo)
    contexto.w.up.updateContext({ cliente_id: '2' })
    contexto.retomada.responder(jornadas('a'))
    await contexto.w.drenar()
    assert.equal(contexto.w.tourAtivo(), false)

    const outro = await reloadPreso(salvo)
    outro.w.up.iniciarTour('t1')
    await outro.w.drenar()
    outro.retomada.responder(jornadas('a'))
    await outro.w.drenar()
    assert.equal(outro.w.tourAtivo(), true)
    assert.equal(outro.w.tourIndice(), 0, 'o tour novo segue na introdução')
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
