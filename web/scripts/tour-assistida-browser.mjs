// Navegação assistida no navegador: widget.js REAL, host e API fictícios em loopback. Sem banco, .env ou rede externa.
// Uso (na raiz do worktree): node web/scripts/tour-assistida-browser.mjs
// Sai com 0 (passou), 1 (falhou) ou 2 (não executado: sem browser).
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { abrirChrome, criarAba, pausa, subirHost } from './motor-aceite01/apoio.mjs'

const saida = mkdtempSync(join(tmpdir(), 'tour-assistida-'))
const BTN = '[data-cy="btn-novo-agendamento"]'
const GAVETA = '.gaveta [data-cy="form-agendamento"]'

// ?registro=nao → host sem liberação; ?registro=salvar → liberação errada, apontando para um "Salvar".
const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Agenda fictícia</title></head>
<body style="margin:0;padding:24px;min-height:100vh;font-family:sans-serif">
<button type="button" data-cy="btn-novo-agendamento">Novo agendamento</button>
<p><button type="button" data-cy="btn-salvar">Salvar</button></p>
<aside class="gaveta" hidden style="position:fixed;top:0;right:0;width:320px;height:100%;padding:16px;background:#eef">
  <div data-cy="form-agendamento">Profissional, data e paciente: escolha manual.</div>
</aside>
<script>
  window.cliques = []
  addEventListener('click', e => {
    const alvo = e.target.closest('[data-cy]')
    if (!alvo) return
    window.cliques.push((e.isTrusted ? '' : 'SINTETICO:') + alvo.dataset.cy)
    if (alvo.dataset.cy === 'btn-novo-agendamento') setTimeout(() => { document.querySelector('.gaveta').hidden = false }, 400)
  }, true)
</script>
<script src="/widget.js"></script>
<script>
  const modo = new URLSearchParams(location.search).get('registro')
  window.UserPulse.init({
    public_key: 'ficticia', sistema: 'a-app', tela: 'home', usuario_id: 'u-ficticio',
    acoes_seguras: modo === 'nao' ? [] : [{ alvo: modo === 'salvar' ? '[data-cy="btn-salvar"]' : '${BTN}', resultado: '${GAVETA}' }],
  })
