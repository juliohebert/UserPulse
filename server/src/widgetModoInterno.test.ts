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
  modoInternoGetTestSnapshot: () => { ativo: boolean; chaveArmazenamento: string }
}
type Api = { init: (c: Record<string, unknown>) => void; _internal: Interno }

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
function carregar(): Api {
  const codigo = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
  const historyObj = { pushState() {}, replaceState() {} }
  const sandbox: Record<string, unknown> = {
    console, URL, URLSearchParams, Error, Promise,
    history: historyObj,
    fetch: (url: string, opts?: { headers?: Record<string, string> }) => {
      chamadas.push({ url, headers: opts?.headers ?? {} })
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) })
    },
    document: {
      currentScript: { src: 'http://localhost/widget.js' },
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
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
    setTimeout: () => 1, clearTimeout() {},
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

test('interno sem digest válido: falha fechada, nenhuma requisição', async () => {
  for (const contexto_documento of [undefined, '', 'xyz', 'A'.repeat(64), 'a'.repeat(63)]) {
    const api = carregar()
    chamadas = []
    api.init({ modo_interno: true, sistema: 'Painel UserPulse', contexto_documento })
    await tick()
    assert.equal(chamadas.length, 0, String(contexto_documento))
  }
})
