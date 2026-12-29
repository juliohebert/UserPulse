// MOTOR-01D1: prova de browser local da navegação durante a gravação. Host, nomes e IDs fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/motor01d1-browser.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem Chrome).
// Mesmo arranjo do motor01-browser.mjs: HTTP do Node em 127.0.0.1 + Chrome do sistema via CDP por pipe, com porta e
// perfil próprios. Não lê .env, não usa banco nem backend; o DNS do Chrome bloqueia qualquer outra origem.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const naoExecutado = motivo => { console.error(`NÃO EXECUTADO: ${motivo}`); process.exit(2) }

const chromeBin = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find(p => p && existsSync(p))
if (!chromeBin) naoExecutado('Chrome/Chromium não encontrado (defina CHROME_BIN)')

const widgetJs = readFileSync(fileURLToPath(new URL('../public/widget.js', import.meta.url)))
const saida = mkdtempSync(join(tmpdir(), 'motor01d1-'))
const CHAVE = 'userpulse:recorder:v2'
const MSG = 'Você navegou: os próximos passos continuam nesta mesma gravação.'
const AMBIGUO = 'Alvo não identificado com segurança'
const trecho = n => `Trecho da navegação ${n}`

// ---------- Host fictício (SPA) + API simulada ----------
let cenario
const problemas = []

// Registro em window.name: sobrevive ao reload sem tocar na storage que o widget usa.
// Entra antes do widget para ver toda chamada de history e todo evento que chega ao host.
const ANTES = `
  window.registrar = item => { window.name = JSON.stringify([...JSON.parse(window.name || '[]'), item]) }
  for (const m of ['pushState', 'replaceState', 'back', 'forward', 'go']) {
    const original = history[m].bind(history)
    history[m] = (...a) => { registrar('history.' + m + (a[2] ? ':' + a[2] : '')); return original(...a) }
  }
`
const DEPOIS = `
  window.mutacoesHost = []
  const host = document.getElementById('host')
  for (const tipo of ['click', 'input', 'change']) host.addEventListener(tipo, e => {
    const alvo = e.target.dataset.cy || e.target.getAttribute('role') || e.target.tagName
    const item = tipo + ':' + alvo + (e.isTrusted ? '' : ':SINTETICO')
    if (tipo !== 'input' || !JSON.parse(window.name || '[]').includes(item)) registrar(item)
  }, true)
  new MutationObserver(l => { for (const m of l) mutacoesHost.push(m.type + ':' + (m.attributeName || '')) })
    .observe(host, { subtree: true, childList: true, attributes: true })
  host.addEventListener('click', e => {
    const el = e.target.closest('[data-ir]')
    if (!el) return
    e.preventDefault()
    if (el.dataset.ir === 'voltar') history.back()
    else history.pushState(null, '', el.dataset.ir)
  })
  window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'erp', tela: 'home', usuario_id: 'u-ficticio' })
`

const item = (topo, html) => `<div style="position:absolute;top:${topo}px;left:16px">${html}</div>`
const HTML = [
  item(16, '<button data-cy="btn-novo">Novo</button>'),
  item(56, '<a data-cy="menu-agenda" data-ir="/app/agenda" href="/app/agenda">Agenda</a>'),
  item(96, '<button data-cy="btn-editar">Editar ficha de Maria Souza</button>'),
  item(136, '<a data-cy="menu-ajuda" href="#/ajuda">Ajuda</a>'),
  item(176, '<input data-cy="campo-nome" placeholder="Maria Souza">'),
  item(216, '<button data-cy="btn-voltar" data-ir="voltar">Voltar</button>'),
  item(256, '<button data-cy="btn-salvar">Salvar Maria Souza</button>'),
  item(296, '<a data-cy="menu-clientes" data-ir="/app/clientes/48213" href="/app/clientes/48213">Maria Souza</a>'),
  item(336, '<div class="cdk-overlay-container"><div role="option">João Lima</div><div role="option" data-ir="/app/agenda">Maria Souza</div></div>'),
].join('')

