import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// REG-05b — regras reais do runtime da régua in-app no widget.js (VM, sem rede/DOM reais): gate pela resposta real de
// aparência, exclusões, intervalo, não sobrepor, contexto obsoleto, ack só após exibição e resposta uma vez.

class El {
  children: El[] = []; className = ''; style: Record<string, string> = {}; attrs: Record<string, string> = {}
  listeners: Record<string, (ev?: unknown) => void> = {}; textContent = ''; value = ''; disabled = false; removed = false
  constructor(public tag: string) {}
  appendChild(c: El) { this.children.push(c); return c }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: (ev?: unknown) => void) { this.listeners[t] = f }
  remove() { this.removed = true }
  focus() {}
  click() { this.listeners.click?.() }
}
const achar = (el: El, classe: string): El | null => {
  if (el.className === classe) return el
  for (const c of el.children) { const r = achar(c, classe); if (r) return r }
  return null
}

type Resposta = { status: number; corpo?: unknown } | 'rede'
let h: any
let agora: number
let chamadas: Array<{ caminho: string; corpo: any }>
let respostas: Record<string, Resposta[]>
let segurar: Record<string, Array<() => void>>
let bodyFilhos: El[]
let timers: Array<() => void>
let janela: any
let docFake: any

const CLAIM = { mensagem: '<img src=x onerror=alert(1)> conte mais', claim_token: 'tok-opaco', claim_expira_em: '2999-01-01T00:00:00Z' }
const aparencia = (regua: unknown = true) => ({ cor_principal: null, logo_url: null, regua_feedback: regua })
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)) }
const chamadasRegua = (caminho: string) => chamadas.filter((c) => c.caminho === caminho)
const modal = () => bodyFilhos.filter((e) => !e.removed).at(-1) ?? null

function configurar(extra: Record<string, unknown> = {}) {
  h.configSetTestState({ sistema: 'SIS', tela: 'home', usuario_id: 'u1', public_key: 'pk-1', ...extra })
  h.reguaAvaliacaoInicialIniciada() // coletas iniciais já disparadas pelo init()
}

beforeEach(() => {
  agora = Date.parse('2026-06-01T12:00:00Z')
  chamadas = []; respostas = {}; segurar = {}; bodyFilhos = []; timers = []
  class FakeDate extends Date { static now() { return agora } }
  const fakeFetch = (url: string, init: { body: string }) => {
    const caminho = url.split('/regua/')[1]
    chamadas.push({ caminho, corpo: JSON.parse(init.body) })
    const r = (respostas[caminho] ?? []).shift() ?? { status: 204 }
    const entregar = () => (r === 'rede' ? Promise.reject(new Error('rede')) : Promise.resolve({ status: r.status, json: async () => r.corpo }))
    if (segurar[caminho]) return new Promise((resolve) => segurar[caminho].push(() => resolve(entregar())))
    return entregar()
  }
  const fakeDocument = {
    hidden: false, currentScript: null, activeElement: null, documentElement: { clientWidth: 1024, style: { removeProperty() {}, setProperty() {} } },
    head: { appendChild() {} }, body: { appendChild: (e: El) => { bodyFilhos.push(e) }, style: {} },
    getElementById: () => null, createElement: (tag: string) => new El(tag),
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
  }
  const window: Record<string, unknown> = {
    location: { origin: 'https://app.test', href: 'https://app.test/inicio', pathname: '/inicio', search: '', hash: '' },
    navigator: { userAgent: 'test' }, innerWidth: 1024, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length }, clearTimeout() {}, UserPulse: {},
  }
  const context = vm.createContext({ window, document: fakeDocument, console, URL, URLSearchParams, Date: FakeDate, Math, JSON, Promise, fetch: fakeFetch })
  vm.runInContext(fs.readFileSync(path.resolve(process.cwd(), '../web/public/widget.js'), 'utf8'), context)
  janela = window; docFake = fakeDocument
  h = (window.UserPulse as { _internal: unknown })._internal
  h.presentationResetTestState()
})

test('gate: só regua_feedback === true da resposta real habilita; sem isso nenhuma chamada à régua', async () => {
  configurar()
  const semFlag = { cor_principal: null, logo_url: null } // propriedade realmente ausente
  for (const resp of [semFlag, aparencia(false), aparencia('true'), aparencia(1), aparencia(null)]) {
    h.reguaDefinirCapacidade(resp)
    h.reguaAoOciar()
  }
  h.reguaDefinirCapacidade(null)
  await flush()
  assert.equal(chamadas.length, 0)
  assert.equal(h.reguaGetTestSnapshot().capaz, false)
  h.reguaDefinirCapacidade(aparencia(true))
  await flush()
  assert.equal(chamadasRegua('proxima').length, 1)
})

