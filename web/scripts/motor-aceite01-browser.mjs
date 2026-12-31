// MOTOR-ACEITE-01: prova ponta a ponta Tour/Jornada no navegador. Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/motor-aceite01-browser.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Painel REAL (Vite do web/) + widget.js REAL num host fictício, no mesmo Chrome: nova aba, área de transferência e
// cliques de mouse de verdade. Sem banco, backend, .env ou rede externa. Aceite: docs/operacao/aceite-motor-01.md
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { AGORA, abrirChrome, criarAba, naoExecutado, pausa, sistema, subirHost, usuario } from './motor-aceite01/apoio.mjs'

const web = fileURLToPath(new URL('..', import.meta.url))
const viteJs = join(web, 'node_modules/vite/dist/node/index.js')
const reactJs = join(web, 'node_modules/@vitejs/plugin-react/dist/index.js')
if (!existsSync(viteJs) || !existsSync(reactJs)) naoExecutado(`dependências ausentes em ${web}`)

const saida = mkdtempSync(join(tmpdir(), 'motor-aceite01-'))
const SENTINELA = 'Zuleica Sentinela 98765-4321'
const ALVO_UNICO = process.env.ACEITE_ALVO_UNICO === '1'
const PROIBIDO = /zuleica|sentinela|98765|maria|souza/i

// ---------- Vite + validadores reais do servidor (Prisma e guardas substituídos: nada toca banco nem .env) ----------
process.chdir(web)
const { createServer } = await import(pathToFileURL(viteJs))
const react = (await import(pathToFileURL(reactJs))).default
const substitutos = {
  name: 'sem-banco', enforce: 'pre',
  resolveId: (id, de) => de?.includes('/server/src/') && /^@prisma\/client$|\/(prisma|tenantGuards)$/.test(id) ? '\0sem-banco' : null,
  load: id => id === '\0sem-banco' ? 'export default {}; export const Prisma = {}' : null,
}
const vite = await createServer({
  root: web, configFile: false, envDir: mkdtempSync(join(saida, 'env-')), cacheDir: join(saida, 'vite-cache'),
  plugins: [substitutos, react()], logLevel: 'error', server: { host: '127.0.0.1', port: 5204, hmr: false, fs: { allow: [join(web, '..')] } },
})
await vite.listen()
const origem = `http://127.0.0.1:${vite.httpServer.address().port}`
const { validarPassos, normalizarPassoTour } = await vite.ssrLoadModule(join(web, '../server/src/controllers/tours.ts'))

// ---------- "Servidor" em memória, compartilhado entre painel e widget ----------
let banco // { tours, jornadas, autorizacoes, eventos, corposPainel }
const problemas = []
const novoBanco = () => ({ tours: [], jornadas: [], autorizacoes: new Map(), eventos: [], corposPainel: [] })
const futuro = () => new Date(Date.now() + 3_600_000).toISOString()

// Formato de controllers/widget/autorizacao.ts.
function apiWidget(metodo, rota, corpo) {
  if (rota === '/api/widget/autorizacao/tour') {
    const pedido = banco.autorizacoes.get(corpo.token)
    assert.ok(pedido, 'token desconhecido no resgate')
    const { modo, titulo, descricao, prioridade, tour_existente, passos } = pedido
    return {
      modo, sistema: 'a-app', expira_em: futuro(),
      rascunho: { titulo, descricao, prioridade, tour_existente, passos },
      ...(modo === 'gravador' && { sessao: { token: 'sessao.ficticia', expira_em: futuro() }, navegacao: true, alvo_unico: ALVO_UNICO }),
    }
  }
  if (rota === '/api/widget/autorizacao/tour/retomar') return { modo: 'gravador', sistema: 'a-app', expira_em: futuro(), navegacao: true, alvo_unico: ALVO_UNICO }
  // Formato e filtro de elegibilidade de controllers/widget/jornadas.ts (só jornada ativa; tour com passos e seletores).
  if (rota === '/api/widget/jornadas') {
    return banco.jornadas.filter(j => j.ativo).map(j => ({
      ...j,
      blocos: j.blocos.filter(b => b.ativo).map(b => ({
        ...b,
        etapas: b.etapas.map(e => ({ ...e, status: 'pendente', tour: banco.tours.find(t => t.id === e.tour_id) }))
          .filter(e => e.ativo && e.tour?.passos.length && e.tour.passos.every(p => p.navegacao?.rota || p.seletor.trim())),
        progresso: { concluido: false, etapas_concluidas: 0, etapas_total: b.etapas.length },
      })),
      progresso: { concluida: false, blocos_concluidos: 0, blocos_total: j.blocos.length },
    }))
  }
  if (rota === '/api/widget/tour/evento' || rota === '/api/widget/jornada/evento') { banco.eventos.push(corpo); return { ok: true } }
  if (/\/(candidatas)$/.test(rota) || rota === '/api/widget/tour/candidatas') return []
  if (rota === '/api/widget/aparencia' || rota === '/api/widget/central' || rota === '/api/widget/campanha' || rota === '/api/widget/tour') return {}
  return undefined // fail closed
}
const host = await subirHost(apiWidget)

