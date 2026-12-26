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
      body: { appendChild() {}, style: {} },
      head: { appendChild() {} },
      documentElement: { style: { removeProperty() {}, setProperty() {} } },
    },
  }
  sandbox.window = {
    location: { origin: 'http://localhost', hostname: 'localhost', pathname: '/app', href: 'http://localhost/app', search: '', hash: '' },
    localStorage: stubStorage(), sessionStorage: stubStorage(),
    addEventListener() {}, removeEventListener() {}, history: historyObj,
    setTimeout: opcoes.setTimeout ?? (() => 1), clearTimeout: opcoes.clearTimeout ?? (() => {}),
    scrollTo() {}, requestAnimationFrame: () => 0,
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

test('interno: trocar de aba cancela o fetch de jornadas; voltar refaz uma busca e ignora a resposta antiga', async () => {
  const { api, snap, pendentes } = await centralInterna()
  await api.abrirCentralInterno(); await tick()
  api._internal.centralSelecionarAba('DOCUMENTACAO')
  assert.equal(snap().centralCarga, 'idle')
  api._internal.centralSelecionarAba('jornadas')
  assert.equal(pendentes.length, 2)
  assert.equal(snap().centralCarga, 'carregando')
  pendentes[0]([]); await tick() // resposta da busca cancelada
  assert.equal(snap().centralCarga, 'carregando')
  pendentes[1]([]); await tick(); await tick()
  assert.equal(snap().centralCarga, 'ok')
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
