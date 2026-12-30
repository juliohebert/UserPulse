// MOTOR-01C3: menu lateral aninhado em <div title>, gravado e reproduzido no Chrome. Host fictício, API simulada.
// Uso (na raiz): node web/scripts/motor01c3-browser.mjs   (0 passou, 1 falhou, 2 sem Chrome; SO=<trecho> filtra)
// Entrada igual à do usuário: link autorizado do gravador (token SÓ no fragmento), cliques de mouse (isTrusted),
// Voltar do navegador, "Finalizar" + "Passos prontos" e, depois, o player com os passos exportados.
// Não lê .env nem acessa rede externa.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { abrirChrome, criarAba, pausa, subirHost } from './motor-aceite01/apoio.mjs'

// PII sintética em title, texto, classe, id e data-*: nada disso pode sair no passo nem em pedido algum.
const PII = /maria|souza|exemplo\.test|000\.000|prontuario-de/i

// Estrutura relatada na homologação: itens sem role, data-cy, id próprio ou href. O destino tem um item comprovável.
const HOST_SCRIPT = `
  const item = (classe, titulo, extra = '') => '<div class="' + classe + '" title="' + titulo + '"' + extra + '><i class="ico"></i><span>' + titulo + '</span></div>'
  const grupo = (titulo, itens, fechado) => '<div class="group' + (fechado ? ' fechado' : '') + '">' + item('group-title', titulo)
    + '<div class="group-children"><div class="group-children-inner">' + itens.map(t => item('feature-item', t, ' aria-disabled="false"')).join('') + '</div></div></div>'
  const estado = { modulo: null, abertos: new Set(), inverter: false, semTituloSeguro: false }
  const MODULOS = ['Relatórios', 'Atendimento', 'Financeiro']
  const mostrarTela = () => {
    document.getElementById('tela').textContent = location.pathname
    document.getElementById('destino').innerHTML = location.pathname.endsWith('/dashboard') ? '<button data-cy="btn-exportar">Exportar</button>' : ''
  }
  const desenhar = () => {
    const lista = estado.inverter ? [...MODULOS].reverse() : MODULOS
    document.getElementById('railScroll').innerHTML = lista.map(t => '<button class="rail-button" title="' + t + '">·</button>').join('')
    document.getElementById('moduleList').innerHTML = lista.map(t => item('module-row' + (estado.modulo === t ? ' active' : ''), t)).join('')
    const grupos = [[estado.semTituloSeguro ? 'Maria Souza' : 'Indicadores', ['Geral']], ['Dashboard', ['Geral', 'Financeiro']]]
    if (estado.inverter) grupos.reverse()
    document.getElementById('featureBody').innerHTML = estado.modulo
      ? grupos.map(([t, i]) => grupo(t, i, !estado.abertos.has(t))).join('') : ''
    mostrarTela()
  }
  addEventListener('popstate', desenhar)
  addEventListener('click', e => {
    if (e.target.closest('[id^="userpulse"], .up-tour-overlay, [class^="up-"]')) return
    const m = e.target.closest('.module-row'), g = e.target.closest('.group-title'), f = e.target.closest('.feature-item')
    const alvo = m || g || f || e.target.closest('[data-cy]')
    if (alvo) window.name += '|' + (e.isTrusted ? '' : 'SINTETICO:') + (alvo.title || alvo.dataset.cy)
    if (m) { estado.modulo = m.title; desenhar() }
    // Só alterna a classe, para a transição CSS de abrir o grupo acontecer de fato.
    if (g) { estado.abertos.has(g.title) ? estado.abertos.delete(g.title) : estado.abertos.add(g.title); g.parentElement.classList.toggle('fechado') }
    if (f) { history.pushState(null, '', '/app/relatorios/dashboard'); mostrarTela() }
  })
  window.host = { estado, desenhar }
  desenhar()
`
const PAGINA = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Sistema fictício</title><style>
  body{margin:0;font:14px sans-serif;display:flex;min-height:800px} div[title],button[title]{cursor:pointer}
  #railScroll{width:40px;opacity:0} #railScroll button{width:36px;height:36px;display:block}
  #moduleSelector{width:180px} #featurePanel{width:220px} .module-row,.group-title,.feature-item{padding:8px}
  .group-children{overflow:hidden;transition:opacity .2s} .fechado>.group-children{opacity:0;height:0}
</style></head><body>
<div id="railScroll"></div>
<aside id="moduleSelector"><div id="moduleList"></div></aside>
<aside id="featurePanel"><div id="featureBody"></div></aside>
<main><h1 id="tela"></h1><div id="destino"></div>
  <div title="Maria Souza" class="maria-souza" id="prontuario-de-maria" data-nome="Maria Souza"><span>Maria Souza CPF 000.000.000-00</span></div>
  <div class="resultados"><div title="Maria Souza">Maria Souza</div><div title="Prontuario-de Maria">ficha</div></div>
  <table><tbody><tr><td><div title="Geral">Geral</div><div title="Agenda">Agenda</div></td></tr></tbody></table>
  <div role="dialog"><div title="Ajuda">Ajuda</div><div title="Suporte">Suporte</div></div>
