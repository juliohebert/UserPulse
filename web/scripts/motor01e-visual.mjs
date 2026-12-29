// MOTOR-01E: prova de browser local do editor de Tour para leigos. Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/motor01e-visual.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Harness derivado de uxr08a-visual.mjs: não lê .env (envDir vazio), bloqueia origens externas, não abre aba real.
// O PUT é respondido pelo mock só para capturar o payload; nada é salvo em lugar nenhum.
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

const saida = mkdtempSync(join(tmpdir(), 'motor01e-'))
process.chdir(web) // tailwind.config usa caminhos relativos
const { createServer } = await import(pathToFileURL(viteJs))
const react = (await import(pathToFileURL(reactJs))).default
const vite = await createServer({
  root: web, configFile: false, envDir: mkdtempSync(join(saida, 'env-')), cacheDir: join(saida, 'vite-cache'),
  plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 5199, hmr: false },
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
const ALFA = {
  id: 'sis-alfa', nome: 'Sistema Alfa', slug: 'alfa', descricao: null, identificador: 'alfa',
  url_base: 'https://alfa.exemplo.invalid/app', ativo: true, padrao: true, dominios: [], central_ajuda: false,
  criado_em: AGORA, atualizado_em: AGORA,
}
const USUARIO = {
  id: 'user-ficticio', nome: 'Pessoa Fictícia', email: 'pessoa@exemplo.invalid', role: 'ADMIN', ativo: true,
  senha_temporaria: false, precisa_trocar_senha: false, permissoes_personalizadas: true,
  permissoes_efetivas: { CAMPANHAS: 'GERENCIAR', TOURS: 'GERENCIAR', JORNADAS: 'GERENCIAR', CONFIGURACOES: 'NENHUM', REGUA_FEEDBACK: 'NENHUM' },
  criado_em: AGORA, atualizado_em: AGORA,
  tenant: {
    id: 'tenant-ficticio', codigo: 1, nome: 'Tenant Fictício', slug: 'ficticio', public_key: 'chave-ficticia',
    status: 'ATIVO', trial_fim: null, licenca_fim: null, situacao_comercial: 'licenca_ativa',
    trial_dias_restantes: null, tolerancia_dias_restantes: null, plano: null,
  },
}
const passosJson = JSON.stringify({ formato: 'userpulse.tour.v1', tour: { passos: [
  { titulo: 'Passo gravado um', seletor_tipo: 'css', seletor: '#um', tooltip_posicao: 'bottom' },
  { titulo: 'Passo gravado dois', seletor_tipo: 'css', seletor: '#dois', tooltip_posicao: 'bottom' },
] } })

const passo = (n, extra = {}) => ({
  id: `passo-${n}`, ordem: n - 1, titulo: `Passo cadastrado ${n}`, descricao: `Orientação ${n}`, seletor_tipo: 'data_cy',
  seletor: `item-${n}`, tooltip_posicao: 'auto', acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual',
  seletor_confirmacao: null, secao: null, ...extra,
})
const PASSOS = [
  passo(1, { acao_ao_avancar: 'clicar_elemento' }),
  passo(2, { seletor_tipo: 'css', seletor: '#salvar', tooltip_posicao: 'left', modo_avanco_interacao: 'ao_sumir_elemento', seletor_confirmacao: '.carregando', secao: 'Cadastro' }),
]
const tour = (extra = {}) => ({
  id: 'tour-ficticio', slug: 'tour-ficticio', titulo: 'Tour Fictício', descricao: 'Descrição fictícia', sistema: 'alfa',
  modo_identificacao: 'url_contem', tela: null, data_cy: null, url_contem: '/app', prioridade: 0, ativo: false,
  permite_autonomo: true, permite_jornada: true, publico_geral: true, gatilhos: [{ tipo: 'manual' }],
  frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, segmentacao_regras: null,
  criado_em: AGORA, atualizado_em: AGORA, passos: PASSOS, ...extra,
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
  if (rota === 'GET /auth/me') return json(sessionId, requestId, USUARIO)
  if (rota === 'GET /sistemas') return json(sessionId, requestId, [ALFA])
  if (rota === 'GET /catalogo-telas') return json(sessionId, requestId, [])
  if (rota === 'GET /tours/recursos') return json(sessionId, requestId, { alvo_unico: false })
  if (rota === 'GET /tours') return json(sessionId, requestId, {
    items: [], total: 0, page: 1, per_page: 1, total_pages: 0,
    resumo: { total: 0, ativos: 0, inativos: 0, somente_jornada: 0, total_passos: 0 }, sistemas: [],
  })
  if (rota === 'GET /tours/tour-ficticio') return json(sessionId, requestId, cenario.tour)
  if (rota === 'PUT /tours/tour-ficticio') {
    cenario.puts.push(JSON.parse(request.postData))
    return json(sessionId, requestId, { ...cenario.tour, atualizado_em: '2026-01-02T00:00:00.000Z' })
  }
  if (rota === 'POST /tours/autorizacao') return json(sessionId, requestId, { erro: 'Acesso negado nesta conta fictícia.' }, 403)
  if (request.method === 'GET') return json(sessionId, requestId, { erro: 'não simulado' }, 500)
  problemas.push(`escrita não simulada: ${rota}`)
  return json(sessionId, requestId, { erro: 'rota não simulada' }, 501)
}

ouvintes.push(({ method, params, sessionId }) => {
  if (sessionId !== pagina?.sessionId) return
  if (method === 'Fetch.requestPaused') atender(params, sessionId).catch(e => { if (!/Invalid InterceptionId/.test(e.message)) problemas.push(e.message) })
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção na página: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
})

const pausa = ms => new Promise(r => setTimeout(r, ms))
async function js(expressao) {
  const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true, awaitPromise: true }, pagina.sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function esperar(expressao, rotulo) {
  for (let i = 0; i < 200; i++) {
    if (await js(expressao).catch(() => false)) return
    await pausa(50)
  }
  throw new Error(`não apareceu: ${rotulo}`)
}
const botao = texto => `[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(texto)}))`
const clicar = async (expr, rotulo) => {
  await esperar(`!!(${expr}) && !(${expr}).disabled`, rotulo)
  await js(`(() => { const el = ${expr}; setTimeout(() => el.click(), 0) })()`)
  await pausa(150)
}
const digitar = async (seletor, valor) => {
  await js(`(() => {
    const el = document.querySelector(${JSON.stringify(seletor)})
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(valor)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await pausa(100)
}
const TECLAS = {
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Espaco: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
}
const teclar = async nome => {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...TECLAS[nome] }, pagina.sessionId)
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...TECLAS[nome] }, pagina.sessionId)
  await pausa(150)
}
const valorDe = seletor => js(`document.querySelector(${JSON.stringify(seletor)}).value`)
const temTexto = t => esperar(`document.body.textContent.includes(${JSON.stringify(t)})`, t)
const FAIXA = `[...document.querySelectorAll('[role=status]')].find(e => e.textContent.includes('Próximo passo:'))`
const faixa = async (...trechos) => {
  for (const t of trechos) await esperar(`(${FAIXA})?.textContent.includes(${JSON.stringify(t)})`, `faixa: ${t}`)
}
const aberto = () => js(`document.getElementById('tour-passo-avancado').open`)
const passoAtual = () => js(`document.querySelector('[aria-current=step]').textContent`)
const itemDaLista = n => js(`(() => { const b = document.querySelectorAll('[aria-label="Lista de passos"] button[type=button]')[${n - 1}]
  return { texto: b.textContent, titulo: b.querySelector('[title]').title } })()`)
// Foco de verdade: é o elemento ativo, está na janela e nada o cobre (espera a rolagem suave acabar).
async function focoVisivel(id) {
  await esperar(`document.activeElement?.id === ${JSON.stringify(id)}`, `foco em ${id}`)
  await esperar(`(() => { const el = document.getElementById(${JSON.stringify(id)}); const r = el.getBoundingClientRect()
    if (r.top < 0 || r.bottom > innerHeight) return false
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return topo === el || el.contains(topo) })()`, `${id} visível e sem cobertura`)
}

async function abrir({ rota, largura, dados = tour() }) {
  if (pagina) await cdp('Target.closeTarget', { targetId: pagina.targetId })
  cenario = { tour: dados, chamadas: [], puts: [] }
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  pagina = { targetId, sessionId }
  await cdp('Page.enable', {}, sessionId)
  await cdp('Runtime.enable', {}, sessionId)
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__abertas = []
      window.__abas = []
      window.open = () => {
        const aba = { opener: null, closed: false, close() { this.closed = true }, location: { replace: u => window.__abertas.push(u) } }
        window.__abas.push(aba)
        return aba
      }
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        readText: async () => ${JSON.stringify(passosJson)}, writeText: async () => {},
      } })
      addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.material-symbols-outlined{display:inline-block;width:1em;overflow:hidden;white-space:nowrap}'; document.head.append(s) })
    `,
  }, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 900, deviceScaleFactor: 1, mobile: largura < 700 }, sessionId)
  await cdp('Page.bringToFront', {}, sessionId)
  await cdp('Page.navigate', { url: `${origem}${rota}` }, sessionId)
  await esperar(`!!document.getElementById('tour-form')`, 'formulário')
}

