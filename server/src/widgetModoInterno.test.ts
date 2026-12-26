import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// SELF-04A — regras puras do modo interno do widget (decisão de modo, allowlist, namespace) e a garantia de que o
// fluxo externo não muda. Sem DOM real: sandbox mínima; a validação visual/E2E é feita manualmente pelo mentor.

type Chamada = { url: string; headers: Record<string, string> }
const DIGEST = 'a'.repeat(64)
const HEADER = 'X-UserPulse-Onboarding-Context'
type Interno = {
  modoInternoDecidir: (s: unknown, script: string, pagina: string) => string
  modoInternoCaminho: (p: string) => string | null
  modoInternoGetTestSnapshot: () => { ativo: boolean; chaveArmazenamento: string; centralModo: string; centralCarga: string; painelAberto: boolean }
  fecharJornadaPainel: () => void
  centralSelecionarAba: (aba: string) => void
}
type Opcoes = {
  fetch?: (url: string, opts?: { headers?: Record<string, string> }) => Promise<unknown>
  setTimeout?: (fn: () => void, ms: number) => number
  clearTimeout?: (id: number) => void
  anexar?: (el: { innerHTML?: string }) => void
  abortController?: typeof AbortController
}
type Api = { init: (c: Record<string, unknown>) => void; abrirCentralInterno: () => Promise<string>; _internal: Interno }

let chamadas: Chamada[] = []

function stubStorage() {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
  }
}

const tick = () => new Promise<void>(r => setTimeout(r, 0))

// Cada chamada cria um documento novo (o modo é fixado no 1º init aplicado).
function carregar(opcoes: Opcoes = {}): Api {
  const codigo = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
  const historyObj = { pushState() {}, replaceState() {} }
  const sandbox: Record<string, unknown> = {
    console, URL, URLSearchParams, Error, Promise,
    history: historyObj,
    fetch: opcoes.fetch ?? ((url: string, opts?: { headers?: Record<string, string> }) => {
      chamadas.push({ url, headers: opts?.headers ?? {} })
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) })
    }),
    document: {
      currentScript: { src: 'http://localhost/widget.js' },
      getElementById: () => null,
      createElement: () => ({
        style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} },
        querySelector: () => null, querySelectorAll: () => [], insertBefore() {}, remove() {}, removeChild() {},
      }),
      querySelectorAll: () => [], querySelector: () => null,
      addEventListener() {}, removeEventListener() {},
      body: { appendChild: opcoes.anexar ?? (() => {}), style: {} },
      head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty() {} } },
    },
  }
  sandbox.window = {
    location: { origin: 'http://localhost', hostname: 'localhost', pathname: '/app', href: 'http://localhost/app', search: '', hash: '' },
    localStorage: stubStorage(), sessionStorage: stubStorage(),
    addEventListener() {}, removeEventListener() {}, history: historyObj,
    setTimeout: opcoes.setTimeout ?? (() => 1), clearTimeout: opcoes.clearTimeout ?? (() => {}),
    scrollTo() {}, requestAnimationFrame: () => 0, AbortController: opcoes.abortController,
    CSS: { escape: (v: string) => v },
    navigator: { userAgent: 'node:test' }, innerWidth: 1024, pageYOffset: 0,
  }
  vm.createContext(sandbox)
  vm.runInContext(codigo, sandbox, { filename: 'widget.js' })
  return (sandbox.window as { UserPulse: Api }).UserPulse
}

test('modoInternoDecidir: desligado por padrão; interno só com origem idêntica; senão bloqueia (sem fallback)', () => {
  const api = carregar()
  const d = api._internal.modoInternoDecidir
  assert.equal(d(undefined, 'http://a', 'http://a'), 'externo')
  assert.equal(d(false, 'http://a', 'http://b'), 'externo')
  assert.equal(d('true', 'http://a', 'http://a'), 'externo')
  assert.equal(d(true, 'http://a', 'http://a'), 'interno')
  assert.equal(d(true, 'http://cdn', 'http://a'), 'bloqueado')
  assert.equal(d(true, '', ''), 'bloqueado')
})

test('modoInternoCaminho: só as 7 rotas, com prefixo fixo e query preservada', () => {
  const api = carregar()
  const c = api._internal.modoInternoCaminho
  for (const r of ['tour', 'tour/candidatas', 'tour/evento', 'jornadas', 'jornada/evento', 'ajuda/conteudos', 'aparencia']) {
    assert.equal(c('/api/widget/' + r), '/api/onboarding/widget/' + r)
  }
  assert.equal(c('/api/widget/jornadas?sistema=x'), '/api/onboarding/widget/jornadas?sistema=x')
  for (const r of ['campanha', 'candidatas', 'evento', 'eventos', 'feedback', 'confirmacao', 'regua/buscar', 'jornadas/preview', 'tour/../evento']) {
    assert.equal(c('/api/widget/' + r + '?q=1'), null, r)
  }
  assert.equal(c('https://evil.example/api/widget/tour'), null)
  assert.equal(c('/api/onboarding/widget/tour'), null)
})

