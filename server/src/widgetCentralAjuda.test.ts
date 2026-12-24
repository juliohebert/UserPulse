import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// HELP-03 — regras do opt-in da Central de Ajuda no widget.js (VM, sem rede/DOM reais): só `central_ajuda === true` da
// resposta real habilita; decisão limitada por timeout; modo novo = zero consultas até o clique (1 fetch por clique),
// resposta/item obsoletos descartados; legado intacto; ícone próprio ao lado do help_selector com fallback FAB.

let body: El
class El {
  children: El[] = []; parentNode: El | null = null; id = ''; className = ''; style: Record<string, string> = {}; listeners: Record<string, unknown> = {}
  textContent = ''; innerHTML = ''; removed = false
  constructor(public tag: string) {}
  appendChild(c: El) { c.parentNode = this; this.children.push(c); return c }
  insertBefore(c: El, ref: El | null) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c }
  get previousSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) - 1] ?? null : null }
  get nextSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) + 1] ?? null : null }
  get isConnected() { let n: El | null = this; while (n) { if (n === body) return true; n = n.parentNode } return false }
  remove() { this.removed = true; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null }
  setAttribute() {}
  addEventListener(t: string, f: unknown) { this.listeners[t] = f }
  querySelector() { return null }
}
const achar = (el: El, id: string): El | null => { if (el.id === id) return el; for (const c of el.children) { const r = achar(c, id); if (r) return r } return null }

let h: any; let janela: any; let chamadas: string[]; let seletores: Record<string, El | 'invalido'>
let abortados = 0
let timers: Array<() => void>; let segurarJornadas: Array<() => void> | null; let jornadasResp: unknown[]
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)) }
const qtd = (trecho: string) => chamadas.filter((u) => u.includes(trecho)).length
const FAB = 'userpulse-jornada-fab'
const configurar = (extra: Record<string, unknown> = {}) => h.configSetTestState({ sistema: 'SIS', tela: 'home', usuario_id: 'u1', public_key: 'pk-1', ...extra })
const decidir = async (resp: unknown) => { h.centralIniciarDecisao(Promise.resolve(resp)); await flush() }

beforeEach(() => {
  abortados = 0; chamadas = []; body = new El('body'); seletores = {}; timers = []; segurarJornadas = null; jornadasResp = []
  const fakeFetch = (url: string) => {
    chamadas.push(url)
    const entregar = () => ({ ok: true, status: 200, json: async () => (url.includes('/api/widget/jornadas') ? jornadasResp : []) })
    if (segurarJornadas && url.includes('/api/widget/jornadas')) return new Promise((resolve) => segurarJornadas!.push(() => resolve(entregar())))
    return Promise.resolve(entregar())
  }
  const fakeDocument = {
    currentScript: null, activeElement: null, hidden: false, documentElement: { clientWidth: 1024, style: { removeProperty() {}, setProperty() {} } },
    head: { appendChild() {} }, body, getElementById: (id: string) => achar(body, id), createElement: (tag: string) => new El(tag),
    addEventListener() {}, removeEventListener() {},
    querySelector: (s: string) => { const r = seletores[s]; if (r === 'invalido') throw new Error('seletor inválido'); return r ?? null },
    querySelectorAll: () => [],
  }
  const window: Record<string, unknown> = {
    location: { origin: 'https://app.test', href: 'https://app.test/inicio', pathname: '/inicio', search: '', hash: '' },
    navigator: { userAgent: 'test' }, innerWidth: 1024, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length }, clearTimeout(id: number) { timers[id - 1] = () => {} }, UserPulse: {},
    AbortController: class { signal = {}; abort() { abortados++ } },
  }
  janela = window
  const context = vm.createContext({ window, document: fakeDocument, console, URL, URLSearchParams, Date, Math, JSON, Promise, fetch: fakeFetch })
  vm.runInContext(fs.readFileSync(path.resolve(process.cwd(), '../web/public/widget.js'), 'utf8'), context)
  h = (window.UserPulse as { _internal: unknown })._internal
  h.presentationResetTestState()
})

test('opt-in: só central_ajuda === true da resposta real habilita; o resto mantém o legado e a consulta legada de jornadas', async () => {
  for (const resp of [{}, { central_ajuda: false }, { central_ajuda: 'true' }, { central_ajuda: 1 }, { central_ajuda: null }, null]) {
    chamadas = []; h.presentationResetTestState(); configurar()
    await decidir(resp)
    assert.equal(h.centralGetTestSnapshot().modo, 'legado', JSON.stringify(resp))
    assert.equal(qtd('/api/widget/jornadas'), 1, 'legado consulta jornadas como sempre')
  }
  chamadas = []; h.presentationResetTestState(); configurar()
  await decidir({ central_ajuda: true })
  assert.equal(h.centralGetTestSnapshot().modo, 'central')
  assert.equal(qtd('/api/widget/jornadas'), 0)
})