const foto = async nome => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, pagina.sessionId)
  writeFileSync(join(saida, `${nome}.png`), Buffer.from(data, 'base64'))
}

// Sem rolagem horizontal (página ou contêiner) e sem controles/textos do editor sobrepostos.
async function semEstouro(largura, rotulo) {
  const m = await js(`(() => {
    const raiz = document.getElementById('tour-form').closest('section').parentElement
    const visivel = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1
    const nome = e => (e.id || e.textContent.trim() || e.tagName).slice(0, 40)
    const els = [...raiz.querySelectorAll('button, input, textarea, summary, h2, h3, p, label > span')].filter(visivel)
    const sobrepostos = []
    els.forEach((a, i) => els.slice(i + 1).forEach(b => {
      if (a.contains(b) || b.contains(a)) return
      // O seletor de telas usa botão interno intencional no espaço de padding direito do input.
      const campo = a.matches('input[placeholder="Buscar ou selecionar tela..."]') ? a : b.matches('input[placeholder="Buscar ou selecionar tela..."]') ? b : null
      const botaoInterno = campo === a ? b : a
      if (campo && botaoInterno.matches('button[aria-label="Abrir lista de telas"], button[aria-label="Fechar lista de telas"]') && campo.parentElement === botaoInterno.parentElement) {
        const c = campo.getBoundingClientRect(), d = botaoInterno.getBoundingClientRect()
        const limiteTexto = c.right - parseFloat(getComputedStyle(campo).paddingRight)
        if (d.left >= limiteTexto - 1 && d.right <= c.right + 1 && d.top >= c.top - 1 && d.bottom <= c.bottom + 1) return
      }
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect()
      const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top)
      if (w > 2 && h > 2) sobrepostos.push(nome(a) + ' × ' + nome(b))
    }))
    const rolam = [...document.querySelectorAll('body *')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map(nome)
    const fora = els.filter(e => { const r = e.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 }).map(nome)
    return { janela: innerWidth, doc: document.documentElement.scrollWidth, rolam, fora, sobrepostos }
  })()`)
  assert.equal(m.janela, largura, `${rotulo}: janela`)
  assert.ok(m.doc <= largura, `${rotulo}: rolagem horizontal ${m.doc} > ${largura}`)
  assert.deepEqual({ rolam: m.rolam, fora: m.fora, sobrepostos: m.sobrepostos }, { rolam: [], fora: [], sobrepostos: [] }, rotulo)
}

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
    if (pagina) await foto(`falha-${resultados.length}`).catch(() => {})
  }
  console.log(...resultados.at(-1))
}