function apiPainel(metodo, rota, corpo) {
  const rotaId = `${metodo} ${rota}`
  if (rotaId === 'GET /auth/me') return usuario
  if (rotaId === 'GET /sistemas') return [sistema(host.origem)]
  if (['GET /catalogo-telas', 'GET /campanhas', 'GET /billing/planos-disponiveis'].includes(rotaId)) return []
  if (rotaId === 'GET /notificacoes/contagem') return { nao_lidas: 0 }
  if (rotaId === 'GET /jornadas') return banco.jornadas
  if (rotaId === 'GET /tours/recursos') return { alvo_unico: ALVO_UNICO }
  if (rotaId === 'GET /tours') return banco.tours
  if (/^GET \/tours\?/.test(rotaId)) return { items: banco.tours, total: banco.tours.length, page: 1, pageSize: 10, sistemas: [] }
  if (rotaId === 'POST /tours/autorizacao') {
    banco.corposPainel.push(corpo)
    const token = `tk.${banco.autorizacoes.size + 1}`
    banco.autorizacoes.set(token, corpo)
    return { token, origin: corpo.url, expira_em: futuro() }
  }
  if (rotaId === 'POST /tours') {
    banco.corposPainel.push(corpo)
    const validado = validarPassos(corpo.passos, true) // validador REAL do servidor, com seletor obrigatório
    assert.equal(validado.erro, null, `servidor recusaria o tour: ${validado.erro}`)
    const tour = {
      ...corpo, id: `tour-${banco.tours.length + 1}`, slug: `tour-${banco.tours.length + 1}`, criado_em: AGORA, atualizado_em: AGORA,
      passos: validado.lista.map((p, i) => ({ id: `p${i}`, ...normalizarPassoTour(p, i) })),
    }
    tour._count = { passos: tour.passos.length }
    banco.tours.push(tour)
    return tour
  }
  const tour = rota.match(/^\/tours\/(tour-\d+)$/)
  if (metodo === 'GET' && tour) return banco.tours.find(t => t.id === tour[1])
  if (rotaId === 'POST /jornadas') {
    banco.corposPainel.push(corpo)
    const jornada = {
      ...corpo, id: 'jornada-1', slug: 'jornada-1', sistema: null, criado_em: AGORA, atualizado_em: AGORA,
      blocos: corpo.blocos.map((b, i) => ({ ...b, id: `bloco-${i + 1}`, etapas: b.etapas.map((e, n) => ({ ...e, id: `etapa-${n + 1}` })) })),
    }
    banco.jornadas.push(jornada)
    return jornada
  }
  if (metodo === 'GET' && rota === '/jornadas/jornada-1') return banco.jornadas[0]
  return undefined // fail closed
}

// ---------- Abas ----------
const chrome = await abrirChrome(saida)
const { cdp, ouvintes } = chrome
const externas = new Set()
const sessoesPainel = new Set()