test('pendente é limitado: sem resposta no timeout degrada para legado (uma decisão, resposta tardia ignorada, timer limpo)', async () => {
  configurar(); h.centralIniciarDecisao(new Promise(() => {})) // aparência que nunca resolve
  assert.deepEqual([h.centralGetTestSnapshot().modo, h.centralGetTestSnapshot().timerPendente], ['pendente', true])
  await flush(); assert.equal(chamadas.length, 0, 'nenhuma consulta enquanto pendente')
  timers.at(-1)!(); await flush()
  assert.equal(h.centralGetTestSnapshot().modo, 'legado'); assert.equal(qtd('/api/widget/jornadas'), 1, 'degradação legada')

  chamadas = []; h.presentationResetTestState(); configurar()
  let resolver!: (v: unknown) => void
  h.centralIniciarDecisao(new Promise((r) => { resolver = r }))
  timers.at(-1)!(); await flush() // timeout primeiro → legado
  resolver({ central_ajuda: true }); await flush()
  assert.equal(h.centralGetTestSnapshot().modo, 'legado', 'resposta tardia não vira central naquele init')

  h.presentationResetTestState(); configurar(); h.centralIniciarDecisao(new Promise(() => {}))
  h.presentationReiniciarRuntime()
  assert.equal(h.centralGetTestSnapshot().timerPendente, false, 'reinit limpa o timer')
  await decidir({ central_ajuda: true }); assert.equal(h.centralGetTestSnapshot().timerPendente, false, 'decisão limpa o timer')
})

test('clique enquanto pendente guarda UMA intenção: sem consulta nem tour antes de saber o modo; central abre sem tour, legado segue o gatilho legado', async () => {
  configurar(); let resolver!: (v: unknown) => void
  h.centralIniciarDecisao(new Promise((r) => { resolver = r }))
  for (let i = 0; i < 3; i++) janela.UserPulse.abrirCentral()
  janela.UserPulse.abrirJornadas()
  await flush(); assert.equal(chamadas.length, 0); assert.equal(h.centralGetTestSnapshot().intencao, true)
  resolver({ central_ajuda: true }); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 1); assert.equal(qtd('/tour/candidatas'), 0)

  chamadas = []; h.presentationResetTestState(); configurar()
  h.centralIniciarDecisao(new Promise((r) => { resolver = r }))
  janela.UserPulse.abrirCentral(); resolver({}); await flush()
  assert.ok(qtd('/tour/candidatas') >= 1, 'legado mantém botao_ajuda/tour')
})

test('modo novo: zero consultas na decisão e na navegação; o clique busca jornadas uma vez, sem tour automático (botao_ajuda)', async () => {
  configurar(); await decidir({ central_ajuda: true })
  for (let i = 0; i < 3; i++) h.jornadaReavaliarAposNavegacao()
  await flush()
  assert.equal(chamadas.length, 0, 'nenhuma consulta até o clique')
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 1)
  assert.equal(qtd('/tour/candidatas'), 0)
})

test('cliques simultâneos: um fetch por clique; depois de concluir, novo clique é permitido', async () => {
  configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
  for (let i = 0; i < 4; i++) janela.UserPulse.abrirCentral()
  await flush(); assert.equal(qtd('/api/widget/jornadas'), 1); assert.equal(h.centralGetTestSnapshot().emVoo, true)
  segurarJornadas.forEach((liberar) => liberar()); await flush()
  assert.equal(h.centralGetTestSnapshot().emVoo, false); assert.equal(qtd('/api/widget/jornadas'), 1)
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 2)
})

test('rede que nunca responde: o timeout libera novo clique, a resposta tardia é descartada e contexto novo também invalida', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'J', blocos: [] }]
  configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(h.centralGetTestSnapshot().emVoo, true)
  timers.at(-1)!(); await flush() // timeout do clique
  assert.equal(h.centralGetTestSnapshot().emVoo, false)
  assert.equal(abortados, 1, 'timeout aborta o fetch pendente')
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 2, 'novo clique após o timeout')
  segurarJornadas[0](); await flush() // resposta tardia do 1º clique
  assert.deepEqual([h.presentationGetTestSnapshot().ativo, Array.from(h.presentationGetTestSnapshot().aguardando)], [null, []])
  assert.equal(h.centralGetTestSnapshot().emVoo, true, 'o clique vigente (2º) segue em voo')
  h.presentationNovoContexto()
  assert.equal(h.centralGetTestSnapshot().emVoo, false, 'contexto novo libera e invalida o clique em voo')
  assert.equal(abortados, 2, 'contexto novo aborta o fetch em voo')
  segurarJornadas[1](); await flush()
  assert.deepEqual([h.presentationGetTestSnapshot().ativo, Array.from(h.presentationGetTestSnapshot().aguardando)], [null, []])
})

