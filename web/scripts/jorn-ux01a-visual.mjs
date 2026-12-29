// JORN-UX-01A: prova de browser local do editor de Jornada. Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/jorn-ux01a-visual.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Sem dependências novas: Vite do próprio web/ + Chrome do sistema via CDP por pipe (base: uxr07a-visual.mjs).
// Não lê .env (envDir vazio), não usa o proxy do vite.config e bloqueia toda origem externa.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const naoExecutado = motivo => { console.error(`NÃO EXECUTADO: ${motivo}`); process.exit(2) }

const web = fileURLToPath(new URL('..', import.meta.url))
const viteJs = join(web, 'node_modules/vite/dist/node/index.js')
const reactJs = join(web, 'node_modules/@vitejs/plugin-react/dist/index.js')
if (!existsSync(viteJs) || !existsSync(reactJs)) naoExecutado(`dependências ausentes em ${web}`)
const chromeBin = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find(p => p && existsSync(p))
if (!chromeBin) naoExecutado('Chrome/Chromium não encontrado (defina CHROME_BIN)')

const saida = mkdtempSync(join(tmpdir(), 'jorn-ux01a-'))
process.chdir(web) // tailwind.config usa caminhos relativos
const { createServer } = await import(pathToFileURL(viteJs))
const react = (await import(pathToFileURL(reactJs))).default
const vite = await createServer({
  root: web, configFile: false, envDir: mkdtempSync(join(saida, 'env-')), cacheDir: join(saida, 'vite-cache'),
  plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 5201, hmr: false },
})
await vite.listen()
const origem = `http://127.0.0.1:${vite.httpServer.address().port}`

// ---------- Chrome / CDP ----------
const chrome = spawn(chromeBin, [
  '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${join(saida, 'perfil')}`,
  '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-gpu',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })

let proximoId = 0
let buffer = ''
const pendentes = new Map()
const ouvintes = []
chrome.stdio[4].setEncoding('utf8')
chrome.stdio[4].on('data', parte => {
  buffer += parte
  let fim
  while ((fim = buffer.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buffer.slice(0, fim))
    buffer = buffer.slice(fim + 1)
    if (msg.id) {
      const p = pendentes.get(msg.id)
      pendentes.delete(msg.id)
      if (msg.error) p?.reject(new Error(`${p.method}: ${msg.error.message}`))
      else p?.resolve(msg.result)
    } else ouvintes.forEach(f => f(msg))
  }
})
const cdp = (method, params = {}, sessionId) => new Promise((ok, erro) => {
  const id = ++proximoId
  const limite = setTimeout(() => erro(new Error(`timeout CDP: ${method}`)), 20_000)
  pendentes.set(id, { method, resolve: v => { clearTimeout(limite); ok(v) }, reject: e => { clearTimeout(limite); erro(e) } })
  chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
})
const falhouAoAbrir = new Promise((_, erro) => {
  chrome.once('error', erro)
  chrome.once('exit', codigo => erro(new Error(`Chrome encerrou (${codigo})`)))
})
falhouAoAbrir.catch(() => {})
try { await Promise.race([cdp('Browser.getVersion'), falhouAoAbrir]) } catch (e) {
  chrome.kill(); await vite.close(); naoExecutado(`browser não iniciou: ${e.message}`)
}