ouvintes.push(({ method, params, sessionId }) => {
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
  if (method === 'Page.javascriptDialogOpening') {
    problemas.push(`diálogo inesperado: ${params.message}`)
    cdp('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  }
  if (method !== 'Fetch.requestPaused' || !sessoesPainel.has(sessionId)) return
  const { request, requestId } = params
  const url = new URL(request.url)
  const falhar = e => { if (!/Invalid InterceptionId/.test(e.message)) problemas.push(e.message) }
  if (url.origin !== origem) {
    externas.add(url.origin)
    return void cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId).catch(falhar)
  }
  if (!url.pathname.startsWith('/api/')) return void cdp('Fetch.continueRequest', { requestId }, sessionId).catch(falhar)
  let resposta, status = 200
  const rota = url.pathname.slice(4) + (url.pathname === '/api/tours' && url.search.includes('page=') ? url.search : '')
  try { resposta = apiPainel(request.method, rota, request.postData ? JSON.parse(request.postData) : null) } catch (e) { problemas.push(e.message); status = 500; resposta = { erro: e.message } }
  if (resposta === undefined) { problemas.push(`painel: rota não simulada ${request.method} ${rota}`); status = 501; resposta = { erro: 'não simulada' } }
  cdp('Fetch.fulfillRequest', {
    requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify(resposta)).toString('base64'),
  }, sessionId).catch(falhar)
})

async function anexar(targetId) {
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  for (const d of ['Page', 'Runtime']) await cdp(`${d}.enable`, {}, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  return criarAba(chrome, targetId, sessionId)
}
async function novaAba(url, { painel = false } = {}) {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const aba = await anexar(targetId)
  if (painel) {
    sessoesPainel.add(aba.sessionId)
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, aba.sessionId)
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.material-symbols-outlined{display:inline-block;width:1em;overflow:hidden;white-space:nowrap}'; document.head.append(s) })`,
    }, aba.sessionId)
  }
  await cdp('Page.navigate', { url }, aba.sessionId)
  return aba
}
// Aba que o PRÓPRIO painel abriu (window.open), no host fictício.
async function abaAbertaPeloPainel(conhecidas) {
  for (let i = 0; i < 200; i++) {
    const nova = (await cdp('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url.startsWith(host.origem) && !conhecidas.has(t.targetId))
    if (nova) { conhecidas.add(nova.targetId); return anexar(nova.targetId) }
    await pausa(50)
  }
  throw new Error('o painel não abriu o sistema em nova aba')
}
const foto = async (aba, nome) => writeFileSync(join(saida, `${nome}.png`), await aba.foto())

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) { resultados.push(['FALHOU', `${nome}: ${e.message}`]) }
  console.log(...resultados.at(-1))
  // Um caso que falha no meio não pode deixar aba do host aberta para o seguinte.
  for (const t of (await cdp('Target.getTargets')).targetInfos) {
    if (t.type === 'page' && t.url.startsWith(host.origem)) await cdp('Target.closeTarget', { targetId: t.targetId })
  }
}

// ---------- Etapas do criador ----------
const cy = n => `document.querySelector('[data-cy="${n}"]')`
const passosSessao = aba => aba.js(`JSON.parse(sessionStorage.getItem('userpulse:recorder:v2')).dados.passos`)
const cliquesHost = aba => aba.js(`JSON.parse(window.name || '[]')`)

async function iniciarGravacao(painel, abas) {
  await painel.frente()
  await painel.clicar('Gravar fluxo', { exato: true })
  await painel.clicar('Iniciar gravação no sistema')
  const gravador = await abaAbertaPeloPainel(abas)
  await gravador.frente()
  await gravador.esperar(`!!(${gravador.porTexto('Finalizar')})`, 'barra do gravador')
  await pausa(800)
  await gravador.js(`window.name = '[]'`)
  return gravador
}