test('externo (padrão): sem modo interno, namespace desligado e fetch segue a origem do script', async () => {
  const api = carregar()
  chamadas = []
  assert.equal(api._internal.modoInternoGetTestSnapshot().ativo, false)
  api.init({ sistema: 'sis-externo', tela: 't', usuario_id: 'u1', public_key: 'pk_x' })
  await tick()
  const snap = api._internal.modoInternoGetTestSnapshot()
  assert.equal(snap.ativo, false)
  assert.equal(snap.chaveArmazenamento, 'k')
  assert.ok(chamadas.length > 0)
  assert.ok(chamadas.every(c => c.url.startsWith('http://localhost/api/widget/')), JSON.stringify(chamadas))
  assert.ok(chamadas.every(c => !(HEADER in c.headers)), 'rota externa nunca recebe o header de contexto')
  // Modo fixado: um init interno posterior no mesmo documento é ignorado (nem rota nem storage mudam).
  const antes = chamadas.length
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
  await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().ativo, false)
  assert.equal(chamadas.length, antes)
})

test('interno com origem inválida: decisão bloqueada (init faz return antes de qualquer chamada)', () => {
  const api = carregar()
  assert.equal(api._internal.modoInternoDecidir(true, 'http://localhost', 'https://outra.example'), 'bloqueado')
})

test('interno same-origin: só rotas allowlisted sob /api/onboarding/widget, sem campanha/régua/eventos, namespace isolado', async () => {
  const api = carregar()
  chamadas = []
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', public_key: 'pk_forjada', usuario_id: 'forjado', slug: 'x', contexto_documento: DIGEST })
  await tick()
  const snap = api._internal.modoInternoGetTestSnapshot()
  assert.equal(snap.ativo, true)
  assert.equal(snap.chaveArmazenamento, 'userpulse:interno:k')
  assert.ok(chamadas.length > 0)
  for (const c of chamadas) {
    assert.ok(c.url.startsWith('http://localhost/api/onboarding/widget/'), c.url)
    assert.equal(c.headers[HEADER], DIGEST, 'toda chamada interna leva o contexto do documento')
    assert.ok(!/pk_forjada|forjado/.test(c.url), c.url)
    assert.ok(!/\/(campanha|candidatas|evento|eventos|regua)/.test(c.url.replace('/api/onboarding/widget', '')), c.url)
  }
})

// SELF-07: resposta lenta de /aparencia (cold start, >1200 ms) não pode congelar a Central interna como indisponível.
// Timers falsos capturados (sem esperar tempo real); a resposta é resolvida manualmente.
function runtimeComAparenciaControlada() {
  const timers: Array<{ ms: number; ativo: boolean }> = []
  let resolverAparencia: (corpo: unknown) => void = () => {}
  const aparencia = new Promise<unknown>(r => { resolverAparencia = r })
  const api = carregar({
    setTimeout: (_fn, ms) => { timers.push({ ms, ativo: true }); return timers.length },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].ativo = false },
    fetch: url => url.includes('/aparencia')
      ? aparencia.then(corpo => ({ ok: true, status: 200, json: () => Promise.resolve(corpo) }))
      : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) }),
  })
  return { api, timers, resolverAparencia }
}

test('interno: decisão da Central espera o teto longo (10s), não 1200ms; resposta positiva lenta abre a Central', async () => {
  const { api, timers, resolverAparencia } = runtimeComAparenciaControlada()
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
  await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().centralModo, 'pendente')
  assert.ok(timers.some(t => t.ativo && t.ms === 10000), 'timer de decisão interno = CENTRAL_TIMEOUT_MS')
  resolverAparencia({ central_ajuda: true })
  await tick(); await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().centralModo, 'central')
})