// ---------- Dados fictícios ----------
const AGORA = '2026-01-01T00:00:00.000Z'
const sistema = (k, nome) => ({
  id: `sis-${k}`, nome: `Sistema ${nome}`, slug: k, descricao: null, identificador: k, url_base: null,
  ativo: true, padrao: false, dominios: [], central_ajuda: false, criado_em: AGORA, atualizado_em: AGORA,
})
const SISTEMAS = [sistema('alfa', 'Alfa'), sistema('beta', 'Beta')]
const usuario = nivelJornadas => ({
  id: 'user-ficticio', nome: 'Pessoa Fictícia', email: 'pessoa@exemplo.invalid', role: 'ADMIN', ativo: true,
  senha_temporaria: false, precisa_trocar_senha: false, permissoes_personalizadas: true,
  permissoes_efetivas: { CAMPANHAS: 'GERENCIAR', TOURS: 'GERENCIAR', JORNADAS: nivelJornadas, CONFIGURACOES: 'NENHUM', REGUA_FEEDBACK: 'NENHUM' },
  criado_em: AGORA, atualizado_em: AGORA,
  tenant: {
    id: 'tenant-ficticio', codigo: 1, nome: 'Tenant Fictício', slug: 'ficticio', public_key: 'ficticia',
    status: 'ATIVO', trial_fim: null, licenca_fim: null, situacao_comercial: 'licenca_ativa',
    trial_dias_restantes: null, tolerancia_dias_restantes: null, plano: null,
  },
})
const tour = (id, titulo, passos, sistemaTour = 'alfa') => ({
  id, titulo, sistema: sistemaTour, permite_jornada: true, _count: { passos },
  passos: Array.from({ length: passos }, (_, i) => ({ id: `${id}-p${i}`, seletor: '#alvo' })),
})
const TOURS = [tour('tour-ok', 'Tour com passos', 1), tour('tour-vazio', 'Tour sem passos', 0), tour('tour-beta', 'Tour do Beta', 1, 'beta')]
const campanha = (id, extra) => ({
  id, nome_interno: id, titulo: `Campanha ${id}`, status: 'ATIVA', sistema: 'alfa', feedback_habilitado: false,
  exige_confirmacao_leitura: false, conteudos: [], url_botao: null, ...extra,
})
const CAMPANHAS = [
  campanha('camp-rascunho', { status: 'RASCUNHO', url_botao: 'https://exemplo.invalid/a' }),
  campanha('camp-sem-conclusao', {}), // sem `destaques`: a tela só pode pedir para conferir
]
const etapa = (n, tipo, extra = {}) => ({
  id: `etapa-${n}`, titulo: `Etapa ficticia ${n}`, descricao: null, tipo, tour_id: null, campanha_id: null,
  url: null, texto_cta: null, abrir_nova_aba: true, obrigatoria: true, ativo: true, ...extra,
})
const pacote = (n, titulo, etapas) => ({ id: `bloco-${n}`, titulo, descricao: null, obrigatorio: true, ativo: true, etapas })
const LINK_OK = () => etapa(1, 'link', { url: 'https://exemplo.invalid/guia' })
const BLOCOS_VALIDOS = () => [pacote(1, 'Pacote valido', [LINK_OK()])]
const BLOCOS_COM_PENDENCIAS = () => [
  pacote(1, 'Pacote um', [
    etapa(1, 'link', { url: 'exemplo.invalid/guia' }),
    etapa(2, 'tour', { tour_id: 'tour-vazio' }),
    etapa(3, 'campanha', { campanha_id: 'camp-rascunho' }),
    etapa(4, 'campanha', { campanha_id: 'camp-sem-conclusao' }),
  ]),
  pacote(2, '', []),
]
const jornada = ({ blocos = BLOCOS_VALIDOS(), ativo = false, vinculado = null }) => ({
  id: 'jornada-ficticia', titulo: 'Jornada ficticia', slug: 'jornada-ficticia', descricao: null, ativo,
  sistema_id: vinculado?.id ?? null, sistema: vinculado, atualizado_em: AGORA, criado_em: AGORA, blocos,
})

// ---------- Página ----------
let cenario
let pagina
const problemas = []
const externas = new Set()

const json = (sessionId, requestId, corpo, status = 200) => cdp('Fetch.fulfillRequest', {
  requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
  body: Buffer.from(JSON.stringify(corpo)).toString('base64'),
}, sessionId)

async function atender({ request, requestId }, sessionId) {
  const url = new URL(request.url)
  if (url.origin !== origem) {
    externas.add(url.origin)
    return cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId)
  }
  if (!url.pathname.startsWith('/api/')) return cdp('Fetch.continueRequest', { requestId }, sessionId)
  const rota = `${request.method} ${url.pathname.slice(4)}`
  cenario.chamadas.push(rota)
  const falha = () => json(sessionId, requestId, { erro: 'falha simulada' }, 500)
  if (rota === 'GET /auth/me') return json(sessionId, requestId, cenario.usuario)
  if (rota === 'GET /sistemas') return json(sessionId, requestId, SISTEMAS)
  if (rota === 'GET /jornadas') return json(sessionId, requestId, [])
  if (rota === 'GET /jornadas/jornada-ficticia') return json(sessionId, requestId, cenario.jornada)
  if (rota === 'GET /tours') return cenario.falhaCatalogos ? falha() : json(sessionId, requestId, TOURS)
  if (rota === 'GET /campanhas') return cenario.falhaCatalogos ? falha() : json(sessionId, requestId, CAMPANHAS)
  if (rota === 'GET /billing/planos-disponiveis') return json(sessionId, requestId, [])
  if (rota === 'GET /notificacoes/contagem') return json(sessionId, requestId, { nao_lidas: 0 })
  if (rota === 'POST /tours') {
    return json(sessionId, requestId, { ...JSON.parse(request.postData), id: 'tour-novo', _count: { passos: 0 } }, 201)
  }
  if (rota === 'POST /jornadas') {
    const corpo = JSON.parse(request.postData)
    cenario.posts.push(corpo)
    cenario.jornada = { ...jornada({}), ...corpo }
    return json(sessionId, requestId, cenario.jornada, 201)
  }
  if (rota === 'PUT /jornadas/jornada-ficticia') {
    const corpo = JSON.parse(request.postData)
    cenario.puts.push(corpo)
    if (cenario.recusaPut) return json(sessionId, requestId, { erro: cenario.recusaPut }, 400)
    cenario.jornada = { ...cenario.jornada, ...corpo, atualizado_em: AGORA }
    return json(sessionId, requestId, cenario.jornada)
  }
  // Fail closed: nada fora da lista passa, e a execução falha.
  problemas.push(`rota não simulada: ${rota}`)
  return json(sessionId, requestId, { erro: 'rota não simulada' }, 501)
}

