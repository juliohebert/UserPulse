import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { avaliarCriteriosContexto, formatarDataBR } from './campanhaCriteriosContexto'

// Testes diretos dos critérios puros (REF-014). A equivalência com o comportamento anterior está nas matrizes de
// caracterização de testarElegibilidade; aqui só a ordem, o contrato (criterio x motivoBloqueio) e a ausência de I/O.
const AGORA = new Date('2026-07-10T12:00:00.000Z')
const CAMP: any = {
  status: 'ATIVA', sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null, gatilho: 'ao_abrir_tela', evento: null,
  data_inicio: null, data_fim: null, segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [], segmentar_dominios: [],
  regras: [{ modo_identificacao: 'sistema_tela', tela: 'home', url_contem: null, data_cy: null }],
}

describe('avaliarCriteriosContexto', () => {
  test('ordem fixa dos critérios e nenhum bloqueio quando tudo casa', () => {
    const r = avaliarCriteriosContexto(CAMP, { sistema: 'erp', tela: 'home' }, AGORA)
    assert.deepEqual(r.map(x => x.criterio.nome), ['Campanha ativa', 'Vigência', 'Sistema', 'Tela/URL', 'Gatilho',
      'Segmentação — cliente', 'Segmentação — unidade', 'Segmentação — perfil', 'Segmentação — tipo de usuário', 'Segmentação — estado', 'Segmentação — domínio'])
    assert.ok(r.every(x => x.motivoBloqueio === undefined && x.criterio.status !== 'bloqueado'))
  })

  test('motivoBloqueio só existe nos bloqueados e na segmentação difere do detalhe', () => {
    const r = avaliarCriteriosContexto({ ...CAMP, status: 'INATIVA', segmentar_perfis: ['A'] }, { sistema: 'erp', tela: 'home', perfil: 'b' }, AGORA)
    const bloqueados = r.filter(x => x.criterio.status === 'bloqueado')
    assert.equal(bloqueados.length, 2)
    assert.equal(bloqueados[0].motivoBloqueio, 'A campanha está inativa.')
    assert.equal(bloqueados[1].motivoBloqueio, '"b" não está nos Perfil permitidos.')
    assert.equal(bloqueados[1].criterio.detalhe, 'Lista: [A]')
    assert.ok(r.filter(x => x.criterio.status !== 'bloqueado').every(x => x.motivoBloqueio === undefined))
  })

  test('não altera a campanha nem o pedido', () => {
    const entrada = { sistema: ' erp ', tela: ' home ' }
    const antes = JSON.stringify([CAMP, entrada])
    avaliarCriteriosContexto(CAMP, entrada, AGORA)
    assert.equal(JSON.stringify([CAMP, entrada]), antes)
  })

  // ELG-002 — sistema sem diferenciar caixa, como o widget público (buscarCandidatas usa `mode: insensitive`).
  const sistemaDe = (campanha: any, sistema: unknown) => avaliarCriteriosContexto(campanha, { sistema, tela: 'home' }, AGORA).find(x => x.criterio.nome === 'Sistema')!

  test('sistema: caixa diferente é o mesmo sistema (ok), inclusive com espaços nas bordas do pedido', () => {
    for (const inf of ['ERP', 'Erp', ' eRp ']) {
      const s = sistemaDe(CAMP, inf)
      assert.equal(s.criterio.status, 'ok', inf)
      assert.equal(s.criterio.detalhe, 'erp')
      assert.equal(s.motivoBloqueio, undefined)
    }
    assert.equal(sistemaDe({ ...CAMP, sistema: 'ERP-Web' }, 'erp-web').criterio.status, 'ok')
  })

  test('sistema: sistema diferente continua bloqueando, com a mesma mensagem', () => {
    const s = sistemaDe(CAMP, 'CRM')
    assert.equal(s.criterio.status, 'bloqueado')
    assert.equal(s.motivoBloqueio, 'Sistema "CRM" não corresponde ao configurado "erp".')
    // só a caixa é ignorada: acento, separador e sufixo continuam diferenciando
    for (const inf of ['érp', 'er p', 'erp2', 'erp-', 'e.p']) assert.equal(sistemaDe(CAMP, inf).criterio.status, 'bloqueado', inf)
  })

  test('sistema: caracteres especiais comparam literalmente (sem curinga nem regex)', () => {
    const camp = { ...CAMP, sistema: 'erp_1%(a)+b.c' }
    assert.equal(sistemaDe(camp, 'ERP_1%(A)+B.C').criterio.status, 'ok')
    for (const inf of ['erp_1%', 'erpx1%(a)+b.c', 'erp_1%(a)+bxc', '%', '_', '.*']) assert.equal(sistemaDe(camp, inf).criterio.status, 'bloqueado', inf)
  })

  test('sistema: vazio ou ausente continua sendo só aviso (não obrigatório, não bloqueia)', () => {
    for (const inf of [undefined, '', '   ', null]) {
      const s = sistemaDe(CAMP, inf)
      assert.equal(s.criterio.status, 'aviso', String(inf))
      assert.equal(s.criterio.detalhe, 'Nenhum sistema informado. A campanha é para "erp".')
      assert.equal(s.motivoBloqueio, undefined)
    }
  })

  test('URL que não casa: com data-cy vira aviso dependente do DOM; sem data-cy continua bloqueada', () => {
    const url = { modo_identificacao: 'url_contem', tela: null, url_contem: '/pedidos', data_cy: null }
    const cy = { modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: 'salvar' }
    const destino = (regras: any[], informado: string) => avaliarCriteriosContexto({ ...CAMP, regras }, { sistema: 'erp', url: informado }, AGORA)
      .find(x => x.criterio.nome === 'Tela/URL' || x.criterio.nome === 'Seletor CSS (data-cy)')!
    const misto = destino([url, cy], '/clientes')
    assert.equal(misto.criterio.status, 'aviso')
    assert.equal(misto.dependeElemento, true)
    assert.equal(misto.motivoBloqueio, undefined)
    assert.equal(destino([url], '/clientes').criterio.status, 'bloqueado')
    assert.equal(destino([url, { ...cy, data_cy: null }], '/clientes').criterio.status, 'bloqueado')
    assert.equal(destino([url, cy], '/pedidos').criterio.status, 'ok')
    assert.equal(destino([cy], '/clientes').dependeElemento, undefined)
  })

  test('formatarDataBR usa o fuso de São Paulo', () => assert.equal(formatarDataBR(new Date('2026-07-10T02:00:00Z')), '09/07/2026'))
})
