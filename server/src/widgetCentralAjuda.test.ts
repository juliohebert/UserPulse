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
let timers: Array<() => void>; let prazos: number[]; let segurarJornadas: Array<() => void> | null; let jornadasResp: unknown[]
let statusResp: (url: string) => number; let retidos: Array<{ url: string; liberar: () => void }> | null
let corpoErro: ((url: string) => unknown) | null; let doc: any // corpo das respostas não-2xx; document da VM
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)) }
const qtd = (trecho: string) => chamadas.filter((u) => u.includes(trecho)).length
const FAB = 'userpulse-jornada-fab'
const configurar = (extra: Record<string, unknown> = {}) => h.configSetTestState({ sistema: 'SIS', tela: 'home', usuario_id: 'u1', public_key: 'pk-1', ...extra })
const decidir = async (resp: unknown) => { h.centralIniciarDecisao(Promise.resolve(resp)); await flush() }

beforeEach(() => {
  catalogoResp = () => ({ itens: [], proximo_cursor: null }); segurarCatalogo = null
  abortados = 0; chamadas = []; body = new El('body'); seletores = {}; timers = []; prazos = []; segurarJornadas = null; jornadasResp = []
  statusResp = () => 200; retidos = null; corpoErro = null
  const fakeFetch = (url: string) => {
    chamadas.push(url)
    const entregar = () => { const status = statusResp(url); return { ok: status < 300, status, json: async () => (status >= 300 && corpoErro ? corpoErro(url) : url.includes('/api/widget/jornadas') ? jornadasResp : url.includes('/api/widget/ajuda/conteudos') ? catalogoResp(url) : []) } }
    if (retidos && (url.includes('/api/widget/jornadas') || url.includes('/api/widget/ajuda/conteudos'))) return new Promise((resolve) => retidos!.push({ url, liberar: () => resolve(entregar()) }))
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
    setTimeout: (fn: () => void, ms: number) => { prazos.push(ms); timers.push(fn); return timers.length }, clearTimeout(id: number) { timers[id - 1] = () => {} }, UserPulse: {},
    AbortController: class { signal = {}; abort() { abortados++ } },
  }
  janela = window
  doc = fakeDocument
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

test('externo lento (cold start): resposta válida depois de 1200ms e antes de 10s abre a Central, sem consultar jornadas; recusa explícita decide na hora', async () => {
  const vencerAte = async (ms: number) => { timers.forEach((fn, i) => { if (prazos[i] <= ms) { timers[i] = () => {}; fn() } }); await flush() }
  configurar(); let resolver!: (v: unknown) => void
  h.centralIniciarDecisao(new Promise((r) => { resolver = r }))
  await vencerAte(9999)
  assert.equal(h.centralGetTestSnapshot().modo, 'pendente'); assert.equal(chamadas.length, 0)
  resolver({ central_ajuda: true }); await flush()
  assert.equal(h.centralGetTestSnapshot().modo, 'central'); assert.ok(achar(body, FAB), 'botão de Ajuda em tela')
  assert.equal(h.centralGetTestSnapshot().timerPendente, false); assert.equal(chamadas.length, 0)

  h.presentationResetTestState(); configurar(); await decidir({ central_ajuda: false })
  assert.equal(h.centralGetTestSnapshot().modo, 'legado'); assert.equal(h.centralGetTestSnapshot().timerPendente, false)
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

test('rede que nunca responde: o timeout vira erro com retry no painel, a resposta tardia é descartada e contexto novo também invalida', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
  configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(h.centralGetTestSnapshot().emVoo, true)
  timers.at(-1)!(); await flush() // timeout do clique
  assert.equal(h.centralGetTestSnapshot().emVoo, false)
  assert.equal(abortados, 1, 'timeout aborta o fetch pendente')
  assert.ok(html().includes('Tentar novamente'))
  janela.UserPulse.abrirCentral(); await flush()
  assert.equal(qtd('/api/widget/jornadas'), 2, 'novo clique após o timeout')
  segurarJornadas[0](); await flush() // resposta tardia do 1º clique
  assert.ok(html().includes('Carregando') && !html().includes('JORNADA-1'))
  assert.equal(h.centralGetTestSnapshot().emVoo, true, 'o clique vigente (2º) segue em voo')
  h.presentationNovoContexto()
  assert.equal(h.centralGetTestSnapshot().emVoo, false, 'contexto novo libera e invalida o clique em voo')
  assert.equal(abortados, 2, 'contexto novo aborta o fetch em voo')
  segurarJornadas[1](); await flush()
  assert.deepEqual([h.presentationGetTestSnapshot().ativo, Array.from(h.presentationGetTestSnapshot().aguardando)], [null, []])
})

test('resposta e item na fila obsoletos (SPA/contexto/reinit) nunca abrem o painel nem travam cliques', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'J', blocos: [] }]
  const reinit = () => janela.UserPulse.init({}) // init real (sem sistema/slug retorna cedo): fecha o painel e reinicia o runtime
  for (const mudar of [() => h.presentationNovoContexto(), reinit]) {
    h.presentationResetTestState(); configurar(); await decidir({ central_ajuda: true }); segurarJornadas = []
    janela.UserPulse.abrirCentral(); await flush()
    mudar(); await flush()
    assert.equal(achar(body, PAINEL), null, 'o painel carregando não sobrevive à troca')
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

test('painel na fila com jornadas já recebidas: novo clique não repete a consulta; erro e troca de contexto permitem nova', async () => {
  const clicarAjuda = async () => { janela.UserPulse.abrirCentral(); await flush() }
  const enfileirado = async (status: number) => {
    h.presentationResetTestState(); chamadas = []; statusResp = () => status; configurar(); await decidir({ central_ajuda: true })
    h.presentationEnfileirar({ key: 'campanha:x', tipo: 'campanha', abrir() {} })
    await clicarAjuda()
  }
  const liberar = async () => { h.presentationLiberar('campanha:x'); await flush() }
  jornadasResp = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
  await enfileirado(200); await clicarAjuda(); await clicarAjuda()
  assert.equal(qtd('/api/widget/jornadas'), 1)
  await liberar()
  assert.ok(html().includes('JORNADA-1')); assert.equal(qtd('/jornada/evento'), 1)

  clicar('data-up-jorn-fechar'); await enfileirado(500); statusResp = () => 200; await clicarAjuda()
  assert.equal(qtd('/api/widget/jornadas'), 2, 'falha na fila: o clique tenta de novo')

  await liberar(); clicar('data-up-jorn-fechar')
  await enfileirado(200); h.presentationNovoContexto(); await clicarAjuda()
  assert.equal(qtd('/api/widget/jornadas'), 2, 'contexto novo: dados antigos não seguram o clique')
  await liberar()
  assert.ok(html().includes('JORNADA-1'))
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

// ---- UX-AJUDA-04: posição do botão flutuante ----
const CUSTOM = { central_ajuda: true, central_botao_posicao: 'esquerda', central_botao_inferior: 120, central_botao_lateral: 40 }
const fab = () => achar(body, FAB)!
const semEstilo = () => assert.deepEqual(Object.values(fab().style).filter(Boolean), [])

test('posição: padrão e valores inválidos não põem estilo inline (CSS 88/24 intacto)', async () => {
  for (const extra of [{}, { central_botao_posicao: 'direita', central_botao_inferior: 88, central_botao_lateral: 24 }, { central_botao_posicao: 'cima', central_botao_inferior: 9999, central_botao_lateral: '40' }]) {
    h.presentationResetTestState(); body.children = []; configurar(); await decidir({ central_ajuda: true, ...extra })
    assert.deepEqual(fab().style, {}, JSON.stringify(extra))
  }
})

test('posição: lado e distâncias com clamp/safe area; painel e aviso seguem o lado', async () => {
  configurar(); await decidir(CUSTOM)
  const s = fab().style
  assert.equal(s.right, 'auto')
  assert.equal(s.left, 'max(0px, min(calc(40px + env(safe-area-inset-left, 0px)), calc(100% - 120px - env(safe-area-inset-right, 0px))))')
  assert.equal(s.bottom, 'max(0px, min(calc(120px + env(safe-area-inset-bottom, 0px)), calc(100% - 52px - env(safe-area-inset-top, 0px))))')
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(achar(body, PAINEL)!.className.includes('up-jorn-esquerda'))
})

test('posição: FAB já montado é atualizado na troca de configuração/sistema e volta ao padrão no legado', async () => {
  configurar(); await decidir({ central_ajuda: true })
  const botao = fab(); semEstilo()
  await decidir(CUSTOM); assert.equal(fab(), botao); assert.ok(botao.style.left.includes('40px'))
  await decidir({ central_ajuda: true, central_botao_inferior: 200 })
  assert.ok(botao.style.right.includes('24px') && botao.style.left === 'auto' && botao.style.bottom.includes('200px'))

  h.presentationReiniciarRuntime(); configurar({ sistema: 'OUTRO', public_key: 'pk-2' }); await decidir({ central_ajuda: true })
  assert.equal(fab(), botao); semEstilo()

  await decidir(CUSTOM); assert.ok(botao.style.left.includes('40px'))
  jornadasResp = [{ id: 'j1' }]; await decidir({}) // legado com jornadas: o mesmo botão permanece, sem estilo próprio
  assert.equal(fab(), botao); semEstilo()
})

test('posição: help_selector tem precedência; sem alvo válido o FAB usa a configuração', async () => {
  const header = new El('header'); const alvo = new El('button'); header.appendChild(alvo); body.appendChild(header)
  seletores['#a'] = alvo
  configurar({ help_selector: '#a' }); await decidir(CUSTOM)
  assert.equal(achar(body, FAB), null)
  assert.ok(!header.children[1].style.left && !header.children[1].style.bottom, 'ícone do host não recebe posição')
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(!achar(body, PAINEL)!.className.includes('up-jorn-esquerda'))
  clicar('data-up-jorn-fechar')

  h.presentationResetTestState(); body.children = []; configurar({ help_selector: '#nao-existe' }); await decidir(CUSTOM)
  assert.ok(fab().style.left.includes('40px'))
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

test('externo com resposta retida: o clique abre o painel carregando; dados e evento só com a resposta válida; fechar aborta, descarta e não reaproveita', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
  segurarJornadas = []; await abrirPainel()
  assert.ok(html().includes('Carregando') && !html().includes('Nenhuma jornada') && !html().includes('data-up-jorn-busca'))
  janela.UserPulse.abrirCentral(); janela.UserPulse.abrirJornadas(); await flush()
  assert.deepEqual([qtd('/api/widget/jornadas'), qtd('/jornada/evento')], [1, 0])
  segurarJornadas[0](); await flush()
  assert.ok(html().includes('JORNADA-1')); assert.equal(qtd('/jornada/evento'), 1)

  clicar('data-up-jorn-fechar'); janela.UserPulse.abrirCentral(); await flush()
  assert.ok(html().includes('Carregando') && !html().includes('JORNADA-1'), 'reabrir não mostra a lista anterior')
  clicar('data-up-jorn-fechar'); assert.equal(abortados, 1)
  segurarJornadas[1](); await flush()
  assert.equal(achar(body, PAINEL), null); assert.equal(qtd('/jornada/evento'), 1)
})

test('externo: erro HTTP, recusa e corpo inválido são erro com nova tentativa, nunca "vazio"', async () => {
  for (const [status, corpo] of [[500, []], [403, []], [200, { erro: 'x' }]] as Array<[number, any]>) {
    reiniciarCenario(); statusResp = () => status; jornadasResp = corpo
    await abrirPainel()
    assert.ok(html().includes('Tentar novamente') && !html().includes('Nenhuma jornada'), String(status))
    assert.equal(qtd('/jornada/evento'), 0)
    statusResp = () => 200; jornadasResp = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
    clicar('data-up-central-retry'); await flush()
    assert.ok(html().includes('JORNADA-1')); assert.equal(qtd('/api/widget/jornadas'), 2)
  }
})

test('externo: trocar de aba durante o carregamento preserva o pedido de Jornadas; o evento espera a aba estar em tela', async () => {
  jornadasResp = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
  segurarJornadas = []; segurarCatalogo = []; await abrirPainel()
  clicar('data-up-central-aba', 'DOCUMENTACAO'); clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.equal(abortados, 1, 'só o catálogo anterior é abortado')
  segurarJornadas[0](); await flush()
  assert.ok(!html().includes('JORNADA-1')); assert.equal(qtd('/jornada/evento'), 0)
  clicar('data-up-central-aba', 'jornadas'); await flush()
  assert.ok(html().includes('JORNADA-1'))
  assert.deepEqual([qtd('/api/widget/jornadas'), qtd('/jornada/evento')], [1, 1])
})

// ---- UX-AJUDA-04 etapa 2: somente abas com conteúdo ----
const FILTRADO = { central_ajuda: true, central_abas_com_conteudo: true }
const UMA_JORNADA = [{ id: 'j1', titulo: 'JORNADA-1', blocos: [] }]
const comItem = { itens: [item()], proximo_cursor: null }
const semItem = { itens: [], proximo_cursor: null }
const abas = () => Array.from(html().matchAll(/data-up-central-aba="(\w+)"/g), (m) => m[1])
const selecionada = () => /aria-selected="true" data-up-central-aba="(\w+)"/.exec(html())?.[1] ?? null
const pedidos = () => [qtd('/api/widget/jornadas'), qtd('tipo=DOCUMENTACAO'), qtd('tipo=NOVIDADE')]
const abrirFiltrado = async () => { configurar(); await decidir(FILTRADO); janela.UserPulse.abrirCentral(); await flush() }
const reiniciarCenario = () => { if (achar(body, PAINEL)) clicar('data-up-jorn-fechar'); h.presentationResetTestState(); body.children = []; chamadas = []; retidos = null }
const liberar = async (trecho: string) => { retidos!.filter((r) => r.url.includes(trecho)).forEach((r) => r.liberar()); await flush() }

test('filtradas: desligado (ou valor que não é true) mantém as três abas e nenhum catálogo é pedido ao abrir', async () => {
  for (const valor of [undefined, false, 'true', 1]) {
    reiniciarCenario(); configurar(); await decidir({ central_ajuda: true, central_abas_com_conteudo: valor })
    janela.UserPulse.abrirCentral(); await flush()
    assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'], String(valor))
    assert.deepEqual(pedidos(), [1, 0, 0])
  }
})

test('filtradas: nada antes do clique; o clique pede as três seções uma vez e trocar de aba não pede de novo', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  configurar(); await decidir(FILTRADO); h.jornadaReavaliarAposNavegacao(); await flush()
  assert.equal(chamadas.length, 0)
  janela.UserPulse.abrirCentral(); janela.UserPulse.abrirCentral(); await flush()
  assert.deepEqual(pedidos(), [1, 1, 1])
  for (const aba of ['DOCUMENTACAO', 'NOVIDADE', 'jornadas', 'DOCUMENTACAO']) clicar('data-up-central-aba', aba)
  await flush()
  assert.deepEqual(pedidos(), [1, 1, 1])
})

test('filtradas: todas as combinações (0 a 3 abas), primeira elegível na ordem, mensagem única e botão Ajuda mantido', async () => {
  for (let n = 0; n < 8; n++) {
    reiniciarCenario()
    const [j, d, nov] = [Boolean(n & 1), Boolean(n & 2), Boolean(n & 4)]
    jornadasResp = j ? UMA_JORNADA : []
    catalogoResp = (url) => ((url.includes('tipo=DOCUMENTACAO') ? d : nov) ? comItem : semItem)
    await abrirFiltrado()
    const esperadas = [j && 'jornadas', d && 'DOCUMENTACAO', nov && 'NOVIDADE'].filter(Boolean)
    assert.deepEqual(abas(), esperadas, `combinação ${n}`)
    assert.equal(selecionada(), esperadas[0] ?? null)
    assert.equal(html().split('Nenhum conteúdo disponível no momento.').length - 1, esperadas.length ? 0 : 1)
    clicar('data-up-jorn-fechar'); await flush()
    assert.ok(achar(body, FAB), 'botão Ajuda permanece')
  }
})

test('filtradas: a escolha não depende da ordem das respostas e trocar de aba não cancela cargas em voo', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  configurar(); await decidir(FILTRADO); retidos = []
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(html().includes('Carregando…')); assert.deepEqual(abas(), [])
  await liberar('tipo=NOVIDADE')
  assert.deepEqual(abas(), ['NOVIDADE']); assert.equal(selecionada(), null, 'espera as anteriores')
  await liberar('tipo=DOCUMENTACAO')
  assert.equal(selecionada(), null)
  clicar('data-up-central-aba', 'NOVIDADE'); clicar('data-up-central-aba', 'DOCUMENTACAO')
  assert.equal(abortados, 0)
  await liberar('/api/widget/jornadas')
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'])
  assert.equal(selecionada(), 'DOCUMENTACAO', 'escolha do usuário é mantida')
})

test('filtradas: jornada_aberta uma vez por abertura e só com a aba Jornadas em tela', async () => {
  jornadasResp = [...UMA_JORNADA, { id: 'j2', titulo: 'J2', blocos: [] }]; catalogoResp = () => comItem
  configurar(); await decidir(FILTRADO); retidos = []
  janela.UserPulse.abrirCentral(); await flush()
  await liberar('tipo=NOVIDADE'); clicar('data-up-central-aba', 'NOVIDADE')
  await liberar('/api/widget/jornadas')
  assert.equal(qtd('/jornada/evento'), 0, 'usuário está em Novidades')
  clicar('data-up-central-aba', 'jornadas'); await flush()
  assert.equal(qtd('/jornada/evento'), 2)
  await liberar('tipo=DOCUMENTACAO')
  clicar('data-up-central-aba', 'NOVIDADE'); clicar('data-up-central-aba', 'jornadas'); await flush()
  assert.equal(qtd('/jornada/evento'), 2)
})

test('filtradas: falha mantém a aba com retry só daquela seção; jornadas vazias após o retry saem das abas', async () => {
  catalogoResp = () => comItem; statusResp = () => 500
  await abrirFiltrado()
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'])
  assert.ok(html().includes('Tentar novamente') && !html().includes('Nenhuma jornada'), 'erro distinto de vazio')
  statusResp = () => 200; chamadas = []
  clicar('data-up-central-retry'); await flush()
  assert.deepEqual(pedidos(), [1, 0, 0])
  assert.deepEqual(abas(), ['DOCUMENTACAO', 'NOVIDADE']); assert.equal(selecionada(), 'DOCUMENTACAO')
  assert.ok(html().includes('Tentar novamente')); chamadas = []
  clicar('data-up-central-retry'); await flush()
  assert.deepEqual(pedidos(), [0, 1, 0]); assert.ok(html().includes('Guia'))
  assert.equal(qtd('/jornada/evento'), 0)
})

test('filtradas: corpo inválido é erro (não vazio) e timeout mantém as abas com nova tentativa', async () => {
  jornadasResp = { erro: 'x' } as any; catalogoResp = () => ({})
  await abrirFiltrado()
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE']); assert.ok(html().includes('Tentar novamente'))
  reiniciarCenario(); configurar(); await decidir(FILTRADO); retidos = []; abortados = 0
  janela.UserPulse.abrirCentral(); await flush()
  timers.slice(-3).forEach((estourar) => estourar()); await flush()
  assert.equal(abortados, 3); assert.equal(h.centralGetTestSnapshot().emVoo, false)
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE']); assert.ok(html().includes('Tentar novamente'))
  await liberar('/api/widget/')
  assert.ok(html().includes('Tentar novamente'), 'resposta tardia descartada')
})

test('filtradas: recusa de acesso esconde a seção sem retry nem dados; todas recusadas têm mensagem própria', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  statusResp = (url) => (url.includes('tipo=NOVIDADE') ? 404 : 200); corpoErro = () => RECUSA_CATALOGO
  await abrirFiltrado()
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO']); assert.ok(!html().includes('Tentar novamente'))
  reiniciarCenario(); corpoErro = null; statusResp = () => 401
  await abrirFiltrado()
  assert.deepEqual(abas(), [])
  reiniciarCenario(); statusResp = () => 403
  await abrirFiltrado()
  assert.deepEqual(abas(), []); assert.ok(html().includes('A Ajuda não está disponível no momento.'))
  assert.ok(!html().includes('JORNADA-1') && !html().includes('Guia') && !html().includes('Tentar novamente'))
})

test('filtradas: página vazia com próximo cursor mantém a aba e a navegação, inclusive na última página vazia', async () => {
  catalogoResp = (url) => (url.includes('tipo=DOCUMENTACAO') ? semItem : url.includes('cursor=C1') ? semItem : { itens: [], proximo_cursor: 'C1' })
  await abrirFiltrado()
  assert.deepEqual(abas(), ['NOVIDADE']); assert.ok(html().includes('Nenhum item nesta página.'))
  clicar('data-up-central-pag', 'prox'); await flush()
  assert.deepEqual(abas(), ['NOVIDADE']); assert.ok(html().includes('Página 2') && html().includes('Voltar ao início'))
  assert.deepEqual(pedidos(), [1, 1, 2])
})

test('filtradas: fechar, contexto novo e reinit abortam as três cargas e a resposta velha não altera a tela', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  for (const mudar of [() => clicar('data-up-jorn-fechar'), () => h.presentationNovoContexto(), () => h.presentationReiniciarRuntime()]) {
    reiniciarCenario(); configurar(); await decidir(FILTRADO); retidos = []; abortados = 0
    janela.UserPulse.abrirCentral(); await flush()
    mudar(); await flush()
    assert.equal(abortados, 3)
    const antes = html()
    await liberar('/api/widget/')
    assert.equal(html(), antes); assert.equal(qtd('/jornada/evento'), 0); assert.equal(h.centralGetTestSnapshot().emVoo, false)
    assert.equal(Array.from(h.presentationGetTestSnapshot().aguardando).length, 0)
  }
})

test('filtradas: com outro conteúdo em foco, um só conjunto de pedidos; o painel abre pronto quando chega a vez', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  configurar(); await decidir(FILTRADO)
  h.presentationEnfileirar({ key: 'campanha:x', tipo: 'campanha', abrir() {} })
  janela.UserPulse.abrirCentral(); await flush(); janela.UserPulse.abrirCentral(); await flush()
  assert.deepEqual(pedidos(), [1, 1, 1]); assert.equal(achar(body, PAINEL), null); assert.equal(qtd('/jornada/evento'), 0)
  h.presentationLiberar('campanha:x'); await flush()
  assert.equal(selecionada(), 'jornadas'); assert.equal(qtd('/jornada/evento'), 1)
})

// ---- UX-AJUDA-04 revisão: respostas ambíguas e atualização em segundo plano ----
const RECUSA_CATALOGO = { erro: 'Conteúdo de ajuda indisponível.' }
const paginaHtml = () => Promise.reject(new SyntaxError('Unexpected token <'))

test('filtradas: 404 HTML/JSON alheio e outros erros ambíguos mantêm a aba com retry manual', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  for (const [status, corpo] of [[404, paginaHtml], [404, () => ({ erro: 'Not Found' })], [404, () => null], [410, () => RECUSA_CATALOGO]] as const) {
    reiniciarCenario(); corpoErro = corpo; statusResp = (url) => (url.includes('tipo=NOVIDADE') ? status : 200)
    await abrirFiltrado()
    assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'], String(status))
    clicar('data-up-central-aba', 'NOVIDADE'); await flush()
    assert.ok(html().includes('Tentar novamente'))
    assert.deepEqual(pedidos(), [1, 1, 1], 'sem nova tentativa automática')
    statusResp = () => 200; clicar('data-up-central-retry'); await flush()
    assert.ok(html().includes('Guia'))
    assert.deepEqual(pedidos(), [1, 1, 2])
  }
  // a rota de jornadas não responde 404: qualquer 404 nela é erro
  reiniciarCenario(); corpoErro = () => RECUSA_CATALOGO; statusResp = (url) => (url.includes('/api/widget/jornadas') ? 404 : 200)
  await abrirFiltrado()
  assert.equal(selecionada(), 'jornadas'); assert.ok(html().includes('Tentar novamente'))
})

