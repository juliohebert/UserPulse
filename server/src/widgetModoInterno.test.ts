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
  presentationNovoContexto: () => void
}
type Opcoes = {
  fetch?: (url: string, opts?: { headers?: Record<string, string> }) => Promise<unknown>
  setTimeout?: (fn: () => void, ms: number) => number
  clearTimeout?: (id: number) => void
  anexar?: (el: { innerHTML?: string }) => void
  abortController?: typeof AbortController
  sessao?: Record<string, string>
}
type Api = { init: (c: Record<string, unknown>) => void; abrirCentralInterno: () => Promise<string>; _internal: Interno }

let chamadas: Chamada[] = []

function stubStorage(inicial: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(inicial))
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
    localStorage: stubStorage(), sessionStorage: stubStorage(opcoes.sessao),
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

const CENTRAL = '/widget/central?'
const comCentral = (jornadas: unknown = []) => ({ aparencia: { central_ajuda: true }, jornadas })
const semCentral = { aparencia: { central_ajuda: false } }
const jornadaFixa = (titulo: string) => ({ id: 'j1', titulo, blocos: [], progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 0 } })
const iniciarInterno = (api: Api, sistema = 'Painel UserPulse') => api.init({ modo_interno: true, sistema, contexto_documento: DIGEST })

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

test('modoInternoCaminho: só as 8 rotas, com prefixo fixo e query preservada', () => {
  const api = carregar()
  const c = api._internal.modoInternoCaminho
  for (const r of ['tour', 'tour/candidatas', 'tour/evento', 'jornadas', 'jornada/evento', 'ajuda/conteudos', 'aparencia', 'central']) {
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
  assert.ok(!chamadas.some(c => c.url.includes(CENTRAL)), 'externo nunca usa a rota interna combinada')
  assert.ok(chamadas.every(c => !(HEADER in c.headers)), 'rota externa nunca recebe o header de contexto')
  // Modo fixado: um init interno posterior no mesmo documento é ignorado (nem rota nem storage mudam).
  const antes = chamadas.length
  iniciarInterno(api)
  await tick()
  assert.equal(api._internal.modoInternoGetTestSnapshot().ativo, false)
  assert.equal(chamadas.length, antes)
})

test('interno com origem inválida: decisão bloqueada (init faz return antes de qualquer chamada)', () => {
  const api = carregar()
  assert.equal(api._internal.modoInternoDecidir(true, 'http://localhost', 'https://outra.example'), 'bloqueado')
})

// PERF-01C
test('interno: init não pede nada; o clique faz um único GET, allowlisted, com contexto e namespace isolado', async () => {
  const api = carregar()
  chamadas = []
  api.init({ modo_interno: true, sistema: 'Painel UserPulse', public_key: 'pk_forjada', usuario_id: 'forjado', slug: 'x', contexto_documento: DIGEST })
  await tick()
  const snap = api._internal.modoInternoGetTestSnapshot()
  assert.deepEqual([snap.ativo, snap.chaveArmazenamento, snap.centralModo, chamadas.length], [true, 'userpulse:interno:k', 'ociosa', 0])
  void api.abrirCentralInterno()
  await tick()
  assert.equal(chamadas.length, 1)
  const [c] = chamadas
  assert.ok(c.url.startsWith('http://localhost/api/onboarding/widget/central?'), c.url)
  assert.equal(c.headers[HEADER], DIGEST, 'toda chamada interna leva o contexto do documento')
  assert.ok(!/pk_forjada|forjado/.test(c.url), c.url)
})

test('interno: tour a retomar busca só a aparência no init; jornadas seguem exigindo clique', async () => {
  const api = carregar({ sessao: { 'userpulse:interno:userpulse:tour_resume:v1': JSON.stringify({ savedAt: 1 }) } })
  chamadas = []
  iniciarInterno(api)
  await tick()
  assert.deepEqual(chamadas.map(c => new URL(c.url).pathname), ['/api/onboarding/widget/aparencia'])
})

// Cada resposta é liberada manualmente: controla concorrência, status HTTP e ordem.
function centralControlada(abortController?: typeof AbortController) {
  const pedidos: Array<{ url: string; opts: { cache?: string; signal?: AbortSignal }; responder: (corpo: unknown, status?: number) => void }> = []
  const telas: Array<{ innerHTML?: string }> = []
  const timers: Array<{ fn: () => void; ms: number; ativo: boolean }> = []
  const api = carregar({
    abortController,
    anexar: el => { telas.push(el) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, ativo: true }); return timers.length },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].ativo = false },
    fetch: (url, opts) => new Promise(r => {
      pedidos.push({ url, opts: (opts ?? {}) as { cache?: string; signal?: AbortSignal }, responder: (corpo, status = 200) => r({ ok: status < 400, status, json: () => Promise.resolve(corpo), clone() { return this } }) })
    }),
  })
  const de = (rota: string) => pedidos.filter(p => p.url.includes(rota))
  const snap = () => api._internal.modoInternoGetTestSnapshot()
  const responder = async (rota: string, corpo: unknown, status?: number) => { de(rota).at(-1)!.responder(corpo, status); await tick(); await tick() }
  const estourar = () => { const t = [...timers].reverse().find(x => x.ms === 10000 && x.ativo); assert.ok(t, 'timer de 10s ativo'); t.ativo = false; t.fn() }
  iniciarInterno(api)
  return { api, snap, de, responder, telas, timers, pedidos, estourar }
}