// SELF-PERF-01: com a Central confirmada, o painel abre já em "carregando" sem esperar /jornadas; 1 fetch por clique;
// resposta posterior preenche; falha vira erro com nova tentativa (sem conteúdo antes da autorização, sem duplo envio).
test('interno: painel abre em carregando sem depender de /jornadas; um fetch por clique; resposta tardia preenche', async () => {
  let resolverJornadas: (v: unknown) => void = () => {}
  const jornadas = new Promise<unknown>(r => { resolverJornadas = r })
  let fetchsJornadas = 0
  const api = carregar({
    fetch: url => {
      if (url.includes('/aparencia')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ central_ajuda: true }) })
      if (url.includes('/jornadas')) { fetchsJornadas++; return jornadas.then(corpo => ({ ok: true, status: 200, json: () => Promise.resolve(corpo) })) }
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) })
    },
  })
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', usuario_id: 'u1', contexto_documento: DIGEST })
  await tick(); await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().centralModo, 'central')
  const antes = fetchsJornadas
  assert.equal(await api.abrirCentralInterno(), 'aberto')
  await tick()
  let snap = api._internal.modoInternoGetTestSnapshot()
  assert.equal(snap.centralCarga, 'carregando')
  assert.equal(snap.painelAberto, true, 'painel já aberto enquanto /jornadas está pendente')
  await api.abrirCentralInterno() // clique repetido durante o carregamento: sem novo fetch
  await tick()
  assert.equal(fetchsJornadas - antes, 1)
  resolverJornadas([])
  await tick(); await tick()
  snap = api._internal.modoInternoGetTestSnapshot()
  assert.equal(snap.centralCarga, 'ok')
  assert.equal(snap.painelAberto, true)
})

// Central interna confirmada com /jornadas controlado manualmente e timers falsos (dispara o teto de 10s sem esperar).
async function centralInterna() {
  const timers: Array<{ fn: () => void; ms: number; ativo: boolean }> = []
  const pendentes: Array<(corpo: unknown) => void> = []
  const api = carregar({
    setTimeout: (fn, ms) => { timers.push({ fn, ms, ativo: true }); return timers.length },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].ativo = false },
    fetch: url => {
      if (url.includes('/aparencia')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ central_ajuda: true }) })
      if (url.includes('/jornadas')) return new Promise(r => { pendentes.push(corpo => r({ ok: true, status: 200, json: () => Promise.resolve(corpo) })) })
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) })
    },
  })
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', usuario_id: 'u1', contexto_documento: DIGEST })
  await tick(); await tick()
  const snap = () => api._internal.modoInternoGetTestSnapshot()
  const dispararTeto = () => { const t = [...timers].reverse().find(x => x.ms === 10000 && x.ativo); assert.ok(t, 'timer de 10s ativo'); t.ativo = false; t.fn() }
  return { api, snap, pendentes, dispararTeto }
}

test('interno: fechar durante o fetch descarta a resposta tardia; reabrir faz nova busca sem dados antigos', async () => {
  const { api, snap, pendentes } = await centralInterna()
  await api.abrirCentralInterno(); await tick()
  assert.equal(snap().centralCarga, 'carregando')
  api._internal.fecharJornadaPainel()
  assert.equal(snap().painelAberto, false)
  pendentes[0]([{ id: 'j-antiga', titulo: 'Antiga', blocos: [] }]); await tick(); await tick()
  assert.equal(snap().centralCarga, 'idle', 'resposta de busca cancelada não é aplicada')
  assert.equal(snap().painelAberto, false)
  await api.abrirCentralInterno(); await tick()
  assert.equal(pendentes.length, 2, 'reabrir = nova busca')
  assert.equal(snap().centralCarga, 'carregando')
})

test('interno: timeout vira erro com painel aberto; nova tentativa refaz um fetch e conclui', async () => {
  const { api, snap, pendentes, dispararTeto } = await centralInterna()
  await api.abrirCentralInterno(); await tick()
  dispararTeto()
  assert.equal(snap().centralCarga, 'erro')
  assert.equal(snap().painelAberto, true)
  pendentes[0]([]); await tick() // resposta do fetch que estourou o teto: descartada
  assert.equal(snap().centralCarga, 'erro')
  await api.abrirCentralInterno(); await tick() // tentar de novo
  assert.equal(pendentes.length, 2)
  assert.equal(snap().centralCarga, 'carregando')
  pendentes[1]([]); await tick(); await tick()
  assert.equal(snap().centralCarga, 'ok')
})

// Central interna com cada resposta liberada manualmente: controla concorrência, status HTTP e ordem.
function centralControlada() {
  const pedidos: Array<{ url: string; responder: (corpo: unknown, status?: number) => void }> = []
  const telas: Array<{ innerHTML?: string }> = []
  const api = carregar({
    anexar: el => { telas.push(el) },
    fetch: url => new Promise(r => {
      pedidos.push({ url, responder: (corpo, status = 200) => r({ ok: status < 400, status, json: () => Promise.resolve(corpo), clone() { return this } }) })
    }),
  })
  const de = (rota: string) => pedidos.filter(p => p.url.includes(rota))
  const snap = () => api._internal.modoInternoGetTestSnapshot()
  const responder = async (rota: string, corpo: unknown, status?: number) => { de(rota).at(-1)!.responder(corpo, status); await tick(); await tick() }
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
  return { api, snap, de, responder, telas }
}