async function gravar(gravador, { voltar, revisar }) {
  await gravador.clicarExpr(cy('btn-novo'), 'Novo cadastro')
  await gravador.digitar(cy('campo-nome'), 'campo Nome do cliente', SENTINELA)
  await gravador.clicarExpr(cy('menu-agenda'), 'menu Agenda') // o blur do campo dispara o change
  await gravador.esperar(`location.pathname === '/app/agenda'`, 'ida')
  await gravador.clicarExpr(cy('btn-filtros'), 'Abrir filtros')
  if (voltar === 'botao') await gravador.clicarExpr(cy('btn-voltar'), 'Voltar ao início')
  else {
    await pausa(700) // o Voltar do navegador vem depois do clique, não por causa dele
    const { currentIndex, entries } = await cdp('Page.getNavigationHistory', {}, gravador.sessionId)
    await cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }, gravador.sessionId)
  }
  await gravador.esperar(`location.pathname === '/app/inicio' && !!(${cy('btn-salvar')})`, 'volta')
  if (revisar) { // recarregar no meio não perde a gravação
    const antes = await passosSessao(gravador)
    await cdp('Page.reload', {}, gravador.sessionId)
    await pausa(500)
    await gravador.esperar(`!!(${gravador.porTexto('Finalizar')})`, 'barra após reload')
    await pausa(800)
    assert.deepEqual(await passosSessao(gravador), antes, 'reload mudou os passos')
  }
  await gravador.clicarExpr(cy('btn-salvar'), 'Salvar ficha')
  await pausa(600)
}

// MOTOR-01E2: o host fictício não tem reset de box-sizing; a revisão precisa caber sozinha, com Avançado aberto.
async function semEstouroNaRevisao(gravador) {
  const medir = largura => cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 900, deviceScaleFactor: 1, mobile: false }, gravador.sessionId)
  for (const largura of [390, 768, 1366, 1440, 1680]) {
    await medir(largura)
    await pausa(200)
    const fora = await gravador.js(`(() => {
      const modal = document.querySelector('.up-rec-modal-revisao')
      const lista = modal.querySelector('.up-rec-revisao-lista')
      modal.querySelectorAll('details').forEach(d => { d.open = true })
      const m = modal.getBoundingClientRect()
      const fora = [...modal.querySelectorAll('input, textarea, button, summary')]
        .filter(e => !e.matches('.up-rec-select-nativo') && e.checkVisibility())
        .filter(e => { const r = e.getBoundingClientRect(); return r.left < m.left - 1 || r.right > m.right + 1 })
        .map(e => e.outerHTML.slice(0, 80))
      if (m.left < -1 || m.right > innerWidth + 1) fora.push('modal fora da janela')
      if (lista.scrollWidth > lista.clientWidth + 1) fora.push('lista com rolagem horizontal ' + lista.scrollWidth + ' > ' + lista.clientWidth)
      return fora
    })()`)
    await foto(gravador, `1-revisao-${largura}`)
    assert.deepEqual(fora, [], `revisão transborda em ${largura}px`)
  }
  await gravador.js(`document.querySelectorAll('.up-rec-modal-revisao details').forEach(d => { d.open = false })`)
  await medir(1366)
}

async function revisarECopiar(gravador, { revisar }) {
  await gravador.clicar('Finalizar')
  await gravador.esperar(`!!(${gravador.porTexto('Passos prontos')})`, 'revisão')
  if (revisar) {
    await foto(gravador, '1-revisao-no-sistema')
    await semEstouroNaRevisao(gravador)
    // Recaptura automática: apontar de novo o mesmo botão, sem digitar nada técnico.
    const antes = await passosSessao(gravador)
    const cliques = (await cliquesHost(gravador)).length
    await gravador.clicar('Apontar novamente')
    await gravador.clicarExpr(cy('btn-novo'), 'Novo cadastro (reapontado)')
    await gravador.esperar(`!!(${gravador.porTexto('Passos prontos')})`, 'revisão após apontar')
    assert.equal((await passosSessao(gravador))[0].seletor, antes[0].seletor)
    assert.equal((await cliquesHost(gravador)).length, cliques, 'o clique de apontar chegou ao sistema')
  }
  await gravador.clicar('Passos prontos')
  await gravador.clicar('Copiar passos para o editor', { exato: true })
  await pausa(300)
  const copiado = await gravador.js('navigator.clipboard.readText()')
  return copiado
}