// Central já confirmada e painel fechado (usuário fechou a casca antes da resposta): o próximo clique é uma reabertura.
async function centralConfirmada() {
  const c = centralControlada()
  void c.api.abrirCentralInterno()
  c.api._internal.fecharJornadaPainel()
  await c.responder(CENTRAL, comCentral())
  assert.deepEqual([c.snap().centralModo, c.snap().painelAberto], ['central', false])
  return c
}

test('interno: resposta única preenche o painel sem /aparencia nem /jornadas; abertura registrada uma vez; clique repetido não duplica', async () => {
  const { api, snap, de, responder, telas, pedidos } = centralControlada()
  const resultado = api.abrirCentralInterno()
  void api.abrirCentralInterno()
  assert.equal(pedidos.length, 1)
  await responder(CENTRAL, comCentral([jornadaFixa('PRIMEIROS-PASSOS')]))
  assert.equal(await resultado, 'aberto')
  assert.deepEqual([snap().painelAberto, snap().centralCarga], [true, 'ok'])
  await api.abrirCentralInterno(); await tick()
  assert.ok(telas.some(t => t.innerHTML?.includes('PRIMEIROS-PASSOS')))
  assert.deepEqual([de(CENTRAL).length, de('/aparencia').length, de('/widget/jornadas').length, de('/jornada/evento').length], [1, 0, 0, 1])
})

test('interno: fechar e reabrir com /central em voo consulta de novo; resposta do painel fechado é ignorada', async () => {
  const { api, snap, de, responder, telas, pedidos } = centralControlada(AbortController)
  const primeiro = api.abrirCentralInterno()
  api._internal.fecharJornadaPainel()
  const segundo = api.abrirCentralInterno()
  assert.deepEqual([de(CENTRAL).length, pedidos[0].opts.signal?.aborted, pedidos[1].opts.signal?.aborted], [2, true, false])
  pedidos[0].responder(comCentral([jornadaFixa('ANTIGA')])); await tick(); await tick()
  assert.deepEqual([snap().centralModo, de('/jornada/evento').length], ['pendente', 0])
  assert.ok(!telas.some(t => t.innerHTML?.includes('ANTIGA')))
  await responder(CENTRAL, comCentral([jornadaFixa('NOVA')]))
  assert.deepEqual(await Promise.all([primeiro, segundo]), ['aberto', 'aberto'])
  assert.ok(telas.some(t => t.innerHTML?.includes('NOVA')))
  assert.deepEqual([de(CENTRAL).length, de('/jornada/evento').length], [2, 1])
})

