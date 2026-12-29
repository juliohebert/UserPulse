// MOTOR-01C1: prova de browser local da semântica/contexto do gravador. Host fictício, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/motor01c1-browser.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem Chrome).
// Sem dependências: servidor HTTP do Node em 127.0.0.1 + Chrome do sistema via CDP por pipe.
// Não lê .env, não usa banco nem backend; o DNS do Chrome bloqueia qualquer outra origem.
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

// Um controle por linha, para nada cobrir o alvo do clique.
const HOST = [
  '<button data-cy="btn-search"><svg width="24" height="24" aria-label="lupa"><circle cx="12" cy="12" r="10"/></svg></button>',
  '<input type="submit" data-cy="btn-salvar" value="Salvar ficha de Maria">',
  '<label><input type="checkbox" name="status"><span>Ativo</span></label>',
  '<details><summary>Mais opções</summary>Conteúdo</details>',
  '<button data-cy="btn-enviar-email">Enviar e-mail para maria@exemplo.test</button>',
  '<input type="email" name="email">',
  '<dialog open style="position:static;margin:0"><div><button>Confirmar</button></div></dialog>',
  '<div><button>Outro</button></div>',
  '<div role="listbox"><button role="option">Item um</button><button role="option">Item dois</button></div>',
].map(h => `<div style="margin:12px 0 0 500px">${h}</div>`).join('')

const pagina = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Host fictício</title></head>
<body style="min-height:900px"><div id="host">${HOST}</div><script src="/widget.js"></script>
<script>window.cliques = 0; document.getElementById('host').addEventListener('click', () => window.cliques++, true)</script>
<script>window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'erp', tela: 'home', usuario_id: 'u-ficticio' })</script></body></html>`

const futuro = () => new Date(Date.now() + 3_600_000).toISOString()
function respostaApi(url) {
  if (url.includes('/autorizacao/')) {
    return {
      modo: 'gravador', sistema: 'erp', expira_em: futuro(),
      rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos: [] },
      sessao: { token: 'sessao.ficticia', expira_em: futuro() },
    }
  }
  return url.includes('candidatas') || url.startsWith('/api/widget/jornadas') ? [] : {}
}

const servidor = createServer((req, res) => {
  if (req.url === '/widget.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(widgetJs) }
  if (req.url.startsWith('/api/')) {
    req.resume()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify(respostaApi(req.url)))
  }
  if (req.url === '/favicon.ico') { res.writeHead(204); return res.end() }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(pagina)
})
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok))
const origem = `http://127.0.0.1:${servidor.address().port}`

const chrome = spawn(chromeBin, [
  '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'motor01c1-'))}`,
  '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-gpu',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })

let proximoId = 0
let buffer = ''
const pendentes = new Map()
const problemas = []
chrome.stdio[4].setEncoding('utf8')
chrome.stdio[4].on('data', parte => {
  buffer += parte
  let fim
  while ((fim = buffer.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buffer.slice(0, fim))
    buffer = buffer.slice(fim + 1)
    if (msg.method === 'Runtime.exceptionThrown') problemas.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)
    const p = pendentes.get(msg.id)
    if (!p) continue
    pendentes.delete(msg.id)
    if (msg.error) p.reject(new Error(msg.error.message))
    else p.resolve(msg.result)
  }
})
const cdp = (method, params = {}, sessionId) => new Promise((ok, erro) => {
  const id = ++proximoId
  const limite = setTimeout(() => erro(new Error(`timeout CDP: ${method}`)), 20_000)
  pendentes.set(id, { resolve: v => { clearTimeout(limite); ok(v) }, reject: e => { clearTimeout(limite); erro(e) } })
  chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
})
chrome.on('error', () => {})
try { await cdp('Browser.getVersion') } catch (e) {
  chrome.kill(); servidor.close(); naoExecutado(`browser não iniciou: ${e.message}`)
}