test('todas as abas: 404 HTML e 404 JSON seguem como erro com retry, sem esconder aba', async () => {
  for (const corpo of [paginaHtml, () => RECUSA_CATALOGO]) {
    reiniciarCenario(); corpoErro = corpo; statusResp = (url) => (url.includes('/ajuda/conteudos') ? 404 : 200)
    await abrirPainel(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
    assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'])
    assert.ok(html().includes('Tentar novamente'))
    assert.equal(qtd('/ajuda/conteudos'), 1)
  }
})

test('filtradas: corpo de 404 que chega depois de fechar e reabrir não altera a nova sessão', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  let entregarCorpo!: (v: unknown) => void
  corpoErro = () => new Promise((r) => { entregarCorpo = r })
  statusResp = (url) => (url.includes('tipo=NOVIDADE') ? 404 : 200)
  await abrirFiltrado()
  clicar('data-up-jorn-fechar'); statusResp = () => 200
  janela.UserPulse.abrirCentral(); await flush()
  const antes = html()
  entregarCorpo(RECUSA_CATALOGO); await flush()
  assert.equal(html(), antes); assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'])
})

// Painel com tablist próprio, foco observável e contagem de recriações (innerHTML do painel).
function instrumentar() {
  const painel = achar(body, PAINEL)! as any
  const tela = { recriacoes: 0, focos: [] as string[], lista: { innerHTML: '', contains: (el: any) => Boolean(el?.aba) } }
  let conteudo = ''
  const lerLista = () => { tela.lista.innerHTML = /role="tablist"[^>]*>(.*?)<\/div>/.exec(conteudo)?.[1] ?? '' }
  conteudo = painel.innerHTML; lerLista()
  Object.defineProperty(painel, 'innerHTML', { get: () => conteudo, set: (v: string) => { conteudo = v; tela.recriacoes++; lerLista() } })
  const foco = (nome: string) => ({ focus: () => tela.focos.push(nome) })
  painel.contains = () => true
  painel.querySelector = (s: string) => {
    if (s === '.up-central-abas') return tela.lista.innerHTML ? tela.lista : null
    if (s === '[data-up-jorn-fechar]') return foco('fechar')
    const aba = /data-up-central-aba="(\w+)"/.exec(s)?.[1]
    return aba && tela.lista.innerHTML.includes(s.slice(1, -1)) ? foco(aba) : null
  }
  return tela
}
const elemento = (aba: string | null = null) => ({ aba, getAttribute: (k: string) => (k === 'data-up-central-aba' ? aba : null), hasAttribute: () => false })
const nasAbas = (tela: ReturnType<typeof instrumentar>) => Array.from(tela.lista.innerHTML.matchAll(/data-up-central-aba="(\w+)"/g), (m) => m[1])