test('resposta e item na fila obsoletos (SPA/contexto/reinit) nunca abrem o painel nem travam cliques', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'J', blocos: [] }]
  for (const mudar of [() => h.presentationNovoContexto(), () => h.presentationReiniciarRuntime()]) {
    h.presentationResetTestState(); configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
    janela.UserPulse.abrirCentral(); await flush()
    mudar()
    if (h.centralGetTestSnapshot().modo !== 'central') { configurar(); await decidir({ central_ajuda: true }) }
    segurarJornadas.forEach((liberar) => liberar()); await flush()
    assert.deepEqual([h.presentationGetTestSnapshot().ativo, Array.from(h.presentationGetTestSnapshot().aguardando)], [null, []])
    assert.equal(h.centralGetTestSnapshot().emVoo, false)
  }
  // item já na fila (atrás de outro conteúdo) é descartado se o contexto muda antes de abrir
  h.presentationResetTestState(); configurar(); await decidir({ central_ajuda: true }); segurarJornadas = undefined as any
  h.presentationEnfileirar({ key: 'campanha:x', tipo: 'campanha', abrir() {} })
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(h.presentationGetTestSnapshot().aguardando.length, 1)
  h.presentationNovoContexto()
  h.presentationLiberar('campanha:x'); await flush()
  assert.deepEqual([h.presentationGetTestSnapshot().ativo, Array.from(h.presentationGetTestSnapshot().aguardando)], [null, []])
})

test('modo legado preservado: abrirJornadas() ainda dispara o gatilho botao_ajuda (tour) e abrirCentral() equivale a ele', async () => {
  configurar(); await decidir({})
  chamadas = []
  janela.UserPulse.abrirJornadas(); await flush()
  assert.ok(qtd('/tour/candidatas') >= 1)
  chamadas = []
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(qtd('/tour/candidatas') >= 1)
})

test('help_selector: ícone próprio ao lado do host (intocado), sem FAB; inválido/ausente → FAB; host removido → FAB; reinício limpa', async () => {
  const header = new El('header'); const hostBtn = new El('button'); hostBtn.id = 'ajuda-host'; header.appendChild(hostBtn); body.appendChild(header)
  seletores['#ajuda-host'] = hostBtn
  configurar({ help_selector: '#ajuda-host' }); await decidir({ central_ajuda: true })
  assert.equal(h.centralGetTestSnapshot().icone, true)
  assert.equal(hostBtn.children.length, 0); assert.deepEqual(hostBtn.listeners, {}); assert.equal(header.children[0], hostBtn)
  assert.equal(header.children.length, 2); assert.equal(achar(body, FAB), null, 'sem FAB quando o ícone existe')
  const icone = header.children[1]
  // o host remove o header inteiro (sem observer): na próxima reavaliação cai no FAB
  header.remove(); delete seletores['#ajuda-host']
  h.jornadaReavaliarAposNavegacao()
  assert.equal(h.centralGetTestSnapshot().icone, false); assert.ok(achar(body, FAB), 'fallback FAB após o host desaparecer')
  achar(body, FAB)!.remove()

  h.presentationResetTestState(); const header2 = new El('header'); const alvo2 = new El('button'); header2.appendChild(alvo2); body.appendChild(header2)
  seletores['#a2'] = alvo2; configurar({ help_selector: '#a2' }); await decidir({ central_ajuda: true })
  const icone2 = header2.children[1]; assert.equal(h.centralGetTestSnapshot().icone, true)
  h.presentationReiniciarRuntime(); assert.equal(icone2.removed, true); assert.equal(h.centralGetTestSnapshot().icone, false)
  void icone

  for (const sel of ['#nao-existe', '#invalido']) {
    seletores['#invalido'] = 'invalido'
    h.presentationResetTestState(); chamadas = []; configurar({ help_selector: sel }); await decidir({ central_ajuda: true })
    assert.equal(h.centralGetTestSnapshot().icone, false, sel)
    assert.ok(achar(body, FAB), `${sel}: fallback FAB sem nenhuma consulta`)
    assert.equal(chamadas.length, 0)
    achar(body, FAB)!.remove()
  }
})
