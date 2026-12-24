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
let catalogoResp: (url: string) => unknown; let segurarCatalogo: Array<() => void> | null
let timers: Array<() => void>; let segurarJornadas: Array<() => void> | null; let jornadasResp: unknown[]
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)) }
const qtd = (trecho: string) => chamadas.filter((u) => u.includes(trecho)).length
const FAB = 'userpulse-jornada-fab'
const configurar = (extra: Record<string, unknown> = {}) => h.configSetTestState({ sistema: 'SIS', tela: 'home', usuario_id: 'u1', public_key: 'pk-1', ...extra })
const decidir = async (resp: unknown) => { h.centralIniciarDecisao(Promise.resolve(resp)); await flush() }

beforeEach(() => {
  catalogoResp = () => ({ itens: [], proximo_cursor: null }); segurarCatalogo = null
  abortados = 0; chamadas = []; body = new El('body'); seletores = {}; timers = []; segurarJornadas = null; jornadasResp = []
  const fakeFetch = (url: string) => {
    chamadas.push(url)
    const entregar = () => ({ ok: true, status: 200, json: async () => (url.includes('/api/widget/jornadas') ? jornadasResp : url.includes('/api/widget/ajuda/conteudos') ? catalogoResp(url) : []) })
    if (segurarJornadas && url.includes('/api/widget/jornadas')) return new Promise((resolve) => segurarJornadas!.push(() => resolve(entregar())))
    if (segurarCatalogo && url.includes('/api/widget/ajuda/conteudos')) return new Promise((resolve) => segurarCatalogo!.push(() => resolve(entregar())))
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

  clicar('data-up-jorn-fechar') // a Central abre mesmo sem jornadas (HELP-05): fecha o painel antes de reconfigurar o legado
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

test('cliques simultâneos: um fetch por clique; com o painel aberto novo clique só foca; depois de FECHAR, novo clique busca de novo', async () => {
  configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
  for (let i = 0; i < 4; i++) janela.UserPulse.abrirCentral()
  await flush(); assert.equal(qtd('/api/widget/jornadas'), 1); assert.equal(h.centralGetTestSnapshot().emVoo, true)
  segurarJornadas.forEach((liberar) => liberar()); await flush()
  assert.equal(h.centralGetTestSnapshot().emVoo, false); assert.equal(qtd('/api/widget/jornadas'), 1)
  assert.ok(achar(body, PAINEL), 'a Central abriu (mesmo sem jornadas)')
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 1, 'painel aberto: novo clique não consulta')
  clicar('data-up-jorn-fechar'); await flush()
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 2, 'depois de fechar, novo clique consulta')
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

// ---- HELP-05: abas da Central (catálogo público sob demanda) ----
const PAINEL = 'userpulse-jornada-painel'
const html = () => (achar(body, PAINEL)?.innerHTML ?? '')
const clicar = (attr: string, valor = '') => {
  const alvo = { disabled: false, getAttribute: (k: string) => (k === attr ? valor : null) }
  ;(achar(body, PAINEL)!.listeners.click as (e: unknown) => void)({ target: { closest: (s: string) => (s === `[${attr}]` ? alvo : null) } })
}
const item = (extra: object = {}) => ({ id: 'i', tipo: 'DOCUMENTACAO', titulo: 'Guia', resumo: 'Resumo', categoria: null, url: 'https://docs.exemplo.com/a', publicado_em: null, ...extra })
const abrirPainel = async () => { configurar(); await decidir({ central_ajuda: true }); janela.UserPulse.abrirCentral(); await flush() }

test('abre SEM jornadas: Jornadas é a aba padrão (estado vazio) e nenhum catálogo/tour é consultado até escolher uma aba', async () => {
  await abrirPainel()
  assert.ok(html().includes('aria-selected="true" data-up-central-aba="jornadas"'))
  assert.ok(html().includes('Nenhuma jornada disponível'))
  assert.equal(qtd('/ajuda/conteudos'), 0); assert.equal(qtd('/tour/candidatas'), 0)
})

test('aba carrega só quando escolhida: pedido com sistema/tipo/public_key (sem usuário), texto escapado, link só https, cache na sessão e nenhum evento de jornada', async () => {
  catalogoResp = () => ({ itens: [item({ titulo: '<img src=x onerror=alert(1)>' }), item({ id: 'j', titulo: 'JS', url: 'javascript:alert(1)' }), item({ id: 'h', titulo: 'HTTP', url: 'http://inseguro.com' })], proximo_cursor: null })
  await abrirPainel()
  clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  const req = chamadas.find((u) => u.includes('/ajuda/conteudos'))!
  assert.equal(qtd('/ajuda/conteudos'), 1)
  for (const trecho of ['tipo=DOCUMENTACAO', 'sistema=SIS', 'public_key=pk-1']) assert.ok(req.includes(trecho), trecho)
  assert.ok(!req.includes('usuario_id') && !req.includes('cursor'))
  const painel = html()
  assert.ok(painel.includes('&lt;img') && !painel.includes('<img'), 'texto escapado')
  assert.ok(painel.includes('href="https://docs.exemplo.com/a" target="_blank" rel="noopener noreferrer"'))
  assert.ok(!painel.includes('javascript:') && !painel.includes('http://inseguro'), 'URL insegura nunca vira link')
  clicar('data-up-central-aba', 'jornadas'); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  assert.equal(qtd('/ajuda/conteudos'), 1, 'cache da sessão do painel: sem novo pedido')
  assert.equal(qtd('/jornada/evento'), 0, 'documento/novidade nunca vira evento de jornada')
})

test('paginação sob clique: uma página por vez (sem acumular), próxima/anterior com cursor, sem cliques simultâneos', async () => {
  catalogoResp = (url) => (url.includes('cursor=CUR1') ? { itens: [item({ id: 'b', titulo: 'PAG2' })], proximo_cursor: null } : { itens: [item({ id: 'a', titulo: 'PAG1' })], proximo_cursor: 'CUR1' })
  await abrirPainel(); clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.ok(html().includes('PAG1') && html().includes('Página 1'))
  segurarCatalogo = []
  clicar('data-up-central-pag', 'prox'); clicar('data-up-central-pag', 'prox'); await flush()
  assert.equal(qtd('/ajuda/conteudos'), 2, 'segundo clique durante o carregamento é ignorado')
  assert.ok(chamadas.at(-1)!.includes('cursor=CUR1'))
  segurarCatalogo.forEach((liberar) => liberar()); segurarCatalogo = null; await flush()
  assert.ok(html().includes('PAG2') && !html().includes('PAG1') && html().includes('Página 2'), 'só a página atual fica na memória')
  assert.ok(html().includes('Voltar ao início') && html().includes('Próxima página'))
  clicar('data-up-central-pag', 'inicio'); await flush()
  assert.ok(!chamadas.at(-1)!.includes('cursor=') && html().includes('PAG1') && !html().includes('PAG2'))
})

test('sem limite de páginas: cursor sempre avança (memória O(1)); página vazia com próximo cursor mantém os controles', async () => {
  catalogoResp = (url) => {
    const n = Number(/cursor=C(\d+)/.exec(url)?.[1] ?? 0)
    return { itens: n % 2 === 0 ? [item({ id: `x${n}`, titulo: `ITEM${n}` })] : [], proximo_cursor: `C${n + 1}` }
  }
  await abrirPainel(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  for (let i = 1; i <= 60; i++) { clicar('data-up-central-pag', 'prox'); await flush() } // além de 40 páginas
  assert.equal(qtd('/ajuda/conteudos'), 61); assert.ok(html().includes('Página 61') && html().includes('data-up-central-pag="prox"'))
  clicar('data-up-central-pag', 'prox'); await flush() // página 62 (índice 61, ímpar): vazia, mas com próximo cursor
  assert.ok(html().includes('Nenhum item nesta página.') && html().includes('data-up-central-pag="prox"') && !html().includes('data-up-central-pag="prox" disabled'))
})

test('Novidades mostram a data de publicação em pt-BR só se válida; Documentações não; texto escapado', async () => {
  catalogoResp = (url) => ({ itens: [item({ titulo: url.includes('NOVIDADE') ? 'N1' : 'D1', publicado_em: '2026-06-15T12:00:00.000Z' }), item({ id: 'z', titulo: 'SEM-DATA', publicado_em: 'lixo<b>' })], proximo_cursor: null })
  await abrirPainel(); clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.ok(html().includes('Publicado em 15/06/2026'))
  assert.equal(html().split('Publicado em').length - 1, 1, 'data inválida não aparece')
  assert.ok(!html().includes('lixo<b>'))
  clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  assert.ok(!html().includes('Publicado em'))
})

test('clique no ícone com o painel já aberto só foca: nenhuma consulta nova nem item duplicado', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'J', blocos: [] }]
  await abrirPainel()
  const antes = chamadas.length
  janela.UserPulse.abrirCentral(); janela.UserPulse.abrirJornadas(); await flush()
  assert.equal(chamadas.length, antes); assert.ok(achar(body, PAINEL)); assert.equal(h.presentationGetTestSnapshot().aguardando.length, 0)
})

test('troca de aba/contexto/fechar invalidam pedidos obsoletos (abort + resposta tardia descartada); timeout vira erro com retry', async () => {
  catalogoResp = (url) => ({ itens: [item({ titulo: url.includes('tipo=NOVIDADE') ? 'DA-NOVIDADE' : 'DA-DOC' })], proximo_cursor: null })
  await abrirPainel(); segurarCatalogo = []
  clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.equal(abortados, 1, 'trocar de aba aborta o pedido anterior')
  segurarCatalogo[0](); await flush()
  assert.ok(!html().includes('DA-DOC'), 'resposta tardia da aba anterior descartada')
  segurarCatalogo[1](); await flush()
  assert.ok(html().includes('DA-NOVIDADE'))

  const antes = chamadas.length
  h.presentationNovoContexto(); await flush() // navegação do host: fecha o painel e zera jornadas/catálogo, sem nova consulta
  assert.equal(achar(body, PAINEL), null); assert.equal(chamadas.length, antes)
  assert.equal(h.presentationGetTestSnapshot().ativo, null, 'o coordenador libera o painel antigo')
  jornadasResp = [{ id: 'j2', titulo: 'J2', blocos: [] }]
  janela.UserPulse.abrirCentral(); await flush() // reabre no novo contexto: começa em Jornadas, sem catálogo antigo
  assert.ok(!html().includes('DA-NOVIDADE') && html().includes('aria-selected="true" data-up-central-aba="jornadas"'))
  segurarCatalogo = []; clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  timers.at(-1)!(); await flush() // timeout bounded
  assert.ok(html().includes('Tentar novamente')); assert.equal(h.centralGetTestSnapshot().emVoo, false)
  segurarCatalogo = null; clicar('data-up-central-retry'); await flush()
  assert.ok(html().includes('DA-DOC'))

  clicar('data-up-jorn-fechar'); await flush()
  assert.equal(achar(body, PAINEL), null)
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(html().includes('aria-selected="true" data-up-central-aba="jornadas"'), 'reabrir começa em Jornadas, sem cache anterior')
  assert.equal(qtd('/ajuda/conteudos'), 4, 'abrir/navegar/fechar não disparam catálogo sozinhos (só as 4 escolhas explícitas acima)')
})