test('filtradas: resposta de outra aba troca só o tablist; corpo, link focado e foco na aba são preservados', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => comItem
  configurar(); await decidir(FILTRADO); retidos = []
  janela.UserPulse.abrirCentral(); await flush()
  const tela = instrumentar()
  await liberar('/api/widget/jornadas')
  assert.equal(tela.recriacoes, 1); assert.deepEqual(nasAbas(tela), ['jornadas'])

  const link = elemento(); doc.activeElement = link
  await liberar('tipo=DOCUMENTACAO')
  assert.equal(tela.recriacoes, 1, 'corpo da aba ativa não é recriado')
  assert.deepEqual(nasAbas(tela), ['jornadas', 'DOCUMENTACAO'])
  assert.deepEqual(tela.focos, [], 'foco do link fica onde está')

  doc.activeElement = elemento('DOCUMENTACAO')
  await liberar('tipo=NOVIDADE')
  assert.equal(tela.recriacoes, 1)
  assert.deepEqual(nasAbas(tela), ['jornadas', 'DOCUMENTACAO', 'NOVIDADE'])
  assert.deepEqual(tela.focos, ['DOCUMENTACAO'])
  assert.ok(tela.lista.innerHTML.includes('aria-selected="true" data-up-central-aba="jornadas"'))
  assert.equal(qtd('/jornada/evento'), 1)
})

