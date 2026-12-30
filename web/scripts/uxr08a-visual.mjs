// UXR-08A: prova de browser local da entrada única do gravador no editor. Dados fictícios, API 100% simulada.
// Uso (na raiz do worktree): node web/scripts/uxr08a-visual.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser/dependência).
// Sem dependências novas: Vite do próprio web/ + Chrome do sistema via CDP por pipe.
// Não lê .env (envDir vazio), não usa o proxy do vite.config, bloqueia toda origem externa e não abre aba real.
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

const saida = mkdtempSync(join(tmpdir(), 'uxr08a-'))
process.chdir(web) // tailwind.config usa caminhos relativos
const { createServer } = await import(pathToFileURL(viteJs))
const react = (await import(pathToFileURL(reactJs))).default
const vite = await createServer({
  root: web, configFile: false, envDir: mkdtempSync(join(saida, 'env-')), cacheDir: join(saida, 'vite-cache'),
  plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 5198, hmr: false },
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
const URL_ALFA = 'https://alfa.exemplo.invalid/app'
const URL_BETA = 'https://beta.exemplo.invalid/app'
const sistema = (k, nome, extra = {}) => ({
  id: `sis-${k}`, nome: `Sistema ${nome}`, slug: k, descricao: null, identificador: k,
  url_base: `https://${k}.exemplo.invalid/app`, ativo: true, padrao: false, dominios: [], central_ajuda: false,
  criado_em: AGORA, atualizado_em: AGORA, ...extra,
})
// Alfa é o padrão: o atalho não pode escolhê-lo sozinho.
const ALFA = sistema('alfa', 'Alfa', { padrao: true })
const BETA = sistema('beta', 'Beta')
const GAMA = sistema('gama', 'Gama', { dominios: ['outro.exemplo.invalid'] })
const usuario = nivelTours => ({
  id: 'user-ficticio', nome: 'Pessoa Fictícia', email: 'pessoa@exemplo.invalid', role: 'ADMIN', ativo: true,
  senha_temporaria: false, precisa_trocar_senha: false, permissoes_personalizadas: true,
  permissoes_efetivas: { CAMPANHAS: 'GERENCIAR', TOURS: nivelTours, JORNADAS: 'GERENCIAR', CONFIGURACOES: 'NENHUM', REGUA_FEEDBACK: 'NENHUM' },
  criado_em: AGORA, atualizado_em: AGORA,
  tenant: {
    id: 'tenant-ficticio', codigo: 1, nome: 'Tenant Fictício', slug: 'ficticio', public_key: 'chave-ficticia',
    status: 'ATIVO', trial_fim: null, licenca_fim: null, situacao_comercial: 'licenca_ativa',
    trial_dias_restantes: null, tolerancia_dias_restantes: null, plano: null,
  },
})
const passosJson = JSON.stringify({ formato: 'userpulse.tour.v1', tour: { passos: [
  { titulo: 'Passo gravado um', seletor_tipo: 'css', seletor: '#um', tooltip_posicao: 'bottom' },
  { titulo: 'Passo gravado dois', seletor_tipo: 'css', seletor: '#dois', tooltip_posicao: 'bottom' },
] } })

// Listas lidas pelo Dashboard (tipos em web/src/types.ts): sem paginação, GET /tours e GET /campanhas são arrays.
const TOUR = {
  id: 'tour-ficticio', slug: 'tour-ficticio', titulo: 'Tour Fictício do Painel', descricao: null, sistema: 'alfa',
  modo_identificacao: 'url', tela: null, data_cy: null, url_contem: '/app', prioridade: 0, ativo: true,
  permite_autonomo: true, permite_jornada: true, publico_geral: true, gatilhos: null, frequencia: 'sempre',
  frequencia_intervalo_dias: null, segmentacao_regras: null, criado_em: AGORA, atualizado_em: AGORA,
  _count: { passos: 2, etapasJornada: 0 },
}
const CAMPANHA = {
  id: 'camp-ficticia', slug: 'campanha-ficticia', nome_interno: 'Campanha Fictícia do Painel', titulo: 'Título fictício',
  subtitulo: null, descricao: 'Descrição fictícia', descricao_rich: null, tipo: 'novidade', sistema: 'alfa', tela: 'inicio',
  imagem_url: null, video_url: null, icone_url: null, texto_botao: null, url_botao: null, feedback_habilitado: false,
  modo_exibicao: 'modal', gatilho: 'automatico', evento: null, modo_identificacao: 'tela', data_cy: null, url_contem: null,
  atraso_ms: 0, mostrar_uma_vez: true, prioridade: 0, ordem: 0, status: 'ATIVA', data_inicio: null, data_fim: null,
  pergunta_feedback: null, observacao_obrigatoria: false, observacao_categorias: null, exige_confirmacao_leitura: false,
  permitir_fechar_modal: true, intervalo_reexibicao_dias: null, politica_reexibicao: 'uma_vez', reexibir_apos_dias: null,
  encerrar_apos_evento: false, evento_conclusao: null, tipo_avaliacao_feedback: 'nps', segmentar_cliente_ids: [],
  segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [],
  segmentar_dominios: [], criado_em: AGORA, atualizado_em: AGORA, _count: { feedbacks: 0 }, modo_navegacao: 'SCROLL',
  regras: [],
}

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
  if (rota === 'GET /auth/me') return json(sessionId, requestId, cenario.usuario)
  if (rota === 'GET /sistemas') return json(sessionId, requestId, cenario.sistemas)
  if (rota === 'GET /catalogo-telas') return json(sessionId, requestId, [])
  if (rota === 'GET /tours') {
    // Mesma bifurcação do backend (controllers/tours.ts listar): sem page/pageSize é o array puro; com eles, o envelope.
    if (!url.searchParams.has('page') && !url.searchParams.has('pageSize')) return json(sessionId, requestId, [TOUR])
    return json(sessionId, requestId, {
      items: [TOUR], total: 1, page: 1, per_page: Number(url.searchParams.get('pageSize')), total_pages: 1,
      resumo: { total: 1, ativos: 1, inativos: 0, somente_jornada: 0, total_passos: 2 }, sistemas: ['alfa'],
    })
  }
  if (rota === 'GET /campanhas') return json(sessionId, requestId, [CAMPANHA])
  if (rota === 'GET /dashboard/primeira-exibicao') return json(sessionId, requestId, { primeira: null })
  if (rota === 'POST /tours/autorizacao') {
    const corpo = JSON.parse(request.postData)
    cenario.autorizacoes.push(corpo)
    return json(sessionId, requestId, { token: 'ficticio.token', origin: corpo.url, expira_em: new Date(Date.now() + 600_000).toISOString() }, 201)
  }
  // Leituras acessórias (painel inicial, topo): respondem erro e a tela segue. Nenhuma escrita passa.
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
  for (let i = 0; i < 300; i++) {
    if (await js(expressao).catch(() => false)) return
    await pausa(50)
  }
  throw new Error(`não apareceu: ${rotulo}`)
}

