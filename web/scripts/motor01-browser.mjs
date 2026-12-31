// MOTOR-01A: prova de browser local do gravador e do player. Host e nomes fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/motor01-browser.mjs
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
const saida = mkdtempSync(join(tmpdir(), 'motor01-'))

// ---------- Host fictício + API simulada ----------
let cenario
const problemas = []

// Cada elemento fica numa linha própria e à direita, longe do balão do tour.
const linha = (topo, html, esquerda = 500) => `<div style="position:absolute;top:${topo}px;left:${esquerda}px">${html}</div>`

// Script do host: registra o que REALMENTE chegou nele e simula roteador de SPA pelo atributo data-rota.
const SCRIPT_HOST = `
  window.eventosHost = []
  window.mutacoesHost = []
  const host = document.getElementById('host')
  for (const tipo of ['click', 'input', 'change']) host.addEventListener(tipo, e => eventosHost.push(tipo + ':' + (e.target.dataset.cy || e.target.tagName)), true)
  new MutationObserver(lista => { for (const m of lista) if (!m.target.isContentEditable) mutacoesHost.push(m.type + ':' + (m.attributeName || '')) })
    .observe(host, { subtree: true, childList: true, attributes: true })
  host.addEventListener('click', e => {
    const el = e.target.closest('[data-rota]')
    if (!el) return
    e.preventDefault()
    const rota = el.dataset.rota
    if (rota === 'push') history.pushState(null, '', '/app/destino')
    if (rota === 'replace') history.replaceState(null, '', '/app/inicio?filtro=ativo')
  })
  const anonimo = new URLSearchParams(location.search).has('anonimo') // 1º init sem usuário
  window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'erp', tela: 'home', usuario_id: anonimo ? undefined : 'u-ficticio' })
`