</main>
<script>history.replaceState(null, '', '/app/home' + location.search + location.hash)</script>
<script>${HOST_SCRIPT}</script><script src="/widget.js"></script>
<script>window.UserPulse.init({ public_key: 'ficticia', sistema: 'erp', tela: 'home', usuario_id: 'u-ficticio' })</script></body></html>`

const futuro = () => new Date(Date.now() + 3_600_000).toISOString()
let alvoUnico = true
const api = (_metodo, caminho) => {
  if (caminho.includes('/autorizacao/')) {
    return {
      modo: 'gravador', sistema: 'erp', expira_em: futuro(), alvo_unico: alvoUnico, navegacao: true, transicao: true,
      rascunho: { titulo: 'Rascunho', descricao: '', prioridade: 0, tour_existente: false, passos: [] },
      sessao: { token: 'sessao.ficticia', expira_em: futuro() },
    }
  }
  return caminho.includes('candidatas') || caminho.includes('jornadas') || caminho.includes('campanhas') ? [] : {}
}

const saida = mkdtempSync(join(tmpdir(), 'motor01c3-'))
const host = await subirHost(api, PAGINA)
const chrome = await abrirChrome(saida)
let aba
const problemasPagina = []
chrome.ouvintes.push(m => { if (m.method === 'Runtime.exceptionThrown') problemasPagina.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text) })
async function novaAba(url) {
  if (aba) await chrome.cdp('Target.closeTarget', { targetId: aba.targetId })
  const { targetId } = await chrome.cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await chrome.cdp('Target.attachToTarget', { targetId, flatten: true })
  for (const m of ['Page.enable', 'Runtime.enable']) await chrome.cdp(m, {}, sessionId)
  await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
  aba = criarAba(chrome, targetId, sessionId)
  await chrome.cdp('Page.navigate', { url }, sessionId)
  await aba.esperar(`Boolean(window.UserPulse && window.UserPulse._internal && window.host)`, 'host')
}

const MODULO = t => `#moduleList .module-row[title="${t}"]`
const TITULO = t => `#featureBody .group-title[title="${t}"]`
const OPCAO = (g, t) => `.group-title[title="${g}"] + .group-children .feature-item[title="${t}"]`
// Seletores que o gravador deve produzir: região com ID, só filhos diretos, sem posição e sem classe.
const SEL_MODULO = t => `aside#moduleSelector > div#moduleList > div[title="${t}"]`
const SEL_TITULO = 'aside#featurePanel > div#featureBody > div > div[title="Dashboard"]'
const SEL_GERAL = 'aside#featurePanel > div#featureBody > div:has(> div[title="Dashboard"]) > div > div > div[title="Geral"]'

// Roda no navegador (serializada). `data-teste` é só o atalho do teste e não entra em seletor.
function montarAgendamento() {
  const select = (attrs, busca) => `<nz-select class="ant-select" style="display:inline-block" ${attrs}><div class="ant-select-selection" tabindex="0">`
    + `<span>Selecione</span>${busca ? '<input class="ant-select-search__field">' : ''}</div></nz-select>`
  const data = attrs => `<nz-date-picker ${attrs}><span class="ant-calendar-picker"><input class="ant-calendar-picker-input" readonly placeholder="Selecionar data"></span></nz-date-picker>`
  const item = (rotulo, campo) => `<nz-form-item><nz-form-label><label>${rotulo}</label></nz-form-label>${campo}</nz-form-item>`
  document.querySelector('main').innerHTML = '<form id="agendamentoForm">'
    + item('Profissional', select('id="profissional" formcontrolname="profissional"'))
    + '<nz-form-item data-teste="hora"><nz-form-label><label for="hora">Hora</label></nz-form-label><app-time-picker-agendamento>' + select('') + '</app-time-picker-agendamento></nz-form-item>'
    + item('Convênio', select('id="convenio" formcontrolname="convenioId"', true))
    + item('Procedimento', select('id="procedimento" formcontrolname="procedimento"'))
    + item('Data', '<app-date-picker-colorido>' + data('') + '</app-date-picker-colorido>')
    + item('Validade', data('id="validade_carteira" formcontrolname="validade_carteira"'))
    + item('Paciente', '<input formcontrolname="paciente" name="paciente" aria-autocomplete="list">') + '<button type="submit">Salvar</button></form>'
  document.querySelector('#agendamentoForm').addEventListener('submit', e => { e.preventDefault(); window.salvos = (window.salvos || 0) + 1 })
  const overlay = document.createElement('div'); overlay.className = 'cdk-overlay-container'; document.body.append(overlay)
  const fechar = () => { overlay.innerHTML = ''; document.querySelectorAll('.ant-select-open').forEach(e => e.classList.remove('ant-select-open')) }
  const abrir = html => { overlay.innerHTML = `<div class="cdk-overlay-pane" id="cdk-overlay-1">${html}</div>` }
  document.querySelector('#agendamentoForm').addEventListener('click', e => {
    const s = e.target.closest('nz-select'), d = e.target.closest('nz-date-picker')
    if (s) { fechar(); s.classList.add('ant-select-open'); abrir('<div class="ant-select-dropdown"><ul><li class="ant-select-dropdown-menu-item">Opção sintética</li></ul></div>') }
    if (d) { fechar(); abrir('<div class="ant-calendar-picker-container"><input class="ant-calendar-input"><table><tbody><tr><td role="gridcell" title="2031-05-17"><div>17</div></td></tr></tbody></table></div>'); overlay.querySelector('.ant-calendar-input').focus() }
  })
  overlay.addEventListener('mousedown', e => { if (e.target.closest('td')) e.preventDefault() }) // o foco fica no calendário
  document.querySelector('[formcontrolname="paciente"]').addEventListener('input', () => {
    abrir('<div class="ant-select-dropdown"><nz-auto-option>Opção sintética</nz-auto-option></div>')
    overlay.querySelector('nz-auto-option').addEventListener('mousedown', e => e.preventDefault())
  })
  overlay.addEventListener('click', e => { if (e.target.closest('li, nz-auto-option, td')) { window.escolhas = (window.escolhas || 0) + 1; fechar() } })
}

