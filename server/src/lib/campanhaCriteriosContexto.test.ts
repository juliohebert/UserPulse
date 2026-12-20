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

  test('formatarDataBR usa o fuso de São Paulo', () => assert.equal(formatarDataBR(new Date('2026-07-10T02:00:00Z')), '09/07/2026'))
})