const pagina = () => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Ficha de Maria Souza (fictícia)</title><script>${ANTES}</script></head>
<body style="margin:0;min-height:100vh"><div id="host">${HTML}</div><script src="/widget.js"></script><script>${DEPOIS}</script></body></html>`

const futuro = () => new Date(Date.now() + 3_600_000).toISOString()

function respostaApi(url) {
  if (url.includes('/autorizacao/')) {
    cenario.sessaoFim ??= futuro()
    if (url.endsWith('/retomar')) return { modo: 'gravador', sistema: 'erp', expira_em: cenario.sessaoFim }
    return {
      modo: 'gravador', sistema: 'erp', expira_em: futuro(),
      rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos: cenario.passos },
      sessao: { token: 'sessao.ficticia', expira_em: cenario.sessaoFim },
    }
  }
  if (url.startsWith('/api/widget/candidatas') || url.startsWith('/api/widget/tour/candidatas') || url.startsWith('/api/widget/jornadas')) return []
  return {}
}

const servidor = createServer((req, res) => {
  let corpo = ''
  req.on('data', parte => { corpo += parte })
  req.on('end', () => {
    if (req.url === '/widget.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(widgetJs) }
    if (req.url.startsWith('/api/')) {
      cenario.pedidos.push({ metodo: req.method, url: req.url, corpo })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(respostaApi(req.url)))
    }
    if (req.url === '/favicon.ico') { res.writeHead(204); return res.end() }
    cenario.documentos.push(req.url)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(pagina())
  })
})
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok))
const origem = `http://127.0.0.1:${servidor.address().port}`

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
  chrome.kill(); servidor.close(); naoExecutado(`browser não iniciou: ${e.message}`)
}

let aba
ouvintes.push(({ method, params, sessionId }) => {
  if (sessionId !== aba?.sessionId) return
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção na página: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
  if (method === 'Network.requestWillBeSent') cenario.rede.push(params.request.url)
})

const pausa = ms => new Promise(r => setTimeout(r, ms))
async function js(expressao) {
  const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true, awaitPromise: true }, aba.sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function esperar(expressao, rotulo, tentativas = 200) {
  for (let i = 0; i < tentativas; i++) {
    if (await js(expressao).catch(() => false)) return
    await pausa(50)
  }
  throw new Error(`não apareceu: ${rotulo}`)
}

// Clique de mouse de verdade (isTrusted), conferindo antes que nada cobre o alvo.
async function clicar(seletor) {
  const s = JSON.stringify(seletor)
  await esperar(`!!document.querySelector(${s})`, seletor)
  const ponto = await js(`(() => {
    const el = document.querySelector(${s})
    el.scrollIntoView({ block: 'nearest' })
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const topo = document.elementFromPoint(x, y)
    return { x, y, livre: !!topo && (topo === el || el.contains(topo)), coberto: topo && topo.outerHTML.slice(0, 80) }
  })()`)
  assert.ok(ponto.livre, `${seletor} coberto por ${ponto.coberto}`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x: ponto.x, y: ponto.y, button: 'left', clickCount: 1 }, aba.sessionId)
  }
  await pausa(150)
}
const digitar = texto => cdp('Input.insertText', { text: texto }, aba.sessionId)

// ---------- Apoio do gravador ----------
const cy = nome => `[data-cy="${nome}"]`
const OPCAO = '.cdk-overlay-container [role="option"]:nth-of-type(2)'
const aviso = () => js(`document.querySelector('[data-up-rec-aviso]')?.textContent ?? null`)
const avisoSumiu = () => esperar(`document.querySelector('[data-up-rec-aviso]')?.textContent === ''`, 'aviso sumir', 160)
const avisouNavegacao = () => esperar(`document.querySelector('[data-up-rec-aviso]')?.textContent.includes(${JSON.stringify(MSG)})`, 'aviso de navegação', 40)
const passos = () => js(`JSON.parse(sessionStorage.getItem('${CHAVE}')).dados.passos`)
const secoes = async () => (await passos()).map(p => p.secao)
const registro = () => js(`JSON.parse(window.name || '[]')`)
const pedidos = () => cenario.pedidos.filter(p => !p.url.includes('/autorizacao/')).length

