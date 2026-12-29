// MOTOR-01D2: navegação em navegador real — rota por hash, Voltar/Avançar, rotas parecidas, alvo ausente/repetido,
// troca de conta e duas abas. widget.js REAL num host fictício; API 100% simulada. Sem painel, banco, .env ou rede externa.
// Uso (na raiz do worktree): node web/scripts/motor-nav01d2-browser.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { abrirChrome, criarAba, pausa, subirHost } from './motor-aceite01/apoio.mjs'

// Host com as duas formas de rota: history ("/app/agenda", pushState) e hash ("/app#/agenda", link nativo).
// window.alvos = quantos "Abrir filtros" a tela de agenda mostra (0, 1 ou 2).
const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Sistema fictício</title></head>
<body style="padding:24px;min-height:100vh;font-family:sans-serif"><div id="host"></div>
<script>
  window.alvos = 1
  const registrar = item => { window.name = JSON.stringify([...JSON.parse(window.name || '[]'), item]) }
  const porHash = () => location.hash.startsWith('#/')
  window.desenhar = () => {
    const tela = porHash() ? location.hash.slice(1) : location.pathname.replace('/app', '')
    const ir = porHash() ? '<a data-cy="menu-agenda" href="#/agenda">Agenda</a>' : '<a data-cy="menu-agenda" data-ir href="/app/agenda">Agenda</a>'
    document.getElementById('host').innerHTML = tela.startsWith('/agenda')
      ? '<h1>Agenda</h1>' + '<p><button data-cy="btn-filtros">Abrir filtros</button></p>'.repeat(window.alvos) + '<p><button data-cy="btn-exportar">Exportar</button></p>'
      : '<h1>Início</h1><p>' + ir + '</p><p><button data-cy="btn-salvar">Salvar</button></p>'
  }
  desenhar()
  addEventListener('popstate', desenhar)
  addEventListener('hashchange', desenhar)
  document.getElementById('host').addEventListener('click', e => {
    registrar((e.isTrusted ? '' : 'SINTETICO:') + (e.target.closest('[data-cy]')?.dataset.cy ?? e.target.tagName))
    const ir = e.target.closest('[data-ir]')
    if (ir) { e.preventDefault(); history.pushState(null, '', ir.getAttribute('href')); desenhar() }
  }, true)
</script>
<script src="/widget.js"></script>
<script>window.UserPulse.init({ public_key: 'ficticia-a', sistema: 'a-app', tela: 'home', usuario_id: sessionStorage.getItem('conta') || 'u-ficticio' })</script>
</body></html>`

const saida = mkdtempSync(join(tmpdir(), 'motor-nav01d2-'))
const futuro = () => new Date(Date.now() + 3_600_000).toISOString()
const eventos = []
let tour

const host = await subirHost((metodo, rota, corpo) => {
  if (rota === '/api/widget/autorizacao/tour') {
    return {
      modo: 'gravador', sistema: 'a-app', expira_em: futuro(), navegacao: true, sessao: { token: 'sessao.ficticia', expira_em: futuro() },
      rascunho: { titulo: 'Navegação', descricao: '', prioridade: 0, tour_existente: false, passos: [] },
    }
  }
  if (rota === '/api/widget/autorizacao/tour/retomar') return { modo: 'gravador', sistema: 'a-app', expira_em: futuro(), navegacao: true }
  if (rota === '/api/widget/tour') return tour
  if (rota === '/api/widget/tour/evento') { eventos.push(corpo); return { ok: true } }
  if (['/api/widget/jornadas', '/api/widget/tour/candidatas', '/api/widget/candidatas'].includes(rota)) return []
  if (['/api/widget/aparencia', '/api/widget/central', '/api/widget/campanha'].includes(rota)) return {}
  return undefined // fail closed
}, PAGINA)

const chrome = await abrirChrome(saida)
const { cdp, ouvintes } = chrome
const problemas = []
ouvintes.push(({ method, params }) => {
  if (method === 'Runtime.exceptionThrown') problemas.push(`exceção: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
})