async function criarTour(painel, abas, { titulo, voltar, revisar }) {
  await painel.frente()
  await painel.clicar('Novo Tour Guiado')
  await painel.esperar(`!!(${painel.porTexto('Gravar fluxo', { exato: true })})`, 'editor de tour')
  const gravador = await iniciarGravacao(painel, abas)
  await gravar(gravador, { voltar, revisar })
  const gravados = await passosSessao(gravador)
  const armazenado = await gravador.js(`JSON.stringify([{ ...sessionStorage }, { ...localStorage }])`)
  // Controle positivo: o valor existe na tela. O que se prova é que ele não sai dela.
  assert.equal(await gravador.js(`(${cy('campo-nome')})?.value ?? ''`), '', 'após reload/volta o campo está vazio')
  const copiado = await revisarECopiar(gravador, { revisar })
  const envelope = JSON.parse(copiado)
  if (ALVO_UNICO) {
    assert.equal(envelope.formato, 'userpulse.tour.v3')
    assert.ok(envelope.tour.passos_v3.every(p => p.seletor ? p.politica_alvo === 1 : Boolean(p.navegacao?.rota)))
  }
  assert.doesNotMatch(armazenado, PROIBIDO, 'valor digitado ou nome do host no armazenamento')
  assert.doesNotMatch(copiado, PROIBIDO, 'valor digitado ou nome do host no JSON copiado')
  await cdp('Target.closeTarget', { targetId: gravador.targetId })

  await painel.frente()
  await painel.clicar('Colar passos gravados')
  await painel.esperar(`document.body.innerText.includes('Clique no botão')`, 'passos no editor')
  const campoTitulo = `document.querySelector('input[placeholder="Ex.: Conheça a nova agenda"]')`
  await painel.digitar(campoTitulo, 'título do tour', titulo)
  if (revisar) await foto(painel, '2-editor-com-passos')
  await painel.clicar('Revisar e criar')
  await painel.clicar('Criar tour', { exato: true })
  await painel.esperar(`location.pathname === '/tours/tour-${banco.tours.length || 1}/editar'`, 'tour salvo')
  if (ALVO_UNICO) assert.ok(banco.tours.at(-1).passos.every(p => p.seletor ? p.politica_alvo === 1 : Boolean(p.navegacao?.rota)), 'política perdida ao salvar')
  return { gravados, tour: banco.tours.at(-1) }
}

async function criarJornada(painel, tituloTour) {
  await cdp('Page.navigate', { url: `${origem}/jornadas/novo` }, painel.sessionId)
  const campo = sufixo => `document.querySelector(${JSON.stringify(sufixo)})`
  await painel.esperar(`!!(${campo('[data-campo="titulo"]')})`, 'editor de jornada')
  await painel.digitar(campo('input[data-campo="titulo"]'), 'título da jornada', 'Primeiros passos')
  // Adicionar um pacote apenas se ainda não houver; ele nasce vazio e o tipo da etapa é escolhido.
  if (!await painel.js(`!!document.querySelector('button[data-foco="b0:item"]')`)) await painel.clicar('Adicionar pacote')
  await painel.clicarExpr(campo('button[data-foco="b0:item"]'), 'editar primeiro pacote')
  await painel.digitar(campo('input[data-campo="bloco-titulo"]'), 'título do pacote', 'Cadastro')
  await painel.clicarExpr(campo('button[data-escolha="tour"]'), 'escolher etapa de Tour guiado')
  await painel.digitar(campo('input[data-campo="etapa-titulo"]'), 'título da etapa', 'Aprender o cadastro')
  await painel.clicar('Tour guiado', { seletor: 'button[aria-label="Tour guiado"]' })
  await painel.clicar(tituloTour, { seletor: 'div.fixed button' })
  await painel.clicar('Informações da jornada')
  await painel.clicar('Jornada inativa', { seletor: 'button[aria-label="Jornada inativa"]' })
  await painel.esperar(`!!document.querySelector('button[aria-label="Jornada ativa"]')`, 'jornada ativa')
  await foto(painel, '3-jornada')
}