</script></body></html>`

const eventos = []
const host = await subirHost((metodo, rota, corpo) => {
  if (corpo?.tipo_evento) eventos.push(corpo.tipo_evento)
  return /candidatas$|jornadas$/.test(rota) ? [] : {}
}, PAGINA)
const chrome = await abrirChrome(saida)
const { cdp, ouvintes } = chrome
const problemas = []
ouvintes.push(({ method, params }) => {
  if (method === 'Runtime.exceptionThrown') problemas.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
})

async function abrir({ query = '', alvo = 'btn-novo-agendamento', preview = false, final = false } = {}) {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  for (const d of ['Page', 'Runtime']) await cdp(`${d}.enable`, {}, sessionId)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  const aba = criarAba(chrome, targetId, sessionId)
  abaAtual = aba
  await cdp('Page.navigate', { url: `${host.origem}/${query}` }, sessionId)
  await aba.frente()
  await aba.esperar(`!!window.UserPulse?._internal`, 'widget')
  await pausa(500)
  const passo = (seletor, extra) => ({ titulo: seletor, descricao: '', seletor_tipo: 'data_cy', seletor, ...extra })
  const tour = {
    id: 't1', slug: 't1', titulo: 'Agendar', sistema: 'a-app',
    passos: [
      passo(alvo, { acao_ao_avancar: 'abrir_com_proximo', modo_avanco_interacao: 'ao_clicar' }),
      passo('form-agendamento'),
    ],
  }
  eventos.length = 0
  await aba.js(`window.UserPulse._internal.iniciarTour(${JSON.stringify(tour)}, true, ${preview}, ${final})`)
  await aba.esperar(`!!document.querySelector('[data-up-tour-skip]')`, 'balão')
  await pausa(600)
  return aba
}

const PROXIMO = `document.querySelector('[data-up-tour-next]')`
const VOLTAR = `document.querySelector('[data-up-tour-back]')`
// textContent ancorado no contador: o CSS põe o texto em maiúsculas e o innerText muda junto.
const noPasso = (aba, n) => aba.esperar(
  `/^\\s*Passo ${n} de 2\\s*$/.test(document.querySelector('#userpulse-tour-root .up-tour-progress')?.textContent ?? '')`,
  `passo ${n}`)
const cliques = aba => aba.js('window.cliques')

const resultados = []
let abaAtual = null
// Só o texto do balão e os cliques do host fictício, mais a captura.
async function diagnostico() {
  if (!abaAtual) return ''
  try {
    const arquivo = join(saida, `falha-${resultados.length + 1}.png`)
    writeFileSync(arquivo, await abaAtual.foto())
    const estado = await abaAtual.js(`({ balao: document.querySelector('#userpulse-tour-root .up-tour-tooltip')?.textContent ?? null, cliques: window.cliques })`)
    return `\n  balão: ${JSON.stringify(estado.balao)}\n  cliques: ${JSON.stringify(estado.cliques)}\n  captura: ${arquivo}`
  } catch (e) { return `\n  sem diagnóstico: ${e.message}` }
}
async function caso(nome, corpo) {
  abaAtual = null
  try { await corpo(); resultados.push(['OK', nome]) } catch (e) { resultados.push(['FALHOU', `${nome}: ${e.message}${await diagnostico()}`]) }
  console.log(...resultados.at(-1))
}

try {
  for (const [nome, modo] of [['live', {}], ['prévia final', { preview: true, final: true }]]) {
    await caso(`${nome}: abrir não aciona; Próximo abre a gaveta uma vez e avança; Voltar não repete`, async () => {
      const aba = await abrir(modo)
      assert.deepEqual(await cliques(aba), [], 'acionou ao abrir')
      await aba.clicarExpr(PROXIMO, 'Próximo')
      await noPasso(aba, 2)
      assert.equal(await aba.js(`document.querySelector('.gaveta').hidden`), false)
      writeFileSync(join(saida, `${nome.replace(/\W+/g, '-')}-passo-2.png`), await aba.foto())
      await aba.clicarExpr(VOLTAR, 'Voltar')
      await noPasso(aba, 1)
      await pausa(1000)
      await noPasso(aba, 1)
      await aba.clicarExpr(PROXIMO, 'Próximo com a gaveta aberta')
      await noPasso(aba, 2)
      assert.deepEqual(await cliques(aba), ['SINTETICO:btn-novo-agendamento'])
      if (modo.preview) assert.deepEqual(eventos, [])
    })
  }

  await caso('revisão: só simula', async () => {
    const aba = await abrir({ preview: true })
    await aba.clicarExpr(PROXIMO, 'Simular avanço')
    await noPasso(aba, 2)
    assert.deepEqual(await cliques(aba), [])
  })

  for (const [nome, modo] of [
    ['sem liberação do sistema', { query: '?registro=nao' }],
    ['liberação apontando para Salvar', { query: '?registro=salvar', alvo: 'btn-salvar' }],
  ]) {
    await caso(`${nome}: sem Próximo e sem clique`, async () => {
      const aba = await abrir(modo)
      await pausa(1000)
      assert.equal(await aba.js(`!!(${PROXIMO})`), false)
      assert.deepEqual(await cliques(aba), [])
    })
  }
} finally {
  chrome.fechar()
  host.fechar()
}

problemas.push(...host.problemas)
const falhas = resultados.filter(r => r[0] !== 'OK').length
console.log(`\n${resultados.length - falhas}/${resultados.length} casos OK\nCapturas: ${saida}`)
if (problemas.length) console.log(`Problemas:\n- ${[...new Set(problemas)].join('\n- ')}`)
process.exit(falhas || problemas.length ? 1 : 0)