test('interno: troca de sistema com dados carregados não repinta nada do anterior; a casca não tem abas nem busca', async () => {
  const { api, telas, responder } = centralControlada()
  const jornada = { id: 'j1', titulo: 'DADO-ANTERIOR', blocos: [], progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 0 } }
  await responder('/aparencia', { central_ajuda: true })
  await api.abrirCentralInterno()
  await responder('/jornadas', [jornada])
  assert.ok(telas.some(t => t.innerHTML?.includes('DADO-ANTERIOR')))
  api.init({ modo_interno: true, sistema: 'Outro Sistema', contexto_documento: DIGEST })
  telas.length = 0
  void api.abrirCentralInterno()
  const casca = telas.map(t => t.innerHTML ?? '').filter(h => h.includes('up-jorn-painel'))
  assert.ok(casca.length > 0 && casca.every(h => h.includes('Carregando')))
  assert.ok(casca.every(h => !/DADO-ANTERIOR|data-up-central-aba|data-up-jorn-busca/.test(h)))
})

test('interno: trocar de aba não refaz pedidos em voo; um por aba, inclusive indo e voltando', async () => {
  const { api, snap, de, responder } = centralControlada()
  await responder('/aparencia', { central_ajuda: true })
  await api.abrirCentralInterno(); await tick()
  for (const aba of ['DOCUMENTACAO', 'jornadas', 'NOVIDADE', 'DOCUMENTACAO', 'jornadas']) api._internal.centralSelecionarAba(aba)
  assert.deepEqual([de('/jornadas').length, de('tipo=DOCUMENTACAO').length, de('tipo=NOVIDADE').length], [1, 1, 1])
  assert.equal(snap().centralCarga, 'carregando')
  await responder('/jornadas', [])
  assert.equal(snap().centralCarga, 'ok')
})

test('interno: clique antes da decisão abre a casca sem pedir conteúdo; fechada pelo usuário não reabre', async () => {
  const { api, snap, de, responder } = centralControlada()
  const resultado = api.abrirCentralInterno()
  assert.deepEqual([snap().painelAberto, snap().centralModo], [true, 'pendente'])
  assert.deepEqual([de('/jornadas').length, de('/ajuda/conteudos').length], [0, 0])
  api._internal.fecharJornadaPainel()
  await responder('/aparencia', { central_ajuda: true })
  assert.equal(await resultado, 'aberto')
  assert.deepEqual([snap().painelAberto, de('/jornadas').length], [false, 0])
})

test('interno: flag off ou bloqueio (4xx) fecha a casca sem pedir conteúdo; novo clique decide de novo', async () => {
  for (const [corpo, status] of [[{ central_ajuda: false }, 200], [{}, 403], [{}, 404]] as const) {
    const { api, snap, de, responder } = centralControlada()
    const resultado = api.abrirCentralInterno()
    await responder('/aparencia', corpo, status)
    assert.equal(await resultado, 'indisponivel', String(status))
    assert.deepEqual([snap().painelAberto, de('/jornadas').length], [false, 0])
    void api.abrirCentralInterno()
    assert.equal(de('/aparencia').length, 2)
  }
})

test('interno: falha da aparência mantém o painel com erro; novo clique recupera sem recarregar', async () => {
  const { api, snap, de, responder } = centralControlada()
  const resultado = api.abrirCentralInterno()
  await responder('/aparencia', {}, 500)
  assert.equal(await resultado, 'aberto')
  assert.deepEqual([snap().painelAberto, snap().centralModo, de('/jornadas').length], [true, 'erro', 0])
  void api.abrirCentralInterno()
  await responder('/aparencia', { central_ajuda: true })
  assert.deepEqual([snap().centralModo, snap().centralCarga, de('/jornadas').length], ['central', 'carregando', 1])
})