test('interno: decisão espera o teto longo (10s), não 1200ms; resposta lenta abre a Central', async () => {
  const { api, snap, responder, timers } = centralControlada()
  void api.abrirCentralInterno()
  assert.equal(snap().centralModo, 'pendente')
  assert.ok(timers.some(t => t.ativo && t.ms === 10000), 'timer de decisão interno = CENTRAL_TIMEOUT_MS')
  assert.ok(!timers.some(t => t.ms === 1200))
  await responder(CENTRAL, comCentral())
  assert.equal(snap().centralModo, 'central')
})

test('interno: navegação durante a espera descarta as jornadas da resposta e consulta o contexto atual', async () => {
  const { api, snap, de, responder, telas } = centralControlada()
  void api.abrirCentralInterno()
  api._internal.presentationNovoContexto()
  await responder(CENTRAL, comCentral([jornadaFixa('DADO-ANTERIOR')]))
  assert.deepEqual([de('/widget/jornadas').length, snap().centralCarga], [1, 'carregando'])
  assert.ok(!telas.some(t => t.innerHTML?.includes('DADO-ANTERIOR')))
})

test('interno: reabrir consulta /jornadas atual (painel abre em carregando); um fetch por clique', async () => {
  const { api, snap, de, responder } = await centralConfirmada()
  assert.equal(await api.abrirCentralInterno(), 'aberto')
  await api.abrirCentralInterno(); await tick()
  assert.deepEqual([snap().painelAberto, snap().centralCarga, de('/widget/jornadas').length, de(CENTRAL).length], [true, 'carregando', 1, 1])
  await responder('/widget/jornadas', [])
  assert.deepEqual([snap().painelAberto, snap().centralCarga], [true, 'ok'])
})

test('interno: fechar durante o fetch descarta a resposta tardia; reabrir faz nova busca sem dados antigos', async () => {
  const { api, snap, de, responder } = await centralConfirmada()
  await api.abrirCentralInterno(); await tick()
  api._internal.fecharJornadaPainel()
  await responder('/widget/jornadas', [jornadaFixa('Antiga')])
  assert.deepEqual([snap().centralCarga, snap().painelAberto], ['idle', false], 'resposta de busca cancelada não é aplicada')
  await api.abrirCentralInterno(); await tick()
  assert.deepEqual([de('/widget/jornadas').length, snap().centralCarga], [2, 'carregando'])
})

test('interno: timeout de jornadas vira erro com painel aberto; nova tentativa refaz um fetch e conclui', async () => {
  const { api, snap, de, responder, estourar } = await centralConfirmada()
  await api.abrirCentralInterno(); await tick()
  estourar()
  assert.deepEqual([snap().centralCarga, snap().painelAberto], ['erro', true])
  await responder('/widget/jornadas', []) // resposta do fetch que estourou o teto: descartada
  assert.equal(snap().centralCarga, 'erro')
  await api.abrirCentralInterno(); await tick()
  assert.deepEqual([de('/widget/jornadas').length, snap().centralCarga], [2, 'carregando'])
  await responder('/widget/jornadas', [])
  assert.equal(snap().centralCarga, 'ok')
})

test('interno: troca de sistema com dados carregados não repinta nada do anterior; a casca não tem abas nem busca', async () => {
  const { api, telas, responder } = centralControlada()
  void api.abrirCentralInterno()
  await responder(CENTRAL, comCentral([jornadaFixa('DADO-ANTERIOR')]))
  assert.ok(telas.some(t => t.innerHTML?.includes('DADO-ANTERIOR')))
  iniciarInterno(api, 'Outro Sistema')
  telas.length = 0
  void api.abrirCentralInterno()
  const casca = telas.map(t => t.innerHTML ?? '').filter(h => h.includes('up-jorn-painel'))
  assert.ok(casca.length > 0 && casca.every(h => h.includes('Carregando')))
  assert.ok(casca.every(h => !/DADO-ANTERIOR|data-up-central-aba|data-up-jorn-busca/.test(h)))
})