const passos = () => aba.js(`JSON.parse(sessionStorage.getItem('userpulse:recorder:v2') || '{"dados":{"passos":[]}}').dados.passos`)
const clicar = async seletor => { await aba.clicarExpr(`document.querySelector(${JSON.stringify(seletor)})`, seletor); await pausa(500) }
const clicarNoTexto = seletor => clicar(seletor + ' span')
// Seletores por `title` de passos que poderiam ser exportados (os bloqueados não contam).
const exportaveisPorTitulo = async () => (await passos()).filter(p => !p.alvo_ambiguo && /title/.test(p.seletor)).map(p => p.seletor)

async function gravar(ligado = true) {
  alvoUnico = ligado
  // Token SÓ no fragmento, como em produção (e na prova do MOTOR-01D2). Query não autoriza.
  await novaAba(`${host.origem}/inicio#userpulse_autorizacao_tour=tk.ficticio`)
  await aba.js(`window.name = ''`)
  await aba.esperar(`!!document.querySelector('[data-up-rec-finish]')`, 'gravador')
}
async function exportar() {
  await clicar('[data-up-rec-finish]')
  await clicar('[data-rev-gerar]')
  const json = JSON.parse(await aba.js(`document.querySelector('[data-up-rec-json]').value`))
  assert.equal(json.formato, 'userpulse.tour.v3')
  assert.ok(json.tour.passos_v3.filter(p => p.seletor).every(p => p.politica_alvo === 1))
  assert.doesNotMatch(JSON.stringify(json), PII)
  return json.tour.passos_v3
}
// Quantos elementos o seletor do passo encontra agora, e se o primeiro é o esperado.
const resolve = (seletor, esperado) => aba.js(`(() => {
  const achados = document.querySelectorAll(${JSON.stringify(seletor)})
  return [achados.length, achados[0] === document.querySelector(${JSON.stringify(esperado)})]
})()`)

const tela = () => aba.js(`(() => {
  const r = document.querySelector('.up-tour-overlay'); if (!r) return null
  const s = r.querySelector('.up-tour-spotlight')
  let sobre = null
  if (s) for (const el of document.querySelectorAll('[title]')) {
    const b = el.getBoundingClientRect()
    if (b.width && b.height && Math.abs(b.left - 4 - parseFloat(s.style.left)) < 2 && Math.abs(b.top - 4 - parseFloat(s.style.top)) < 2
      && Math.abs(b.height + 8 - parseFloat(s.style.height)) < 2 && Math.abs(b.width + 8 - parseFloat(s.style.width)) < 2) {
      sobre = (el.closest('#railScroll') ? 'rail:' : el.closest('#moduleList') ? 'modulo:'
        : (el.closest('.group')?.querySelector('.group-title')?.title ?? '') + '>') + el.title
    }
  }
  return { sobre, progresso: r.querySelector('.up-tour-progress')?.textContent, titulo: r.querySelector('.up-tour-title')?.textContent,
    aviso: r.querySelector('[role="status"]')?.textContent ?? '' }
})()`)
async function verTela(cond, rotulo, limite = 25000) {
  const fim = Date.now() + limite
  let t
  while (Date.now() < fim) {
    t = await tela()
    if (t && cond(t)) return t
    await pausa(100)
  }
  throw new Error(`${rotulo}: ${JSON.stringify(t)}`)
}
// `estado` roda antes de desenhar o host; `dom` altera o que foi desenhado.
async function tocar(passosTour, estado = '', dom = '') {
  await novaAba(`${host.origem}/inicio`)
  await aba.js(`window.name = ''; history.replaceState(null, '', '/app/home'); sessionStorage.clear(); localStorage.clear(); ${estado}; host.desenhar(); ${dom}`)
  await pausa(300)
  await aba.js(`window.UserPulse._internal.iniciarTour({ id: 't', slug: 't', titulo: 'T', frequencia: 'sempre', passos: ${JSON.stringify(passosTour)} }, true, false)`)
}
const passo = seletor => ({ titulo: 'P', seletor_tipo: 'css', seletor, politica_alvo: 1, modo_avanco_interacao: 'manual' })
// Nada é destacado; desfeita a alteração, o alvo certo volta (controle positivo: o player estava ativo).
async function semAlvo({ seletor, alvo, estado = '', dom, desfazer = '', rotulo }) {
  await tocar([passo(seletor)], estado, dom)
  await pausa(3000)
  assert.equal((await tela())?.sobre ?? null, null, rotulo)
  await aba.js(`${desfazer}; host.desenhar()`)
  await verTela(t => t.sobre === alvo, `${rotulo}: controle positivo`)
}

