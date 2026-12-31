// MOTOR-ACEITE-01: apoio da prova ponta a ponta. Chrome por CDP, host fictício (SPA) e dados fictícios.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

export const naoExecutado = motivo => { console.error(`NÃO EXECUTADO: ${motivo}`); process.exit(2) }
export const pausa = ms => new Promise(r => setTimeout(r, ms))

// ---------- Host fictício ----------
// Duas telas de verdade (o conteúdo da outra tela sai do DOM). Cada controle tem data-cy, como um host integrado.
const HOST_SCRIPT = `
  const registrar = item => { window.name = JSON.stringify([...JSON.parse(window.name || '[]'), item]) }
  const telas = {
    '/app/inicio': '<h1>Início</h1>'
      + '<p><button data-cy="btn-novo">Novo cadastro</button></p>'
      + '<p data-ficha hidden><label>Nome do cliente <input data-cy="campo-nome" name="nome" autocomplete="off"></label></p>'
      + '<p><a data-cy="menu-agenda" data-ir="/app/agenda" href="/app/agenda">Agenda</a></p>'
      + '<p><button data-cy="btn-salvar">Salvar ficha de Maria Souza</button></p>',
    '/app/agenda': '<h1>Agenda</h1>'
      + '<p><button data-cy="btn-filtros">Abrir filtros</button></p>'
      + '<p><button data-cy="btn-voltar" data-voltar>Voltar ao início</button></p>',
  }
  const raiz = document.getElementById('host')
  const desenhar = () => { raiz.innerHTML = telas[location.pathname] || telas['/app/inicio'] }
  desenhar()
  addEventListener('popstate', desenhar)
  raiz.addEventListener('click', e => {
    registrar((e.isTrusted ? '' : 'SINTETICO:') + (e.target.closest('[data-cy]')?.dataset.cy ?? e.target.tagName))
    if (e.target.closest('[data-cy="btn-novo"]')) raiz.querySelector('[data-ficha]').hidden = false
    const ir = e.target.closest('[data-ir]')
    if (ir) { e.preventDefault(); history.pushState(null, '', ir.dataset.ir); desenhar() }
    if (e.target.closest('[data-voltar]')) history.back()
  }, true)
`
const INIT = `window.UserPulse.init({ public_key: 'ficticia-a', sistema: 'a-app', tela: 'home', usuario_id: 'u-ficticio' })`
const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sistema fictício</title></head>
<body style="margin:0;padding:24px;min-height:100vh;font-family:sans-serif"><div id="host"></div>
<script>${HOST_SCRIPT}</script><script src="/widget.js"></script><script>${INIT}</script></body></html>`

export async function subirHost(api, pagina = PAGINA) {
  const widgetJs = readFileSync(fileURLToPath(new URL('../../public/widget.js', import.meta.url)))
  const pedidos = []
  const problemas = []
  const servidor = createServer((req, res) => {
    let corpo = ''
    req.on('data', parte => { corpo += parte })
    req.on('end', () => {
      if (req.url === '/widget.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(widgetJs) }
      if (req.url === '/favicon.ico') { res.writeHead(204); return res.end() }
      pedidos.push({ metodo: req.method, url: req.url, corpo, cabecalhos: JSON.stringify(req.headers) })
      if (!req.url.startsWith('/api/')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(pagina) }
      let resposta
      try { resposta = api(req.method, new URL(req.url, 'http://x').pathname, corpo ? JSON.parse(corpo) : null) } catch (e) { problemas.push(e.message) }
      if (resposta === undefined) { problemas.push(`widget: rota não simulada ${req.method} ${req.url}`); res.writeHead(501); return res.end() }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(resposta))
    })
  })
  await new Promise(ok => servidor.listen(0, '127.0.0.1', ok))
  return { origem: `http://127.0.0.1:${servidor.address().port}`, pedidos, problemas, fechar: () => servidor.close() }
}

// ---------- Chrome / CDP ----------
export async function abrirChrome(saida) {
  const chromeBin = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
    .find(p => p && existsSync(p))
  if (!chromeBin) naoExecutado('Chrome/Chromium não encontrado (defina CHROME_BIN)')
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
      if (!msg.id) { ouvintes.forEach(f => f(msg)); continue }
      const p = pendentes.get(msg.id)
      pendentes.delete(msg.id)
      if (msg.error) p?.reject(new Error(`${p.method}: ${msg.error.message}`))
      else p?.resolve(msg.result)
    }
  })
  const cdp = (method, params = {}, sessionId) => new Promise((ok, erro) => {
    const id = ++proximoId
    const limite = setTimeout(() => erro(new Error(`timeout CDP: ${method}`)), 30_000)
    pendentes.set(id, { method, resolve: v => { clearTimeout(limite); ok(v) }, reject: e => { clearTimeout(limite); erro(e) } })
    chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
  })
  const falhou = new Promise((_, erro) => { chrome.once('error', erro); chrome.once('exit', c => erro(new Error(`Chrome encerrou (${c})`))) })
  falhou.catch(() => {})
  try { await Promise.race([cdp('Browser.getVersion'), falhou]) } catch (e) { chrome.kill(); naoExecutado(`browser não iniciou: ${e.message}`) }
  return { cdp, ouvintes, fechar: () => { chrome.removeAllListeners('exit'); chrome.kill() } }
}