test('fora do escopo: anônimo, sem chave, modo slug, superusuário e preview nunca consultam a régua', async () => {
  const casos: Array<[string, Record<string, unknown>]> = [
    ['anônimo', { usuario_id: '' }], ['sem public_key', { public_key: '' }], ['slug', { slug: 'campanha-x' }],
    ['superusuário', { contexto: { usuario_tipo: 'SUPER_USUARIO' } }],
  ]
  for (const [nome, extra] of casos) {
    h.presentationResetTestState(); configurar(extra)
    h.reguaDefinirCapacidade(aparencia(true)); await flush()
    assert.equal(chamadas.length, 0, nome)
  }
  h.presentationResetTestState(); configurar(); h.tourSetTestState({ preview: true })
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadas.length, 0, 'preview')
})

test('intervalo mínimo: no máximo 1 busca por janela, sem polling; nova busca só após 60s e quando ocioso', async () => {
  configurar(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 1)
  const timersAntes = timers.length
  for (let i = 0; i < 5; i++) { h.reguaAoOciar(); await flush() }
  assert.equal(chamadasRegua('proxima').length, 1, 'dentro da janela')
  assert.equal(timers.length, timersAntes, 'sem timer periódico')
  agora += 61_000; h.reguaAoOciar(); await flush()
  assert.equal(chamadasRegua('proxima').length, 2)
})

test('nunca sobrepõe: com foco ocupado ou coleta em andamento não busca; ocioso, busca', async () => {
  configurar(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  agora += 61_000
  h.presentationEnfileirar({ key: 'campanha:1', tipo: 'campanha', abrir() {} })
  h.reguaAoOciar(); await flush()
  assert.equal(chamadasRegua('proxima').length, 1, 'item ativo')
  const fim = h.presentationIniciarColeta()
  h.presentationLiberar(); h.reguaAoOciar(); await flush()
  assert.equal(chamadasRegua('proxima').length, 1, 'coleta pendente')
  fim(); await flush()
  assert.equal(chamadasRegua('proxima').length, 2, 'ocioso')
})

test('resposta atrasada é descartada após troca de contexto, de usuário ou reset', async () => {
  for (const trocar of [() => { janela.location.href = 'https://app.test/outra'; h.presentationNovoContexto() }, () => configurar({ usuario_id: 'u2' }), () => h.presentationResetTestState()]) {
    chamadas = []; agora += 61_000; janela.location.href = 'https://app.test/inicio'; h.presentationResetTestState(); configurar()
    respostas.proxima = [{ status: 200, corpo: CLAIM }]; segurar.proxima = []
    h.reguaDefinirCapacidade(aparencia(true)); await flush()
    trocar()
    segurar.proxima.forEach((liberar) => liberar()); await flush()
    assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
    assert.equal(chamadasRegua('exibida').length, 0)
  }
})

test('exibição: texto como textContent, ack só após inserir, envio bloqueado até o ack', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]
  segurar.exibida = []
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const raiz = modal()!; const corpo = achar(raiz, 'up-body')!
  assert.equal(corpo.children[0].textContent, CLAIM.mensagem)
  assert.equal(chamadasRegua('exibida').length, 1, 'ack após a inserção')
  assert.deepEqual(chamadasRegua('exibida')[0].corpo, { public_key: 'pk-1', sistema: 'SIS', usuario_id: 'u1', claim_token: 'tok-opaco' })
  const textarea = achar(raiz, 'up-textarea')!; const enviar = achar(raiz, 'up-submit')!
  textarea.value = 'minha resposta'; textarea.listeners.input?.()
  assert.equal(enviar.disabled, true); enviar.click(); await flush()
  assert.equal(chamadasRegua('resposta').length, 0, 'sem ack não envia')
  segurar.exibida.forEach((liberar) => liberar()); await flush()
  assert.equal(enviar.disabled, false)
})

test('resposta: uma única vez; erro preserva o texto e permite tentar de novo; sucesso encerra o envio', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const raiz = modal()!; const textarea = achar(raiz, 'up-textarea')!; const enviar = achar(raiz, 'up-submit')!
  textarea.value = '  detalhes  '; textarea.listeners.input?.()
  respostas.resposta = ['rede']
  enviar.click(); await flush()
  assert.equal(textarea.value, '  detalhes  '); assert.equal(enviar.disabled, false)
  assert.ok(achar(raiz, 'up-error')!.textContent)
  segurar.resposta = []
  enviar.click(); enviar.click(); await flush() // duplo clique com envio em voo
  assert.equal(chamadasRegua('resposta').length, 2, 'só 1 nova tentativa em voo')
  assert.equal(chamadasRegua('resposta')[1].corpo.resposta, 'detalhes')
  segurar.resposta.forEach((liberar) => liberar()); await flush()
  enviar.click(); await flush()
  assert.equal(chamadasRegua('resposta').length, 2, 'depois do sucesso não reenvia')
})

