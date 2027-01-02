// UX06: "Próximo" clicado logo após escolher num nz-select cujo popup fecha com animação.
// Uso (na raiz do worktree): node web/scripts/tour-proximo-apos-select-browser.mjs — 0 passou, 1 falhou, 2 não executado.
// Host e dados fictícios, API simulada; sem banco, backend, .env ou rede externa.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { abrirChrome, criarAba, pausa, subirHost } from './motor-aceite01/apoio.mjs'

const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;font-family:sans-serif;min-height:100vh}
nz-select,input#obs{display:block;position:absolute;left:20px;width:min(560px,calc(100vw - 40px));height:36px;border:1px solid #999;box-sizing:border-box}
nz-select{top:120px}input#obs{top:560px}
.cdk-overlay-container{position:fixed;top:0;left:0;z-index:1000}
.ant-select-dropdown{position:fixed;background:#fff;border:1px solid #ccc;box-sizing:border-box;transform-origin:top}
.opcao{display:block;height:32px;line-height:32px;padding:0 12px;cursor:pointer}
.saindo{animation:saida .3s ease-in forwards}
@keyframes saida{to{opacity:0;transform:scaleY(.8)}}
</style></head><body>
<nz-select id="convenio" tabindex="0">Selecione</nz-select><input id="obs" placeholder="Observação">
<div class="cdk-overlay-container"></div>
<script>
const camada = document.querySelector('.cdk-overlay-container')
convenio.addEventListener('click', () => {
  const r = convenio.getBoundingClientRect(), p = document.createElement('div')
  p.className = 'ant-select-dropdown'
  p.style.cssText = 'left:' + r.left + 'px;top:' + (r.bottom + 4) + 'px;width:' + r.width + 'px'
  p.innerHTML = [1,2,3,4,5].map(n => '<div class="opcao">Convênio ' + n + '</div>').join('')
  camada.replaceChildren(p); convenio.classList.add('ant-select-open')
})
camada.addEventListener('click', e => {
  const o = e.target.closest('.opcao'); if (!o) return
  const p = o.parentElement
  convenio.textContent = o.textContent; convenio.classList.remove('ant-select-open')
  p.classList.add('saindo'); p.addEventListener('animationend', () => p.remove())
})
// Registro do que o navegador entregou (antes de qualquer stopPropagation).
window.eventos = []
const nome = el => el.closest('[data-up-tour-next]') ? 'PROXIMO' : el.closest('#up-tour-tooltip-el') ? 'balao' : el.id || el.className || el.tagName
for (const tipo of ['mousedown', 'mouseup', 'click']) addEventListener(tipo, e => window.eventos.push(tipo + ':' + nome(e.target)), true)
</script><script src="/widget.js"></script>
<script>window.UserPulse.init({ public_key: 'ficticia', sistema: 'a-app', tela: 'home', usuario_id: 'u-ficticio' })</script></body></html>`

const passo = (ordem, seletor, extra) => ({
  id: 'p' + ordem, ordem, seletor, seletor_tipo: 'css', titulo: 'Passo ficticio ' + ordem, descricao: 'Escolha e continue.',
  tooltip_posicao: 'bottom', modo_avanco_interacao: 'manual', acao_ao_avancar: 'apenas_avancar', ...extra,
})
let politica // variante atual do passo 1: comum ou estrito
const tour = () => ({ id: 't', slug: 't', titulo: 'Tour fictício', passos: [passo(1, '#convenio', politica), passo(2, '#obs')] })

const saida = mkdtempSync(join(tmpdir(), 'tour-proximo-'))
const host = await subirHost((_m, rota) => (rota === '/api/widget/tour' ? tour() : rota.endsWith('/candidatas') || rota === '/api/widget/jornadas' ? [] : {}), PAGINA)
const chrome = await abrirChrome(saida)
const resultados = []
let falha
try {
  for (const [largura, altura] of [[1280, 800], [390, 700]]) {
    for (const [variante, extra] of [['comum', {}], ['estrito', { politica_alvo: 1 }]]) {
      for (const espera of [0, 50, 150, 350, 900]) {
        politica = extra
        await chrome.cdp('Storage.clearDataForOrigin', { origin: host.origem, storageTypes: 'all' }).catch(() => {})
        const { targetId } = await chrome.cdp('Target.createTarget', { url: 'about:blank' })
        const { sessionId } = await chrome.cdp('Target.attachToTarget', { targetId, flatten: true })
        await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: largura < 500 }, sessionId)
        const aba = criarAba(chrome, targetId, sessionId)
        await aba.frente()
        await chrome.cdp('Page.navigate', { url: host.origem }, sessionId)
        await aba.esperar('!!window.UserPulse?.iniciarTour', 'widget')
        await aba.js(`window.UserPulse.iniciarTour('t')`)

        const ponto = seletor => aba.js(`(() => { const r = document.querySelector('${seletor}').getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 200), y: r.top + r.height / 2 } })()`)
        const apertar = async p => {
          for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 }, sessionId)
        }
        const balao = `document.querySelector('#up-tour-tooltip-el')`
        await aba.esperar(`!!${balao} || !!document.querySelector('[data-up-tour-intro-comecar]')`, 'tour')
        if (await aba.js(`!!document.querySelector('[data-up-tour-intro-comecar]')`)) await apertar(await ponto('[data-up-tour-intro-comecar]'))
        await aba.esperar(`!!${balao}`, 'passo 1')
        await pausa(700)
        await apertar(await ponto('#convenio'))
        await pausa(600)

        // Trilha do botão por frame: mostra salto, sumiço ou recriação do balão após a escolha.
        await aba.js(`(() => {
          window.trilha = []; const t0 = performance.now(); let no
          const olhar = () => {
            const b = document.querySelector('[data-up-tour-next]'), r = b?.getBoundingClientRect()
            const t = document.querySelector('#up-tour-tooltip-el')
            const s = b ? [Math.round(r.left), Math.round(r.top), getComputedStyle(t).visibility, no && no !== b ? 'recriado' : ''].join(' ') : 'sem botão'
            no = b
            if (window.trilha.at(-1)?.s !== s) window.trilha.push({ ms: Math.round(performance.now() - t0), s })
            if (performance.now() - t0 < 1500) requestAnimationFrame(olhar)
          }
          olhar()
        })()`)
        await apertar(await ponto('.ant-select-dropdown .opcao:nth-child(3)'))
        await pausa(espera)

        // Hit-test no centro do botão, no instante do clique.
        const hit = await aba.js(`(() => {
          window.eventos = []
          const b = document.querySelector('[data-up-tour-next]'); if (!b) return { erro: 'sem botão' }
          const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, topo = document.elementFromPoint(x, y)
          return { x, y, livre: !!topo && b.contains(topo), visibilidade: getComputedStyle(b).visibility, topo: topo?.outerHTML.slice(0, 80) ?? null, popupNoDom: !!document.querySelector('.ant-select-dropdown') }
        })()`)
        const rotulo = `${largura}-${variante}-${espera}ms`
        if (!hit.erro) await apertar({ x: hit.x, y: hit.y })
        await pausa(900)
        const avancou = await aba.js(`!!${balao}?.textContent.includes('Passo ficticio 2')`)
        const r = { rotulo, avancou, hit, eventos: await aba.js('window.eventos'), trilha: await aba.js('window.trilha') }
        resultados.push(r)
        console.log(JSON.stringify(r))
        if (!avancou) writeFileSync(join(saida, `${rotulo}.png`), await aba.foto())
        await chrome.cdp('Target.closeTarget', { targetId })
      }
    }
  }
  assert.deepEqual(host.problemas, [])
  const falhas = resultados.filter(r => !r.avancou || !r.hit.livre).map(r => r.rotulo)
  assert.deepEqual(falhas, [], `Próximo não avançou ou estava coberto: ${falhas.join(', ')}`)
  console.log(`OK ${resultados.length} cenários`)
} catch (e) { falha = e }
chrome.fechar()
host.fechar()
console.log(`capturas: ${saida}`)
if (falha) { console.error(falha.message); process.exit(1) }