const botao = texto => `[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(texto)}))`
const botaoExato = texto => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(texto)})`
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
const valorDe = seletor => js(`document.querySelector(${JSON.stringify(seletor)}).value`)
const texto = () => js('document.body.textContent')
const temTexto = t => esperar(`document.body.textContent.includes(${JSON.stringify(t)})`, t)
const temCampoCom = valor => js(`[...document.querySelectorAll('input')].some(i => i.value === ${JSON.stringify(valor)})`)

const INICIAR = 'Iniciar gravação no sistema'
const URL_CAMPO = '#tour-gravador-url'
const SELETOR = `document.getElementById('tour-gravador-sistema')`

async function abrir({ rota = '/tours/novo?gravar=1', sistemas = [ALFA, BETA], nivelTours = 'GERENCIAR', popup = 'ok', clipboard = passosJson, largura = 1366 } = {}) {
  if (pagina) await cdp('Target.closeTarget', { targetId: pagina.targetId })
  cenario = { usuario: usuario(nivelTours), sistemas, chamadas: [], autorizacoes: [] }
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  pagina = { targetId, sessionId }
  await cdp('Page.enable', {}, sessionId)
  await cdp('Runtime.enable', {}, sessionId)
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
  // Sem aba real e sem área de transferência do sistema: ambos são dublês. `clipboard: null` = permissão negada.
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__abertas = []
      window.__tentativas = 0
      window.__popup = ${JSON.stringify(popup)}
      window.__clip = ${JSON.stringify(clipboard)}
      window.open = () => {
        window.__tentativas++
        if (window.__popup !== 'ok') return null
        return { opener: null, closed: false, close() { this.closed = true }, location: { replace: u => window.__abertas.push(u) } }
      }
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        readText: async () => { if (window.__clip === null) throw new DOMException('negado', 'NotAllowedError'); return window.__clip },
        writeText: async () => {},
      } })
      addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '.material-symbols-outlined{display:inline-block;width:1em;overflow:hidden;white-space:nowrap}'; document.head.append(s) })
    `,
  }, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 900, deviceScaleFactor: 1, mobile: largura < 700 }, sessionId)
  await cdp('Page.navigate', { url: `${origem}${rota}` }, sessionId)
}