test('ack 404 fecha sem travar a fila; ação manual prioritária e reset removem o modal', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]; respostas.exibida = [{ status: 404 }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
  assert.equal(h.presentationGetTestSnapshot().ativo, null)

  agora += 61_000; respostas.proxima = [{ status: 200, corpo: CLAIM }]
  h.reguaAoOciar(); await flush()
  const aberto = modal()!
  assert.equal(h.presentationGetTestSnapshot().ativo, 'regua:feedback')
  h.presentationAssumirFoco({ key: 'tour:manual', tipo: 'tour', origem: 'usuario', prioridadeClasse: 1, abrir() {} })
  assert.equal(aberto.removed, true); assert.equal(h.presentationGetTestSnapshot().ativo, 'tour:manual')

  h.presentationResetTestState(); agora += 61_000; configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const outro = modal()!
  h.presentationResetTestState()
  assert.equal(outro.removed, true); assert.equal(h.reguaGetTestSnapshot().capaz, false)
})

test('Ajuda manual esconde a régua sem perder o texto nem repetir claim/ack; fechar devolve, contexto novo não', async () => {
  for (const mudou of [false, true]) {
    chamadas = []; bodyFilhos = []; h.presentationResetTestState(); configurar(); agora += 61_000
    respostas.proxima = [{ status: 200, corpo: CLAIM }]
    h.reguaDefinirCapacidade(aparencia(true)); await flush()
    const raiz = modal()!; const textarea = achar(raiz, 'up-textarea')!
    textarea.value = 'parcial'
    h.presentationAbrirManual({ key: 'jornada_panel:central', tipo: 'jornada_panel', origem: 'usuario', prioridadeClasse: 1, abrir() {} })
    assert.equal(h.presentationGetTestSnapshot().ativo, 'jornada_panel:central')
    assert.equal(raiz.style.display, 'none'); assert.equal(raiz.removed, false)
    if (mudou) janela.location.href = 'https://app.test/outra'
    h.presentationLiberar('jornada_panel:central'); await flush()
    assert.equal(raiz.removed, mudou)
    assert.equal(h.presentationGetTestSnapshot().ativo, mudou ? null : 'regua:feedback')
    assert.equal(textarea.value, 'parcial')
    assert.equal(chamadasRegua('proxima').length, 1); assert.equal(chamadasRegua('exibida').length, 1)
    janela.location.href = 'https://app.test/inicio'
  }
})

test('resposta pós-ack não depende do lease: enviar após 120s funciona; 404 mostra indisponível', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: { ...CLAIM, claim_expira_em: new Date(agora + 120_000).toISOString() } }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const raiz = modal()!; const textarea = achar(raiz, 'up-textarea')!; const enviar = achar(raiz, 'up-submit')!
  agora += 300_000
  textarea.value = 'tarde'; textarea.listeners.input?.(); respostas.resposta = [{ status: 404 }]
  enviar.click(); await flush()
  assert.equal(chamadasRegua('resposta').length, 1)
  assert.equal(achar(raiz, 'up-error')!.textContent, 'Esta mensagem não está mais disponível.')
  assert.equal(raiz.removed, false)
})

test('avaliação inicial: aparência resolvida antes das coletas iniciais não busca; libera só depois', async () => {
  h.presentationResetTestState()
  h.configSetTestState({ sistema: 'SIS', tela: 'home', usuario_id: 'u1', public_key: 'pk-1' })
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadas.length, 0)
  h.reguaAvaliacaoInicialIniciada(); await flush()
  assert.equal(chamadasRegua('proxima').length, 1)
})

test('throttle por identidade sobrevive a re-init; outra identidade não é limitada', async () => {
  configurar(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  h.presentationReiniciarRuntime(); h.reguaAvaliacaoInicialIniciada(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 1, 'mesma identidade dentro de 60s')
  h.presentationReiniciarRuntime(); configurar({ usuario_id: 'u2' }); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 2, 'outra identidade')
})