// Passo de interação pendente: balão na tela, sem Próximo/Concluir/pular etapa, e o teclado (fora do host) não avança.
async function semAvancoSemAcao(aba, n, total) {
  const botoes = `document.querySelectorAll('[data-up-tour-next], [data-up-tour-finish], [data-up-tour-skip-passo]').length`
  await noPasso(aba, n, total)
  await aba.esperar(balao, 'balão do passo')
  assert.equal(await aba.js(botoes), 0, `passo ${n}: botão de avanço antes da ação`)
  // Foco no body: Enter/Espaço num controle do host seriam uma ação real da pessoa.
  await aba.js('document.activeElement?.blur()')
  for (const [key, code, vk, text] of [['Enter', 'Enter', 13, '\r'], [' ', 'Space', 32, ' '], ['ArrowRight', 'ArrowRight', 39]]) {
    for (const type of ['keyDown', 'keyUp']) {
      await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && text && { text }) }, aba.sessionId)
    }
  }
  await pausa(1000)
  await noPasso(aba, n, total)
  assert.equal(await aba.js(botoes), 0, `passo ${n}: teclado liberou o avanço`)
}
// Toque emulado (isTrusted) no centro do elemento; a emulação vale só durante o gesto.
async function tocar(aba, expr, rotulo) {
  const p = await aba.pontoLivre(expr, rotulo)
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true }, aba.sessionId)
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }, aba.sessionId)
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, aba.sessionId)
  await pausa(250)
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }, aba.sessionId)
}

// Pessoa usuária: abre a Central, o pacote, a etapa e segue o balão clicando no sistema.
async function abrirTourPelaJornada() {
  const usuarioFinal = await novaAba(`${host.origem}/app/inicio`)
  await usuarioFinal.frente()
  await usuarioFinal.esperar(`!!document.querySelector('[data-cy="btn-novo"]') && !!window.UserPulse?.abrirJornadas`, 'sistema')
  await pausa(800)
  await usuarioFinal.js(`window.name = '[]'; window.UserPulse.abrirJornadas()`) // o host expõe este botão no menu dele
  await usuarioFinal.esperar(`document.body.innerText.includes('Primeiros passos')`, 'Central com a jornada')
  await usuarioFinal.clicar('Cadastro', { seletor: '[data-up-jorn-abrir-bloco], [data-up-jorn-etapa], button' }).catch(() => {})
  await usuarioFinal.clicar('Aprender o cadastro', { seletor: '[data-up-jorn-etapa], button' })
  await usuarioFinal.clicar('Começar tour').catch(() => {})
  return usuarioFinal
}
const balao = `[...document.querySelectorAll('[data-up-tour-skip]')].length > 0`
const noPasso = (aba, n, total) => aba.esperar(`document.body.innerText.match(/${n}\\s*(de|\\/)\\s*${total}/i) !== null`, `balão no passo ${n}/${total}`, 120)