async function novaAba(caminho) {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  for (const d of ['Page', 'Runtime']) await cdp(`${d}.enable`, {}, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  const aba = criarAba(chrome, targetId, sessionId)
  await cdp('Page.navigate', { url: host.origem + caminho }, sessionId)
  await aba.frente()
  await aba.esperar(`!!window.UserPulse?.iniciarTour && !!document.querySelector('h1')`, 'sistema')
  await pausa(800)
  await aba.js(`window.name = '[]'`)
  return aba
}
const fechar = aba => cdp('Target.closeTarget', { targetId: aba.targetId })
const cy = n => `document.querySelector('[data-cy="${n}"]')`
const clicarCy = (aba, n) => aba.clicarExpr(cy(n), n)
const historico = async (aba, delta) => {
  const { currentIndex, entries } = await cdp('Page.getNavigationHistory', {}, aba.sessionId)
  await cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex + delta].id }, aba.sessionId)
  await pausa(700)
}
const ir = async (aba, url) => { await aba.js(`history.pushState(null, '', ${JSON.stringify(url)}); desenhar()`); await pausa(700) }

const nav = rota => ({ titulo: 'Ir', descricao: 'Mude de tela', seletor_tipo: 'data_cy', seletor: '', navegacao: { v: 1, rota } })
const item = { titulo: 'Filtrar', descricao: '', seletor_tipo: 'data_cy', seletor: 'btn-filtros' }
const noPasso = (aba, n) => aba.esperar(`/${n}\\s+de\\s+2/i.test(document.body.innerText)`, `passo ${n}/2`, 120)
const semBalao = aba => aba.js(`!document.querySelector('[data-up-tour-skip]')`)

async function tocar(aba, rota) {
  tour = { id: 't1', slug: 't1', titulo: 'Navegação', sistema: 'a-app', passos: [nav(rota), item] }
  await aba.js(`window.UserPulse.iniciarTour('t1')`)
  await pausa(600)
  await aba.clicar('Começar tour').catch(() => {})
  await noPasso(aba, 1)
}

// Espera (sem a pessoa fazer nada no host) e confirma que o passo continua o mesmo, sem pular nem concluir.
async function continuaEsperando(aba, rotulo) {
  await pausa(900)
  assert.equal(await aba.js(`/1\\s+de\\s+2/i.test(document.body.innerText)`), true, `avançou em ${rotulo}`)
  assert.equal(await aba.js(`!!document.querySelector('[data-up-tour-next], [data-up-tour-finish], [data-up-tour-skip-passo]')`), false, rotulo)
}

const resultados = []
async function caso(nome, corpo) {
  eventos.length = 0
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) { resultados.push(['FALHOU', `${nome}: ${e.message}`]) }
  console.log(...resultados.at(-1))
}
const semComandoNoHost = async aba => {
  assert.deepEqual(JSON.parse(await aba.js('window.name')).filter(c => c.startsWith('SINTETICO')), [], 'o widget clicou no sistema')
  assert.doesNotMatch(JSON.stringify(eventos), /\/app|\/agenda|\/inicio/, 'rota enviada em evento') // "inicio" sem barra é tipo de evento
}

// Grava: ir pelo menu, filtrar, Voltar do navegador, salvar, Avançar do navegador, exportar.
async function gravar(aba) {
  await aba.esperar(`!!(${aba.porTexto('Finalizar')})`, 'barra do gravador')
  await pausa(800)
  await aba.js(`window.name = '[]'`)
  await clicarCy(aba, 'menu-agenda'); await pausa(700)
  await clicarCy(aba, 'btn-filtros')
  await historico(aba, -1)
  await clicarCy(aba, 'btn-salvar')
  await historico(aba, 1)
  await clicarCy(aba, 'btn-exportar'); await pausa(600)
  const passos = await aba.js(`JSON.parse(sessionStorage.getItem('userpulse:recorder:v2')).dados.passos`)
  return passos.map(p => [p.seletor, p.navegacao?.rota ?? null])
}

