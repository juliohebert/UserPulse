// UXR-07A: prova de browser local do "Criar Tour exclusivo". Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/uxr07a-visual.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Sem dependências novas: Vite do próprio web/ + Chrome do sistema via CDP por pipe.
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

const saida = mkdtempSync(join(tmpdir(), 'uxr07a-'))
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
const sistema = (t, k, nome) => ({
  id: `${t}-sis-${k}`, nome: `Tenant ${t.toUpperCase()} · Sistema ${nome}`, slug: `${t}-${k}`, descricao: null,
  identificador: `${t}-${k}`, url_base: null, ativo: true, padrao: false, dominios: [], central_ajuda: false,
  criado_em: AGORA, atualizado_em: AGORA,
})
const catalogo = t => [sistema(t, 'alfa', 'Alfa'), sistema(t, 'beta', 'Beta')]
const usuario = (t, nivelTours) => ({
  id: `${t}-user`, nome: 'Pessoa Fictícia', email: `${t}@exemplo.invalid`, role: 'ADMIN', ativo: true,
  senha_temporaria: false, precisa_trocar_senha: false, permissoes_personalizadas: true,
  permissoes_efetivas: { CAMPANHAS: 'GERENCIAR', TOURS: nivelTours, JORNADAS: 'GERENCIAR', CONFIGURACOES: 'NENHUM', REGUA_FEEDBACK: 'NENHUM' },
  criado_em: AGORA, atualizado_em: AGORA,
  tenant: {
    id: `tenant-${t}`, codigo: 1, nome: `Tenant Fictício ${t.toUpperCase()}`, slug: t, public_key: `ficticia-${t}`,
    status: 'ATIVO', trial_fim: null, licenca_fim: null, situacao_comercial: 'licenca_ativa',
    trial_dias_restantes: null, tolerancia_dias_restantes: null, plano: null,
  },
})
const jornada = vinculado => ({
  id: 'jornada-ficticia', titulo: 'Jornada fictícia', slug: 'jornada-ficticia', descricao: null, ativo: false,
  sistema_id: vinculado?.id ?? null, sistema: vinculado ?? null, atualizado_em: AGORA, criado_em: AGORA,
  blocos: [{
    id: 'bloco-1', titulo: 'Pacote fictício', descricao: null, obrigatorio: true, ativo: true,
    etapas: [{ id: 'etapa-1', titulo: 'Etapa fictícia', descricao: null, tipo: 'tour', tour_id: null, campanha_id: null, url: null, texto_cta: null, abrir_nova_aba: true, obrigatoria: true, ativo: true }],
  }],
})