const ABRIR_DASHBOARD = `host.estado.modulo = 'Relatórios'; host.estado.abertos.add('Dashboard'); host.estado.abertos.add('Indicadores')`

// Grava módulo → grupo → item (que navega) e devolve a aba já na tela de destino.
async function gravarAteDestino() {
  await gravar()
  await clicarNoTexto(MODULO('Relatórios'))
  await clicarNoTexto(TITULO('Dashboard'))
  await clicarNoTexto(OPCAO('Dashboard', 'Geral'))
  await aba.esperar(`location.pathname === '/app/relatorios/dashboard'`, 'navegou')
  await pausa(1500) // o gravador observa a rota por intervalo
}
async function tocarAteGeral(lista) {
  await tocar(lista)
  await verTela(t => t.sobre === 'modulo:Relatórios', 'passo 1')
  await clicarNoTexto(MODULO('Relatórios'))
  await verTela(t => t.sobre === 'Dashboard>Dashboard', 'passo 2')
  await clicarNoTexto(TITULO('Dashboard'))
  await verTela(t => t.sobre === 'Dashboard>Geral', 'passo 3')
  await clicarNoTexto(OPCAO('Dashboard', 'Geral'))
}

const cenarios = {
  async 'destino comprovável: gravar, exportar v3 e reproduzir até o item do dashboard'() {
    await gravarAteDestino()
    await clicar('[data-cy="btn-exportar"]')
    const gravados = await passos()
    assert.deepEqual(gravados.filter(p => p.alvo_ambiguo).map(p => p.seletor), [], 'nenhum passo ambíguo')
    // D2 associa a navegação ao clique que a originou, sem criar etapa redundante.
    assert.deepEqual(gravados.map(p => p.seletor), [SEL_MODULO('Relatórios'), SEL_TITULO, SEL_GERAL, 'btn-exportar'])
    assert.deepEqual(gravados[2].navegacao, { v: 1, rota: '/app/relatorios/dashboard' })

    const exportados = await exportar()
    assert.deepEqual(exportados[2].navegacao, { v: 1, rota: '/app/relatorios/dashboard' })
    await tocarAteGeral(exportados)
    await verTela(t => t.progresso === 'Passo 4 de 4', 'chegada comprovada pelo item do destino')
    await clicar('[data-cy="btn-exportar"]')
    assert.equal(await aba.js(`window.name`), '|Relatórios|Dashboard|Geral|btn-exportar', 'só os cliques da pessoa')
  },

  // MOTOR-01D3: o relato completo, com Voltar IMEDIATO (sem esperar o poll) e nenhum alvo na tela intermediária.
  async 'relato com Voltar imediato: grava, exporta v2 e o player chega ao Atendimento'() {
    await gravar()
    await clicarNoTexto(MODULO('Relatórios'))
    await clicarNoTexto(TITULO('Dashboard'))
    await aba.clicarExpr(`document.querySelector(${JSON.stringify(OPCAO('Dashboard', 'Geral') + ' span')})`, 'Geral')
    await aba.esperar(`location.pathname === '/app/relatorios/dashboard'`, 'navegou')
    await aba.js(`history.back()`)
    await aba.esperar(`location.pathname === '/app/home'`, 'voltou')
    await pausa(800)
    await clicarNoTexto(MODULO('Atendimento'))
    assert.deepEqual((await passos()).map(p => p.seletor), [SEL_MODULO('Relatórios'), SEL_TITULO, SEL_GERAL, '', SEL_MODULO('Atendimento')])

    const exportados = await exportar()
    assert.deepEqual(exportados.map(p => p.navegacao ?? null), [null, null,
      { v: 2, origem: '/app/home', rota: '/app/relatorios/dashboard' },
      { v: 2, origem: '/app/relatorios/dashboard', rota: '/app/home' }, null])

    await tocarAteGeral(exportados)
    await aba.esperar(`location.pathname === '/app/relatorios/dashboard'`, 'player: navegou')
    await aba.js(`history.back()`)
    await verTela(t => t.progresso === 'Passo 5 de 5' && t.sobre === 'modulo:Atendimento', 'chegou ao Atendimento')
    assert.equal(await aba.js(`window.name`), '|Relatórios|Dashboard|Geral', 'só os cliques da pessoa')
  },

  async 'já no destino ou rota errada: não avança e orienta'() {
    const passosNav = [
      { titulo: 'Ida', seletor_tipo: 'css', seletor: '', navegacao: { v: 2, origem: '/app/home', rota: '/app/relatorios/dashboard' } },
      { titulo: 'Volta', seletor_tipo: 'css', seletor: '', navegacao: { v: 2, origem: '/app/relatorios/dashboard', rota: '/app/home' } },
      passo(SEL_MODULO('Atendimento')),
    ]
    await tocar(passosNav, '', `history.replaceState(null, '', '/app/relatorios/dashboard')`)
    await pausa(1500)
    let t = await tela()
    assert.equal(t.progresso, 'Passo 1 de 3', 'já no destino')
    await aba.js(`history.pushState(null, '', '/app/agenda'); history.pushState(null, '', '/app/relatorios/dashboard')`)
    await pausa(1500)
    t = await tela()
    assert.equal(t.progresso, 'Passo 1 de 3', 'vindo de outra tela')
  },

  async 'menu reordenado e grupo fechado: não troca de item'() {
    await tocar([passo(SEL_GERAL)], `host.estado.modulo = 'Relatórios'; host.estado.inverter = true; host.estado.abertos.add('Indicadores')`)
    // Dashboard fechado (altura 0, opacity 0) e o outro Geral visível: não destaca nenhum dos dois.
    await pausa(3000)
    assert.equal((await tela())?.sobre ?? null, null)
    await clicar(TITULO('Dashboard'))
    await verTela(t => t.sobre === 'Dashboard>Geral', 'abriu o grupo certo')
    assert.deepEqual(await resolve(SEL_MODULO('Relatórios'), MODULO('Relatórios')), [1, true], 'módulo reordenado')
  },

  async 'menu some: mesmo title em tabela, lista, main ou dado aninhado não é alvo'() {
    const DADOS = t => `'<table><tbody><tr><td><div title="${t}">x</div></td></tr></tbody></table>'
      + '<ul><li><div title="${t}">x</div></li></ul><div class="resultado"><div title="${t}">registro</div></div>'`
    const MIMICO = html => `document.querySelector('main').insertAdjacentHTML('beforeend', '<div id="mimico">${html}</div>')`
    const remover = `document.getElementById('mimico')?.remove()`
    await semAlvo({
      rotulo: 'módulo', seletor: SEL_MODULO('Relatórios'), alvo: 'modulo:Relatórios', desfazer: remover,
      dom: `document.getElementById('moduleList').innerHTML = ${DADOS('Relatórios')};`
        + MIMICO('<aside id="moduleSelector"><div id="moduleList"><div title="Relatórios">x</div></div></aside>'),
    })
    await semAlvo({
      rotulo: 'item do grupo', seletor: SEL_GERAL, alvo: 'Dashboard>Geral', estado: ABRIR_DASHBOARD, desfazer: remover,
      dom: `document.getElementById('featureBody').innerHTML = ${DADOS('Geral')};`
        + MIMICO('<aside id="featurePanel"><div id="featureBody"><div><div title="Dashboard">D</div><div><div><div title="Geral">G</div></div></div></div></div></aside>'),
    })
    // Mesma cadeia, mas o contêiner virou lista de opções, diálogo ou formulário.
    for (const [id, papel] of [['moduleList', 'listbox'], ['moduleSelector', 'dialog'], ['moduleList', 'form']]) {
      await semAlvo({
        rotulo: papel, seletor: SEL_MODULO('Relatórios'), alvo: 'modulo:Relatórios',
        dom: `document.getElementById('${id}').setAttribute('role', '${papel}')`,
        desfazer: `document.getElementById('${id}').removeAttribute('role')`,
      })
    }
  },

  async 'oculto por recorte, deslocamento ou transparência (sem tamanho 0) não é alvo'() {
    const L = `document.getElementById('moduleList')`, S = `document.getElementById('moduleSelector')`
    for (const [rotulo, dom] of [
      ['1px recortado', `${L}.style.cssText = 'height:1px;overflow:hidden'`],
      ['fora do recorte do aside', `${S}.style.overflow = 'hidden'; ${L}.style.transform = 'translateX(-179px)'`],
      ['fora da tela', `${L}.style.transform = 'translateX(-600px)'`],
      ['clip-path', `${L}.style.clipPath = 'inset(100%)'`],
      ['transparente', `${L}.style.opacity = '0'`],
    ]) {
      await semAlvo({ rotulo, seletor: SEL_MODULO('Relatórios'), alvo: 'modulo:Relatórios', dom, desfazer: `${L}.style.cssText = ''; ${S}.style.cssText = ''` })
    }
  },

  async 'cópia oculta não conta; duas visíveis não são escolhidas'() {
    const copiar = (seletor, estilo) => `{ const o = document.querySelector(${JSON.stringify(seletor)}); const c = o.cloneNode(true); c.style.cssText = '${estilo}'; o.after(c) }`
    for (const estilo of ['opacity:0', 'visibility:hidden', 'clip-path:inset(100%)', 'position:absolute;left:-600px']) {
      await tocar([passo(SEL_MODULO('Relatórios'))], '', copiar(MODULO('Relatórios'), estilo))
      await verTela(t => t.sobre === 'modulo:Relatórios', estilo)
    }
    await tocar([passo(SEL_MODULO('Relatórios'))], '', copiar(MODULO('Relatórios'), ''))
    await verTela(t => /mais de um item igual/.test(t.aviso), 'módulo duplicado')

    // O mesmo grupo repetido: recortado não conta; visível torna ambíguo.
    const grupo = '#featureBody .group:last-child'
    await tocar([passo(SEL_GERAL)], ABRIR_DASHBOARD, copiar(grupo, 'height:1px;overflow:hidden'))
    await verTela(t => t.sobre === 'Dashboard>Geral', 'cópia recortada do grupo')
    await tocar([passo(SEL_GERAL)], ABRIR_DASHBOARD, copiar(grupo, ''))
    await verTela(t => /mais de um item igual/.test(t.aviso), 'grupo duplicado')
  },

  async 'seletor estrito manual por title mantém o comportamento anterior'() {
    await tocar([passo('div[title="Relatórios"]')], '',
      `document.body.insertAdjacentHTML('afterbegin', '<div style="opacity:0"><div title="Relatórios" style="width:90px;height:20px">x</div></div>')`)
    await verTela(t => /mais de um item igual/.test(t.aviso), 'sem filtro novo fora do formato de menu')
  },

  async 'mesmo title em main não interfere na gravação'() {
    await gravar()
    await aba.js(`document.querySelector('main').insertAdjacentHTML('afterbegin', '<div title="Relatórios">cabeçalho</div>')`)
    await clicarNoTexto(MODULO('Relatórios'))
    const [p] = await passos()
    assert.equal(p.seletor, SEL_MODULO('Relatórios'))
    assert.deepEqual(await resolve(p.seletor, MODULO('Relatórios')), [1, true])
  },

  async 'sem região comprovada: nenhum seletor por title exportável'() {
    for (const preparar of [
      `document.getElementById('moduleSelector').removeAttribute('id')`, // aside genérico
      `document.getElementById('moduleSelector').id = 'maria-souza'`, // ID fora do vocabulário
      `{ const a = document.getElementById('moduleSelector'); const d = document.createElement('div'); d.id = a.id; d.append(...a.childNodes); a.replaceWith(d) }`, // sem landmark
    ]) {
      await gravar()
      await aba.js(preparar)
      await clicarNoTexto(MODULO('Relatórios'))
      assert.deepEqual(await exportaveisPorTitulo(), [], preparar)
      assert.doesNotMatch(JSON.stringify(await passos()), PII)
    }
  },

  async 'grupo sem cabeçalho seguro: item fica bloqueado, sem copiar o título'() {
    await gravar()
    await aba.js(`host.estado.semTituloSeguro = true; host.estado.abertos.add('Maria Souza'); host.desenhar()`)
    await clicarNoTexto(MODULO('Relatórios'))
    await clicarNoTexto(OPCAO('Maria Souza', 'Geral'))
    const gravados = await passos() // [0] módulo, [1] item; o clique no item também navega
    assert.ok(gravados[1].alvo_ambiguo, gravados[1].seletor)
    assert.doesNotMatch(JSON.stringify(gravados), PII)

    // Sem title no cabeçalho e item único agora: o grupo repetido continua indiferenciável.
    await gravar()
    await aba.js(`${ABRIR_DASHBOARD}; host.desenhar(); document.querySelector('.group:first-child .feature-item').remove();
      document.querySelectorAll('.group-title').forEach(t => t.removeAttribute('title'))`)
    await clicarNoTexto('#featureBody .group:last-child .feature-item[title="Geral"]')
    assert.deepEqual(await exportaveisPorTitulo(), [])
    assert.ok((await passos())[0].alvo_ambiguo)
  },

  async 'privacidade: PII, rótulo desconhecido, tabela, diálogo e dados não viram seletor por title'() {
    await gravar()
    await aba.js(`document.getElementById('moduleList').insertAdjacentHTML('beforeend', '<div class="module-row" title="Maria Souza"><span>x</span></div>')`)
    for (const s of ['#prontuario-de-maria span', '.resultados [title="Maria Souza"]', '.resultados [title="Prontuario-de Maria"]',
      'td [title="Geral"]', '[role="dialog"] [title="Ajuda"]', '#moduleList [title="Maria Souza"] span']) await clicar(s)
    assert.deepEqual(await exportaveisPorTitulo(), [])
    assert.ok((await passos()).every(p => p.alvo_ambiguo), JSON.stringify((await passos()).map(p => p.seletor)))
    assert.doesNotMatch(JSON.stringify(await passos()), PII)
    assert.doesNotMatch(JSON.stringify(host.pedidos), PII)
  },

  async 'contêiner com title não vira o alvo de uma opção interna'() {
    await gravar()
    await aba.js(`document.body.insertAdjacentHTML('afterbegin',
      '<aside id="sidebar"><div title="Cadastros"><div><div class="interna" style="height:20px;width:80px">opção</div></div><div title="Geral">outra</div></div></aside>')`)
    await clicar('.interna')
    assert.deepEqual((await passos()).map(p => p.seletor).filter(s => /Cadastros/.test(s)), [])
  },

  async 'apontar novamente no texto do item aplica o mesmo seletor seguro'() {
    await gravar()
    await aba.js(`${ABRIR_DASHBOARD}; host.desenhar()`)
    await clicarNoTexto(MODULO('Atendimento'))
    await clicar('[data-up-rec-finish]')
    await clicar('[data-rev-trocar]')
    await clicarNoTexto(OPCAO('Dashboard', 'Geral'))
    const [p] = await passos()
    assert.equal(p.seletor, SEL_GERAL)
    assert.ok(!p.alvo_ambiguo)
  },

  async 'grupo com chevron: abrir e fechar grava dois passos sem ambiguidade e reproduz'() {
    const CABECALHO = '#featureBody .group-title[title="Tratamentos"]'
    const SELETOR = 'aside#featurePanel > div#featureBody > div > div[title="Tratamentos"]'
    const GRUPOS = ['Financeiro', 'Tratamentos'].map(g => `<div class="group fechado"><div class="group-title" title="${g}"><span>${g}</span><span class="chevron">v</span></div>`
      + '<div class="group-children"><div class="group-children-inner"><div class="feature-item" title="Gerenciar"><span>Gerenciar</span></div></div></div></div>').join('')
    const montar = `document.getElementById('featureBody').innerHTML = ${JSON.stringify(GRUPOS)}`
    await gravar()
    await aba.js(montar)
    await clicarNoTexto(CABECALHO)
    await pausa(300) // fora da janela de duplo clique do gravador
    await clicar(CABECALHO + ' .chevron')
    const gravados = await passos()
    assert.deepEqual(gravados.map(p => [p.seletor, Boolean(p.alvo_ambiguo)]), [[SELETOR, false], [SELETOR, false]])

    await tocar(await exportar(), '', montar)
    await verTela(t => t.sobre === 'Tratamentos>Tratamentos', 'abrir')
    await clicarNoTexto(CABECALHO)
    await verTela(t => t.progresso === 'Passo 2 de 2' && t.sobre === 'Tratamentos>Tratamentos', 'fechar')

    // Duplicado, oculto ou desabilitado continua sem alvo.
    for (const dom of [
      `document.getElementById('featureBody').append(document.querySelector('#featureBody .group:last-child').cloneNode(true))`,
      `document.querySelector('${CABECALHO}').style.visibility = 'hidden'`,
      `document.querySelector('${CABECALHO}').setAttribute('aria-disabled', 'true')`,
    ]) {
      await tocar([passo(SELETOR)], '', `${montar}; ${dom}`)
      await pausa(3000)
      assert.equal((await tela())?.sobre ?? null, null, dom)
    }
  },

  async 'prévia: módulo que some após o clique real não trava o "Próximo"'() {
    await novaAba(`${host.origem}/inicio`)
    await aba.js(`window.name = ''; sessionStorage.clear(); host.desenhar();
      document.getElementById('moduleList').addEventListener('click', () => { document.getElementById('moduleSelector').style.display = 'none' })`)
    const lista = [{ ...passo(SEL_MODULO('Relatórios')), modo_avanco_interacao: 'ao_clicar' }, passo(SEL_TITULO)]
    await aba.js(`window.UserPulse._internal.iniciarTour({ id: 't', slug: 't', titulo: 'T', passos: ${JSON.stringify(lista)} }, true, true, true)`)
    await verTela(t => t.sobre === 'modulo:Relatórios', 'passo 1')
    await pausa(4500) // passada a janela de vigia do destaque
    await clicarNoTexto(MODULO('Relatórios'))
    assert.equal((await tela()).progresso, 'Passo 1 de 2', 'a prévia não avança sozinha')
    await clicar('[data-up-tour-next]')
    await verTela(t => t.progresso === 'Passo 2 de 2' && t.sobre === 'Dashboard>Dashboard', 'passo 2')
    assert.equal(await aba.js(`window.name`), '|Relatórios', 'só o clique da pessoa')
  },

  // DOM no formato do ng-zorro 8 (sem Angular): popup no overlay, host com ant-select-open, opção sem vínculo.
  async 'agendamento: um passo por campo, sem opção, data ou texto digitado'() {
    const montar = `(${montarAgendamento})()`
    const F = 'form#agendamentoForm '
    await gravar()
    await aba.js(montar)
    const OPCAO_LISTA = '.cdk-overlay-container li', DIA = '.ant-calendar-picker-container td div'
    const escolher = async (campo, popup) => { await clicar(campo); await clicar(popup) }
    // A mesma sequência de interações da pessoa, na gravação e no player. "validade_carteira" fica de vizinho, sem clique.
    const INTERACOES = [
      () => escolher('#profissional .ant-select-selection', OPCAO_LISTA),
      () => escolher('[data-teste="hora"] .ant-select-selection', OPCAO_LISTA),
      () => escolher('#convenio input', OPCAO_LISTA), // clique cai na busca do select
      () => escolher('#procedimento .ant-select-selection', OPCAO_LISTA),
      () => escolher('app-date-picker-colorido input', DIA),
      async () => {
        await aba.digitar(`document.querySelector('[formcontrolname="paciente"]')`, 'paciente', 'Maria Souza')
        await clicar('nz-auto-option')
      },
      () => clicar(F + 'button[type="submit"]'), // submit fictício: preventDefault e contador
    ]
    for (const interagir of INTERACOES) await interagir()
    const gravados = await passos()
    assert.deepEqual(gravados.map(p => p.seletor_tipo === 'id' ? '#' + p.seletor : p.seletor).slice(0, 6), [
      '#profissional', F + 'nz-form-item:has(label[for="hora"]) nz-select', '#convenio',
      F + 'nz-select[formcontrolname="procedimento"]', F + 'app-date-picker-colorido nz-date-picker input',
      'input[name="paciente"]',
    ])
    assert.equal(gravados.length, 7, JSON.stringify(gravados.map(p => p.seletor)))
    assert.deepEqual(gravados.filter(p => p.alvo_ambiguo).map(p => p.seletor), [], 'nenhum passo bloqueado')
    assert.ok(gravados.slice(0, 6).every(p => p.modo_avanco_interacao === 'manual'), JSON.stringify(gravados))
    const lista = await exportar()
    assert.equal(lista.length, 7)
    assert.doesNotMatch(JSON.stringify(lista), /Opção sintética|2031-05-17/)

    // Player: a pessoa interage com cada campo destacado; o tour não clica, digita nem salva por ela.
    const VIGIA = `for (const t of ['click', 'input', 'submit']) addEventListener(t, e => { if (!e.isTrusted) window.sinteticos = (window.sinteticos || []).concat(t) }, true)`
    await tocar(lista, '', `${montar}; ${VIGIA}`)
    for (let i = 0; i < lista.length; i++) {
      await verTela(t => t.progresso === `Passo ${i + 1} de ${lista.length}` && !t.aviso, `passo ${i + 1}`)
      await aba.esperar(`Boolean(document.querySelector('.up-tour-spotlight'))`, `destaque ${i + 1}`)
      assert.equal(await aba.js(`window.salvos || 0`), 0, `nada salvo antes do passo ${i + 1}`)
      await INTERACOES[i]()
      if (i < lista.length - 1) await clicar('[data-up-tour-next]')
    }
    assert.deepEqual(await aba.js(`[window.escolhas || 0, window.salvos || 0, window.sinteticos || []]`), [6, 1, []])
    assert.equal(await aba.js(`document.querySelector('[formcontrolname="paciente"]').value`), 'Maria Souza')
    assert.ok(await aba.js(`Boolean(document.querySelector('[formcontrolname="validade_carteira"]'))`))

    // Ambíguo, oculto ou removido: sem destaque.
    for (const dom of [
      `document.querySelector('#agendamentoForm').append(document.querySelector('[data-teste="hora"]').cloneNode(true))`,
      `document.querySelector('[data-teste="hora"]').style.display = 'none'`,
      `document.querySelector('[data-teste="hora"]').remove()`,
    ]) {
      await tocar([lista[1]], '', `${montar}; ${dom}`)
      await pausa(3000)
      assert.equal(await aba.js(`Boolean(document.querySelector('.up-tour-spotlight'))`), false, dom)
    }
  },

  // "validade_carteira" está fora do vocabulário: o passo fica bloqueado.
  async 'agendamento: campo fora do vocabulário segue bloqueado'() {
    await gravar()
    await aba.js(`(${montarAgendamento})()`)
    await clicar('[formcontrolname="validade_carteira"] input')
    await clicar('.ant-calendar-picker-container td div')
    const gravados = await passos()
    assert.deepEqual(gravados.map(p => Boolean(p.alvo_ambiguo)), [true], JSON.stringify(gravados))
    assert.doesNotMatch(JSON.stringify(gravados), /2031-05-17/)
  },

  async 'agendamento: opção de lista sem campo aberto segue bloqueada'() {
    await gravar()
    await aba.js(`(${montarAgendamento})()`)
    await clicar('#profissional .ant-select-selection')
    await aba.js(`document.querySelector('#profissional').classList.remove('ant-select-open')`)
    await clicar('.cdk-overlay-container li')
    const gravados = await passos()
    assert.equal(gravados.length, 2)
    assert.ok(gravados[1].alvo_ambiguo)
  },

  async 'flag de alvo único desligada: captura anterior, sem title'() {
    await gravar(false)
    await clicarNoTexto(MODULO('Relatórios'))
    assert.deepEqual((await passos()).map(p => p.seletor).filter(s => /title/.test(s)), [])
  },
}

let falhas = 0
try {
  const so = process.env.SO
  for (const [nome, cenario] of Object.entries(cenarios).filter(([n]) => !so || n.includes(so))) {
    try { await cenario(); console.log('ok   ', nome) }
    catch (erro) { falhas++; console.log('FALHA', nome, '-', erro.message) }
  }
  const problemas = [...host.problemas, ...problemasPagina]
  if (problemas.length) { falhas++; console.log('FALHA erros de página/API:', problemas) }
} finally {
  chrome.fechar(); host.fechar()
  await pausa(500)
  rmSync(saida, { recursive: true, force: true })
}
process.exit(falhas ? 1 : 0)