const pagina = () => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha de Maria Souza (fictícia)</title></head>
<body style="min-height:800px"><div id="host">${cenario.html}</div><script src="/widget.js"></script><script>${SCRIPT_HOST}</script></body></html>`

const futuro = () => new Date(Date.now() + 3_600_000).toISOString()

// null = recusa (404), como o servidor faz com sessão vencida ou não autorizada.
function respostaApi(url) {
  if (url.includes('/autorizacao/')) {
    const { modo, passos, ttlMs } = cenario.previa
    // O prazo da sessão é emitido uma vez e a retomada nunca o renova (contrato #347).
    cenario.sessaoFim ??= Date.now() + (ttlMs ?? 3_600_000)
    const fim = new Date(cenario.sessaoFim).toISOString()
    if (new URL(url, 'http://localhost').pathname.endsWith('/retomar')) {
      if (cenario.recusarRetomada || Date.now() >= cenario.sessaoFim) return null
      return { modo, sistema: 'erp', expira_em: fim }
    }
    return {
      modo, sistema: 'erp', expira_em: futuro(),
      rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos },
      sessao: { token: 'sessao.ficticia', expira_em: fim },
    }
  }
  if (url.startsWith('/api/widget/tour?')) return cenario.tour
  if (url.startsWith('/api/widget/candidatas') || url.startsWith('/api/widget/tour/candidatas') || url.startsWith('/api/widget/jornadas')) return []
  return {}
}

const servidor = createServer((req, res) => {
  let corpo = ''
  req.on('data', parte => { corpo += parte })
  req.on('end', () => {
    if (req.url === '/widget.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(widgetJs) }
    if (req.url.startsWith('/api/')) {
      cenario.pedidos.push({ url: req.url, corpo })
      const resposta = respostaApi(req.url)
      res.writeHead(resposta === null ? 404 : 200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(resposta ?? {}))
    }
    if (req.url === '/favicon.ico') { res.writeHead(204); return res.end() }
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
  if (method === 'Runtime.consoleAPICalled') cenario.logs.push(params.args.map(a => String(a.value ?? a.description ?? '')).join(' '))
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

const TOUR = '#userpulse-tour-root'
const snapshot = () => js(`window.UserPulse._internal.tourGetTestSnapshot()`)
const rodape = () => js(`document.querySelector('${TOUR}')?.innerHTML ?? ''`)
const eventos = () => cenario.pedidos.filter(p => p.url.startsWith('/api/widget/tour/evento')).map(p => JSON.parse(p.corpo).tipo_evento)
const passoAtual = async (indice, rotulo) => {
  await pausa(1200) // debounce da navegação (200 ms) + localização do alvo
  const s = await snapshot()
  assert.equal(s.ativo, true, `${rotulo}: tour encerrado`)
  assert.equal(s.indice, indice, `${rotulo}: passo ${s.indice}, esperado ${indice}`)
}

async function abrir({ html, tour, previa, caminho = '/app/inicio' }) {
  if (aba) await cdp('Target.closeTarget', { targetId: aba.targetId })
  cenario = { html, tour, previa, pedidos: [], logs: [] }
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  aba = { targetId, sessionId }
  await cdp('Page.enable', {}, sessionId)
  await cdp('Runtime.enable', {}, sessionId)
  await cdp('Storage.clearDataForOrigin', { origin: origem, storageTypes: 'local_storage' }, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  const hash = previa ? '#/x?userpulse_autorizacao_tour=tk.ficticio' : ''
  await cdp('Page.navigate', { url: origem + caminho + hash }, sessionId)
  await esperar(`!!window.UserPulse?._internal`, 'widget carregado')
  await pausa(800)
}

async function iniciarTour() {
  await js(`window.UserPulse.iniciarTour('t1')`)
  await clicar('[data-up-tour-intro-comecar]')
  await passoAtual(0, 'início')
}

// ---------- Tours fictícios ----------
const passo = (alvo, extra = {}) => ({ titulo: alvo, descricao: '', seletor_tipo: 'data_cy', seletor: alvo, ...extra })
const tourDe = (...passos) => ({ id: 't1', slug: 't1', titulo: 'Tour', sistema: 'erp', passos })
const destrutivo = () => tourDe(
  passo('menu-excluir', { acao_ao_avancar: 'clicar_elemento' }),
  passo('opcao', { acao_ao_avancar: 'clicar_elemento', modo_avanco_interacao: 'ao_clicar' }),
  passo('confirmar'),
)
const simples = () => tourDe(passo('alvo'), passo('confirmar'))

const HTML_DESTRUTIVO =
  linha(60, '<ul role="menu"><li role="menuitem" data-cy="menu-excluir">Excluir</li></ul>') +
  linha(200, '<div role="listbox"><div role="option" data-cy="opcao">Opção</div></div>') +
  linha(340, '<button data-cy="confirmar">Confirmar</button>')

const htmlSimples = alvo => linha(60, alvo) +
  linha(200, '<button data-cy="confirmar">Confirmar</button>') +
  linha(200, '<a data-cy="outro" data-rota="push" href="/app/destino">Outro lugar</a>', 1000)
const BOTAO = rota => `<button data-cy="alvo"${rota ? ` data-rota="${rota}"` : ''}>Alvo</button>`

const nadaNoHost = async esperado => {
  assert.deepEqual(await js('eventosHost'), esperado, 'eventos no host')
  assert.deepEqual(await js('mutacoesHost'), [], 'mutações no host')
}

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  console.log(...resultados.at(-1))
}

try {
  await caso('gravador: nome fictício não sai em título, seletor, JSON, sessionStorage, UI, log ou API', async () => {
    const html =
      linha(20, '<button data-cy="paciente-maria-souza">Maria Souza</button>') +
      linha(70, '<button id="maria-souza" aria-label="Maria Souza" title="Maria Souza">Maria Souza</button>') +
      linha(120, '<a class="maria-souza" data-rota="push" href="/pacientes/maria-souza">Maria Souza</a>') +
      linha(170, '<input name="obs_maria_souza" placeholder="Maria Souza">') +
      linha(220, '<div contenteditable="true" data-qa="nota-maria" style="width:200px;border:1px solid">Maria</div>') +
      linha(270, '<div data-cy="ficha-maria-souza"><div id="maria"><div class="souza"><button>Abrir ficha de Maria</button></div></div></div>') +
      linha(330, '<table><tbody><tr><td><button>Maria Souza</button></td></tr></tbody></table>') +
      linha(390, '<button data-cy="btn-salvar">Salvar Maria Souza</button>')
    await abrir({ html, previa: { modo: 'gravador', passos: [] }, caminho: '/pacientes/maria-souza/ficha' })
    await esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'barra do gravador')

    await clicar('[data-cy="paciente-maria-souza"]')
    await clicar('#maria-souza')
    await clicar('a.maria-souza')
    await clicar('input[name="obs_maria_souza"]')
    await digitar('Maria Souza, retorno')
    await clicar('[data-qa="nota-maria"]') // tira o foco do input (change)
    await digitar(' Maria Souza')
    await pausa(2000)
    await clicar('.souza button')
    await clicar('table button')
    await clicar('[data-cy="btn-salvar"]')

    const superficies = async () => ({
      sessionStorage: await js(`JSON.stringify({ ...sessionStorage })`),
      interface: await js(`[...document.body.children].filter(e => /^userpulse/.test(e.id)).map(e => e.outerHTML).join('')`),
      logs: cenario.logs.join('\n'),
      api: JSON.stringify(cenario.pedidos),
    })
    const conferir = dados => {
      for (const [nome, texto] of Object.entries(dados)) assert.doesNotMatch(texto, /maria|souza/i, `nome fictício em ${nome}`)
    }
    conferir(await superficies())

    await clicar('[data-up-rec-finish]')
    await esperar(`!!document.querySelector('[data-rev-gerar]')`, 'revisão')
    conferir(await superficies())
    assert.match(await js(`document.body.textContent`), /Alvo não identificado com segurança/)

    // Passo ambíguo bloqueia o JSON: remove um a um (do maior número para o menor) até liberar.
    let removidos = 0
    while (await js(`!!document.querySelector('[data-rev-bloqueio]')`)) {
      assert.equal(await js(`document.querySelector('[data-rev-gerar]').disabled`), true)
      const ultimo = await js(`Math.max(...document.querySelector('[data-rev-bloqueio]').textContent.match(/passo\\(s\\) ([\\d, ]+):/)[1].split(',').map(Number))`)
      await clicar(`[data-rev-remover][data-rev-index="${ultimo - 1}"]`)
      assert.ok(++removidos <= 8, 'bloqueio não saiu')
    }
    assert.ok(removidos > 0, 'item de tabela deveria bloquear')
    await clicar('[data-rev-gerar]')
    await esperar(`!!document.querySelector('[data-up-rec-json]')`, 'JSON exportado')
    const json = await js(`document.querySelector('[data-up-rec-json]').value`)
    conferir({ json, ...(await superficies()) })
    const { tour } = JSON.parse(json)
    assert.equal(tour.passos.length, 8 - removidos, 'passos gravados')
    assert.equal(tour.url_contem, '')
    assert.ok(await js(`!!document.querySelector('[data-up-rec-aviso-destino]')`), 'aviso para revisar destino')
    assert.ok(tour.passos.some(p => p.seletor === 'btn-salvar'), 'nome do vocabulário deve virar seletor')
  })

  await caso('gravador: opção repetida em overlay bloqueia o JSON; recaptura num campo fixo libera', async () => {
    const html =
      linha(60, '<button data-cy="btn-selecionar">Selecionar</button>') +
      linha(200, '<div class="cdk-overlay-container"><div role="option">Maria Souza</div><div role="option">João Lima</div></div>')
    await abrir({ html, previa: { modo: 'gravador', passos: [] } })
    await esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'barra do gravador')
    await clicar('.cdk-overlay-container [role="option"]:nth-of-type(2)')
    await clicar('[data-up-rec-finish]')
    await esperar(`!!document.querySelector('[data-rev-bloqueio]')`, 'bloqueio')
    assert.equal(await js(`document.querySelector('[data-rev-gerar]').disabled`), true)

    await clicar('[data-rev-trocar]')
    await clicar('[data-cy="btn-selecionar"]')
    // MOTOR-01C1: controle fixo e comprovado é aplicado na hora, sem a escolha técnica.
    assert.equal(await js(`!!document.querySelector('.up-rec-modal-escolha')`), false, 'recaptura sem modal técnico')
    await esperar(`document.querySelector('[data-rev-gerar]')?.disabled === false`, 'JSON liberado')
    await clicar('[data-rev-gerar]')
    await esperar(`!!document.querySelector('[data-up-rec-json]')`, 'JSON exportado')
    const json = await js(`document.querySelector('[data-up-rec-json]').value`)
    assert.doesNotMatch(json, /maria|souza|cdk-overlay/i)
    assert.equal(JSON.parse(json).tour.passos[0].seletor, 'btn-selecionar')
  })

  // ---------- MOTOR-01B ----------
  const CHAVE = 'userpulse:recorder:v2'
  const dados = () => js(`JSON.parse(sessionStorage.getItem('${CHAVE}') || 'null')?.dados ?? null`)
  const gravados = async () => (await dados())?.passos.map(p => p.seletor)
  const exportados = async () => JSON.parse(await js(`document.querySelector('[data-up-rec-json]').value`)).tour.passos.map(p => p.seletor)
  const recarregar = async seletor => {
    await cdp('Page.reload', {}, aba.sessionId)
    await pausa(300)
    await esperar(`!!window.UserPulse?._internal && !!document.querySelector('${seletor}')`, `após reload: ${seletor}`)
  }
  const HTML_FORM = linha(60, '<button data-cy="btn-salvar">Salvar</button>') +
    linha(130, '<input name="nome" data-cy="campo-nome">') + linha(200, '<input data-cy="campo-busca">') +
    linha(270, '<div contenteditable="true" data-cy="campo-texto" style="width:200px;border:1px solid">x</div>')
  const SEGREDO = 'Maria Souza segredo'
  const preencher = async seletor => { await clicar(seletor); await digitar(SEGREDO); await pausa(900) }
  const semPII = async () => {
    const tudo = await js(`JSON.stringify([{ ...sessionStorage }, { ...localStorage }, [...document.body.children].filter(e => /^userpulse/.test(e.id)).map(e => e.outerHTML)])`)
    assert.doesNotMatch(tudo + JSON.stringify(cenario.pedidos) + cenario.logs.join(), /maria|souza|segredo/i)
  }
  async function abrirGravador({ ttlMs, caminho } = {}) {
    await abrir({ html: HTML_FORM, previa: { modo: 'gravador', passos: [], ttlMs }, caminho })
    await esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'barra do gravador')
    await clicar('[data-cy="btn-salvar"]')
    await preencher('[data-cy="campo-nome"]')
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-nome'])
  }

  await caso('gravador: desfazer e remover liberam o campo, inclusive após reload na captura', async () => {
    await abrirGravador()
    await clicar('[data-up-rec-undo]')
    await preencher('[data-cy="campo-nome"]')
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-nome'], 'regravado após desfazer')

    await recarregar('[data-up-rec-finish]')
    await preencher('[data-cy="campo-nome"]')
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-nome'], 'sem duplicar após reload')

    await preencher('[data-cy="campo-busca"]')
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-remover][data-rev-index="1"]')
    await clicar('[data-rev-fechar]')
    await preencher('[data-cy="campo-nome"]')
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-busca', 'campo-nome'], 'removido volta no fim')
    await semPII()
  })

  await caso('gravador: resultado sobrevive a fechar, reabrir e recarregar; descarte pede confirmação', async () => {
    await abrirGravador()
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-subir][data-rev-index="1"]')
    await recarregar('[data-rev-gerar]')
    const pedidos = () => cenario.pedidos.filter(p => !p.url.includes('/autorizacao/')).length
    const antes = pedidos()
    await clicar('[data-rev-gerar]')
    assert.deepEqual(await exportados(), ['campo-nome', 'btn-salvar'])

    await recarregar('[data-up-rec-copiar]')
    assert.deepEqual(await exportados(), ['campo-nome', 'btn-salvar'])
    await clicar('[data-up-rec-fechar]')
    // Só agora, sem o overlay: clique e digitação reais no host não viram passo.
    await clicar('[data-cy="btn-salvar"]')
    await preencher('[data-cy="campo-busca"]')
    assert.equal((await gravados()).length, 2, 'resultado fechado não captura')
    await recarregar('[data-up-rec-reabrir]')
    assert.equal(await js(`!!document.querySelector('[data-up-rec-json]')`), false)
    await clicar('[data-up-rec-reabrir]')
    await clicar('[data-rev-gerar]')
    await clicar('[data-up-rec-fechar]')

    await js(`(() => { window.confirm = () => false })()`)
    await clicar('[data-up-rec-descartar]')
    assert.equal((await gravados()).length, 2, 'descarte cancelado')
    assert.equal(pedidos(), antes, 'nenhuma request por passo ou por tela')
    await semPII()
    await js(`(() => { window.confirm = () => true })()`)
    await clicar('[data-up-rec-descartar]')
    assert.equal(await dados(), null)
    await cdp('Page.reload', {}, aba.sessionId)
    await pausa(1500)
    assert.equal(await js(`!!document.querySelector('[data-up-rec-reabrir], [data-up-rec-json]')`), false)
  })

  await caso('gravador: mesmo seletor em outra página (carga completa e SPA) pode ser gravado', async () => {
    await abrirGravador()
    await js(`location.assign('/app/destino')`) // navegação da própria prova, não do widget
    await pausa(800)
    await esperar(`location.pathname === '/app/destino' && !!document.querySelector('[data-up-rec-finish]')`, 'segunda página')
    await preencher('[data-cy="campo-nome"]')
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-nome', 'campo-nome'])
    await recarregar('[data-up-rec-finish]')
    await preencher('[data-cy="campo-nome"]')
    assert.equal((await gravados()).length, 3, 'mesma página após reload não duplica')

    await js(`history.pushState(null, '', '/app/outra')`)
    await recarregar('[data-up-rec-finish]') // antes de o poll rodar: quem marca é o pagehide
    await preencher('[data-cy="campo-nome"]')
    assert.equal((await gravados()).length, 4, 'endereço novo + reload não religa passo anterior')
    assert.doesNotMatch(JSON.stringify(await dados()), /\/app\/(destino|outra)/, 'endereço visitado não é salvo')
  })

  await caso('gravador: revisão rápida não cria passo fantasma; link novo começa sem os passos anteriores', async () => {
    await abrirGravador()
    await clicar('[data-cy="campo-texto"]')
    await digitar('Maria')
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-fechar]')
    await pausa(1200)
    assert.deepEqual(await gravados(), ['btn-salvar', 'campo-nome'])

    await cdp('Page.navigate', { url: origem + '/app/destino#/x?userpulse_autorizacao_tour=tk.novo' }, aba.sessionId)
    await pausa(800)
    await esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'gravação nova')
    assert.deepEqual(await gravados(), [])
  })

  await caso('gravador: cópia recusada pelo navegador abre "Avançado" e seleciona o texto', async () => {
    await abrirGravador()
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-gerar]')
    await js(`(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('recusado')) } }) })()`)
    await clicar('[data-up-rec-copiar]')
    assert.equal(await js(`document.querySelector('[data-up-rec-avancado]').open`), true)
    assert.ok(await js(`document.querySelector('[data-up-rec-json]').selectionEnd > 0`), 'texto selecionado')
    assert.match(await js(`document.querySelector('[data-up-rec-copiar]').textContent`), /Copiado|Ctrl\+C/)
  })

  // Expiração: o prazo vem do mock e a prova nunca escreve na sessionStorage.
  const retomadas = () => cenario.pedidos.filter(p => new URL(p.url, 'http://localhost').pathname.endsWith('/autorizacao/tour/retomar')).length
  const temResultado = () => js(`!!document.querySelector('[data-up-rec-reabrir], [data-up-rec-json]')`)
  const concluirGravacao = async () => {
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-gerar]')
    assert.ok(await dados(), 'pré-condição: resultado salvo')
  }
  const recarregarSemResultado = async () => {
    await cdp('Page.reload', {}, aba.sessionId)
    await pausa(1500)
    await esperar(`!!window.UserPulse?._internal`, 'widget após reload')
    assert.equal(await dados(), null)
    assert.equal(await temResultado(), false)
  }

  await caso('gravador: prazo curto vence antes de sair; reload não restaura', async () => {
    await abrirGravador({ ttlMs: 15_000 })
    await concluirGravacao()
    await pausa(Math.max(0, cenario.sessaoFim - Date.now()) + 800)
    assert.equal(await dados(), null, 'expirou na aba')
    await recarregarSemResultado()
    assert.equal(retomadas(), 0, 'nada a revalidar')
  })

  await caso('gravador: prazo vencido com timer atrasado não é regravado ao sair', async () => {
    await abrirGravador()
    await concluirGravacao()
    // Adianta só o relógio deste documento (timers não disparam, como aba suspensa); o pagehide roda no reload.
    await js(`(() => { const agora = Date.now.bind(Date); Date.now = () => agora() + 2 * 3600e3 })()`)
    await recarregarSemResultado()
    assert.equal(retomadas(), 0, 'nada a revalidar')
  })

  await caso('gravador: revalidação recusada apaga e não restaura', async () => {
    await abrirGravador()
    await concluirGravacao()
    cenario.recusarRetomada = true
    await recarregarSemResultado()
    assert.equal(retomadas(), 1)
  })

  await caso('gravador: 1º init anônimo; quem se identifica com o resultado pronto vira o dono', async () => {
    const identificar = usuario => js(`window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'erp', tela: 'home', usuario_id: '${usuario}' })`)
    const dono = () => js(`JSON.parse(sessionStorage.getItem('${CHAVE}') || 'null')?.usuario ?? null`)
    const recarregarAnonimo = async () => {
      await cdp('Page.reload', {}, aba.sessionId)
      await pausa(1500)
      await esperar(`!!window.UserPulse?._internal`, 'widget após reload')
      assert.equal(await temResultado(), false, 'sem identificação não restaura')
      assert.equal(await dono(), 'u-ficticio', 'e não apaga')
    }
    await abrirGravador({ caminho: '/app/inicio?anonimo=1' })
    await concluirGravacao()
    assert.equal(await dono(), '')
    await identificar('u-ficticio')
    await pausa(500)
    assert.equal(await dono(), 'u-ficticio')

    await recarregarAnonimo()
    await identificar('u-ficticio')
    await esperar(`!!document.querySelector('[data-up-rec-json]')`, 'mesmo usuário restaura')

    await recarregarAnonimo()
    await identificar('outro')
    await pausa(800)
    assert.equal(await dados(), null)
    assert.equal(await temResultado(), false)
  })

  for (const [rotulo, trocar] of [
    ['outro usuário', `window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'erp', tela: 'home', usuario_id: 'outro' })`],
    ['outro sistema', `window.UserPulse.init({ public_key: 'pk-ficticia', sistema: 'crm', tela: 'home', usuario_id: 'u-ficticio' })`],
  ]) {
    await caso(`gravador: resultado não é restaurado com ${rotulo}`, async () => {
      await abrirGravador()
      await clicar('[data-up-rec-finish]')
      await clicar('[data-rev-gerar]')
      await js(trocar)
      await pausa(1500)
      assert.equal(await dados(), null)
      assert.equal(await js(`!!document.querySelector('[data-up-rec-reabrir], [data-up-rec-json]')`), false)
    })
  }

  await caso('último passo manual que navega mantém "Concluir", sem concluir sozinho', async () => {
    await abrir({ html: htmlSimples(BOTAO()), tour: tourDe(passo('alvo')) })
    await iniciarTour()
    await js(`(() => { document.querySelector('[data-cy="alvo"]').remove(); history.pushState(null, '', '/app/destino') })()`)
    await js(`(() => { mutacoesHost.length = 0 })()`) // descarta a remoção feita pela própria prova
    // O widget só desiste do alvo após 16 tentativas com backoff (~18 s): espera até 30 s.
    await esperar(`!!document.querySelector('${TOUR} [data-up-tour-retry]')`, 'alvo fora da tela', 600)
    assert.match(await rodape(), /data-up-tour-finish/)
    assert.doesNotMatch(await rodape(), /data-up-tour-skip-passo/)
    assert.ok(!eventos().includes('concluido'))
    await clicar('[data-up-tour-finish]')
    await pausa(800)
    assert.equal(eventos().filter(e => e === 'concluido').length, 1)
    await nadaNoHost([])
  })

  await caso('Excluir/option: sem Próximo nem pular etapa; só o clique real avança', async () => {
    await abrir({ html: HTML_DESTRUTIVO, tour: destrutivo() })
    await iniciarTour()
    assert.doesNotMatch(await rodape(), /data-up-tour-next|data-up-tour-skip-passo/)
    await nadaNoHost([])

    await clicar('[data-cy="menu-excluir"]')
    await passoAtual(1, 'clique real no Excluir')
    await nadaNoHost(['click:menu-excluir'])
    assert.doesNotMatch(await rodape(), /data-up-tour-next/)
    await clicar('[data-cy="opcao"]')
    await passoAtual(2, 'clique real na opção')
    await nadaNoHost(['click:menu-excluir', 'click:opcao'])

    await clicar('[data-up-tour-back]')
    await passoAtual(1, 'Voltar')
    await pausa(800)
    await passoAtual(1, 'Voltar não reavança')
    assert.doesNotMatch(await rodape(), /data-up-tour-next/)
  })

  await caso('replaceState, pushState, hash e voltar sem ação não pulam nem terminam', async () => {
    await abrir({ html: htmlSimples(BOTAO()), tour: simples() })
    await iniciarTour()
    for (const indice of [0, 1]) {
      if (indice === 1) { await clicar('[data-up-tour-next]'); await passoAtual(1, 'Próximo') }
      const antes = eventos().length
      for (const [rotulo, comando] of [
        ['replaceState', `history.replaceState(null, '', '/app/inicio?aba=geral')`],
        ['pushState', `history.pushState(null, '', '/app/outra')`],
        ['voltar', `history.back()`],
        ['hash', `location.hash = '#/aba'`],
      ]) {
        await js(comando)
        await passoAtual(indice, rotulo)
      }
      assert.equal(eventos().length, antes, 'evento extra')
      assert.ok(!eventos().includes('concluido'))
    }
    await nadaNoHost([])
  })

  await caso('recarregar não pula nem termina, no primeiro e no último passo', async () => {
    await abrir({ html: htmlSimples(BOTAO()), tour: simples() })
    await iniciarTour()
    for (const indice of [0, 1]) {
      if (indice === 1) { await clicar('[data-up-tour-next]'); await passoAtual(1, 'Próximo') }
      await cdp('Page.reload', {}, aba.sessionId)
      await pausa(1500)
      await passoAtual(indice, 'reload')
      assert.ok(!eventos().includes('concluido'))
    }
  })

  for (const [rotulo, alvo, esperado] of [
    ['clique real + pushState avança', BOTAO('push'), 1],
    ['clique real + link "#" avança', '<a data-cy="alvo" href="#/destino">Alvo</a>', 1],
    ['clique real + replaceState não avança', BOTAO('replace'), 0],
    ['clique real + página nova avança', '<a data-cy="alvo" href="/app/destino">Alvo</a>', 1],
  ]) {
    await caso(`SPA/hash: ${rotulo}`, async () => {
      await abrir({ html: htmlSimples(alvo), tour: simples() })
      await iniciarTour()
      await clicar('[data-cy="alvo"]')
      await pausa(800)
      await passoAtual(esperado, rotulo)
      assert.ok(!eventos().includes('concluido'))
    })
  }

  await caso('clique sem navegação + recarregar mantém o passo', async () => {
    await abrir({ html: htmlSimples(BOTAO()), tour: simples() })
    await iniciarTour()
    await clicar('[data-cy="alvo"]')
    await cdp('Page.reload', {}, aba.sessionId)
    await pausa(1500)
    await passoAtual(0, 'reload após clique')
  })

  await caso('clique no alvo, depois em outro lugar que navega, não avança', async () => {
    await abrir({ html: htmlSimples(BOTAO()), tour: simples() })
    await iniciarTour()
    await clicar('[data-cy="alvo"]')
    await clicar('[data-cy="outro"]')
    await passoAtual(0, 'navegação por outro elemento')
  })

  await caso('el.click() disparado pelo host não conta como ação', async () => {
    await abrir({ html: htmlSimples(BOTAO('push')), tour: simples() })
    await iniciarTour()
    await js(`document.querySelector('[data-cy="alvo"]').click()`)
    await passoAtual(0, 'clique de script')
  })

  await caso('teste real: exige os cliques e conclui sem evento', async () => {
    const passos = destrutivo().passos.map((p, ordem) => ({ ...p, ordem }))
    await abrir({ html: HTML_DESTRUTIVO, previa: { modo: 'previa', passos } })
    if (await js(`!!document.querySelector('[data-up-tour-intro-comecar]')`)) await clicar('[data-up-tour-intro-comecar]')
    await passoAtual(0, 'prévia aberta')
    assert.equal((await snapshot()).preview, true)
    for (const [indice, alvo] of [[1, 'menu-excluir'], [2, 'opcao']]) {
      assert.doesNotMatch(await rodape(), /data-up-tour-next/)
      await clicar(`[data-cy="${alvo}"]`)
      await passoAtual(indice, 'clique no teste real')
    }
    await clicar('[data-up-tour-finish]')
    await pausa(800)
    await nadaNoHost(['click:menu-excluir', 'click:opcao'])
    assert.deepEqual(eventos(), [])
  })
} finally {
  chrome.removeAllListeners('exit')
  chrome.kill()
  servidor.close()
}

const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