// /aparencia com opções capturadas, teto de decisão disparável e respostas manuais.
function aparenciaPendurada(abortController?: typeof AbortController) {
  const pedidos: Array<{ opts: { cache?: string; signal?: AbortSignal }; responder: (corpo: unknown) => void }> = []
  const timers: Array<{ fn: () => void; ms: number; ativo: boolean }> = []
  const api = carregar({
    abortController,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, ativo: true }); return timers.length },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].ativo = false },
    fetch: (url, opts) => new Promise(r => {
      if (url.includes('/aparencia')) pedidos.push({ opts: opts as { cache?: string; signal?: AbortSignal }, responder: corpo => r({ ok: true, status: 200, json: () => Promise.resolve(corpo) }) })
    }),
  })
  const estourar = () => { const t = timers.find(x => x.ms === 10000 && x.ativo)!; t.ativo = false; t.fn() }
  const modo = () => api._internal.modoInternoGetTestSnapshot().centralModo
  return { api, pedidos, estourar, modo }
}

test('interno: aparência pendurada é abortada no teto e o retry faz pedido novo; resposta tardia é descartada', async () => {
  for (const controller of [AbortController, undefined]) {
    const { api, pedidos, estourar, modo } = aparenciaPendurada(controller)
    api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
    void api.abrirCentralInterno()
    estourar()
    assert.equal(modo(), 'erro')
    assert.equal(pedidos[0].opts.cache, 'no-store')
    if (controller) assert.equal(pedidos[0].opts.signal!.aborted, true)
    void api.abrirCentralInterno()
    assert.equal(pedidos.length, 2)
    assert.notEqual(pedidos[1].opts.signal?.aborted, true)
    pedidos[0].responder({ central_ajuda: false }); await tick(); await tick()
    assert.equal(modo(), 'pendente', 'resposta do pedido abandonado não decide')
    pedidos[1].responder({ central_ajuda: true }); await tick(); await tick()
    assert.equal(modo(), 'central')
  }
})

test('interno: reinit aborta a aparência anterior sem afetar a nova', () => {
  const { api, pedidos } = aparenciaPendurada(AbortController)
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
  api.init({ modo_interno: true, sistema: 'Outro Sistema', contexto_documento: DIGEST })
  assert.deepEqual(pedidos.map(p => p.opts.signal!.aborted), [true, false])
})

test('externo: /aparencia segue sem signal nem opção de cache', () => {
  const { api, pedidos } = aparenciaPendurada(AbortController)
  api.init({ sistema: 'sis-externo', tela: 't', usuario_id: 'u1', public_key: 'pk_x' })
  assert.deepEqual([pedidos[0].opts.cache, pedidos[0].opts.signal], [undefined, undefined])
})

test('interno: HTTP 500 em jornadas é erro (não vazio) com retry; 403 descarta a Central', async () => {
  const { api, snap, de, responder } = centralControlada()
  await responder('/aparencia', { central_ajuda: true })
  await api.abrirCentralInterno()
  await responder('/jornadas', {}, 500)
  assert.equal(snap().centralCarga, 'erro')
  await api.abrirCentralInterno()
  assert.equal(de('/jornadas').length, 2)
  await responder('/jornadas', {}, 403)
  assert.deepEqual([snap().painelAberto, snap().centralModo], [false, 'indisponivel'])
})

test('interno: reinit com outro sistema fecha o painel e descarta a resposta do anterior', async () => {
  const { api, snap, de, responder } = centralControlada()
  await responder('/aparencia', { central_ajuda: true })
  await api.abrirCentralInterno()
  const antiga = de('/jornadas')[0]
  api.init({ modo_interno: true, sistema: 'Outro Sistema', contexto_documento: DIGEST })
  antiga.responder([{ id: 'antiga', titulo: 'Antiga', blocos: [] }]); await tick(); await tick()
  assert.deepEqual([snap().painelAberto, snap().centralCarga, snap().centralModo], [false, 'idle', 'pendente'])
})

test('interno: recusa (central_ajuda false) resolve imediatamente como indisponível, sem esperar o teto', async () => {
  const { api, resolverAparencia } = runtimeComAparenciaControlada()
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento: DIGEST })
  await tick()
  resolverAparencia({ central_ajuda: false })
  await tick(); await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().centralModo, 'indisponivel')
})

test('externo: decisão da Central segue o timeout de aparência (nenhum timer de 10s)', async () => {
  const { api, timers } = runtimeComAparenciaControlada()
  api.init({ sistema: 'sis-externo', tela: 't', usuario_id: 'u1', public_key: 'pk_x' })
  await tick()
  assert.ok(!timers.some(t => t.ms === 10000), 'externo nunca usa o teto interno')
})

test('interno sem digest válido: falha fechada, nenhuma requisição', async () => {
  for (const contexto_documento of [undefined, '', 'xyz', 'A'.repeat(64), 'a'.repeat(63)]) {
    const api = carregar()
    chamadas = []
    api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento })
    await tick()
    assert.equal(chamadas.length, 0, String(contexto_documento))
  }
})
