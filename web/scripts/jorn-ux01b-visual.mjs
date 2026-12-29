// JORN-UX-01B: prova de browser local de "gravar o Tour da etapa e voltar". Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/jorn-ux01b-visual.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Sem dependências novas: Vite do próprio web/ + Chrome do sistema via CDP por pipe (base: jorn-ux01a-visual.mjs).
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

const saida = mkdtempSync(join(tmpdir(), 'jorn-ux01b-'))
process.chdir(web) // tailwind.config usa caminhos relativos
const { createServer } = await import(pathToFileURL(viteJs))
const react = (await import(pathToFileURL(reactJs))).default
const vite = await createServer({
  root: web, configFile: false, envDir: mkdtempSync(join(saida, 'env-')), cacheDir: join(saida, 'vite-cache'),
  plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 5203, hmr: false },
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
const sistema = t => ({
  id: `${t}-sis`, nome: `Sistema ${t.toUpperCase()}`, slug: `${t}-app`, descricao: null, identificador: `${t}-app`,
  url_base: 'https://exemplo.invalid', ativo: true, padrao: false, dominios: [], central_ajuda: false, criado_em: AGORA, atualizado_em: AGORA,
})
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
const passo = i => ({ id: `p${i}`, titulo: `Passo ${i}`, descricao: null, seletor_tipo: 'data_cy', seletor: 'alvo', tooltip_posicao: 'auto' })
const tour = (t, id, titulo, totalPassos) => ({
  id, slug: id, titulo, descricao: null, sistema: `${t}-app`, modo_identificacao: 'sistema_tela', tela: null, data_cy: null,
  url_contem: null, prioridade: 0, ativo: false, permite_autonomo: false, permite_jornada: true, publico_geral: true,
  gatilhos: [], frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, segmentacao_regras: null,
  criado_em: AGORA, atualizado_em: AGORA, _count: { passos: totalPassos },
  passos: Array.from({ length: totalPassos }, (_, i) => passo(i + 1)),
})
const etapa = (n, tourId) => ({
  id: `etapa-${n}`, titulo: `Etapa ficticia ${n}`, descricao: null, tipo: 'tour', tour_id: tourId, campanha_id: null,
  url: null, texto_cta: null, abrir_nova_aba: true, obrigatoria: true, ativo: true,
})
const jornada = tourId => ({
  id: 'jornada-ficticia', titulo: 'Jornada ficticia', slug: 'jornada-ficticia', descricao: null, ativo: false,
  sistema_id: null, sistema: null, atualizado_em: AGORA, criado_em: AGORA,
  blocos: [{ id: 'bloco-1', titulo: 'Pacote ficticio', descricao: null, obrigatorio: true, ativo: true, etapas: [etapa(1, tourId), etapa(2, null)] }],
})

// ---------- Página ----------
let cenario
let pagina
let respostaPrompt = 'Tour ficticio novo' // null = cancela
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
  // Resposta retida até o caso chamar liberar().
  if (cenario.segurar.has(rota)) await new Promise(ok => cenario.retidas.push(ok))
  const responder = (corpo, status) => json(sessionId, requestId, corpo, status)
  if (rota === 'GET /auth/me') return responder(cenario.usuario)
  if (rota === 'GET /sistemas') return responder([sistema(cenario.t)])
  if (rota === 'GET /catalogo-telas') return responder([])
  if (rota === 'GET /jornadas') return responder([])
  if (rota === 'GET /jornadas/jornada-ficticia') return responder(cenario.jornada)
  if (rota === 'GET /tours') return cenario.falhaTours ? responder({ erro: 'falha simulada' }, 500) : responder(cenario.tours)
  if (rota === 'GET /tours/tour-vazio') return responder(cenario.tours.find(x => x.id === 'tour-vazio'))
  if (rota === 'GET /campanhas') return responder([])
  if (rota === 'GET /billing/planos-disponiveis') return responder([])
  if (rota === 'GET /notificacoes/contagem') return responder({ nao_lidas: 0 })
  if (rota === 'POST /tours') {
    const corpo = JSON.parse(request.postData)
    cenario.posts.push(corpo)
    const novo = { ...tour(cenario.t, `tour-novo-${cenario.posts.length}`, corpo.titulo, 0), sistema: corpo.sistema }
    cenario.tours = [...cenario.tours, novo]
    return responder(novo, 201)
  }
  // Fail closed: nada fora da lista passa (inclusive qualquer gravação da Jornada), e a execução falha.
  problemas.push(`rota não simulada: ${rota}`)
  return responder({ erro: 'rota não simulada' }, 501)
}