test('filtradas: aba que some ou seleção que muda deixam o foco em uma aba existente', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = () => ({ itens: [item()], proximo_cursor: 'C1' })
  for (const [antesDaResposta, focado] of [['jornadas', 'DOCUMENTACAO'], ['DOCUMENTACAO', null]] as const) {
    reiniciarCenario(); statusResp = () => 200; doc.activeElement = null
    await abrirFiltrado()
    const tela = instrumentar()
    clicar('data-up-central-aba', 'DOCUMENTACAO'); retidos = []
    clicar('data-up-central-pag', 'prox'); await flush()
    clicar('data-up-central-aba', antesDaResposta); await flush()
    const recriacoes = tela.recriacoes
    tela.focos.length = 0; doc.activeElement = elemento(focado)
    statusResp = () => 403; await liberar('cursor=C1')
    assert.deepEqual(nasAbas(tela), ['jornadas', 'NOVIDADE'])
    assert.deepEqual(tela.focos, ['jornadas'])
    // some só outra aba: corpo intacto; some a selecionada: corpo novo, sem os itens negados
    assert.equal(tela.recriacoes, recriacoes + (antesDaResposta === 'jornadas' ? 0 : 1))
    assert.ok(html().includes('JORNADA-1') && !html().includes('up-central-item'))
  }
})