ouvintes.push(({ method, params, sessionId }) => {
  if (sessionId !== pagina?.sessionId) return
  if (method === 'Fetch.requestPaused') atender(params, sessionId).catch(e => { if (!/Invalid InterceptionId/.test(e.message)) problemas.push(e.message) })
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção na página: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
  if (method === 'Page.javascriptDialogOpening') {
    cdp('Page.handleJavaScriptDialog', { accept: true, promptText: 'Tour ficticio novo' }, sessionId).catch(e => problemas.push(e.message))
  }
})

const pausa = ms => new Promise(r => setTimeout(r, ms))
async function js(expressao) {
  const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true, awaitPromise: true }, pagina.sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function esperar(expressao, rotulo) {
  for (let i = 0; i < 300; i++) {
    if (await js(expressao).catch(() => false)) return
    await pausa(50)
  }
  throw new Error(`não apareceu: ${rotulo}`)
}
// setTimeout: window.prompt bloqueia a avaliação se o clique for síncrono.
const clicar = async (expr, rotulo) => {
  await esperar(`!!(${expr}) && !(${expr}).disabled`, rotulo)
  await js(`(() => { const el = ${expr}; setTimeout(() => el.click(), 0) })()`)
  await pausa(200)
}
const digitar = (expr, valor) => js(`(() => { const el = ${expr}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(valor)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)

const q = seletor => `document.querySelector(${JSON.stringify(seletor)})`
const botao = texto => `[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(texto)}))`
const porRotulo = r => q(`button[aria-label="${r}"]`)
const SALVAR = q('button[form="jornada-form"]')
const TITULO_JORNADA = q('input[placeholder="Ex: Primeiros passos na agenda"]')
const URL_ETAPA = q('input[data-campo="etapa-ref"]')
const ITENS_PENDENTES = `[...document.querySelectorAll('button[aria-label^="Ir para o item:"]')]`
const texto = () => js('document.body.textContent')
const contem = async (trecho, esperado = true) => assert.equal((await texto()).includes(trecho), esperado, `${esperado ? 'faltou' : 'sobrou'} na tela: ${trecho}`)
const rotuloSalvar = async esperado => assert.equal(await js(`(${SALVAR}).textContent.trim()`), esperado)
const informacoes = () => clicar(botao('Título, sistema, regras e público'), 'informações da jornada')
const abrirEtapa = n => clicar(botao(`Etapa ficticia ${n}`), `etapa ${n}`)
const alternarAtiva = async () => {
  await informacoes()
  await clicar(`document.querySelector('button[role=switch][aria-label="Jornada ativa"],button[role=switch][aria-label="Jornada inativa"]')`, 'alternar status')
}
const salvar = () => clicar(SALVAR, 'salvar')

// Foco no campo esperado, visível e abaixo da Topbar e da barra do editor.
const BASE_BARRA = `document.querySelector('[data-barra-editor]').getBoundingClientRect().bottom`
async function conferirFoco(seletorAncestral) {
  const f = await js(`(() => { const a = document.activeElement; const r = a.getBoundingClientRect()
    return { ok: !!a.closest(${JSON.stringify(seletorAncestral)}), tag: a.tagName, rotulo: a.getAttribute('aria-label') ?? a.textContent.slice(0, 40), topo: r.top, base: r.bottom, alt: innerHeight, barra: ${BASE_BARRA} } })()`)
  assert.ok(f.ok, `foco fora de ${seletorAncestral}: ${f.tag} ${f.rotulo}`)
  assert.ok(f.topo >= f.barra - 1 && f.base <= f.alt, `campo focado fora da área visível: ${f.topo}..${f.base} (barra até ${f.barra}, altura ${f.alt})`)
}

// Controle visível na tela e não coberto por outro elemento.
const alcancavel = expr => js(`(() => { const el = ${expr}; const r = el.getBoundingClientRect()
  const alvo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && el.contains(alvo) })()`)
const visivel = expr => js(`(() => { const el = ${expr}; return !!el && el.getClientRects().length > 0 })()`)
const foto = async nome => {
  const f = await cdp('Page.captureScreenshot', { format: 'png' }, pagina.sessionId)
  writeFileSync(join(saida, `${nome}.png`), Buffer.from(f.data, 'base64'))
}
const tab = async voltar => {
  const tecla = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: voltar ? 8 : 0 }
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...tecla }, pagina.sessionId)
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...tecla }, pagina.sessionId)
  await pausa(30)
}

async function abrir({ nivel = 'GERENCIAR', largura = 1366, rota = '/jornadas/jornada-ficticia/editar', falhaCatalogos = false, ...dados } = {}) {
  if (pagina) await cdp('Target.closeTarget', { targetId: pagina.targetId })
  cenario = { usuario: usuario(nivel), jornada: jornada(dados), falhaCatalogos, recusaPut: null, puts: [], posts: [], chamadas: [] }
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  pagina = { targetId, sessionId }
  await cdp('Page.enable', {}, sessionId)
  await cdp('Runtime.enable', {}, sessionId)
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
  // Fontes externas bloqueadas: sem isto, o nome do ícone vira texto e distorce as larguras.
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.material-symbols-outlined{display:inline-block;width:1em;overflow:hidden;white-space:nowrap}'; document.head.append(s) })`,
  }, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 900, deviceScaleFactor: 1, mobile: largura < 700 }, sessionId)
  await cdp('Page.navigate', { url: `${origem}${rota}` }, sessionId)
  if (nivel === 'GERENCIAR' && /\/(editar|novo)$/.test(rota)) await esperar(`!!(${TITULO_JORNADA})`, 'editor da Jornada')
}

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  console.log(...resultados.at(-1))
}