async function abrir({ endereco = '/app/inicio', passosIniciais = [], largura = 1280, altura = 900, movel = false } = {}) {
  if (aba) await cdp('Target.closeTarget', { targetId: aba.targetId })
  cenario = { passos: passosIniciais, pedidos: [], documentos: [], rede: [] }
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  aba = { targetId, sessionId }
  for (const dominio of ['Page', 'Runtime', 'Network']) await cdp(`${dominio}.enable`, {}, sessionId)
  await cdp('Storage.clearDataForOrigin', { origin: origem, storageTypes: 'local_storage' }, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: movel }, sessionId)
  const url = new URL(origem + endereco)
  url.hash = url.hash ? `${url.hash}${url.hash.includes('?') ? '&' : '?'}userpulse_autorizacao_tour=tk.ficticio` : 'userpulse_autorizacao_tour=tk.ficticio'
  await cdp('Page.navigate', { url: url.href }, sessionId)
  await esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'barra do gravador')
  await pausa(800)
  await js(`(() => { window.name = '[]'; mutacoesHost.length = 0 })()`) // descarta a limpeza do token na abertura
}

async function recarregar() {
  await cdp('Page.reload', {}, aba.sessionId)
  await pausa(300)
  await esperar(`!!window.UserPulse?._internal && !!document.querySelector('[data-up-rec-finish]')`, 'barra após reload')
  await pausa(900) // dois ciclos do poll de endereço
}

async function exportar() {
  await clicar('[data-up-rec-finish]')
  await clicar('[data-rev-gerar]')
  await esperar(`!!document.querySelector('[data-up-rec-json]')`, 'JSON exportado')
  return js(`document.querySelector('[data-up-rec-json]').value`)
}

const soOrigemLocal = () => assert.deepEqual(cenario.rede.filter(u => !u.startsWith(origem) && !u.startsWith('data:')), [], 'rede fora da origem local')

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  console.log(...resultados.at(-1))
}

// ---------- Geometria do aviso ----------
const medir = () => js(`(() => {
  const caixa = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), d: Math.round(r.right), b: Math.round(r.bottom) } }
  const barra = document.getElementById('userpulse-recorder-bar')
  const av = barra.querySelector('[data-up-rec-aviso]')
  const r = av.getBoundingClientRect()
  const pontos = []
  for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) {
    const topo = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy)
    pontos.push(!!topo && barra.contains(topo))
  }
  const painel = document.querySelector('#userpulse-recorder-lateral, .up-rec-lateral')
  return {
    vw: document.documentElement.clientWidth, vh: window.innerHeight, rolagemX: document.documentElement.scrollWidth,
    barra: caixa(barra), aviso: caixa(av), visivel: getComputedStyle(av).display !== 'none',
    cortado: av.scrollHeight > av.clientHeight + 1 || av.scrollWidth > av.clientWidth + 1,
    coberto: pontos.filter(p => !p).length,
    irmaos: [...barra.querySelectorAll('button, label, .up-rec-toggle-hint, .up-rec-label, .up-rec-contador, .up-rec-ultimo')].map(caixa),
    painel: painel && painel.classList.contains('up-rec-lateral') ? caixa(painel) : null,
  }
})()`)
const intersecta = (a, c) => a.w > 0 && c.w > 0 && a.x < c.d && c.x < a.d && a.y < c.b && c.y < a.b