// Uma aba controlada. Todo clique é de mouse (isTrusted), no alvo escolhido pelo TEXTO que a pessoa lê.
export function criarAba({ cdp }, targetId, sessionId) {
  const js = async (expressao) => {
    const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const esperar = async (expressao, rotulo, tentativas = 200) => {
    for (let i = 0; i < tentativas; i++) {
      if (await js(expressao).catch(() => false)) return
      await pausa(50)
    }
    throw new Error(`não apareceu: ${rotulo}`)
  }
  const visivel = `el => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0`
  const porTexto = (texto, { seletor = 'button, a, summary, [role=button], [role=option]', exato = false } = {}) => `(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim()
    const t = ${JSON.stringify(texto)}
    const nomeVisivel = el => { const c = el.cloneNode(true); c.querySelectorAll('.material-symbols-outlined, svg, [aria-hidden=\"true\"]').forEach(n => n.remove()); return norm(c.textContent) }
    const lista = [...document.querySelectorAll(${JSON.stringify(seletor)})].filter(${visivel})
    return lista.find(el => norm(el.getAttribute('aria-label')) === t || nomeVisivel(el) === t)
      ?? (${exato} ? undefined : lista.find(el => nomeVisivel(el).includes(t) || norm(el.getAttribute('aria-label')).includes(t)))
  })()`
  // Rola até o alvo e espera (até 2s) o hit-test real: o balão só se reposiciona no frame seguinte à rolagem.
  const pontoLivre = async (expr, rotulo) => {
    const ponto = await js(`(async () => {
      const el = ${expr}
      el.scrollIntoView({ block: 'center' })
      const limite = Date.now() + 2000
      for (;;) {
        await new Promise(ok => setTimeout(ok, 50))
        const r = el.getBoundingClientRect()
        const x = r.left + r.width / 2, y = r.top + r.height / 2
        const topo = document.elementFromPoint(x, y)
        const livre = !!topo && el.contains(topo)
        if (livre || Date.now() >= limite) return { x, y, livre, coberto: topo && topo.outerHTML.slice(0, 120) }
      }
    })()`)
    assert.ok(ponto.livre, `${rotulo} coberto por ${ponto.coberto}`)
    return ponto
  }
  const clicarExpr = async (expr, rotulo) => {
    await esperar(`!!(${expr}) && !(${expr}).disabled`, rotulo)
    const ponto = await pontoLivre(expr, rotulo)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp('Input.dispatchMouseEvent', { type, x: ponto.x, y: ponto.y, button: 'left', clickCount: 1 }, sessionId)
    }
    await pausa(250)
  }
  return {
    targetId, sessionId, js, esperar, porTexto, pontoLivre, clicarExpr,
    clicar: (texto, opcoes) => clicarExpr(porTexto(texto, opcoes), `"${texto}"`),
    // Digitação em campo identificado pelo que a pessoa vê (placeholder ou rótulo).
    digitar: async (expr, rotulo, texto) => {
      await clicarExpr(expr, rotulo)
      await js(`(${expr}).select?.()`)
      await cdp('Input.insertText', { text: texto }, sessionId)
      await pausa(150)
    },
    texto: () => js('document.body.innerText'),
    frente: () => cdp('Page.bringToFront', {}, sessionId),
    foto: async () => Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, sessionId)).data, 'base64'),
  }
}

// ---------- Dados fictícios do painel ----------
const AGORA = '2026-01-01T00:00:00.000Z'
export const usuario = {
  id: 'a-user', nome: 'Pessoa Fictícia', email: 'a@exemplo.invalid', role: 'ADMIN', ativo: true,
  senha_temporaria: false, precisa_trocar_senha: false, permissoes_personalizadas: true,
  permissoes_efetivas: { CAMPANHAS: 'GERENCIAR', TOURS: 'GERENCIAR', JORNADAS: 'GERENCIAR', CONFIGURACOES: 'NENHUM', REGUA_FEEDBACK: 'NENHUM' },
  criado_em: AGORA, atualizado_em: AGORA,
  tenant: {
    id: 'tenant-a', codigo: 1, nome: 'Tenant Fictício', slug: 'a', public_key: 'ficticia-a',
    status: 'ATIVO', trial_fim: null, licenca_fim: null, situacao_comercial: 'licenca_ativa',
    trial_dias_restantes: null, tolerancia_dias_restantes: null, plano: null,
  },
}
export const sistema = origemHost => ({
  id: 'sis-ficticio', nome: 'Sistema Fictício', slug: 'a-app', descricao: null, identificador: 'a-app',
  url_base: `${origemHost}/app/inicio`, ativo: true, padrao: true, dominios: [], central_ajuda: false, criado_em: AGORA, atualizado_em: AGORA,
})
export { AGORA }