test('interno: trocar de aba não refaz pedidos em voo; um por aba, inclusive indo e voltando', async () => {
  const { api, snap, de, responder } = await centralConfirmada()
  await api.abrirCentralInterno(); await tick()
  for (const aba of ['DOCUMENTACAO', 'jornadas', 'NOVIDADE', 'DOCUMENTACAO', 'jornadas']) api._internal.centralSelecionarAba(aba)
  assert.deepEqual([de('/widget/jornadas').length, de('tipo=DOCUMENTACAO').length, de('tipo=NOVIDADE').length], [1, 1, 1])
  assert.equal(snap().centralCarga, 'carregando')
  await responder('/widget/jornadas', [])
  assert.equal(snap().centralCarga, 'ok')
})

test('interno: casca sem conteúdo; fechada pelo usuário não reabre, não registra abertura e a reentrada consulta de novo', async () => {
  const { api, snap, de, responder, telas } = centralControlada()
  const resultado = api.abrirCentralInterno()
  assert.deepEqual([snap().painelAberto, snap().centralModo], [true, 'pendente'])
  assert.deepEqual([de('/widget/jornadas').length, de('/ajuda/conteudos').length], [0, 0])
  api._internal.fecharJornadaPainel()
  await responder(CENTRAL, comCentral([jornadaFixa('DESCARTADA')]))
  assert.equal(await resultado, 'aberto')
  assert.deepEqual([snap().painelAberto, de('/widget/jornadas').length, de('/jornada/evento').length], [false, 0, 0])
  assert.ok(!telas.some(t => t.innerHTML?.includes('DESCARTADA')))
  await api.abrirCentralInterno()
  assert.equal(de('/widget/jornadas').length, 1)
})

test('interno: flag off ou acesso negado (4xx) fecha a casca sem conteúdo; novo clique decide de novo', async () => {
  for (const [corpo, status] of [[semCentral, 200], [{}, 401], [{}, 403], [{}, 404], [{}, 409]] as const) {
    const { api, snap, de, responder } = centralControlada()
    const resultado = api.abrirCentralInterno()
    await responder(CENTRAL, corpo, status)
    assert.equal(await resultado, 'indisponivel', String(status))
    assert.deepEqual([snap().painelAberto, de('/widget/jornadas').length], [false, 0])
    void api.abrirCentralInterno()
    assert.equal(de(CENTRAL).length, 2)
  }
})

test('interno: falha da resposta única mantém o painel com erro; novo clique recupera com um GET', async () => {
  const { api, snap, de, responder } = centralControlada()
  const resultado = api.abrirCentralInterno()
  await responder(CENTRAL, {}, 500)
  assert.equal(await resultado, 'aberto')
  assert.deepEqual([snap().painelAberto, snap().centralModo], [true, 'erro'])
  void api.abrirCentralInterno()
  await responder(CENTRAL, comCentral())
  assert.deepEqual([snap().centralModo, snap().centralCarga, de(CENTRAL).length, de('/widget/jornadas').length], ['central', 'ok', 2, 0])
})

test('interno: falha só das jornadas vira erro na aba (sem GET automático); nova tentativa usa /jornadas', async () => {
  const { api, snap, de, responder } = centralControlada()
  void api.abrirCentralInterno()
  await responder(CENTRAL, comCentral(null))
  assert.deepEqual([snap().centralModo, snap().centralCarga, de('/widget/jornadas').length], ['central', 'erro', 0])
  await api.abrirCentralInterno()
  assert.equal(de('/widget/jornadas').length, 1)
})

test('interno: pedido pendurado é abortado no teto e o retry faz pedido novo; resposta tardia é descartada', async () => {
  for (const controller of [AbortController, undefined]) {
    const { api, snap, pedidos, estourar } = centralControlada(controller)
    void api.abrirCentralInterno()
    estourar()
    assert.equal(snap().centralModo, 'erro')
    assert.equal(pedidos[0].opts.cache, 'no-store')
    if (controller) assert.equal(pedidos[0].opts.signal!.aborted, true)
    void api.abrirCentralInterno()
    assert.equal(pedidos.length, 2)
    assert.notEqual(pedidos[1].opts.signal?.aborted, true)
    pedidos[0].responder(semCentral); await tick(); await tick()
    assert.equal(snap().centralModo, 'pendente', 'resposta do pedido abandonado não decide')
    pedidos[1].responder(comCentral()); await tick(); await tick()
    assert.equal(snap().centralModo, 'central')
  }
})