const pausa = ms => new Promise(r => setTimeout(r, ms))
let sessionId
async function js(expressao) {
  const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true }, sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function esperar(expressao) {
  for (let i = 0; i < 200; i++) {
    if (await js(expressao).catch(() => false)) return
    await pausa(50)
  }
  throw new Error(`não apareceu: ${expressao}`)
}
// Clique de mouse de verdade (isTrusted), no centro do elemento.
async function clicar(seletor) {
  await esperar(`!!document.querySelector(${JSON.stringify(seletor)})`)
  const { x, y } = await js(`(() => {
    const el = document.querySelector(${JSON.stringify(seletor)})
    el.scrollIntoView({ block: 'center' })
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId)
  }
  await pausa(800)
}
const passos = () => js(`JSON.parse(sessionStorage.getItem('userpulse:recorder:v2')).dados.passos`)

let falhou = false
try {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  sessionId = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await cdp('Page.enable', {}, sessionId)
  await cdp('Runtime.enable', {}, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  await cdp('Page.navigate', { url: `${origem}/app#/x?userpulse_autorizacao_tour=tk.ficticio` }, sessionId)
  await esperar(`!!document.querySelector('[data-up-rec-finish]')`)

  await clicar('[data-cy="btn-search"] circle')
  await clicar('[data-cy="btn-salvar"]')
  await clicar('label span') // rótulo nativo: um passo só, o do controle
  await clicar('summary')
  await clicar('[data-cy="btn-enviar-email"]')
  await clicar('[name="email"]')
  await clicar('dialog button')

  const gravados = await passos()
  console.log(gravados.map(p => [p.seletor, p.modo_avanco_interacao]))
  assert.deepEqual(gravados.map(p => [p.titulo, p.modo_avanco_interacao]), [
    ['Clique no botão', 'ao_clicar'],
    ['Clique no botão', 'manual'],
    ['Marque ou desmarque a opção', 'ao_alterar_valor'],
    ['Clique no botão', 'ao_clicar'],
    ['Clique no botão', 'ao_clicar'],
    ['Clique no botão', 'ao_clicar'],
  ])
  assert.equal(gravados[0].seletor, 'btn-search')
  assert.equal(gravados[4].seletor, 'btn-enviar-email')
  assert.equal(gravados[5].seletor, 'dialog button')
  assert.equal(gravados[5].alvo_ambiguo, undefined)
  assert.doesNotMatch(JSON.stringify(gravados), /maria|@/i)

  // Revisão: o técnico nasce fechado; abrir, editar o modo de propósito, fechar e reabrir preserva o valor.
  const avancado = 'details.up-rec-revisao-config'
  const fechado = () => js(`[...document.querySelectorAll('${avancado}')].every(d => !d.open)
    && !document.querySelector('.up-rec-revisao-codigo').checkVisibility()
    && document.querySelector('[data-rev-trocar]').checkVisibility()
    && document.querySelector('[data-rev-localizar]').checkVisibility()`)
  await clicar('[data-up-rec-finish]')
  assert.equal(await fechado(), true)
  await clicar(`${avancado} summary`)
  const modo = '[data-rev-campo="modo_avanco_interacao"][data-rev-index="0"]'
  await clicar(`${modo} ~ [data-cs-trigger]`)
  await clicar(`${modo} ~ [data-cs-dropdown] [data-value="manual"]`)
  assert.equal((await passos())[0].modo_avanco_interacao, 'manual')
  await clicar('[data-rev-fechar]')
  await clicar('[data-up-rec-finish]')
  assert.equal(await fechado(), true)
  assert.equal(await js(`document.querySelector('${modo}').value`), 'manual')

  // Apontar novamente no desenho dentro do botão: aplica o botão, sem modal e sem clique chegar ao host.
  const semModal = () => js(`!document.querySelector('.up-rec-modal-escolha')`)
  const cliques = await js('window.cliques')
  await clicar('[data-rev-trocar][data-rev-index="1"]')
  await clicar('[data-cy="btn-search"] circle')
  assert.equal(await semModal(), true)
  assert.equal((await passos())[1].seletor, 'btn-search')

  // Lista: item ambíguo não é aplicado nem trocado pelo primeiro; um controle fixo resolve.
  const antes = (await passos())[1]
  await clicar('[data-rev-trocar][data-rev-index="1"]')
  await clicar('[role="option"] + [role="option"]')
  assert.equal(await semModal(), true)
  assert.deepEqual((await passos())[1], antes)
  assert.match(await js(`document.querySelector('[data-troca-aviso]').textContent`), /com segurança/)
  await clicar('[data-cy="btn-enviar-email"]')
  assert.equal(await semModal(), true)
  assert.equal((await passos())[1].seletor, 'btn-enviar-email')

  // Rótulo na recaptura: aponta o controle, sem marcar a caixa.
  const marcado = await js(`document.querySelector('[name="status"]').checked`)
  await clicar('[data-rev-trocar][data-rev-index="1"]')
  await clicar('label span')
  assert.equal((await passos())[1].seletor, 'input[name="status"]')
  assert.equal(await js(`document.querySelector('[name="status"]').checked`), marcado)
  assert.equal(await js('window.cliques'), cliques)
  console.log('OK semântica, contexto, recaptura automática e Avançado')
} catch (e) {
  falhou = true
  console.log(`FALHOU: ${e.message}`)
} finally {
  chrome.kill()
  servidor.close()
}
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhou || problemas.length ? 1 : 0)