// Centro do controle dentro da tela e não coberto; `rolando` permite rolar o contêiner antes.
async function alcancavel(seletor, rolando) {
  assert.ok(await js(`(() => {
    const el = document.querySelector(${JSON.stringify(seletor)})
    if (${rolando}) el.scrollIntoView({ block: 'nearest' })
    const r = el.getBoundingClientRect()
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return r.height > 0 && !!topo && (topo === el || el.contains(topo))
  })()`), `${seletor} inalcançável`)
}

try {
  await caso('aviso de navegação soma ao de alvo ambíguo, sem cobrir nem apagar; JSON segue bloqueado', async () => {
    await abrir()
    await clicar(OPCAO) // alvo de lista que também navega (pushState)
    await avisouNavegacao()
    const texto = await aviso()
    assert.ok(texto.startsWith(AMBIGUO), `ambíguo primeiro: ${texto}`)
    assert.ok(texto.endsWith(MSG), 'navegação depois')
    assert.equal(texto.split(MSG).length, 2, 'uma única vez')
    await avisoSumiu()
    await clicar('[data-up-rec-finish]')
    await esperar(`!!document.querySelector('[data-rev-bloqueio]')`, 'bloqueio do alvo ambíguo')
    assert.equal(await js(`document.querySelector('[data-rev-gerar]').disabled`), true)
  })

  await caso('trechos: push, hash, voltar e reload; seção manual preservada; JSON sem dado real; sem request por passo', async () => {
    await abrir({ passosIniciais: [{ titulo: 'Entrar', seletor_tipo: 'data_cy', seletor: 'btn-entrar', secao: 'Login' }] })
    const inicio = pedidos()

    await clicar(cy('btn-novo'))
    assert.deepEqual(await secoes(), ['Login', ''], 'uma só tela não ganha seção')
    assert.equal(await aviso(), '', 'sem aviso sem navegação')

    await clicar(cy('menu-agenda')) // SPA push
    await avisouNavegacao()
    await clicar(cy('btn-editar'))
    assert.deepEqual(await secoes(), ['Login', trecho(1), trecho(1), trecho(2)])

    await avisoSumiu()
    await clicar(cy('menu-ajuda')) // link de hash
    await avisouNavegacao()
    await clicar(cy('campo-nome'))
    await digitar('Maria Souza 48213')
    await pausa(900)

    await avisoSumiu()
    await clicar(cy('btn-voltar')) // o host chama history.back()
    await esperar(`location.pathname === '/app/agenda' && location.hash === ''`, 'voltou')
    await avisouNavegacao()
    await clicar(cy('btn-salvar'))

    // Voltar do próprio navegador, sem nenhum clique na página.
    await avisoSumiu()
    const { currentIndex, entries } = await cdp('Page.getNavigationHistory', {}, aba.sessionId)
    await cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }, aba.sessionId)
    await esperar(`location.pathname === '/app/inicio'`, 'voltar do navegador')
    await avisouNavegacao()
    assert.equal((await passos()).length, 8, 'navegar não cria passo')
    await clicar(cy('btn-novo'))
    assert.deepEqual(await secoes(), ['Login', trecho(1), trecho(1), trecho(2), trecho(2), trecho(3), trecho(3), trecho(4), trecho(5)])
    assert.equal(pedidos(), inicio, 'request por passo ou navegação')

    // Seção escrita pelo admin, pelo painel lateral real. Rascunho com passos já abre o painel: clicar no
    // checkbox aqui o fecharia.
    assert.equal(await js(`document.querySelector('[data-up-rec-revisar-tempo-real]').checked`), true, 'revisão já ligada')
    await clicar('[data-lat-selecionar][data-lat-index="3"]')
    await clicar('[data-lat-campo="secao"]')
    await js(`document.querySelector('[data-lat-campo="secao"]').select()`)
    await digitar('Cadastro')
    await clicar('.up-rec-lateral-titulo') // tira o foco: dispara o change
    await clicar('[data-up-rec-revisar-tempo-real]')

    const antesDoReload = await secoes()
    assert.equal(antesDoReload[3], 'Cadastro')
    const documentos = cenario.documentos.length
    await recarregar()
    assert.equal(cenario.documentos.length, documentos + 1)
    assert.equal(await aviso(), '', 'reload do mesmo endereço não avisa')
    assert.deepEqual(await secoes(), antesDoReload, 'reload não muda nada')
    const aposReload = pedidos()
    await clicar(cy('btn-salvar'))
    assert.equal((await secoes()).at(-1), trecho(5), 'mesmo endereço, mesmo trecho')

    await clicar(cy('menu-clientes')) // push para endereço com ID
    await avisouNavegacao()
    await clicar(cy('btn-editar'))
    assert.equal((await secoes()).at(-1), trecho(6))
    await recarregar()
    await clicar(cy('btn-salvar'))
    assert.equal((await secoes()).at(-1), trecho(6), 'reload em rota com ID')

    // Nada foi feito no host além dos cliques reais e do que o próprio roteador dele fez.
    assert.deepEqual(await registro(), [
      'click:btn-novo',
      'click:menu-agenda', 'history.pushState:/app/agenda',
      'click:btn-editar',
      'click:menu-ajuda',
      'click:campo-nome', 'input:campo-nome',
      'change:campo-nome', 'click:btn-voltar', 'history.back',
      'click:btn-salvar',
      'click:btn-novo',
      'click:btn-salvar',
      'click:menu-clientes', 'history.pushState:/app/clientes/48213',
      'click:btn-editar',
      'click:btn-salvar',
    ])
    assert.deepEqual(await js('mutacoesHost'), [], 'mutações no host')

    const json = await exportar()
    const { tour } = JSON.parse(json)
    assert.deepEqual(tour.passos.map(p => p.secao), ['Login', trecho(1), trecho(1), 'Cadastro', trecho(2), trecho(3), trecho(3), trecho(4), trecho(5), trecho(5), trecho(5), trecho(6), trecho(6)])
    assert.equal(tour.url_contem, '/app/inicio')
    assert.doesNotMatch(json, /maria|souza|48213|127\.0\.0\.1|https?:|\/app\/(agenda|clientes)|#\/|"(?:pagina|trecho|trecho_sem_rotulo|alvo_ambiguo)"\s*:|tk\.ficticio|u-ficticio|pk-ficticia/i)
    // Depois dos reloads, só a revalidação/abertura do widget: nenhum pedido leva passo.
    assert.doesNotMatch(cenario.pedidos.map(p => p.url + p.corpo).join('\n'), /btn-|menu-|campo-|Trecho|Cadastro|48213|maria/i)
    console.log(`     requests após o 1º reload (só abertura do widget): ${pedidos() - aposReload}`)
    soOrigemLocal()
  })

  for (const [endereco, esperado] of [
    ['/app/inicio#/agenda', '/app/inicio#/agenda'],
    ['/app/inicio#/pacientes/123', ''],
    ['/app/inicio#/pacientes/maria-souza', ''],
    ['/app/inicio#/agenda?cliente=123', ''],
    ['/app/inicio#/', ''],
    ['/#/agenda', ''],
  ]) {
    await caso(`destino ${endereco} → ${esperado || '(vazio)'}`, async () => {
      await abrir({ endereco })
      await clicar(cy('btn-novo'))
      const json = await exportar()
      assert.equal(JSON.parse(json).tour.url_contem, esperado)
      assert.equal(await js(`!!document.querySelector('[data-up-rec-aviso-destino]')`), !esperado, 'alerta para revisar destino')
      assert.deepEqual(await registro(), ['click:btn-novo'], 'nenhum acesso ao destino')
      assert.equal(cenario.documentos.length, 1, 'só a abertura carregou documento')
      soOrigemLocal()
    })
  }

  for (const [largura, altura, movel] of [[1280, 900, false], [390, 844, true], [390, 667, true], [844, 390, true]]) {
    for (const painel of [false, true]) {
      await caso(`layout ${largura}x${altura}${painel ? ' com painel de revisão' : ''}: aviso combinado inteiro e descoberto`, async () => {
        // Com painel: rascunho longo (lista cheia), que já abre a revisão em tempo real.
        const passosIniciais = painel ? Array.from({ length: 12 }, (_, i) => ({ titulo: `Passo ${i}`, seletor_tipo: 'data_cy', seletor: `item-${i}` })) : []
        await abrir({ largura, altura, movel, passosIniciais })
        // Só o host fictício desta prova: a opção vai para um ponto fora da barra em todos os tamanhos.
        await js(`(() => { const s = document.querySelector('.cdk-overlay-container').parentElement.style; s.top = '70px'; s.left = '200px' })()`)
        // Com o painel aberto em tela estreita ele cobre o host: recolhe para clicar e reabre pelo pill.
        const cobre = painel && largura <= 600
        if (cobre) await clicar('[data-lat-recolher]')
        await clicar(OPCAO)
        await avisouNavegacao()
        if (cobre) await clicar('.up-rec-lateral-pill')
        const m = await medir()
        console.log(`     vp ${m.vw}x${m.vh} barra ${JSON.stringify(m.barra)} aviso ${JSON.stringify(m.aviso)}${m.painel ? ` painel ${JSON.stringify(m.painel)}` : ''}`)
        assert.ok((await aviso()).startsWith(AMBIGUO))
        assert.ok(m.visivel && m.aviso.h > 0, 'aviso visível')
        assert.ok(m.barra.x >= 0 && m.barra.y >= 0 && m.barra.d <= m.vw && m.barra.b <= m.vh, 'barra dentro da tela')
        assert.ok(m.aviso.x >= m.barra.x && m.aviso.d <= m.barra.d && m.aviso.y >= m.barra.y && m.aviso.b <= m.barra.b, 'aviso dentro da barra')
        assert.equal(m.cortado, false, 'texto cortado')
        assert.equal(m.coberto, 0, 'pontos do aviso cobertos')
        assert.equal(m.irmaos.filter(i => intersecta(m.aviso, i)).length, 0, 'aviso sobre controles da barra')
        assert.ok(m.rolagemX <= m.vw, 'rolagem horizontal')
        if (!painel) return
        assert.ok(m.painel, 'painel aberto')
        assert.equal(intersecta(m.barra, m.painel), false, 'barra e painel se sobrepõem')
        assert.ok(m.painel.x >= 0 && m.painel.y >= 0 && m.painel.d <= m.vw && m.painel.b <= m.vh, 'painel dentro da tela')
        // Ações fixas e da barra: alcançáveis sem rolar. Campos do detalhe: alcançáveis rolando o painel.
        for (const s of ['recolher', 'preview-final', 'preview', 'finalizar']) await alcancavel(`[data-lat-${s}]`, false)
        for (const s of ['pause', 'undo', 'cancel', 'finish']) await alcancavel(`[data-up-rec-${s}]`, false)
        for (const s of ['[data-lat-campo="titulo"]', '[data-lat-campo="secao"]', '[data-lat-remover]', '[data-lat-testar-passo]', '[data-lat-selecionar][data-lat-index="0"]']) await alcancavel(s, true)
        await clicar('[data-lat-recolher]')
        assert.equal(await js(`(() => {
          const a = document.querySelector('.up-rec-lateral-pill').getBoundingClientRect()
          const b = document.getElementById('userpulse-recorder-bar').getBoundingClientRect()
          return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        })()`), false, 'pill sobre a barra')
        await clicar('.up-rec-lateral-pill')
        await esperar(`!!document.querySelector('[data-lat-finalizar]')`, 'painel reaberto')
      })
    }
  }
} finally {
  chrome.removeAllListeners('exit')
  chrome.kill()
  servidor.close()
}

const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
