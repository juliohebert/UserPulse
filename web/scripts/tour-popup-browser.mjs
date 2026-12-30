// Tour x popup do próprio campo (nz-select, data, autocomplete) no Chrome real: DOM imitando CDK, cliques e teclas reais.
// Uso (na raiz do worktree): node web/scripts/tour-popup-browser.mjs — 0 passou, 1 falhou, 2 não executado.
// Dados fictícios, API simulada; sem banco, backend, .env ou rede externa.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { abrirChrome, criarAba, pausa, subirHost } from './motor-aceite01/apoio.mjs'

const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;font-family:sans-serif;min-height:100vh}
nz-select,nz-date-picker,input#busca{display:block;position:absolute;left:20px;width:min(560px,calc(100vw - 40px));height:36px;border:1px solid #999;box-sizing:border-box}
nz-select{top:40px}nz-date-picker{top:300px}nz-date-picker input{width:100%;height:100%;border:0;box-sizing:border-box}input#busca{top:420px}
#outro{position:absolute;left:20px;bottom:10px}
.cdk-overlay-container{position:fixed;top:0;left:0;z-index:1000}
.ant-select-dropdown,.ant-calendar-picker-container{position:fixed;background:#fff;border:1px solid #ccc;box-sizing:border-box}
.opcao,nz-auto-option{display:block;height:32px;line-height:32px;padding:0 12px;cursor:pointer}
</style></head><body>
<nz-select id="prof" tabindex="0">Selecione</nz-select>
<nz-date-picker id="data"><input readonly placeholder="Data"></nz-date-picker>
<input id="busca" autocomplete="off" aria-autocomplete="list" placeholder="Paciente">
<button id="outro">Outro menu</button>
<div class="cdk-overlay-container"></div>
<script>
const camada = document.querySelector('.cdk-overlay-container')
window.escolhas = []
const fechar = () => { camada.innerHTML = ''; prof.classList.remove('ant-select-open') }
function abrir(classe, x, y, w, html) {
  fechar()
  const p = document.createElement('div'); p.className = classe
  p.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px'
  p.innerHTML = html; camada.appendChild(p)
}
const abaixo = (campo, itens, tag) => { const r = campo.getBoundingClientRect()
  abrir('ant-select-dropdown', r.left, r.bottom + 4, r.width, itens.map(t => '<' + tag + ' class="opcao">' + t + '</' + tag + '>').join('')) }
prof.addEventListener('click', () => { abaixo(prof, ['Exames','Ana Teste','Julio Ficticio','Bia Teste','Caio Teste'], 'div'); prof.classList.add('ant-select-open') })
prof.addEventListener('keydown', e => { if (e.key === 'Escape') fechar() })
data.addEventListener('click', () => { const r = data.getBoundingClientRect()
  abrir('ant-calendar-picker-container', r.left, r.top, 280, '<input id="dia-texto" style="width:100%;height:36px">' + [10,11,12,13,14].map(d => '<button class="opcao">' + d + '</button>').join(''))
  setTimeout(() => document.getElementById('dia-texto')?.focus()) })
busca.addEventListener('input', () => abaixo(busca, ['Paciente Um','Paciente Dois','Paciente Tres'], 'nz-auto-option'))
outro.addEventListener('click', () => abrir('ant-select-dropdown', innerWidth - 220, innerHeight - 90, 200, '<div class="opcao">Alheio</div>'))
camada.addEventListener('click', e => {
  const o = e.target.closest('.opcao'); if (!o) return
  window.escolhas.push((e.isTrusted ? '' : 'SINTETICO:') + o.textContent); fechar()
})
</script><script src="/widget.js"></script>
<script>window.UserPulse.init({ public_key: 'ficticia', sistema: 'a-app', tela: 'home', usuario_id: 'u-ficticio' })</script></body></html>`

const passo = (ordem, seletor, extra) => ({
  id: 'p' + ordem, ordem, seletor, seletor_tipo: 'css', titulo: 'Escolha ' + ordem, descricao: 'Escolha uma opção e continue.',
  tooltip_posicao: 'top', modo_avanco_interacao: 'manual', acao_ao_avancar: 'apenas_avancar', ...extra,
})
const TOUR = { id: 't', slug: 't', titulo: 'Tour fictício', passos: [
  passo(1, '#prof', { politica_alvo: 1 }), passo(2, '#data input'), passo(3, '#busca'),
] }

const saida = mkdtempSync(join(tmpdir(), 'tour-popup-'))
const host = await subirHost((_metodo, rota) => (rota === '/api/widget/tour' ? TOUR : rota.endsWith('/candidatas') || rota === '/api/widget/jornadas' ? [] : {}), PAGINA)
const chrome = await abrirChrome(saida)
let falha
try {
  for (const [largura, altura] of [[1280, 800], [390, 700]]) {
    const { targetId } = await chrome.cdp('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await chrome.cdp('Target.attachToTarget', { targetId, flatten: true })
    await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: largura < 500 }, sessionId)
    const aba = criarAba(chrome, targetId, sessionId)
    await chrome.cdp('Page.navigate', { url: host.origem }, sessionId)
    await aba.esperar('!!window.UserPulse?.iniciarTour', 'widget')
    await aba.js(`window.UserPulse.iniciarTour('t')`)

    const balao = `document.querySelector('#up-tour-tooltip-el')`
    const visivel = seletor => aba.js(`(() => { const e = document.querySelector('${seletor}'); return !!e && getComputedStyle(e).visibility === 'visible' })()`)
    const clicar = async seletor => {
      const p = await aba.js(`(() => { const r = document.querySelector('${seletor}').getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 200), y: r.top + r.height / 2 } })()`)
      for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 }, sessionId)
      await pausa(600)
    }
    // Cada opção: o centro pertence a ela e o balão, se visível, não encosta no popup.
    const popupLivre = async (popup, rotulo) => {
      const r = await aba.js(`(() => {
        const p = document.querySelector('${popup}'), a = p.getBoundingClientRect(), t = ${balao}, b = t.getBoundingClientRect()
        const cruza = getComputedStyle(t).visibility === 'visible' && Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)
        const tapadas = [...p.querySelectorAll('.opcao')].filter(o => { const c = o.getBoundingClientRect(); return document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2) !== o }).map(o => o.textContent)
        return { cruza, tapadas }
      })()`)
      assert.deepEqual(r, { cruza: false, tapadas: [] }, `${largura}px ${rotulo}`)
      assert.equal(await visivel('.up-tour-spotlight'), false, `${largura}px ${rotulo}: sombra sobre o popup`)
      writeFileSync(join(saida, `${largura}-${rotulo}.png`), await aba.foto())
    }
    const restaurado = async rotulo => {
      assert.equal(await visivel('#up-tour-tooltip-el'), true, `${largura}px ${rotulo}: balão não voltou`)
      assert.equal(await visivel('.up-tour-spotlight'), true, `${largura}px ${rotulo}: destaque não voltou`)
    }
    const escolhas = () => aba.js('window.escolhas')

    await aba.esperar(`!!${balao} || !!document.querySelector('[data-up-tour-intro-comecar]')`, 'tour')
    if (await aba.js(`!!document.querySelector('[data-up-tour-intro-comecar]')`)) await clicar('[data-up-tour-intro-comecar]')
    await aba.esperar(`!!${balao}`, 'passo 1')
    await pausa(4600) // além da janela de vigia do passo comum

    await clicar('#outro')
    await restaurado('popup alheio')
    await aba.js(`document.querySelector('.cdk-overlay-container').innerHTML = ''`)

    await clicar('#prof')
    await popupLivre('.ant-select-dropdown', 'select')
    await chrome.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sessionId)
    await pausa(600)
    await restaurado('escape fecha só o popup')
    await clicar('#prof')
    await clicar('.ant-select-dropdown .opcao:nth-child(3)')
    assert.deepEqual(await escolhas(), ['Julio Ficticio'])
    await restaurado('select')
    assert.match(await aba.js(`${balao}.textContent`), /Passo 1 de 3/, 'não avança sozinho')

    await clicar('[data-up-tour-next]')
    await aba.esperar(`${balao}?.textContent.includes('Passo 2')`, 'passo 2')
    await pausa(4600)
    await clicar('#data input')
    await popupLivre('.ant-calendar-picker-container', 'data')
    await clicar('.ant-calendar-picker-container button:nth-of-type(3)')
    assert.equal((await escolhas()).at(-1), '12')
    await restaurado('data')

    await clicar('[data-up-tour-next]')
    await aba.esperar(`${balao}?.textContent.includes('Passo 3')`, 'passo 3')
    await pausa(4600)
    await clicar('#busca')
    await chrome.cdp('Input.insertText', { text: 'Pac' }, sessionId)
    await pausa(600)
    await popupLivre('.ant-select-dropdown', 'autocomplete')
    await clicar('.ant-select-dropdown nz-auto-option:nth-child(2)')
    assert.equal((await escolhas()).at(-1), 'Paciente Dois')
    await restaurado('autocomplete')
    console.log(`OK ${largura}x${altura}: ${(await escolhas()).join(', ')}`)
  }
  assert.deepEqual(host.problemas, [])
  console.log(`capturas: ${saida}`)
} catch (e) { falha = e }
chrome.fechar()
host.fechar()
if (falha) { console.error(falha.message); process.exit(1) }
