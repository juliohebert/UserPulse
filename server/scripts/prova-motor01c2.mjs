// MOTOR-01C2 — prova em Chrome real com host FICTÍCIO. NÃO entra no `npm test`.
// Uso (na pasta server/): node scripts/prova-motor01c2.mjs   [CHROME=/caminho/do/chrome]
// Só loopback: serve o widget.js local, a API é um fetch simulado na própria página; sem banco, rede externa ou segredo.
// Cliques são os do navegador (isTrusted), via DevTools Protocol.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WIDGET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/public/widget.js')

const PAGINA = `<!doctype html><meta charset="utf-8"><title>host ficticio</title>
<style>button{display:block;width:160px;height:32px;margin:8px}</style>
<div id="app"></div><p>Paciente Maria Exemplo - CPF 000.000.000-00</p>
<script>
  window.chamadas = []
  window.fetch = function (url, o) {
    window.chamadas.push({ url: String(url), corpo: (o && o.body) || '' })
    var u = String(url)
    var corpo = u.indexOf('candidatas') !== -1 || u.indexOf('/jornadas') !== -1 || u.indexOf('/campanhas') !== -1 ? [] : {}
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(corpo) }, text: function () { return Promise.resolve('') } })
  }
</script>
<script src="/widget.js"></script>`

const servidor = http.createServer((req, res) => {
  const js = req.url.startsWith('/widget.js')
  res.setHeader('Content-Type', js ? 'text/javascript' : 'text/html')
  res.end(js ? fs.readFileSync(WIDGET) : PAGINA)
})

const dormir = ms => new Promise(r => setTimeout(r, ms))

async function esperar(cond, rotulo, limite = 25000) {
  const fim = Date.now() + limite
  for (;;) {
    const v = await cond()
    if (v) return v
    if (Date.now() > fim) throw new Error('tempo esgotado: ' + rotulo)
    await dormir(100)
  }
}