const EDITAR = '/tours/tour-ficticio/editar'
const semGravacao = () => {
  assert.deepEqual(cenario.chamadas.filter(c => !c.startsWith('GET ') && c !== 'POST /tours/autorizacao'), [], 'houve escrita')
}

try {
  for (const largura of [390, 768, 1366, 1440, 1680]) {
    await caso(`${largura} novo sem passos: faixa, colar mock e "Conferir os passos" foca o passo`, async () => {
      await abrir({ rota: '/tours/novo', largura })
      await faixa('Grave o caminho no seu sistema', 'Ainda não criado')
      await semEstouro(largura, 'novo vazio')
      await foto(`${largura}-1-novo-vazio`)
      await digitar('#tour-titulo', 'Tour novo fictício')
      await faixa('Grave o caminho no seu sistema', 'Alterações não salvas')
      await clicar(botao('Gravar fluxo'), 'Gravar fluxo')
      await clicar(botao('Colar passos gravados'), 'colar')
      await temTexto('2 passos no formulário')
      await faixa('Revisar e criar', 'Alterações não salvas')
      await semEstouro(largura, 'passos colados')
      await foto(`${largura}-2-colados`)
      await clicar(botao('Conferir os passos'), 'conferir')
      await focoVisivel('tour-passo-titulo')
      assert.equal(await valorDe('#tour-passo-titulo'), 'Passo gravado um')
      assert.equal(await aberto(), false, 'Avançado abriu sem pedir')
      await foto(`${largura}-3-conferir`)
      semGravacao()
    })

    await caso(`${largura} com passos: Avançado fechado, abre por teclado, payload preservado (PUT simulado)`, async () => {
      await abrir({ rota: EDITAR, largura })
      await faixa('Testar tour', 'Nada pendente para salvar')
      assert.equal(await aberto(), false)
      assert.equal(await js(`document.getElementById('tour-passo-seletor').checkVisibility()`), false)
      await js(`document.getElementById('tour-passo-descricao').focus()`)
      await teclar('Tab')
      assert.equal(await js('document.activeElement.tagName'), 'SUMMARY', 'Tab não chega ao Avançado')
      await teclar('Enter')
      assert.equal(await aberto(), true, 'Enter não abriu')
      await teclar('Enter')
      assert.equal(await aberto(), false, 'Enter não fechou')
      await teclar('Espaco')
      assert.equal(await aberto(), true, 'Espaço não abriu')
      assert.equal(await valorDe('#tour-passo-seletor'), 'item-1')
      assert.ok((await js(`document.getElementById('tour-passo-acao').textContent`)).includes('A pessoa clica no item e avança'), 'rótulo da ação')
      assert.ok(!/clique automático|clicar automaticamente|Clicar no elemento destacado e avançar/i.test(await js('document.body.textContent')), 'texto sugere clique automático')
      await semEstouro(largura, 'avançado aberto')
      // Largura útil do editor do passo (MOTOR-01E2): antes ficava em ~212px no desktop.
      const editor = await js(`document.querySelector('[aria-label^="Editor do passo"]').getBoundingClientRect().width`)
      assert.ok(editor >= 340, `editor do passo estreito: ${editor}px`)
      await js(`document.getElementById('tour-passo-avancado').scrollIntoView()`)
      await foto(`${largura}-4-avancado`)
      await clicar(`document.querySelectorAll('[aria-label="Lista de passos"] button[type=button]')[1]`, 'passo 2')
      assert.equal(await aberto(), true, 'trocar de passo fechou o Avançado')
      assert.equal(await valorDe('#tour-passo-confirmacao'), '.carregando')
      await digitar('#tour-passo-titulo', 'Outro título')
      await faixa('Revisar e salvar', 'Alterações não salvas')
      await digitar('#tour-passo-titulo', 'Passo cadastrado 2')
      await faixa('Nada pendente para salvar')
      semGravacao()
      await clicar(botao('Revisar e salvar'), 'revisar')
      await clicar(botao('Confirmar salvamento'), 'confirmar')
      await temTexto('Tour salvo com sucesso')
      assert.equal(cenario.puts.length, 1)
      const chaves = ['titulo', 'descricao', 'seletor_tipo', 'seletor', 'tooltip_posicao', 'acao_ao_avancar', 'modo_avanco_interacao', 'seletor_confirmacao', 'secao']
      const normal = lista => lista.map(p => Object.fromEntries(chaves.map(k => [k, p[k] || null])))
      assert.deepEqual(normal(cenario.puts[0].passos), normal(PASSOS))
    })

    for (const [campo, extra, mensagem] of [
      ['titulo', { titulo: '' }, 'Todo passo precisa de título'],
      ['seletor', { seletor: '' }, 'item da tela identificado'],
      ['confirmacao', { modo_avanco_interacao: 'ao_aparecer_elemento' }, 'precisam do seletor de confirmação'],
    ]) {
      await caso(`${largura} ativo, passo 2 (não selecionado) sem ${campo}: seleciona, abre e foca`, async () => {
        await abrir({ rota: EDITAR, largura, dados: tour({ ativo: true, passos: [passo(1), passo(2, extra)] }) })
        assert.ok((await passoAtual()).includes('Passo cadastrado 1'))
        await clicar(botao('Revisar e salvar'), 'revisar')
        await esperar(`[...document.querySelectorAll('[role=alert]')].some(e => e.textContent.includes(${JSON.stringify(mensagem)}))`, 'alerta')
        await focoVisivel(`tour-passo-${campo}`)
        await esperar(`document.querySelectorAll('[aria-label="Lista de passos"] button[type=button]')[1].getAttribute('aria-current') === 'step'`, 'passo 2 selecionado')
        assert.equal(await aberto(), campo !== 'titulo')
        await foto(`${largura}-5-erro-${campo}`)
        if (campo !== 'titulo') {
          const item = await itemDaLista(2)
          assert.equal(item.titulo, 'Passo pendente', 'lista diz configurado com pendência')
          assert.ok(!item.texto.includes('Item da tela informado'), `lista diz concluído: ${item.texto}`)
          assert.ok(!(await js(`document.querySelector('[aria-label="Editor do passo 2"]').textContent`)).includes('Item da tela informado'))
        }
        await semEstouro(largura, `erro ${campo}`)
        assert.ok(!(await js('document.body.textContent')).includes('Confirmar salvamento'))
        semGravacao()
      })
    }

    await caso(`${largura} autorização recusada (403): role=alert e nenhuma abertura`, async () => {
      await abrir({ rota: EDITAR, largura })
      await clicar(botao('Editar fluxo'), 'painel')
      await clicar(`document.querySelector('#tour-gravador-integrado button.bg-secondary')`, 'iniciar')
      await esperar(`[...document.querySelectorAll('[role=alert]')].some(e => e.textContent.includes('Acesso negado nesta conta fictícia.'))`, 'alerta 403')
      assert.equal(await js('window.__abertas.length'), 0)
      assert.equal(await js('window.__abas.every(a => a.closed)'), true, 'aba em branco ficou aberta')
      assert.ok(!(await js('document.body.textContent')).includes('Gravador aberto em nova aba'))
      await js(`document.querySelector('#tour-gravador-integrado [role=alert]').scrollIntoView({ block: 'center' })`)
      await foto(`${largura}-6-recusa`)
      await semEstouro(largura, 'recusa')
      semGravacao()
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