try {
  await caso('status: rascunho → publicar → ativa → desativar, com o rótulo certo', async () => {
    await abrir()
    await rotuloSalvar('Salvar rascunho')
    await salvar()
    assert.equal(cenario.puts.at(-1).ativo, false)
    await alternarAtiva()
    await rotuloSalvar('Salvar e publicar')
    await salvar()
    assert.equal(cenario.puts.at(-1).ativo, true)
    await esperar(`(${SALVAR}).textContent.trim() === 'Salvar na jornada ativa'`, 'rótulo de jornada ativa')
    await alternarAtiva()
    await rotuloSalvar('Salvar e desativar')
    await salvar()
    assert.equal(cenario.puts.at(-1).ativo, false)
    await esperar(`(${SALVAR}).textContent.trim() === 'Salvar rascunho'`, 'volta a rascunho')
  })

  await caso('pendências: total, níveis, cada "Ir para o item" foca o campo', async () => {
    await abrir({ blocos: BLOCOS_COM_PENDENCIAS() })
    await contem('Antes de publicar: 5 pendências · 1 ponto para conferir')
    const alvos = ['[data-campo="etapa-ref"]', '[data-campo="etapa-ref"]', '[data-campo="etapa-ref"]', '[data-campo="etapa-ref"]', '[data-campo="bloco-titulo"]', '[data-foco="b1:add"]']
    assert.equal(await js(`${ITENS_PENDENTES}.length`), alvos.length)
    for (const [i, alvo] of alvos.entries()) {
      await clicar(`${ITENS_PENDENTES}[${i}]`, `pendência ${i + 1}`)
      await conferirFoco(alvo)
    }
    assert.equal(cenario.puts.length, 0)
  })

  await caso('tentar salvar: não envia, vai ao primeiro campo e preserva o rascunho', async () => {
    await abrir({ blocos: BLOCOS_COM_PENDENCIAS() })
    await digitar(TITULO_JORNADA, 'Rascunho local nao salvo')
    await salvar()
    await contem('Ainda não salvamos: faltam corrigir 3 itens.')
    await conferirFoco('[data-campo="etapa-ref"]')
    assert.equal(await js(`(${URL_ETAPA}).value`), 'exemplo.invalid/guia')
    assert.equal(cenario.puts.length, 0)
    await informacoes()
    assert.equal(await js(`(${TITULO_JORNADA}).value`), 'Rascunho local nao salvo')
    await digitar(TITULO_JORNADA, '')
    await salvar()
    await conferirFoco('[data-campo="titulo"]')
    assert.equal(cenario.puts.length, 0)
  })

  const INCONSISTENTES = () => [pacote(1, 'Pacote um', [
    etapa(1, 'tour', { tour_id: 'tour-vazio' }),
    etapa(2, 'campanha', { campanha_id: 'camp-rascunho' }),
  ])]
  await caso('tour sem passos e campanha não ativa: rascunho salva, publicação não', async () => {
    await abrir({ blocos: INCONSISTENTES() })
    await contem('o tour ainda não tem passos.')
    await contem('a campanha escolhida não está ativa.')
    await salvar()
    assert.equal(cenario.puts.length, 1)
    await alternarAtiva()
    await salvar()
    assert.equal(cenario.puts.length, 1, 'publicação deveria ser barrada na tela')
    await contem('faltam corrigir 2 itens')
  })

  await caso('jornada ativa já inconsistente: não salva e pode ser desativada', async () => {
    await abrir({ blocos: INCONSISTENTES(), ativo: true })
    await contem('Antes de salvar: 2 pendências')
    await salvar()
    assert.equal(cenario.puts.length, 0)
    await alternarAtiva()
    await salvar()
    assert.equal(cenario.puts.at(-1).ativo, false)
  })

  await caso('link inválido e tour de outro sistema impedem até o rascunho', async () => {
    await abrir({ vinculado: SISTEMAS[0], blocos: [pacote(1, 'Pacote um', [etapa(1, 'link', { url: 'http://exemplo.invalid' }), etapa(2, 'tour', { tour_id: 'tour-beta' })])] })
    await contem('o link precisa ser completo e começar com https://.')
    await contem('o tour é de outro sistema.')
    await salvar()
    assert.equal(cenario.puts.length, 0)
  })

  await caso('catálogos indisponíveis: nada é afirmado, salva; servidor é a autoridade', async () => {
    await abrir({ blocos: INCONSISTENTES(), ativo: true, falhaCatalogos: true })
    await contem('Nenhuma pendência encontrada aqui.')
    cenario.recusaPut = 'Pacote 1, etapa 2: a campanha precisa estar ativa.'
    await salvar()
    assert.equal(cenario.puts.length, 1)
    await contem(cenario.recusaPut)
    await clicar(`[...document.querySelectorAll('[role=alert] button')].find(b => b.textContent.trim() === 'Ir para o item')`, 'item recusado')
    await conferirFoco('[data-campo="etapa-ref"]')
  })

  await caso('catálogo de tours indisponível + tour exclusivo: outras etapas não são acusadas', async () => {
    await abrir({ vinculado: SISTEMAS[0], falhaCatalogos: true, blocos: [pacote(1, 'Pacote um', [etapa(1, 'tour', { tour_id: 'tour-ok' }), etapa(2, 'tour', { tour_id: 'tour-vazio' })])] })
    await abrirEtapa(1)
    await clicar(botao('+ Criar Tour exclusivo desta Jornada'), 'criar tour')
    await esperar(`!!(${botao('+ Criar Tour exclusivo desta Jornada')})`, 'tour criado')
    await contem('não está disponível para jornadas', false)
    await salvar()
    assert.equal(cenario.puts.length, 1)
    assert.equal(cenario.puts[0].blocos[0].etapas[0].tour_id, 'tour-novo')
  })

  await caso('excluir pacote com etapas: cancelar mantém; confirmar remove sem gravar', async () => {
    await abrir()
    await js(`(${porRotulo('Remover pacote 1')}).focus()`) // click() por script não foca; o retorno do foco parte daqui
    await clicar(porRotulo('Remover pacote 1'), 'lixeira')
    await contem('tem 1 etapa, que também será excluída.')
    await clicar(`[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent.trim() === 'Cancelar')`, 'cancelar exclusão')
    assert.equal(await js(`!!document.querySelector('[role=alertdialog]')`), false)
    assert.equal(await js(`document.activeElement.getAttribute('aria-label')`), 'Remover pacote 1')
    await contem('Etapa ficticia 1')
    await clicar(porRotulo('Remover pacote 1'), 'lixeira')
    await clicar(botao('Excluir pacote'), 'confirmar exclusão')
    await contem('Nenhum pacote ainda.')
    assert.equal(cenario.puts.length, 0)
  })

  for (const rota of ['/jornadas/jornada-ficticia/editar', '/jornadas/novo']) {
    await caso(`viewer: ${rota} sem editor`, async () => {
      await abrir({ nivel: 'VISUALIZAR', rota })
      await esperar(`document.body.textContent.includes('Acesso restrito')`, 'bloqueio RBAC')
      assert.equal(await js(`!!document.querySelector('#jornada-form')`), false)
      assert.ok(!cenario.chamadas.some(c => /^(POST|PUT|PATCH|DELETE) /.test(c) || c.includes('jornada-ficticia')))
    })
  }
  await caso('viewer: lista sem "Nova Jornada"', async () => {
    await abrir({ nivel: 'VISUALIZAR', rota: '/jornadas' })
    await esperar(`!!document.querySelector('h1, h2') && !document.querySelector('.animate-spin')`, 'lista')
    await pausa(500)
    await contem('Nova Jornada', false)
  })

  for (const largura of [390, 768, 1366, 1680]) {
    await caso(`responsivo ${largura}px: sem rolagem lateral, corte ou sobreposição`, async () => {
      await abrir({ largura, blocos: BLOCOS_COM_PENDENCIAS() })
      await salvar() // estado mais cheio: aviso de topo, erros do item e lista
      const m = await js(`(() => {
        const caixa = e => { const r = e.getBoundingClientRect(); return { e: r.left, d: r.right, t: r.top, b: r.bottom } }
        const colunas = [...document.querySelectorAll('#jornada-form > fieldset > div')]
        const acoes = [...document.querySelector('button[form="jornada-form"]').parentElement.querySelectorAll('button')]
        const fora = [...document.querySelectorAll('#jornada-form button, #jornada-form input, #jornada-form textarea')]
          .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth) })
          .map(el => el.getAttribute('aria-label') ?? el.textContent.slice(0, 30))
        return { janela: innerWidth, doc: document.documentElement.scrollWidth, colunas: colunas.map(caixa), acoes: acoes.map(caixa), fora }
      })()`)
      assert.equal(m.janela, largura)
      assert.ok(m.doc <= largura, `rolagem horizontal: ${m.doc} > ${largura}`)
      assert.equal(m.colunas.length, 3)
      assert.deepEqual(m.fora, [], 'controles cortados')
      for (const grupo of [m.colunas, m.acoes]) {
        grupo.forEach((a, i) => grupo.slice(i + 1).forEach(b => {
          assert.ok(a.d <= b.e + 1 || b.d <= a.e + 1 || a.b <= b.t + 1 || b.b <= a.t + 1, `sobreposição: ${JSON.stringify([a, b])}`)
        }))
      }
      const { contentSize } = await cdp('Page.getLayoutMetrics', {}, pagina.sessionId)
      const foto = await cdp('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: largura, height: contentSize.height, scale: 1 },
      }, pagina.sessionId)
      writeFileSync(join(saida, `jornada-${largura}.png`), Buffer.from(foto.data, 'base64'))
    })
  }

  // ---------- JORN-UX-01C: barra do editor, navegação entre áreas e rolagem longa ----------
  const CINCO_ETAPAS = () => [
    pacote(1, 'Pacote com cinco etapas', [1, 2, 3, 4, 5].map(n => etapa(n, 'link', { url: `https://exemplo.invalid/${n}` }))),
    pacote(2, 'Segundo pacote', [etapa(6, 'link', { url: 'https://exemplo.invalid/6' })]),
  ]
  for (const largura of [390, 768, 1024, 1280, 1366, 1680]) {
    await caso(`01C ${largura}px: navegação, foco, barra fixa e teclado sem salvar`, async () => {
      await abrir({ largura, blocos: CINCO_ETAPAS() })
      await abrirEtapa(5)
      await conferirFoco('h3')
      assert.equal(await visivel(botao('Estrutura')), largura < 1280, 'atalho Estrutura')
      assert.equal(await visivel(botao('Ver prévia')), largura < 1680, 'atalho Ver prévia')

      if (largura < 1680) {
        await clicar(botao('Ver prévia'), 'ver prévia')
        await conferirFoco('h3')
        assert.equal(await js('document.activeElement.textContent'), 'Prévia ilustrativa')
        await foto(`01c-${largura}-previa`)
        await clicar(botao('Voltar à edição'), 'voltar à edição')
        await conferirFoco('h3')
        assert.equal(await js('document.activeElement.textContent'), 'Etapa ficticia 5')
      }
      if (largura < 1280) {
        await clicar(botao('Estrutura'), 'estrutura')
        await conferirFoco('h3')
        assert.equal(await js('document.activeElement.textContent'), 'Estrutura da jornada')
      }

      await js('scrollTo(0, document.documentElement.scrollHeight)')
      await pausa(200)
      assert.ok(await alcancavel(SALVAR), 'Salvar fora da tela ou coberto no fim da página')
      assert.ok(await alcancavel(botao('Pendências (')), 'Pendências fora da tela ou coberto')
      await foto(`01c-${largura}-fim`)
      await clicar(botao('Pendências ('), 'pendências')
      assert.ok(await js(`document.activeElement.textContent.includes('Antes de publicar') && document.activeElement.getBoundingClientRect().top >= ${BASE_BARRA} - 1`), 'pendências sem foco ou sob a barra')

      // Focar um botão da barra com a página rolada não pode mover a rolagem.
      await js('scrollTo(0, 500)')
      const antes = await js('scrollY')
      await js(`(${SALVAR}).focus()`)
      assert.equal(await js('scrollY'), antes, 'foco na barra moveu a página')

      // Ida e volta por teclado: nada dentro do formulário fica focado sob a barra.
      await js(`scrollTo(0, 0); (${botao('Título, sistema, regras e público')}).focus()`)
      for (const voltar of [false, true]) {
        for (let i = 0; i < 70; i++) {
          await tab(voltar)
          const coberto = await js(`(() => { const a = document.activeElement
            if (!a.closest('#jornada-form')) return null
            const r = a.getBoundingClientRect()
            return r.top < ${BASE_BARRA} - 1 || r.top >= innerHeight ? (a.getAttribute('aria-label') ?? a.textContent.slice(0, 30)) : null })()`)
          assert.equal(coberto, null, `foco coberto ou fora da tela: ${coberto}`)
        }
      }
      assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth`), 'rolagem horizontal')
      assert.equal(cenario.puts.length, 0)
    })
  }

  await caso('01C 390px: recusa e sucesso do salvamento aparecem na barra, longe do topo', async () => {
    await abrir({ largura: 390, blocos: CINCO_ETAPAS() })
    await js('scrollTo(0, document.documentElement.scrollHeight)')
    cenario.recusaPut = 'Recusa ficticia do servidor.'
    await salvar()
    await clicar(botao('Ver erro'), 'ver erro')
    assert.ok(await js(`document.activeElement.textContent.includes('Recusa ficticia') && document.activeElement.getBoundingClientRect().top >= ${BASE_BARRA} - 1`), 'erro sem foco ou sob a barra')
    cenario.recusaPut = null
    await salvar()
    await esperar(`document.querySelector('[data-barra-editor] [role=status]').textContent === 'Salvo'`, 'estado Salvo')
    await informacoes()
    await digitar(TITULO_JORNADA, 'Outro titulo')
    await esperar(`document.querySelector('[data-barra-editor] [role=status]').textContent === ''`, 'Salvo some ao editar')
  })

  // ---------- JORN01D: pacote novo vazio, com escolha explícita do tipo ----------
  const novaJornada = async (largura = 1366) => {
    await abrir({ largura, rota: '/jornadas/novo' })
    await digitar(TITULO_JORNADA, 'Jornada nova ficticia')
  }
  const escolha = tipo => q(`button[data-escolha="${tipo}"]`)
  const TITULO_PACOTE = q('input[data-campo="bloco-titulo"]')
  const TITULO_ETAPA = q('input[data-campo="etapa-titulo"]')
  const novoPacote = async titulo => {
    await clicar(q('button[data-foco="add-pacote"]'), 'adicionar pacote')
    await esperar(`!!(${escolha('tour')})`, 'escolha do tipo')
    await digitar(TITULO_PACOTE, titulo)
  }
  const escolher = async (tipo, titulo) => {
    await clicar(escolha(tipo), `escolher ${tipo}`)
    await digitar(TITULO_ETAPA, titulo)
  }
  const selecionarNaLista = async (rotuloSelect, opcao) => {
    await clicar(porRotulo(rotuloSelect), rotuloSelect)
    await clicar(`[...document.querySelectorAll('div.fixed button')].find(b => b.textContent.includes(${JSON.stringify(opcao)}))`, opcao)
  }
  const preencher = {
    tour: () => selecionarNaLista('Tour guiado', 'Tour com passos'),
    campanha: () => selecionarNaLista('Campanha', 'camp-rascunho'),
    link: () => digitar(URL_ETAPA, 'https://exemplo.invalid/guia'),
  }
  const criar = async () => {
    await salvar()
    await esperar(`location.pathname === '/jornadas/jornada-ficticia/editar'`, 'jornada criada')
    assert.equal(cenario.posts.length, 1)
    return cenario.posts[0]
  }

  for (const [tipo, ref] of [['tour', 'tour_id'], ['link', 'url'], ['campanha', 'campanha_id']]) {
    await caso(`JORN01D: primeira jornada só com ${tipo}`, async () => {
      await novaJornada()
      await novoPacote('Primeiro pacote')
      await contem('Nenhuma etapa neste pacote.')
      await escolher(tipo, 'Primeira etapa')
      await preencher[tipo]()
      const corpo = await criar()
      assert.equal(corpo.ativo, false)
      assert.deepEqual(corpo.blocos.map(b => b.etapas.map(e => e.tipo)), [[tipo]])
      assert.ok(corpo.blocos[0].etapas[0][ref])
    })
  }

  await caso('JORN01D: pacote sem etapa não é enviado e mantém o rascunho', async () => {
    await novaJornada()
    await novoPacote('Pacote sem etapa')
    await salvar()
    await contem('adicione pelo menos uma etapa.')
    assert.equal(await js(`(${TITULO_PACOTE}).value`), 'Pacote sem etapa')
    assert.equal(cenario.posts.length, 0)
  })

  await caso('JORN01D: vários pacotes, reordenar e excluir sem perder rascunhos', async () => {
    await novaJornada()
    for (const [titulo, tipo] of [['Pacote A', 'tour'], ['Pacote B', 'link'], ['Pacote C', 'campanha']]) {
      await novoPacote(titulo)
      await escolher(tipo, `Etapa de ${titulo}`)
      await preencher[tipo]()
    }
    await clicar(porRotulo('Mover pacote 3 para cima'), 'subir pacote C')
    await clicar(porRotulo('Remover pacote 1'), 'excluir pacote A')
    await clicar(botao('Excluir pacote'), 'confirmar exclusão')
    await novoPacote('Pacote D')
    await clicar(porRotulo('Remover pacote 3'), 'excluir pacote vazio sem confirmação')
    assert.equal(await js(`!!document.querySelector('[role=alertdialog]')`), false)
    const corpo = await criar()
    assert.deepEqual(corpo.blocos.map(b => [b.titulo, b.etapas[0].titulo, b.etapas[0].tipo]), [
      ['Pacote C', 'Etapa de Pacote C', 'campanha'], ['Pacote B', 'Etapa de Pacote B', 'link'],
    ])
    assert.equal(corpo.blocos[0].etapas[0].campanha_id, 'camp-rascunho')
    assert.equal(corpo.blocos[1].etapas[0].url, 'https://exemplo.invalid/guia')
  })

  await caso('JORN01D: adicionar pacote na edição preserva os existentes e seus ids', async () => {
    await abrir()
    await novoPacote('Pacote novo')
    await escolher('link', 'Etapa nova')
    await preencher.link()
    await salvar()
    const blocos = cenario.puts.at(-1).blocos
    assert.deepEqual(blocos.map(b => [b.id, b.etapas.map(e => e.id)]), [['bloco-1', ['etapa-1']], [undefined, [undefined]]])
  })

  for (const largura of [390, 768, 1366, 1680]) {
    await caso(`JORN01D ${largura}px: escolha do tipo visível, sem rolagem lateral`, async () => {
      await novaJornada(largura)
      await clicar(q('button[data-foco="add-pacote"]'), 'adicionar pacote')
      for (const tipo of ['tour', 'campanha', 'link']) {
        await js(`(${escolha(tipo)}).scrollIntoView({ block: 'center' })`)
        assert.ok(await alcancavel(escolha(tipo)), `escolha ${tipo} coberta ou cortada`)
      }
      assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth`), 'rolagem horizontal')
      await foto(`01d-${largura}-escolha`)
    })
  }
} finally {
  chrome.removeAllListeners('exit')
  chrome.kill()
  await vite.close()
}

const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK`)
console.log(`Origens externas bloqueadas: ${[...externas].join(', ') || 'nenhuma'}`)
console.log(`Capturas: ${saida}`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