async function main() {
  await new Promise(r => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'motor01c2-'))
  const chrome = spawn(process.env.CHROME || 'google-chrome',
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--no-first-run', '--window-size=1200,900', 'about:blank'],
    { stdio: 'ignore' })
  let ws
  try {
    const arquivo = path.join(perfil, 'DevToolsActivePort')
    await esperar(() => fs.existsSync(arquivo) && fs.readFileSync(arquivo, 'utf8').includes('\n'), 'Chrome')
    const porta = fs.readFileSync(arquivo, 'utf8').split('\n')[0]
    const alvos = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json()
    ws = new WebSocket(alvos.find(a => a.type === 'page').webSocketDebuggerUrl)
    await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = erro })
    let seq = 0
    const pendentes = new Map()
    ws.onmessage = e => {
      const m = JSON.parse(e.data)
      const p = pendentes.get(m.id)
      if (!p) return
      pendentes.delete(m.id)
      if (m.error) p.erro(new Error(m.error.message)); else p.ok(m.result)
    }
    const cdp = (method, params = {}) => new Promise((ok, erro) => { pendentes.set(++seq, { ok, erro }); ws.send(JSON.stringify({ id: seq, method, params })) })
    const js = async expr => {
      const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result.value
    }

    const passo = (seletor, extra = {}) => ({ titulo: 'Passo', seletor_tipo: 'data_cy', seletor, politica_alvo: 1, modo_avanco_interacao: 'manual', ...extra })
    const clique = passo('salvar', { acao_ao_avancar: 'clicar_elemento', modo_avanco_interacao: 'ao_clicar' })
    const fim = passo('fim', { titulo: 'Fim' })
    const botao = (cy, id, extra = '') => `<button data-cy="${cy}" id="${id}" ${extra}>${id}</button>`

    const abrir = async (html, passos, preview = false) => {
      await cdp('Page.navigate', { url: base + '/' })
      await esperar(() => js('Boolean(window.UserPulse && window.UserPulse._internal)'), 'widget')
      await js(`sessionStorage.clear(); localStorage.clear(); document.getElementById('app').innerHTML = ${JSON.stringify(html)};
        window.UserPulse.init({ public_key: 'pk', sistema: 'erp', tela: 'home', usuario_id: 'u1' })`)
      await dormir(300)
      await js(`window.UserPulse._internal.iniciarTour({ id: 't', slug: 't', titulo: 'T', frequencia: 'sempre', passos: ${JSON.stringify(passos)} }, true, ${preview})`)
    }
    const tela = () => js(`(function () {
      var r = document.querySelector('.up-tour-overlay'); if (!r) return null
      var s = r.querySelector('.up-tour-spotlight'), sobre = null
      if (s) Array.prototype.forEach.call(document.querySelectorAll('#app [id]'), function (el) {
        var b = el.getBoundingClientRect()
        if (b.width && Math.abs(b.left - 4 - parseFloat(s.style.left)) < 2 && Math.abs(b.top - 4 - parseFloat(s.style.top)) < 2 && Math.abs(b.width + 8 - parseFloat(s.style.width)) < 2) sobre = el.id
      })
      var t = r.querySelector('.up-tour-title'), p = r.querySelector('.up-tour-progress'), a = r.querySelector('[role="status"]')
      return { titulo: t && t.textContent, progresso: p && p.textContent, sobre: sobre, aviso: a && a.textContent,
        proximo: !!r.querySelector('[data-up-tour-next]'), concluir: !!r.querySelector('[data-up-tour-finish]'),
        pular: !!r.querySelector('[data-up-tour-skip-passo]'), tentar: !!r.querySelector('[data-up-tour-retry]'),
        voltar: !!r.querySelector('[data-up-tour-back]') }
    })()`)
    const ver = (cond, rotulo) => esperar(async () => { const t = await tela(); return t && cond(t) ? t : null }, rotulo)
    const clicar = async seletor => {
      const p = await js(`(function () { var b = document.querySelector(${JSON.stringify(seletor)}).getBoundingClientRect(); return { x: b.left + 10, y: b.top + 10 } })()`)
      for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 })
    }
    const eventos = () => js(`window.chamadas.filter(function (c) { return c.url.indexOf('/tour/evento') !== -1 }).length`)
    const emPasso = n => t => t.progresso === `Passo ${n} de 2`

    const cenarios = {
      async 'alvo único estável'() {
        await abrir(botao('salvar', 'a') + botao('fim', 'z'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await clicar('#a')
        await ver(emPasso(2), 'avanço pelo clique real')
      },
      async 'duas ocorrências visíveis: não destaca, não avança, avisa'() {
        await abrir(botao('salvar', 'a') + botao('salvar', 'b'), [clique, fim])
        const t = await ver(t => t.titulo === 'Não deu para identificar o item', 'aviso')
        assert.equal(t.sobre, null); assert.equal(t.proximo, false); assert.equal(t.concluir, false)
        assert.match(t.aviso, /mais de um item igual/)
        assert.ok(t.tentar && t.voltar && !t.pular)
        await clicar('#b'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
      },
      async 'duplicata oculta não conta'() {
        await abrir(botao('salvar', 'oculto', 'style="display:none"') + botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque no visível')
      },
      async 'DOM reordenado mantém o mesmo item'() {
        await abrir(botao('outro', 'o') + botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('app').appendChild(document.getElementById('o'))`)
        await ver(t => t.sobre === 'a', 'destaque acompanhou')
      },
      async 'modal duplica o alvo bem depois: retira, ignora clique e volta'() {
        await abrir(botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await dormir(9000) // além da janela de vigília do passo legado
        await js(`document.getElementById('app').insertAdjacentHTML('beforeend', '<div role="dialog" id="m">${botao('salvar', 'b')}</div>')`)
        await ver(t => t.titulo === 'Não deu para identificar o item' && t.sobre === null, 'retirou')
        await clicar('#a'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
        await js(`document.getElementById('m').remove()`)
        await ver(t => t.sobre === 'a', 'recuperou')
        await clicar('#a')
        await ver(emPasso(2), 'avançou')
      },
      async 'clique no mesmo instante da duplicação não vale'() {
        await abrir(botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('a').addEventListener('mousedown', function () { document.getElementById('app').insertAdjacentHTML('beforeend', '${botao('salvar', 'b')}') })`)
        await clicar('#a'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
      },
      async 'nó substituído só vale depois de Tentar novamente'() {
        await abrir(botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('a').outerHTML = '${botao('salvar', 'novo')}'`)
        const t = await ver(t => /mudou na tela/.test(t.aviso || ''), 'pede confirmação')
        assert.equal(t.sobre, null); assert.equal(t.pular, false)
        await clicar('#novo'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
        await clicar('[data-up-tour-retry]')
        await ver(t => t.sobre === 'novo', 'consentido')
        await clicar('#novo')
        await ver(emPasso(2), 'avançou no nó novo')
      },
      async 'original some e sobra outro igual: não reatribui sozinho'() {
        await abrir(botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('app').insertAdjacentHTML('beforeend', '${botao('salvar', 'b')}')`)
        await ver(t => /mais de um item igual/.test(t.aviso || ''), 'ambíguo')
        await js(`document.getElementById('a').remove()`)
        const t = await ver(t => /mudou na tela/.test(t.aviso || ''), 'não reatribui')
        assert.equal(t.sobre, null); assert.equal(t.pular, false); assert.equal(t.proximo, false)
        await clicar('#b'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
      },
      async 'clique repetido no alvo anterior não avança de novo'() {
        await abrir(botao('salvar', 'a') + botao('fim', 'z'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await clicar('#a')
        await ver(emPasso(2), 'avançou')
        await clicar('#a'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 2 de 2')
      },
      async 'DOM grande com mutação contínua: consultas espaçadas'() {
        await abrir(botao('salvar', 'a') + '<div id="massa">' + '<span>x</span>'.repeat(20000) + '</div>', [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await dormir(1000)
        const consultas = await js(`new Promise(function (ok) {
          var n = 0, original = document.querySelectorAll.bind(document), massa = document.getElementById('massa')
          document.querySelectorAll = function (s) { if (String(s).indexOf('salvar') !== -1) n++; return original(s) }
          var t = setInterval(function () { massa.setAttribute('data-n', String(Math.random())) }, 16)
          setTimeout(function () { clearInterval(t); document.querySelectorAll = original; ok(n) }, 2000)
        })`)
        console.log('      consultas em 2 s:', consultas)
        assert.ok(consultas > 0 && consultas <= 25, String(consultas))
        await clicar('#a')
        await ver(emPasso(2), 'segue funcionando')
      },
      async 'alvo desaparece e reaparece'() {
        await abrir(botao('salvar', 'a'), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('a').style.display = 'none'`)
        await ver(t => t.titulo === 'Não deu para identificar o item' && /não está à vista/.test(t.aviso), 'sumiu')
        await js(`document.getElementById('a').style.display = ''`)
        await ver(t => t.sobre === 'a', 'voltou')
      },
      async 'o próprio clique esconde o botão: ainda avança'() {
        await abrir(botao('salvar', 'a', `onclick="this.style.display='none'"`), [clique, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await clicar('#a')
        await ver(emPasso(2), 'avançou')
      },
      async 'confirmação só vale depois de clique em alvo único'() {
        const p = passo('salvar', { modo_avanco_interacao: 'ao_aparecer_elemento', seletor_confirmacao: '.ok' })
        await abrir(botao('salvar', 'a'), [p, fim])
        await ver(t => t.sobre === 'a', 'destaque')
        await js(`document.getElementById('app').insertAdjacentHTML('beforeend', '<i class="ok">ok</i>')`); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
        await clicar('#a')
        await ver(emPasso(2), 'avançou')
      },
      async 'último passo ambíguo não oferece Concluir nem Pular'() {
        await abrir(botao('fim', 'a') + botao('fim', 'b'), [fim])
        const t = await ver(t => t.titulo === 'Não deu para identificar o item', 'aviso')
        assert.equal(t.concluir, false); assert.equal(t.pular, false); assert.equal(t.tentar, true)
      },
      async 'legado mantém o primeiro visível'() {
        const legado = { ...clique, politica_alvo: null }
        await abrir(botao('salvar', 'a') + botao('salvar', 'b'), [legado, fim])
        await ver(t => t.sobre === 'a', 'primeiro')
        await clicar('#a')
        await ver(emPasso(2), 'avançou')
      },
      async 'prévia: sem eventos e sem avanço por clique'() {
        await abrir(botao('salvar', 'a'), [clique, fim], true)
        await ver(t => t.sobre === 'a', 'destaque')
        await clicar('#a'); await dormir(1500)
        assert.equal((await tela()).progresso, 'Passo 1 de 2')
        assert.equal(await eventos(), 0)
      },
      async 'navegação D2: rota certa com alvo duplicado não comprova'() {
        const nav = { titulo: 'Mude de tela', seletor_tipo: 'data_cy', seletor: '', navegacao: { v: 1, rota: '/agenda' } }
        await abrir(botao('salvar', 'a') + botao('salvar', 'b'), [nav, passo('salvar')])
        await ver(emPasso(1), 'navegação')
        await js(`history.pushState({}, '', '/agenda')`); await dormir(1500)
        const t = await tela()
        assert.equal(t.progresso, 'Passo 1 de 2'); assert.equal(t.pular, false); assert.equal(t.proximo, false)
        await js(`document.getElementById('b').remove()`)
        await ver(emPasso(2), 'chegada comprovada')
      },
      async 'privacidade: nenhum texto do host sai'() {
        await abrir(botao('salvar', 'a') + botao('salvar', 'b'), [clique, fim])
        await ver(t => t.titulo === 'Não deu para identificar o item', 'aviso')
        const tudo = await js(`JSON.stringify(window.chamadas)`)
        assert.doesNotMatch(tudo, /Maria|000\.000/)
      },
    }

    let falhas = 0
    for (const [nome, cenario] of Object.entries(cenarios)) {
      try { await cenario(); console.log('ok   ', nome) }
      catch (erro) { falhas++; console.log('FALHA', nome, '-', erro.message) }
    }
    console.log(`${Object.keys(cenarios).length - falhas}/${Object.keys(cenarios).length} cenários`)
    process.exitCode = falhas ? 1 : 0
  } finally {
    ws?.close()
    chrome.kill()
    servidor.close()
    await dormir(500)
    fs.rmSync(perfil, { recursive: true, force: true })
  }
}

await main()