test('contexto redundante preserva a modal e o texto; mudança efetiva fecha sem drenar a fila', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const raiz = modal()!; const textarea = achar(raiz, 'up-textarea')!
  textarea.value = 'rascunho'
  h.presentationNovoContexto() // mesma URL/contexto (pushState de rotina, updateContext igual)
  assert.equal(raiz.removed, false); assert.equal(textarea.value, 'rascunho')
  assert.equal(h.presentationGetTestSnapshot().ativo, 'regua:feedback')
  h.presentationEnfileirar({ key: 'tour:u', tipo: 'tour', origem: 'usuario', prioridadeClasse: 1, abrir() {} })
  janela.location.href = 'https://app.test/outra'
  h.presentationNovoContexto()
  assert.equal(raiz.removed, true)
  assert.equal(h.presentationGetTestSnapshot().ativo, null, 'não drena antes das novas coletas')
  assert.deepEqual(Array.from(h.presentationGetTestSnapshot().aguardando), ['tour:u']) // array de outro realm (VM)
})

test('revalida elegibilidade: SUPER_USUARIO após a consulta descarta o claim', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]; segurar.proxima = []
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  configurar({ contexto: { usuario_tipo: 'SUPER_USUARIO' } })
  segurar.proxima.forEach((liberar) => liberar()); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
  assert.equal(chamadasRegua('exibida').length, 0)
})

test('timeout pontual: requisição pendurada libera a busca sem abrir modal, mesmo se responder depois', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]; segurar.proxima = []
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(h.reguaGetTestSnapshot().emVoo, true)
  timers.at(-1)!(); await flush()
  assert.equal(h.reguaGetTestSnapshot().emVoo, false)
  segurar.proxima.forEach((liberar) => liberar()); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
})

test('throttle A→B→A preserva a janela de A; mapa limitado', async () => {
  configurar(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  h.presentationReiniciarRuntime(); configurar({ usuario_id: 'u2' }); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 2)
  h.presentationReiniciarRuntime(); configurar({ usuario_id: 'u1' }); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 2, 'A de volta dentro de 60s')
  for (let i = 0; i < 40; i++) { h.presentationReiniciarRuntime(); configurar({ usuario_id: 'x' + i }); h.reguaDefinirCapacidade(aparencia(true)); await flush() }
  assert.equal(chamadasRegua('proxima').length, 42)
  h.presentationReiniciarRuntime(); configurar({ usuario_id: 'x39' }); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 42, 'recentes mantidos')
  h.presentationReiniciarRuntime(); configurar({ usuario_id: 'u1' }); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadasRegua('proxima').length, 43, 'antigas evictadas (memória limitada)')
})

test('aba oculta: não busca, não abre e não envia ack invisível', async () => {
  docFake.hidden = true
  configurar(); h.reguaDefinirCapacidade(aparencia(true)); await flush()
  assert.equal(chamadas.length, 0)
  docFake.hidden = false; respostas.proxima = [{ status: 200, corpo: CLAIM }]; segurar.proxima = []
  h.reguaAoOciar(); await flush()
  docFake.hidden = true
  segurar.proxima.forEach((liberar) => liberar()); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
  assert.equal(chamadasRegua('exibida').length, 0)
  assert.equal(h.presentationGetTestSnapshot().ativo, null)
})

test('sucesso da resposta: agradece e fecha por um único timer na mesma instância, liberando a fila', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  const raiz = modal()!; const textarea = achar(raiz, 'up-textarea')!
  textarea.value = 'ok'; textarea.listeners.input?.()
  const antes = timers.length
  achar(raiz, 'up-submit')!.click(); await flush()
  assert.equal(timers.length, antes + 2, 'timeout do POST + 1 timer de fecho') // POST (1) + fecho (1)
  timers.at(-1)!(); await flush()
  assert.equal(raiz.removed, true); assert.equal(h.presentationGetTestSnapshot().ativo, null)
  timers.at(-1)!(); // timer tardio sobre modal já fechada: no-op
  assert.equal(h.presentationGetTestSnapshot().ativo, null)
})

test('prioridade inferior: com outro item ativo quando o claim chega, só abre depois dele', async () => {
  configurar(); respostas.proxima = [{ status: 200, corpo: CLAIM }]; segurar.proxima = []
  h.reguaDefinirCapacidade(aparencia(true)); await flush()
  h.presentationEnfileirar({ key: 'campanha:1', tipo: 'campanha', abrir() {} })
  segurar.proxima.forEach((liberar) => liberar()); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, false)
  assert.equal(h.presentationGetTestSnapshot().ativo, 'campanha:1')
  h.presentationLiberar('campanha:1'); await flush()
  assert.equal(h.reguaGetTestSnapshot().modalAberto, true)
})