try {
  await caso('gravador, history: clique com pushState fica no passo; Voltar e Avançar viram esperas próprias', async () => {
    const aba = await novaAba('/app/inicio#userpulse_autorizacao_tour=tk.sintetico')
    assert.deepEqual(await gravar(aba), [
      ['menu-agenda', '/app/agenda'], ['btn-filtros', null], ['', '/app/inicio'], ['btn-salvar', null], ['', '/app/agenda'], ['btn-exportar', null],
    ])
    await semComandoNoHost(aba)
    await fechar(aba)
  })

  // Link nativo de hash dispara popstate: a navegação não é atribuída ao clique e vira passo separado.
  await caso('gravador, hash: link nativo, Voltar e Avançar viram esperas com a rota do hash', async () => {
    const aba = await novaAba('/app#/inicio?userpulse_autorizacao_tour=tk.sintetico')
    assert.deepEqual(await gravar(aba), [
      ['menu-agenda', null], ['', '/app#/agenda'], ['btn-filtros', null], ['', '/app#/inicio'], ['btn-salvar', null], ['', '/app#/agenda'], ['btn-exportar', null],
    ])
    await semComandoNoHost(aba)
    await fechar(aba)
  })

  await caso('player: rota parecida, ID, query e barra extra não comprovam; a exata comprova', async () => {
    const aba = await novaAba('/app/inicio')
    await tocar(aba, '/app/agenda')
    for (const destino of ['/app/agenda-x', '/app/agenda/7', '/app/agenda?x=1', '/app/agenda#/7']) {
      await ir(aba, destino)
      await continuaEsperando(aba, destino)
    }
    await ir(aba, '/app/agenda')
    await noPasso(aba, 2)
    await semComandoNoHost(aba)
    await fechar(aba)
  })

  await caso('player, hash: query e ID no hash não comprovam; a rota exata comprova', async () => {
    const aba = await novaAba('/app#/inicio')
    await tocar(aba, '/app#/agenda')
    for (const destino of ['#/agenda?x=1', '#/agenda/7']) {
      await aba.js(`location.hash = ${JSON.stringify(destino)}`)
      await continuaEsperando(aba, destino)
    }
    await aba.js(`location.hash = '#/agenda'`)
    await noPasso(aba, 2)
    await semComandoNoHost(aba)
    await fechar(aba)
  })

  await caso('player: alvo ausente ou repetido não comprova; um único comprova', async () => {
    const aba = await novaAba('/app/inicio')
    await tocar(aba, '/app/agenda')
    for (const quantos of [0, 2]) {
      await aba.js(`window.alvos = ${quantos}`)
      await ir(aba, '/app/agenda')
      await continuaEsperando(aba, `${quantos} alvos`)
    }
    await aba.js(`window.alvos = 1; desenhar()`)
    await noPasso(aba, 2)
    await fechar(aba)
  })

  await caso('player: o Avançar do navegador comprova a chegada', async () => {
    const aba = await novaAba('/app/inicio')
    await ir(aba, '/app/agenda')
    await historico(aba, -1)
    await tocar(aba, '/app/agenda')
    await historico(aba, 1)
    await noPasso(aba, 2)
    await semComandoNoHost(aba)
    await fechar(aba)
  })

  await caso('outra aba não anda junto; outra conta não herda a espera', async () => {
    const primeira = await novaAba('/app/inicio')
    await tocar(primeira, '/app/agenda')
    const segunda = await novaAba('/app/inicio')
    assert.equal(await semBalao(segunda), true, 'a segunda aba herdou o tour')
    await ir(segunda, '/app/agenda')
    await primeira.frente()
    await continuaEsperando(primeira, 'navegação na outra aba')
    await primeira.js(`sessionStorage.setItem('conta', 'u-outra')`)
    await cdp('Page.reload', {}, primeira.sessionId)
    await pausa(3000)
    assert.equal(await semBalao(primeira), true, 'outra conta retomou o tour')
    assert.equal(eventos.some(e => e.tipo_evento === 'concluido'), false)
    await fechar(primeira)
    await fechar(segunda)
  })
} finally {
  chrome.fechar()
  host.fechar()
}

problemas.push(...host.problemas)
const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