const painel = await novaAba(`${origem}/tours`, { painel: true })
await cdp('Browser.grantPermissions', { origin: origem, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
await cdp('Browser.grantPermissions', { origin: host.origem, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
const abas = new Set()
let criado

try {
  banco = novoBanco()
  await caso('criador grava pelo botão, navega ida e volta, revisa, copia, cola no editor e salva', async () => {
    await painel.esperar(`!!(${painel.porTexto('Novo Tour Guiado')})`, 'lista de tours')
    criado = await criarTour(painel, abas, { titulo: 'Cadastrar cliente', voltar: 'botao', revisar: true })
    const resumo = criado.tour.passos.map(p => [p.seletor, p.modo_avanco_interacao, p.secao])
    console.log('     passos salvos:', JSON.stringify(resumo))
    // MOTOR-01D2: o "Voltar ao início" do host usa history.back (popstate), que vira uma espera própria.
    assert.deepEqual(criado.tour.passos.map(p => p.seletor), ['btn-novo', 'campo-nome', 'menu-agenda', 'btn-filtros', 'btn-voltar', '', 'btn-salvar'])
    assert.deepEqual(criado.tour.passos.map(p => p.navegacao?.rota ?? null), [null, null, '/app/agenda', null, null, '/app/inicio', null])
    assert.equal(criado.tour.ativo, false)
    assert.equal(criado.tour.permite_jornada, true)
  })

  await caso('valor digitado não sai do sistema: nenhum pedido do widget nem do painel o contém', async () => {
    assert.ok(host.pedidos.length > 0 && banco.corposPainel.length > 0)
    assert.doesNotMatch(JSON.stringify(host.pedidos), PROIBIDO)
    assert.doesNotMatch(JSON.stringify(banco.corposPainel), PROIBIDO)
    assert.equal(banco.eventos.length, 0, 'gravar registrou uso')
  })

  await caso('"Testar tour": teste real sem Próximo; só o clique da pessoa no host avança, sem registrar', async () => {
    await painel.frente()
    await painel.clicar('Testar tour')
    await painel.clicar('Testar no sistema real')
    const previa = await abaAbertaPeloPainel(abas)
    await previa.frente()
    await previa.clicar('Começar tour').catch(() => {})
    await previa.esperar(balao, 'balão da prévia')
    await previa.js(`window.name = '[]'`)
    await semAvancoSemAcao(previa, 1, 7)
    assert.deepEqual(await cliquesHost(previa), [], 'a prévia clicou no sistema')
    assert.equal(banco.eventos.length, 0)
    await previa.clicarExpr(cy('btn-novo'), 'Novo cadastro')
    await noPasso(previa, 2, 7)
    assert.deepEqual(await cliquesHost(previa), ['btn-novo'], 'esperado só o clique real da pessoa')
    assert.equal(banco.eventos.length, 0)
    await foto(previa, '4-previa')
    await cdp('Target.closeTarget', { targetId: previa.targetId })
  })

  await caso('jornada: associar o tour salvo pelo editor real e publicar (só na API simulada)', async () => {
    await painel.frente()
    await criarJornada(painel, 'Cadastrar cliente')
    await painel.clicarExpr(`document.querySelector('button[form="jornada-form"]')`, 'salvar jornada')
    await painel.esperar(`location.pathname === '/jornadas/jornada-1/editar'`, 'jornada salva')
    assert.equal(banco.jornadas[0].blocos[0].etapas[0].tour_id, criado.tour.id)
    assert.equal(banco.jornadas[0].ativo, true, 'jornada não publicada')
  })

  await caso('pessoa usuária segue o tour da jornada até o fim; só ela clica', async () => {
    const u = await abrirTourPelaJornada()
    await semAvancoSemAcao(u, 1, 7)
    assert.deepEqual(await cliquesHost(u), [])
    await foto(u, '5-usuario-passo-1')
    await u.clicarExpr(cy('btn-novo'), 'Novo cadastro')
    await noPasso(u, 2, 7)
    // Retorno: o resultado do passo 1 já está na tela, mas revisitar pede a ação de novo.
    await u.clicarExpr(`document.querySelector('[data-up-tour-back]')`, 'Voltar do balão')
    await semAvancoSemAcao(u, 1, 7)
    await tocar(u, cy('btn-novo'), 'Novo cadastro (toque)')
    await noPasso(u, 2, 7)
    await u.digitar(cy('campo-nome'), 'campo Nome', SENTINELA)
    await noPasso(u, 3, 7)
    await u.clicarExpr(cy('menu-agenda'), 'menu Agenda')
    await noPasso(u, 4, 7)
    await u.clicarExpr(cy('btn-filtros'), 'Abrir filtros')
    await noPasso(u, 5, 7)
    await u.clicarExpr(cy('btn-voltar'), 'Voltar ao início')
    await noPasso(u, 7, 7) // a espera da volta se comprova sozinha
    await foto(u, '6-usuario-passo-7')
    await u.clicarExpr(cy('btn-salvar'), 'Salvar ficha').catch(() => {})
    await u.clicar('Concluir').catch(() => {})
    await pausa(1500)
    assert.ok(banco.eventos.some(e => e.tipo_evento === 'concluido' || e.tipo_evento === 'tour_concluido'), `sem conclusão: ${banco.eventos.map(e => e.tipo_evento)}`)
    const cliques = await cliquesHost(u)
    assert.deepEqual(cliques.filter(c => c.startsWith('SINTETICO')), [], 'o player clicou no sistema')
    assert.deepEqual(cliques, ['btn-novo', 'btn-novo', 'campo-nome', 'menu-agenda', 'btn-filtros', 'btn-voltar', 'btn-salvar'])
    assert.doesNotMatch(JSON.stringify(banco.eventos), PROIBIDO)
    await cdp('Target.closeTarget', { targetId: u.targetId })
  })

  // MOTOR-01D2: o "voltar" do navegador vira passo de navegação; o player espera a pessoa voltar.
  await caso('volta pelo navegador: gravada como navegação; só avança quando a pessoa volta', async () => {
    banco = novoBanco()
    await cdp('Page.navigate', { url: `${origem}/tours` }, painel.sessionId)
    await painel.frente()
    await painel.esperar(`!!(${painel.porTexto('Novo Tour Guiado')})`, 'lista de tours')
    const { tour } = await criarTour(painel, abas, { titulo: 'Volta pelo navegador', voltar: 'navegador', revisar: false })
    assert.deepEqual(tour.passos.map(p => p.seletor), ['btn-novo', 'campo-nome', 'menu-agenda', 'btn-filtros', '', 'btn-salvar'])
    assert.deepEqual(tour.passos.map(p => p.navegacao?.rota ?? null), [null, null, '/app/agenda', null, '/app/inicio', null])
    await criarJornada(painel, 'Volta pelo navegador')
    await painel.clicarExpr(`document.querySelector('button[form="jornada-form"]')`, 'salvar jornada')
    await painel.esperar(`location.pathname === '/jornadas/jornada-1/editar'`, 'jornada salva')
    const u = await abrirTourPelaJornada()
    await noPasso(u, 1, 6)
    await u.clicarExpr(cy('btn-novo'), 'Novo cadastro')
    await noPasso(u, 2, 6)
    await u.digitar(cy('campo-nome'), 'campo Nome', SENTINELA)
    await noPasso(u, 3, 6)
    await u.clicarExpr(cy('menu-agenda'), 'menu Agenda')
    await noPasso(u, 4, 6)
    await u.clicarExpr(cy('btn-filtros'), 'Abrir filtros')
    await noPasso(u, 5, 6)
    await pausa(1000)
    await noPasso(u, 5, 6) // sem a pessoa voltar, não avança
    assert.equal(await u.js('location.pathname'), '/app/agenda', 'o player navegou sozinho')
    assert.equal(await u.js(`!!document.querySelector('[data-up-tour-skip-passo], [data-up-tour-finish]')`), false)
    await foto(u, '7-navegacao-aguardando')
    // Carga completa no meio da espera: retoma o mesmo passo, sem concluir.
    await cdp('Page.reload', {}, u.sessionId)
    await noPasso(u, 5, 6)
    assert.equal(banco.eventos.some(e => e.tipo_evento === 'concluido'), false)
    const { currentIndex, entries } = await cdp('Page.getNavigationHistory', {}, u.sessionId)
    await cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }, u.sessionId)
    await noPasso(u, 6, 6)
    await u.clicarExpr(cy('btn-salvar'), 'Salvar ficha').catch(() => {})
    await u.clicar('Concluir').catch(() => {})
    await pausa(1500)
    assert.ok(banco.eventos.some(e => e.tipo_evento === 'concluido'), 'sem conclusão')
    assert.deepEqual((await cliquesHost(u)).filter(c => c.startsWith('SINTETICO')), [])
    assert.doesNotMatch(JSON.stringify(banco.eventos), /\/app\//, 'rota enviada em evento')
  })
} finally {
  chrome.fechar()
  host.fechar()
  await vite.close()
}

problemas.push(...host.problemas)
const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK`)
console.log(`Origens externas bloqueadas no painel: ${[...externas].join(', ') || 'nenhuma'}`)
console.log(`Capturas: ${saida}`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