ouvintes.push(({ method, params, sessionId }) => {
  if (sessionId !== pagina?.sessionId) return
  if (method === 'Fetch.requestPaused') atender(params, sessionId).catch(e => { if (!/Invalid InterceptionId/.test(e.message)) problemas.push(e.message) })
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção na página: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
  if (method === 'Page.javascriptDialogOpening') {
    cdp('Page.handleJavaScriptDialog', { accept: respostaPrompt !== null, promptText: respostaPrompt ?? '' }, sessionId).catch(e => problemas.push(e.message))
  }
})

const pausa = ms => new Promise(r => setTimeout(r, ms))
async function js(expressao, gesto = false) {
  const r = await cdp('Runtime.evaluate', { expression: expressao, returnByValue: true, awaitPromise: true, userGesture: gesto }, pagina.sessionId)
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
const escolher = async (rotulo, opcao) => {
  await clicar(porRotulo(rotulo), rotulo)
  await clicar(`[...document.querySelectorAll('div.fixed button')].find(b => b.textContent.includes(${JSON.stringify(opcao)}))`, opcao)
}
const CRIAR = '+ Criar Tour exclusivo desta Jornada'
const ATUALIZAR = `[...document.querySelectorAll('button')].find(b => /Atualizar lista de|Atualizando/.test(b.textContent))`
const CTA = q('a[target="_blank"][href^="/tours/"]')
const TITULO_ETAPA = q('input[data-campo="etapa-titulo"]')
const contar = rota => cenario.chamadas.filter(c => c === rota).length
const contem = async (trecho, esperado = true) => assert.equal((await js('document.body.textContent')).includes(trecho), esperado, `${esperado ? 'faltou' : 'sobrou'} na tela: ${trecho}`)
const liberar = () => { cenario.segurar.clear(); cenario.retidas.splice(0).forEach(ok => ok()) }
const abrirEtapa = n => clicar(botao(`Etapa ficticia ${n}`), `etapa ${n}`)

async function abrirPagina(rota, largura) {
  if (pagina) await cdp('Target.closeTarget', { targetId: pagina.targetId })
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
}

function novoCenario({ t = 'a', nivelTours = 'GERENCIAR', tourId = 'tour-vazio', falhaTours = false } = {}) {
  cenario = {
    t, usuario: usuario(t, nivelTours), jornada: jornada(tourId), falhaTours,
    tours: [tour(t, 'tour-vazio', 'Tour sem passos', 0), tour(t, 'tour-ok', 'Tour com passos', 2)],
    posts: [], chamadas: [], segurar: new Set(), retidas: [],
  }
  respostaPrompt = 'Tour ficticio novo'
}

// Abre o editor com a etapa 1 selecionada e um rascunho sujo, marcado para detectar recarga da página.
async function abrir({ largura = 1366, etapaInicial = 1, ...dados } = {}) {
  novoCenario(dados)
  await abrirPagina('/jornadas/jornada-ficticia/editar', largura)
  await abrirEtapa(etapaInicial)
  await esperar(`!!(${TITULO_ETAPA})`, 'painel da etapa')
  await digitar(TITULO_ETAPA, 'Etapa editada sem salvar')
  await js('window.__semRecarga = true')
}

async function conferirRascunho() {
  assert.equal(await js('window.__semRecarga'), true, 'a página foi recarregada')
  assert.equal(await js('location.pathname'), '/jornadas/jornada-ficticia/editar')
  await contem('Etapa editada sem salvar')
  assert.ok(!cenario.chamadas.some(c => /^(PUT|PATCH|DELETE) /.test(c) || c === 'POST /jornadas'), 'a Jornada foi gravada sem pedido')
}

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  cenario && liberar()
  console.log(...resultados.at(-1))
}