test('posição: painel já montado e FAB em reinit não ficam com posição antiga', async () => {
  configurar({ help_selector: '#h' }); await decidir(CUSTOM)
  janela.UserPulse.abrirCentral(); await flush()
  assert.ok(achar(body, PAINEL)!.className.includes('up-jorn-esquerda'))
  const header = new El('header'); const alvo = new El('button'); header.appendChild(alvo); body.appendChild(header); seletores['#h'] = alvo
  h.jornadaReavaliarAposNavegacao()
  assert.ok(!achar(body, PAINEL)!.className.includes('up-jorn-esquerda'), 'ícone do host passa a valer')

  reiniciarCenario(); seletores = {}; configurar(); await decidir(CUSTOM)
  const botao = fab(); h.presentationReiniciarRuntime()
  assert.deepEqual(Object.values(botao.style).filter(Boolean), [])
})

// ---- UX-HELP-01: busca nas abas de catálogo ----
const painelEl = () => achar(body, PAINEL)! as any
const disparar = async () => { timers.at(-1)!(); await flush() } // vence o último timer (debounce ou timeout)
const alvoBusca = (value: string) => ({ closest: (s: string) => (s === '[data-up-central-busca]' ? { value } : null) })
const digitar = (value: string) => painelEl().listeners.input({ target: alvoBusca(value), currentTarget: painelEl() })
const tecla = (key: string, value: string) => painelEl().listeners.keydown({ key, preventDefault() {}, stopPropagation() {}, target: alvoBusca(value), currentTarget: painelEl() })
const limparBusca = () => painelEl().listeners.click({ target: { closest: (s: string) => (s === '[data-up-central-limpar]' ? {} : null) }, currentTarget: painelEl() })
const catalogoPedidos = () => chamadas.filter((u) => u.includes('/ajuda/conteudos'))
const parametro = (url: string, nome: string) => new URL(url).searchParams.get(nome)
const porBusca = (url: string) => {
  const busca = parametro(url, 'busca')
  if (!busca) return { itens: [item({ titulo: 'DA-LISTA' })], proximo_cursor: 'L1' }
  if (busca === 'nada') return semItem
  return { itens: [item({ titulo: `ACHOU-${busca}-${parametro(url, 'cursor') ?? 'P1'}` })], proximo_cursor: parametro(url, 'cursor') ? null : 'B1' }
}
const abrirDocs = async () => { await abrirPainel(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush() }

test('busca: debounce com um só pedido ao servidor, sem cursor anterior; paginação mantém o termo; limpar restaura', async () => {
  catalogoResp = porBusca
  await abrirDocs()
  assert.ok(html().includes('placeholder="Buscar documentações"'))
  chamadas = []
  for (const v of ['f', 'fa', 'fat', 'fatura ']) digitar(v)
  await flush()
  assert.equal(chamadas.length, 0, 'nada por tecla')
  assert.ok(!html().includes('DA-LISTA') && !html().includes('data-up-central-pag'), 'lista e cursor anteriores saem na hora')
  await disparar()
  assert.equal(catalogoPedidos().length, 1)
  assert.deepEqual(['busca', 'cursor', 'sistema', 'public_key'].map((n) => parametro(chamadas[0], n)), ['fatura', null, 'SIS', 'pk-1'])
  assert.ok(html().includes('ACHOU-fatura-P1'), 'item que não estava na página carregada')
  digitar('fatura'); await flush()
  assert.equal(catalogoPedidos().length, 1, 'mesmo termo não repete o pedido')
  clicar('data-up-central-pag', 'prox'); await flush()
  assert.deepEqual([parametro(chamadas.at(-1)!, 'busca'), parametro(chamadas.at(-1)!, 'cursor')], ['fatura', 'B1'])
  assert.ok(html().includes('Página 2'))
  digitar('nada'); await disparar()
  assert.deepEqual([parametro(chamadas.at(-1)!, 'cursor'), html().includes('Página')], [null, false], 'termo novo volta à página 1')
  assert.ok(html().includes('Nenhum resultado encontrado.') && !html().includes('Nenhum conteúdo disponível'))
  limparBusca(); await flush() // limpar não espera o debounce
  assert.equal(parametro(chamadas.at(-1)!, 'busca'), null)
  assert.ok(html().includes('DA-LISTA') && html().includes('value=""'))
})

test('busca: Enter consulta já, Escape limpa, termo escapado no campo e nenhum pedido pendente ou evento', async () => {
  catalogoResp = porBusca
  await abrirDocs(); chamadas = []
  digitar('"<x>'); tecla('Enter', '"<x>'); await flush()
  assert.equal(parametro(chamadas[0], 'busca'), '"<x>')
  assert.ok(html().includes('value="&quot;&lt;x&gt;"') && !html().includes('<x>'))
  tecla('Escape', '"<x>'); await flush()
  assert.equal(catalogoPedidos().length, 2); assert.ok(html().includes('DA-LISTA'))
  timers.forEach((t) => t()); await flush()
  assert.equal(chamadas.length, 2)
})

test('busca: resposta de termo anterior é abortada e descartada; fechar ou mudar contexto cancela o debounce', async () => {
  catalogoResp = porBusca
  await abrirDocs(); segurarCatalogo = []
  digitar('um'); await disparar()
  abortados = 0
  digitar('dois')
  assert.equal(abortados, 1, 'digitar já cancela o pedido anterior')
  segurarCatalogo[0](); await flush()
  assert.ok(!html().includes('ACHOU-um') && html().includes('Carregando…'))
  await disparar(); segurarCatalogo[1](); await flush()
  assert.ok(html().includes('ACHOU-dois'))
  segurarCatalogo = null

  for (const mudar of [() => clicar('data-up-jorn-fechar'), () => h.presentationNovoContexto(), () => h.presentationReiniciarRuntime()]) {
    reiniciarCenario(); await abrirDocs()
    digitar('tres'); mudar(); chamadas = []
    timers.forEach((t) => t()); await flush()
    assert.equal(catalogoPedidos().length, 0)
    reiniciarCenario(); await abrirDocs()
    assert.equal(parametro(catalogoPedidos().at(-1)!, 'busca'), null, 'reabrir não herda a busca')
  }
})

test('busca: independente por aba e preservada na troca, inclusive com debounce pendente', async () => {
  catalogoResp = porBusca
  await abrirDocs()
  digitar('docs'); clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.ok(html().includes('placeholder="Buscar novidades"') && html().includes('value=""') && html().includes('DA-LISTA'))
  chamadas = []
  timers.forEach((t) => t()); await flush()
  assert.equal(chamadas.length, 0, 'debounce da aba que saiu não dispara nem cancela a atual')
  clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  assert.deepEqual([parametro(chamadas[0], 'busca'), parametro(chamadas[0], 'tipo')], ['docs', 'DOCUMENTACAO'])
  assert.ok(html().includes('value="docs"') && html().includes('ACHOU-docs-P1'))
  clicar('data-up-central-aba', 'NOVIDADE'); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  assert.equal(chamadas.length, 1, 'cache da sessão')
})

test('busca: falha e timeout mantêm o termo e o retry repete a mesma consulta', async () => {
  catalogoResp = porBusca
  await abrirDocs()
  statusResp = () => 500; digitar('erro'); await disparar()
  assert.ok(html().includes('Tentar novamente') && html().includes('value="erro"'))
  statusResp = () => 200; chamadas = []
  clicar('data-up-central-retry'); await flush()
  assert.equal(parametro(chamadas[0], 'busca'), 'erro'); assert.ok(html().includes('ACHOU-erro'))
  segurarCatalogo = []; digitar('lento'); await disparar()
  await disparar() // timeout do pedido
  assert.ok(html().includes('Tentar novamente'))
})

test('busca com abas filtradas: sem resultado não esconde a aba nem troca a seleção; aba sem conteúdo segue oculta', async () => {
  jornadasResp = UMA_JORNADA
  catalogoResp = (url) => (url.includes('tipo=NOVIDADE') ? semItem : porBusca(url))
  await abrirFiltrado(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
  chamadas = []; digitar('nada'); await disparar()
  assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO']); assert.equal(selecionada(), 'DOCUMENTACAO')
  assert.ok(html().includes('Nenhum resultado encontrado.'))
  assert.deepEqual(pedidos(), [0, 1, 0])
  limparBusca(); await flush()
  assert.ok(html().includes('DA-LISTA')); assert.deepEqual(abas(), ['jornadas', 'DOCUMENTACAO'])
})

test('busca: composição (IME) não consulta nem vence debounce anterior; compositionend retoma com debounce', async () => {
  catalogoResp = porBusca
  await abrirDocs(); chamadas = []
  const compor = (value: string) => painelEl().listeners.input({ isComposing: true, target: alvoBusca(value), currentTarget: painelEl() })
  const concluir = (value: string) => painelEl().listeners.compositionend({ target: alvoBusca(value), currentTarget: painelEl() })
  compor('´'); timers.forEach((t) => t()); await flush()
  assert.equal(chamadas.length, 0)
  concluir('é'); await flush()
  assert.equal(chamadas.length, 0, 'o fim da composição ainda respeita o debounce')
  await disparar()
  assert.deepEqual(chamadas.map((u) => parametro(u, 'busca')), ['é'])

  chamadas = []
  digitar('ét'); compor('ét~'); timers.forEach((t) => t()); await flush()
  assert.equal(chamadas.length, 0, 'debounce agendado antes fica suspenso')
  concluir('ét'); await disparar() // composição cancelada: mesmo termo, não fica preso em "Carregando…"
  assert.deepEqual(chamadas.map((u) => parametro(u, 'busca')), ['ét'])
  assert.ok(html().includes('ACHOU-ét-P1'))
  digitar('ét'); await flush() // Firefox: input sem isComposing depois do compositionend
  assert.equal(chamadas.length, 1)
})

test('busca com abas filtradas: fechar e reabrir ou mudar contexto durante busca sem resultado não traz resposta antiga', async () => {
  jornadasResp = UMA_JORNADA; catalogoResp = porBusca
  for (const sair of [() => clicar('data-up-jorn-fechar'), () => h.presentationNovoContexto(), () => h.presentationReiniciarRuntime()]) {
    reiniciarCenario(); await abrirFiltrado(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
    retidos = []; digitar('velho'); await disparar() // pedido em voo
    digitar('pendente') // e um debounce agendado
    sair(); retidos.forEach((r) => r.liberar()); retidos = null
    chamadas = []; timers.forEach((t) => t()); await flush()
    assert.equal(catalogoPedidos().length, 0, 'debounce cancelado')
    reiniciarCenario(); await abrirFiltrado(); clicar('data-up-central-aba', 'DOCUMENTACAO'); await flush()
    assert.ok(html().includes('value=""') && html().includes('DA-LISTA') && !html().includes('ACHOU-'))
    assert.ok(catalogoPedidos().every((u) => parametro(u, 'busca') === null))
  }
})

test('busca: digitar e receber a resposta troca só os resultados; o campo não é recriado', async () => {
  catalogoResp = porBusca
  await abrirDocs()
  const tela = instrumentar()
  const area = { innerHTML: '', contains: () => false }
  const original = painelEl().querySelector
  painelEl().querySelector = (s: string) => (s === '[data-up-central-resultados]' ? area : original(s))
  digitar('abc')
  assert.ok(area.innerHTML.includes('Carregando…'))
  await disparar()
  assert.ok(area.innerHTML.includes('ACHOU-abc'))
  assert.equal(tela.recriacoes, 0)
})

// ---- UX-HELP-02: jornada escondida da Central de um sistema (o servidor marca; o widget não lista) ----
const jornadaDe = (id: string, titulo: string, oculta = false) => ({
  id, titulo, permitir_pacotes_fora_ordem: true, ...(oculta ? { oculta_na_central: true } : {}),
  progresso: { concluida: false, blocos_concluidos: 0, blocos_total: 1 },
  blocos: [{ id: id + '-b', titulo: 'Pacote comum', ativo: true, obrigatorio: true, ordem: 0, etapas: [], progresso: { concluido: false, etapas_concluidas: 0, etapas_total: 0 } }],
})
const buscarJornada = (value: string) => {
  const painel = painelEl()
  painel.listeners.input({ target: { closest: (s: string) => (s === '[data-up-jorn-busca]' ? { value } : null) }, currentTarget: painel })
}

test('Central: oculta fica fora da lista, da busca e do jornada_aberta; payload sem a marca continua visível', async () => {
  jornadasResp = [jornadaDe('j1', 'VISIVEL'), jornadaDe('j2', 'ESCONDIDA', true)]
  await abrirPainel()
  assert.ok(html().includes('VISIVEL') && !html().includes('ESCONDIDA'))
  assert.equal(qtd('/jornada/evento'), 1, 'só a jornada listada registra abertura')
  buscarJornada('pacote comum')
  assert.ok(html().includes('VISIVEL') && !html().includes('ESCONDIDA'))
  buscarJornada('escondida')
  assert.ok(html().includes('Nenhum resultado encontrado.'))
})

test('Central: todas ocultas → vazio em "todas as abas"; aba some em "somente com conteúdo"', async () => {
  jornadasResp = [jornadaDe('j2', 'ESCONDIDA', true)]
  await abrirPainel()
  assert.ok(html().includes('Nenhuma jornada disponível') && !html().includes('ESCONDIDA'))
  assert.equal(qtd('/jornada/evento'), 0)

  reiniciarCenario(); catalogoResp = () => comItem
  await abrirFiltrado()
  assert.deepEqual(abas(), ['DOCUMENTACAO', 'NOVIDADE'])
  assert.equal(qtd('/jornada/evento'), 0)
  assert.deepEqual(pedidos(), [1, 1, 1], 'sem pedidos extras')
})

test('legado não filtra: a jornada oculta na Central continua listada', async () => {
  jornadasResp = [jornadaDe('j2', 'ESCONDIDA', true)]
  configurar(); await decidir({})
  janela.UserPulse.abrirJornadas(); await flush()
  assert.ok(html().includes('ESCONDIDA'))
})

test('voltar do pacote limpa a busca e mostra a pasta aberta com os pacotes irmãos e bloqueios', async () => {
  const jornada = jornadaDe('j1', 'ONBOARDING')
  const bloco = (id: string, titulo: string, ordem: number) => ({ ...jornada.blocos[0], id, titulo, ordem })
  jornadasResp = [{ ...jornada, permitir_pacotes_fora_ordem: false, blocos: [bloco('b1', 'Sala de espera', 0), bloco('b2', 'Agenda', 1)] }]
  await abrirPainel()

  const conferirPasta = () => {
    const tela = html()
    assert.ok(tela.includes('placeholder="Buscar etapas, pacotes ou jornadas" value=""'))
    assert.ok(!tela.includes('up-jorn-busca-resultado'))
    assert.ok(tela.includes('aria-expanded="true"'))
    assert.ok(tela.indexOf('Sala de espera') >= 0 && tela.indexOf('Sala de espera') < tela.indexOf('Agenda'))
    assert.match(tela, /data-up-jorn-abrir-bloco="b2"[^>]*disabled/)
  }
  const abrirEVoltar = () => {
    const alvo = { disabled: false, getAttribute: (k: string) => (k === 'data-up-jorn-jornada' ? 'j1' : 'b1') }
    ;(painelEl().listeners.click as (e: unknown) => void)({ target: { closest: (s: string) => (s === '[data-up-jorn-abrir-bloco]' ? alvo : null) } })
    assert.ok(html().includes('data-up-jorn-voltar-pacotes'))
    clicar('data-up-jorn-voltar-pacotes')
  }

  buscarJornada('Sala de espera')
  assert.ok(html().includes('up-jorn-busca-resultado') && !html().includes('Agenda'))
  abrirEVoltar()
  conferirPasta()
  abrirEVoltar() // retorno normal, sem busca
  conferirPasta()
})

// Pastas de Documentações: categoria do catálogo inteiro; abrir filtra no servidor; voltar reaproveita a lista.
const porPasta = (url: string) => {
  if (parametro(url, 'busca')) return { itens: [item({ titulo: 'ACHOU-GLOBAL' })], proximo_cursor: null }
  if (parametro(url, 'pastas')) return { pastas: [{ categoria: '<b>Agenda' }, { categoria: null }], proximo_cursor: null }
  return { itens: [item({ titulo: 'DENTRO-DA-PASTA' })], proximo_cursor: null }
}

test('pastas: lista escapada, filtro de categoria exata, volta sem novo pedido e busca global', async () => {
  catalogoResp = porPasta
  await abrirDocs()
  assert.equal(parametro(catalogoPedidos()[0], 'pastas'), 'true')
  assert.ok(html().includes('&lt;b&gt;Agenda') && !html().includes('<b>') && html().includes('Sem categoria'))

  chamadas = []; clicar('data-up-central-pasta', '0'); await flush()
  assert.deepEqual(['categoria', 'pastas', 'cursor'].map((n) => parametro(chamadas[0], n)), ['<b>Agenda', null, null])
  assert.ok(html().includes('DENTRO-DA-PASTA') && html().includes('data-up-central-pasta-fechar'))

  digitar('guia'); await disparar()
  assert.deepEqual(['busca', 'categoria', 'pastas'].map((n) => parametro(chamadas.at(-1)!, n)), ['guia', null, null])
  assert.ok(html().includes('ACHOU-GLOBAL') && !html().includes('data-up-central-pasta'))
  limparBusca(); await flush()
  assert.deepEqual(['pastas', 'categoria', 'busca'].map((n) => parametro(chamadas.at(-1)!, n)), ['true', null, null], 'limpar volta às pastas')
  assert.ok(html().includes('data-up-central-pasta="0"') && !html().includes('data-up-central-pasta-fechar'))

  clicar('data-up-central-pasta', '0'); await flush()

  const antes = chamadas.length
  clicar('data-up-central-pasta-fechar'); await flush()
  assert.equal(chamadas.length, antes)
  assert.ok(html().includes('Sem categoria') && !html().includes('DENTRO-DA-PASTA'))

  clicar('data-up-central-pasta', '1'); await flush()
  assert.deepEqual(['sem_categoria', 'categoria'].map((n) => parametro(chamadas.at(-1)!, n)), ['true', null])
})

test('pastas: 50 por página mais o restante; categorias com nome de propriedade abrem normalmente', async () => {
  const nomes = ['constructor', '__proto__', ...Array.from({ length: 48 }, (_, i) => `P${i}`)]
  catalogoResp = (url: string) => {
    if (!parametro(url, 'pastas')) return { itens: [item()], proximo_cursor: null }
    if (parametro(url, 'cursor')) return { pastas: [{ categoria: null }], proximo_cursor: null }
    return { pastas: nomes.map((categoria) => ({ categoria })), proximo_cursor: 'P2' }
  }
  await abrirDocs()
  assert.equal(html().split('data-up-central-pasta="').length - 1, 50)
  for (const [i, nome] of ['constructor', '__proto__'].entries()) {
    clicar('data-up-central-pasta', String(i)); await flush()
    assert.equal(parametro(chamadas.at(-1)!, 'categoria'), nome)
    clicar('data-up-central-pasta-fechar'); await flush()
  }
  clicar('data-up-central-pag', 'prox'); await flush()
  assert.deepEqual(['pastas', 'cursor'].map((n) => parametro(chamadas.at(-1)!, n)), ['true', 'P2'])
  assert.ok(html().includes('Sem categoria'))
})

test('pastas: Novidades seguem em lista plana, sem pedir pastas', async () => {
  catalogoResp = porBusca
  await abrirPainel(); clicar('data-up-central-aba', 'NOVIDADE'); await flush()
  assert.equal(parametro(catalogoPedidos().at(-1)!, 'pastas'), null)
  assert.ok(html().includes('DA-LISTA') && !html().includes('data-up-central-pasta'))
})