test('interno: reinit aborta o pedido anterior', () => {
  const { api, pedidos } = centralControlada(AbortController)
  void api.abrirCentralInterno()
  iniciarInterno(api, 'Outro Sistema')
  void api.abrirCentralInterno()
  assert.deepEqual(pedidos.map(p => p.opts.signal!.aborted), [true, false])
})

test('externo: /aparencia segue sem signal nem opção de cache', () => {
  const opcoesVistas: Array<{ cache?: string; signal?: AbortSignal }> = []
  const api = carregar({
    abortController: AbortController,
    fetch: (url, opts) => { if (url.includes('/aparencia')) opcoesVistas.push(opts as { cache?: string; signal?: AbortSignal }); return new Promise(() => {}) },
  })
  api.init({ sistema: 'sis-externo', tela: 't', usuario_id: 'u1', public_key: 'pk_x' })
  assert.deepEqual([opcoesVistas[0].cache, opcoesVistas[0].signal], [undefined, undefined])
})

test('interno: HTTP 500 em jornadas é erro (não vazio) com retry; 403 descarta a Central', async () => {
  const { api, snap, de, responder } = await centralConfirmada()
  await api.abrirCentralInterno()
  await responder('/widget/jornadas', {}, 500)
  assert.equal(snap().centralCarga, 'erro')
  await api.abrirCentralInterno()
  assert.equal(de('/widget/jornadas').length, 2)
  await responder('/widget/jornadas', {}, 403)
  assert.deepEqual([snap().painelAberto, snap().centralModo], [false, 'indisponivel'])
})

test('interno: 404 no catálogo (com ou sem JSON) segue descartando a Central', async () => {
  for (const corpo of ['<html>404</html>', { erro: 'Conteúdo de ajuda indisponível.' }]) {
    const { api, snap, responder } = await centralConfirmada()
    await api.abrirCentralInterno(); await tick()
    api._internal.centralSelecionarAba('DOCUMENTACAO')
    await responder('/ajuda/conteudos', corpo, 404)
    assert.deepEqual([snap().painelAberto, snap().centralModo], [false, 'indisponivel'])
  }
})

test('interno: reinit com outro sistema fecha o painel e descarta a resposta do anterior', async () => {
  const { api, snap, de } = await centralConfirmada()
  await api.abrirCentralInterno()
  const antiga = de('/widget/jornadas')[0]
  iniciarInterno(api, 'Outro Sistema')
  antiga.responder([jornadaFixa('Antiga')]); await tick(); await tick()
  assert.deepEqual([snap().painelAberto, snap().centralCarga, snap().centralModo], [false, 'idle', 'ociosa'])
})

test('externo: decisão da Central segue o timeout de aparência (nenhum timer de 10s)', async () => {
  const timers: number[] = []
  const api = carregar({ setTimeout: (_fn, ms) => { timers.push(ms); return timers.length }, fetch: () => new Promise(() => {}) })
  api.init({ sistema: 'sis-externo', tela: 't', usuario_id: 'u1', public_key: 'pk_x' })
  await tick()
  assert.ok(!timers.includes(10000), 'externo nunca usa o teto interno')
})

test('interno sem digest válido: falha fechada, nenhuma requisição', async () => {
  for (const contexto_documento of [undefined, '', 'xyz', 'A'.repeat(64), 'a'.repeat(63)]) {
    const api = carregar()
    chamadas = []
    api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento })
    void api.abrirCentralInterno()
    await tick()
    assert.equal(chamadas.length, 0, String(contexto_documento))
  }
})