try {
  for (const t of ['a', 'b']) {
    await caso(`tenant ${t.toUpperCase()}: gravar em nova aba sem opener e atualizar sem perder o rascunho`, async () => {
      await abrir({ t })
      await esperar(`(${CTA})?.textContent.includes('Gravar passos')`, 'CTA de gravação')
      assert.deepEqual(await js(`[(${CTA}).getAttribute('href'), (${CTA}).rel]`), ['/tours/tour-vazio/editar?gravar=1', 'noopener noreferrer'])
      await contem('o tour ainda não tem passos.')
      await js(`(${CTA}).click()`, true)
      let aba
      for (let i = 0; i < 100 && !aba; i++) {
        aba = (await cdp('Target.getTargets')).targetInfos.find(x => x.type === 'page' && x.url.includes('/tours/tour-vazio/editar?gravar=1'))
        await pausa(50)
      }
      assert.ok(aba, 'a nova aba não abriu')
      assert.equal(aba.canAccessOpener, false)
      await cdp('Target.closeTarget', { targetId: aba.targetId })
      // Simula o que a pessoa salvou na outra aba.
      cenario.tours = [tour(t, 'tour-vazio', 'Tour sem passos', 3), tour(t, 'tour-ok', 'Tour com passos', 2)]
      const antes = [contar('GET /tours'), contar('GET /campanhas'), contar('GET /jornadas/jornada-ficticia')]
      await js(`window.dispatchEvent(new Event('focus'))`)
      await pausa(300)
      assert.equal(contar('GET /tours'), antes[0], 'foco não deve ler de novo')
      await clicar(ATUALIZAR, 'atualizar')
      await esperar(`(${CTA})?.textContent.includes('Editar passos')`, 'CTA de edição')
      assert.deepEqual([contar('GET /tours'), contar('GET /campanhas'), contar('GET /jornadas/jornada-ficticia')], [antes[0] + 1, antes[1] + 1, antes[2]])
      await contem('o tour ainda não tem passos.', false)
      await contem('Listas atualizadas.')
      await conferirRascunho()
    })
  }

  await caso('clique repetido durante a atualização lê uma única vez', async () => {
    await abrir()
    await esperar(`!!(${CTA})`, 'CTA')
    const antes = contar('GET /tours')
    cenario.segurar.add('GET /tours')
    for (let i = 0; i < 3; i++) await clicar(ATUALIZAR, 'atualizar')
    assert.equal(contar('GET /tours'), antes + 1)
    assert.equal(await js(`(${ATUALIZAR}).getAttribute('aria-disabled')`), 'true')
    liberar()
    await esperar(`document.body.textContent.includes('Listas atualizadas.')`, 'fim da atualização')
    await conferirRascunho()
  })

  await caso('falha ao atualizar mantém a lista e o rascunho; tentar de novo recupera', async () => {
    await abrir({ tourId: 'tour-ok' })
    await esperar(`(${CTA})?.textContent.includes('Editar passos')`, 'CTA')
    cenario.falhaTours = true
    await clicar(ATUALIZAR, 'atualizar')
    await esperar(`document.body.textContent.includes('Não foi possível atualizar.')`, 'aviso de falha')
    await contem('Tour com passos')
    assert.ok(await js(`(${CTA}).textContent.includes('Editar passos')`))
    cenario.falhaTours = false
    await clicar(ATUALIZAR, 'atualizar de novo')
    await esperar(`document.body.textContent.includes('Listas atualizadas.')`, 'recuperação')
    await conferirRascunho()
  })

  await caso('catálogo indisponível na abertura: não afirma passos; atualizar recupera', async () => {
    await abrir({ falhaTours: true })
    await esperar(`(${CTA})?.textContent.includes('Gravar ou editar passos')`, 'CTA neutro')
    cenario.falhaTours = false
    await clicar(ATUALIZAR, 'atualizar')
    await esperar(`(${CTA})?.textContent.includes('Gravar passos')`, 'CTA com catálogo')
    await conferirRascunho()
  })

  await caso('criar: cancelar não cria; criar vincula e oferece gravar', async () => {
    await abrir({ etapaInicial: 2 })
    assert.equal(await js(`!!(${CTA})`), false)
    respostaPrompt = null
    await clicar(botao(CRIAR), 'criar')
    assert.equal(cenario.posts.length, 0)
    respostaPrompt = 'Tour ficticio novo'
    await clicar(botao(CRIAR), 'criar')
    await esperar(`(${CTA})?.getAttribute('href') === '/tours/tour-novo-1/editar?gravar=1'`, 'CTA do novo tour')
    assert.ok(await js(`(${CTA}).textContent.includes('Gravar passos')`))
    assert.equal(cenario.posts.length, 1)
    await conferirRascunho()
  })

  await caso('criação lenta: um POST, mover/excluir pausados e vínculo na etapa do clique', async () => {
    await abrir({ etapaInicial: 2 })
    cenario.segurar.add('POST /tours')
    await esperar(`!!(${botao(CRIAR)}) && !(${botao(CRIAR)}).disabled`, 'criar habilitado')
    await js(`(() => { const b = ${botao(CRIAR)}; setTimeout(() => { b.click(); b.click() }, 0) })()`)
    await esperar(`document.body.textContent.includes('mover e excluir voltam')`, 'ordem pausada')
    for (const r of ['Mover etapa 2 do pacote 1 para cima', 'Remover etapa 2 do pacote 1', 'Remover etapa 1 do pacote 1', 'Remover pacote 1']) {
      assert.equal(await js(`(${porRotulo(r)}).disabled`), true, `${r} deveria estar pausado`)
    }
    await abrirEtapa(1) // trocar a seleção não muda o alvo
    liberar()
    await esperar(`!document.body.textContent.includes('mover e excluir voltam')`, 'fim da criação')
    assert.equal(contar('POST /tours'), 1)
    assert.ok((await js(`(${CTA}).getAttribute('href')`)).includes('tour-vazio'), 'etapa 1 foi alterada')
    await clicar(botao('Etapa editada sem salvar'), 'etapa 2 (renomeada no rascunho)')
    await esperar(`(${CTA})?.getAttribute('href') === '/tours/tour-novo-1/editar?gravar=1'`, 'vínculo na etapa 2')
  })

  await caso('etapa mudou durante a criação: não vincula e orienta', async () => {
    await abrir({ etapaInicial: 2 })
    cenario.segurar.add('POST /tours')
    await clicar(botao(CRIAR), 'criar')
    await escolher('Tipo da etapa', 'Link externo')
    liberar()
    await esperar(`document.body.textContent.includes('foi criado como rascunho, mas não foi vinculado')`, 'aviso')
    await escolher('Tipo da etapa', 'Tour guiado')
    assert.equal(await js(`!!(${CTA})`), false, 'o tour não podia ter sido vinculado')
    await conferirRascunho()
  })

  for (const nivelTours of ['VISUALIZAR', 'NENHUM']) {
    await caso(`Tours ${nivelTours}: sem gravar nem criar`, async () => {
      await abrir({ nivelTours })
      assert.equal(await js(`!!(${CTA})`), false)
      assert.equal(await js(`!!(${botao(CRIAR)})`), false)
      assert.equal(await js(`!!(${botao('Atualizar lista de tours')})`), nivelTours === 'VISUALIZAR')
      if (nivelTours === 'NENHUM') assert.equal(contar('GET /tours'), 0)
      assert.equal(cenario.posts.length, 0)
    })
  }

  for (const largura of [390, 768, 1366, 1680]) {
    await caso(`responsivo ${largura}px: botões visíveis, sem rolagem lateral`, async () => {
      await abrir({ largura })
      await esperar(`!!(${CTA})`, 'CTA')
      await js(`(${CTA}).scrollIntoView({ block: 'center' })`)
      const m = await js(`(() => {
        const caixa = e => { const r = e.getBoundingClientRect(); return { esq: r.left, dir: r.right, alt: r.height } }
        return { janela: innerWidth, doc: document.documentElement.scrollWidth, cta: caixa(${CTA}), atualizar: caixa(${ATUALIZAR}) }
      })()`)
      assert.equal(m.janela, largura)
      assert.ok(m.doc <= largura, `rolagem horizontal: ${m.doc} > ${largura}`)
      for (const k of ['cta', 'atualizar']) {
        assert.ok(m[k].esq >= 0 && m[k].dir <= largura, `${k} fora da tela`)
        assert.ok(m[k].alt >= 44, `alvo de toque de ${k}: ${m[k].alt}px`)
      }
      const foto = await cdp('Page.captureScreenshot', { format: 'png' }, pagina.sessionId)
      writeFileSync(join(saida, `jornada-${largura}.png`), Buffer.from(foto.data, 'base64'))
    })
  }

  await caso('destino: Tour sem passos abre como gravação', async () => {
    novoCenario()
    await abrirPagina('/tours/tour-vazio/editar?gravar=1', 1366)
    await esperar(`!!(${botao('Iniciar gravação no sistema')})`, 'painel de gravação')
    await contem('Gravar fluxo no sistema')
    await contem('passo deste tour', false)
  })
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