const painel = () => esperar(`!!document.querySelector(${JSON.stringify(URL_CAMPO)})`, 'painel de gravação')
async function escolherSistema(nome) {
  await clicar(SELETOR, 'seletor de sistema')
  await clicar(`[...document.querySelectorAll('div.fixed button')].find(b => b.textContent.includes(${JSON.stringify(nome)}))`, nome)
}
async function semGravacaoEmitida() {
  assert.equal(cenario.autorizacoes.length, 0, 'emitiu autorização')
  assert.equal(await js('window.__abertas.length'), 0, 'abriu destino')
}

const resultados = []
async function caso(nome, corpo) {
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) {
    resultados.push(['FALHOU', `${nome}: ${e.message}`])
  }
  console.log(...resultados.at(-1))
}

try {
  await caso('Atalho com 2 sistemas: nada pré-selecionado e gravação bloqueada até escolher', async () => {
    await abrir()
    await painel()
    await temTexto('Escolha o sistema antes de iniciar a gravação.')
    assert.ok((await js(`(${SELETOR}).textContent`)).includes('Escolha o sistema'))
    assert.equal(await valorDe(URL_CAMPO), '')
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('Selecione um sistema ativo')
    await semGravacaoEmitida()
    await escolherSistema('Sistema Beta')
    assert.equal(await valorDe(URL_CAMPO), URL_BETA)
    assert.ok(!(await texto()).includes('O sistema mudou'), 'primeira escolha não é troca')
  })

  await caso('Gravar sem nome: autoriza e não salva o Tour', async () => {
    await abrir({ sistemas: [BETA] })
    await painel()
    await esperar(`document.querySelector(${JSON.stringify(URL_CAMPO)}).value === ${JSON.stringify(URL_BETA)}`, 'endereço único')
    assert.equal(await js(`!!(${SELETOR})`), false)
    assert.equal(await valorDe('#tour-titulo'), '')
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('Gravador aberto em nova aba')
    assert.equal(cenario.autorizacoes.length, 1)
    assert.equal(cenario.autorizacoes[0].sistema_id, BETA.id)
    assert.ok(!cenario.chamadas.includes('POST /tours'), 'salvou sozinho')
  })

  await caso('Editor normal: mantém a pré-seleção do sistema padrão', async () => {
    await abrir({ rota: '/tours/novo' })
    await clicar(botao('Gravar fluxo'), 'Gravar fluxo')
    await painel()
    assert.ok((await js(`(${SELETOR}).textContent`)).includes('Sistema Alfa'))
    assert.equal(await valorDe(URL_CAMPO), URL_ALFA)
  })

  await caso('Rota antiga /tours/gravador: redireciona para o editor, sem pré-seleção', async () => {
    await abrir({ rota: '/tours/gravador' })
    await painel()
    assert.equal(await js('location.pathname + location.search'), '/tours/novo?gravar=1')
    await temTexto('Escolha o sistema antes de iniciar a gravação.')
  })

  await caso('Dashboard → Gravar fluxo: chega ao editor sem pré-seleção', async () => {
    await abrir({ rota: '/' }) // o Dashboard é a rota index; não existe /dashboard
    await temTexto(TOUR.titulo)
    await temTexto(CAMPANHA.nome_interno)
    assert.ok(!(await texto()).includes('Indisponível'), 'módulo do Dashboard sem dados')
    assert.equal(await js('location.pathname'), '/')
    assert.equal(await js(`!!(${botao('Gravar fluxo')})?.offsetParent`), true, 'atalho não visível')
    await clicar(botao('Gravar fluxo'), 'atalho do Dashboard')
    await painel()
    assert.equal(await js('location.pathname + location.search'), '/tours/novo?gravar=1')
    await temTexto('Escolha o sistema antes de iniciar a gravação.')
  })

  for (const rota of ['/tours/novo?gravar=1', '/tours/gravador', '/tours/novo']) {
    await caso(`Viewer em ${rota}: acesso restrito, sem painel e sem autorização`, async () => {
      await abrir({ rota, nivelTours: 'VISUALIZAR' })
      await temTexto('Acesso restrito')
      assert.equal(await js(`!!document.querySelector(${JSON.stringify(URL_CAMPO)})`), false)
      await semGravacaoEmitida()
    })
  }

  await caso('Vários endereços: nada preenchido, escolha na lista', async () => {
    await abrir({ sistemas: [GAMA] })
    await painel()
    await temTexto('Endereços cadastrados neste sistema')
    assert.equal(await valorDe(URL_CAMPO), '')
    await clicar(botaoExato('https://outro.exemplo.invalid'), 'endereço alternativo')
    assert.equal(await valorDe(URL_CAMPO), 'https://outro.exemplo.invalid')
  })

  await caso('URL sugerida acompanha a troca; URL digitada só muda com permissão', async () => {
    await abrir()
    await painel()
    await escolherSistema('Sistema Alfa')
    await escolherSistema('Sistema Beta')
    assert.equal(await valorDe(URL_CAMPO), URL_BETA)
    const digitada = `${URL_BETA}/minha-rota`
    await digitar(URL_CAMPO, digitada)
    await escolherSistema('Sistema Alfa')
    assert.equal(await valorDe(URL_CAMPO), digitada, 'sobrescreveu o digitado')
    await temTexto('Mantivemos o endereço que você digitou')
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('não pertence aos endereços cadastrados neste sistema (URL base ou domínios)')
    await semGravacaoEmitida()
    await clicar(botaoExato(URL_ALFA), 'usar o endereço do sistema')
    assert.equal(await valorDe(URL_CAMPO), URL_ALFA)
    assert.ok(!(await texto()).includes('Mantivemos o endereço'))
  })

  await caso('URL de domínio externo digitada: recusada, sem autorização', async () => {
    await abrir({ sistemas: [ALFA] })
    await painel()
    await digitar(URL_CAMPO, 'https://externo.invalid/pagina')
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('não pertence aos endereços cadastrados')
    await semGravacaoEmitida()
  })

  await caso('Popup bloqueado: orienta, sem emitir autorização; depois funciona', async () => {
    await abrir({ sistemas: [ALFA], popup: 'bloqueado' })
    await painel()
    await esperar(`document.querySelector(${JSON.stringify(URL_CAMPO)}).value !== ''`, 'endereço')
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('O navegador bloqueou a nova aba')
    assert.equal(await js('window.__tentativas'), 1)
    await semGravacaoEmitida()
    await js(`window.__popup = 'ok'`)
    await clicar(botao(INICIAR), INICIAR)
    await temTexto('Gravador aberto em nova aba')
  })

  for (const [nome, clipboard, mensagem] of [
    ['negada', null, 'O navegador não liberou a área de transferência'],
    ['vazia', '   ', 'A área de transferência está vazia'],
    ['inválida', 'texto qualquer', 'O conteúdo colado não são passos gravados'],
  ]) {
    await caso(`Área de transferência ${nome}: avisa, abre o campo e preserva o formulário`, async () => {
      await abrir({ sistemas: [ALFA], clipboard })
      await painel()
      await clicar(botao('Colar passos gravados'), 'colar')
      await temTexto(mensagem)
      await esperar(`document.activeElement?.id === 'tour-colar-campo'`, 'foco no campo manual')
      assert.equal(await valorDe('#tour-colar-campo'), '')
      assert.equal(await temCampoCom('Passo gravado um'), false)
    })
  }

  await caso('Colagem manual após permissão negada', async () => {
    await abrir({ sistemas: [ALFA], clipboard: null })
    await painel()
    await clicar(botao('Colar passos gravados'), 'colar')
    await digitar('#tour-colar-campo', passosJson)
    await clicar(botaoExato('Usar passos colados'), 'usar')
    await temTexto('2 passos no formulário')
    assert.equal(await temCampoCom('Passo gravado um'), true)
    assert.ok(!cenario.chamadas.includes('POST /tours'))
  })

  await caso('Substituir: "Manter atuais" preserva e "Substituir" troca, sem salvar', async () => {
    await abrir({ sistemas: [ALFA] })
    await painel()
    await clicar(botao('Colar passos gravados'), 'colar')
    await temTexto('2 passos no formulário')
    const outro = passosJson.replaceAll('Passo gravado', 'Passo novo')
    await js(`window.__clip = ${JSON.stringify(outro)}`)
    await clicar(botao('Colar passos gravados'), 'colar de novo')
    await temTexto('Substituir os passos atuais?')
    await clicar(botaoExato('Manter atuais'), 'manter')
    assert.equal(await temCampoCom('Passo gravado um'), true)
    assert.equal(await temCampoCom('Passo novo um'), false)
    await clicar(botao('Colar passos gravados'), 'colar outra vez')
    await clicar(botaoExato('Substituir'), 'substituir')
    await esperar(`[...document.querySelectorAll('input')].some(i => i.value === 'Passo novo um')`, 'passos trocados')
    assert.ok(!cenario.chamadas.includes('POST /tours'))
  })

  await caso('Sair com rascunho: pede confirmação e "Continuar editando" mantém', async () => {
    await abrir({ sistemas: [ALFA] })
    await painel()
    await clicar(botao('Colar passos gravados'), 'colar')
    await clicar(botaoExato('Cancelar'), 'Cancelar')
    await clicar(botaoExato('Continuar editando'), 'diálogo de descarte')
    assert.equal(await js('location.pathname'), '/tours/novo')
    assert.equal(await temCampoCom('Passo gravado um'), true)
  })

  await caso('Tour só de Jornada: tela de início recolhida e revisão sem jargão; autônomo abre e exige', async () => {
    await abrir({ rota: '/tours/novo', sistemas: [ALFA] })
    await temTexto('Configurações')
    const config = () => js(`(() => {
      const aside = document.querySelector('.tour-editor-config')
      const visiveis = [...aside.querySelectorAll('input, textarea, button')].filter(e => e.checkVisibility())
      return { controles: visiveis.length, modosDeTela: visiveis.filter(e => e.name === 'modo_identificacao').length }
    })()`)
    const antes = await config()
    console.log('  medida /tours/novo (configurações):', JSON.stringify(antes))
    await clicar(botao('Gravar fluxo'), 'Gravar fluxo')
    await clicar(botao('Colar passos gravados'), 'colar')
    await temTexto('2 passos no formulário')
    await digitar('#tour-titulo', 'Tour fictício')
    await clicar(botao('Revisar e criar'), 'revisar')
    await temTexto('Revise antes de criar')
    const revisao = await texto()
    console.log('  revisão cita seletor/data-cy:', /seletor|data-cy/i.test(revisao))
    assert.equal(antes.modosDeTela, 0, 'pede tela de início num tour só de Jornada')
    assert.ok(!/seletor|data-cy/i.test(revisao), 'revisão com termo técnico')
    assert.ok(revisao.includes('Tudo certo') || revisao.includes('Ajustes recomendados'), 'recorte sem pendência crítica')
    await clicar(botaoExato('Continuar editando'), 'voltar ao editor')
    await clicar(botao('Exibição e distribuição'), 'exibição')
    await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('Autônomo, fora de Jornada')).querySelector('input').click()`)
    await clicar(botaoExato('Geral'), 'geral')
    assert.equal((await config()).modosDeTela, 3, 'tour autônomo precisa mostrar a tela de início')
    assert.ok(!cenario.chamadas.includes('POST /tours'))
  })

  for (const largura of [390, 820, 1366]) {
    await caso(`Responsivo ${largura}px: painel sem estouro`, async () => {
      await abrir({ sistemas: [ALFA, GAMA], largura })
      await painel()
      await escolherSistema('Sistema Gama')
      await js(`document.getElementById('tour-gravador-integrado').scrollIntoView()`)
      const foto = await cdp('Page.captureScreenshot', { format: 'png' }, pagina.sessionId)
      writeFileSync(join(saida, `gravador-${largura}.png`), Buffer.from(foto.data, 'base64'))
      const m = await js(`(() => {
        const painel = document.getElementById('tour-gravador-integrado')
        const fora = [...painel.querySelectorAll('button, input, summary')].filter(e => e.offsetParent)
          .filter(e => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth })
          .map(e => e.textContent.trim() || e.id)
        return { janela: innerWidth, doc: document.documentElement.scrollWidth, fora }
      })()`)
      assert.equal(m.janela, largura)
      assert.ok(m.doc <= largura, `rolagem horizontal: ${m.doc} > ${largura}`)
      assert.deepEqual(m.fora, [])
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