// ---------- Página ----------
let cenario
let pagina
let respostaPrompt // string = aceita com o texto; null = cancela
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
  if (rota === 'GET /auth/me') return json(sessionId, requestId, cenario.usuario)
  if (rota === 'GET /sistemas') {
    return cenario.falhaSistemas ? json(sessionId, requestId, { erro: 'falha simulada' }, 500) : json(sessionId, requestId, cenario.sistemas)
  }
  if (rota === 'GET /jornadas/jornada-ficticia') return json(sessionId, requestId, cenario.jornada)
  if (rota === 'GET /jornadas' || rota === 'GET /tours' || rota === 'GET /campanhas') return json(sessionId, requestId, [])
  if (rota === 'GET /billing/planos-disponiveis') return json(sessionId, requestId, [])
  if (rota === 'POST /tours') {
    const corpo = JSON.parse(request.postData)
    cenario.posts.push(corpo)
    return json(sessionId, requestId, { ...corpo, id: `tour-novo-${cenario.posts.length}`, _count: { passos: 0 } }, 201)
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
    cdp('Page.handleJavaScriptDialog', params.type === 'prompt'
      ? { accept: respostaPrompt !== null, promptText: respostaPrompt ?? '' }
      : { accept: true }, sessionId).catch(e => problemas.push(e.message))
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

const CRIAR = '+ Criar Tour exclusivo desta Jornada'
const botao = texto => `[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(texto)}))`
const porRotulo = r => `document.querySelector('button[aria-label=${JSON.stringify(r)}]')`
const STATUS = `(${botao(CRIAR)})?.parentElement.querySelector('[role=status]')?.textContent ?? ''`
// setTimeout: window.prompt bloqueia a avaliação se o clique for síncrono.
const clicar = async (expr, rotulo) => {
  await esperar(`!!(${expr}) && !(${expr}).disabled`, rotulo)
  await js(`(() => { const el = ${expr}; setTimeout(() => el.click(), 0) })()`)
  await pausa(150)
}
const digitar = (expr, valor) => js(`(() => { const el = ${expr}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(valor)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
const habilitado = () => js(`!(${botao(CRIAR)}).disabled`)
const TITULO_JORNADA = `document.querySelector('input[placeholder="Ex: Primeiros passos na agenda"]')`
const TITULO_ETAPA = `document.querySelector('input[placeholder="Ex: Conheça a agenda"]')`

async function abrir({ t = 'a', vinculado = null, sistemas = catalogo(t), nivelTours = 'GERENCIAR', falhaSistemas = false, largura = 1440 } = {}) {
  if (pagina) await cdp('Target.closeTarget', { targetId: pagina.targetId })
  cenario = { usuario: usuario(t, nivelTours), jornada: jornada(vinculado), sistemas, falhaSistemas, posts: [], chamadas: [] }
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
  await cdp('Page.navigate', { url: `${origem}/jornadas/jornada-ficticia/editar` }, sessionId)
  await esperar(`!!(${TITULO_JORNADA})`, 'editor da Jornada')
  // Rascunho sujo antes de criar o Tour.
  await digitar(TITULO_JORNADA, 'Rascunho local não salvo')
  await clicar(botao('Etapa 1 ·'), 'etapa na estrutura')
  await esperar(`!!(${TITULO_ETAPA})`, 'painel da etapa')
  await digitar(TITULO_ETAPA, 'Etapa editada sem salvar')
}

async function conferirRascunho() {
  assert.equal(await js(`(${TITULO_ETAPA}).value`), 'Etapa editada sem salvar')
  assert.ok((await js(`document.body.textContent`)).includes('Rascunho local não salvo'), 'título da Jornada perdido')
  assert.equal(await js(`location.pathname`), '/jornadas/jornada-ficticia/editar')
  assert.ok(!cenario.chamadas.some(c => /^(PUT|PATCH|DELETE) /.test(c) || c === 'POST /jornadas'), 'a Jornada foi gravada sem pedido')
}

async function criarEConferir(identificador) {
  const antes = cenario.posts.length
  respostaPrompt = null
  await clicar(botao(CRIAR), 'botão criar')
  assert.equal(cenario.posts.length, antes, 'cancelar o título não pode criar')
  await conferirRascunho()
  respostaPrompt = 'Tour fictício novo'
  await clicar(botao(CRIAR), 'botão criar')
  await esperar(`(${porRotulo('Tour guiado')}).textContent.includes('Tour fictício novo')`, 'Tour selecionado na etapa')
  assert.equal(cenario.posts.length, antes + 1, 'exatamente um POST')
  const p = cenario.posts.at(-1)
  assert.equal(p.sistema, identificador)
  assert.equal(p.titulo, 'Tour fictício novo')
  assert.deepEqual([p.ativo, p.permite_autonomo, p.permite_jornada, p.passos], [false, false, true, []])
  assert.ok(!('tenant_id' in p), 'o cliente não envia tenant')
  await conferirRascunho()
}

async function escolher(nomeSistema) {
  await clicar(porRotulo('Sistema do novo Tour'), 'seletor de sistema')
  await clicar(`[...document.querySelectorAll('div.fixed button')].find(b => b.textContent.includes(${JSON.stringify(nomeSistema)}))`, nomeSistema)
}

const semPicker = async () => assert.equal(await js(`!!(${porRotulo('Sistema do novo Tour')})`), false)
const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  console.log(...resultados.at(-1))
}

try {
  for (const t of ['a', 'b']) {
    await caso(`tenant ${t.toUpperCase()}: Jornada no sistema Beta`, async () => {
      await abrir({ t, vinculado: catalogo(t)[1] })
      await esperar(`(${STATUS}).includes('Sistema Beta')`, 'destino Beta')
      await semPicker()
      await criarEConferir(`${t}-beta`)
    })
  }

  await caso('Cancelar a Jornada: pede descarte e "Continuar editando" mantém o rascunho', async () => {
    await abrir({ vinculado: catalogo('a')[1] })
    await criarEConferir('a-beta')
    await clicar(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancelar')`, 'Cancelar')
    await clicar(botao('Continuar editando'), 'diálogo de descarte')
    await conferirRascunho()
    assert.ok((await js(`(${porRotulo('Tour guiado')}).textContent`)).includes('Tour fictício novo'))
  })

  await caso('Todos com 2 ativos: exige escolha explícita', async () => {
    await abrir()
    await esperar(`(${STATUS}).includes('Escolha o sistema')`, 'pedido de escolha')
    assert.equal(await habilitado(), false)
    await escolher('Sistema Beta')
    assert.equal(await habilitado(), true)
    await criarEConferir('a-beta')
  })

  await caso('Todos com 1 ativo: usa esse, sem seletor', async () => {
    await abrir({ sistemas: [catalogo('a')[1]] })
    await esperar(`(${STATUS}).includes('Sistema Beta')`, 'destino único')
    await semPicker()
    await criarEConferir('a-beta')
  })

  await caso('Todos sem ativos: identificador legado "aplicacao", avisado na tela', async () => {
    await abrir({ sistemas: [] })
    await esperar(`(${STATUS}).includes('aplicacao')`, 'aviso do identificador provisório')
    await criarEConferir('aplicacao')
  })

  await caso('Sistema da Jornada inativo: não cria nem cai em outro', async () => {
    await abrir({ vinculado: { ...catalogo('a')[1], ativo: false }, sistemas: [catalogo('a')[0]] })
    await esperar(`(${STATUS}).includes('inativo ou indisponível')`, 'aviso de inativo')
    assert.equal(await habilitado(), false)
    assert.equal(cenario.posts.length, 0)
  })

  await caso('Falha do catálogo: bloqueia, preserva rascunho e recupera ao tentar de novo', async () => {
    await abrir({ vinculado: catalogo('a')[1], falhaSistemas: true })
    await esperar(`(${STATUS}).includes('catálogo de sistemas não está disponível')`, 'aviso de falha')
    assert.equal(await habilitado(), false)
    assert.equal(cenario.posts.length, 0)
    cenario.falhaSistemas = false
    await clicar(botao('Tentar carregar os sistemas novamente'), 'tentar de novo')
    await esperar(`(${STATUS}).includes('Sistema Beta')`, 'catálogo recuperado')
    await conferirRascunho()
    await criarEConferir('a-beta')
  })

  await caso('Sem permissão de gerenciar Tours: sem botão e sem POST', async () => {
    await abrir({ nivelTours: 'VISUALIZAR', vinculado: catalogo('a')[1] })
    await esperar(`document.body.textContent.includes('Você não tem permissão para criar Tours inline')`, 'aviso RBAC')
    assert.equal(await js(`!!(${botao(CRIAR)})`), false)
    await semPicker()
    assert.equal(cenario.posts.length, 0)
  })

  for (const largura of [375, 768, 1440]) {
    await caso(`responsivo ${largura}px: seletor, botão e aviso sem estouro`, async () => {
      await abrir({ largura })
      await esperar(`(${STATUS}).includes('Escolha o sistema')`, 'pedido de escolha')
      await js(`(${botao(CRIAR)}).scrollIntoView({ block: 'center' })`)
      const foto = await cdp('Page.captureScreenshot', { format: 'png' }, pagina.sessionId)
      writeFileSync(join(saida, `jornada-${largura}.png`), Buffer.from(foto.data, 'base64'))
      const m = await js(`(() => {
        const caixa = e => { const r = e.getBoundingClientRect(); return { esq: r.left, dir: r.right, alt: r.height } }
        const b = ${botao(CRIAR)}
        return { janela: innerWidth, doc: document.documentElement.scrollWidth,
          botao: caixa(b), aviso: caixa(b.parentElement.querySelector('[role=status]')), picker: caixa(${porRotulo('Sistema do novo Tour')}) }
      })()`)
      assert.equal(m.janela, largura)
      assert.ok(m.doc <= largura, `rolagem horizontal: ${m.doc} > ${largura}`)
      for (const k of ['botao', 'aviso', 'picker']) assert.ok(m[k].esq >= 0 && m[k].dir <= largura, `${k} fora da tela`)
      assert.ok(m.botao.alt >= 44, `alvo de toque: ${m.botao.alt}px`)
      await escolher('Sistema Beta')
      await criarEConferir('a-beta')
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
