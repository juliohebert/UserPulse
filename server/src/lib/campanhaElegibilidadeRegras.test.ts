import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { eventoConclusaoCompativel, matchesUrlContem, ultimaInteracaoEmDias } from './campanhaElegibilidadeRegras'

const SEG = { segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: [], segmentar_usuario_tipos: [], segmentar_estados: [] }
const EV = { cliente_id: null, unidade_id: null, perfil: null, usuario_tipo: null, estado: null }

describe('matchesUrlContem', () => {
  test('caminho com barra casa por segmento; sem barra, por trecho', () => {
    assert.equal(matchesUrlContem('/pedidos', 'https://x.invalid/pedidos/1'), true)
    assert.equal(matchesUrlContem('/pedidos', '/pedidosx'), false)
    assert.equal(matchesUrlContem('trecho', 'algo/trecho/z'), true)
    assert.equal(matchesUrlContem(' https://a.invalid/pedidos ', '/pedidos'), true)
  })
})

describe('eventoConclusaoCompativel', () => {
  test('sem segmentação aceita qualquer contexto, inclusive nulo', () => assert.equal(eventoConclusaoCompativel(SEG, EV), true))
  test('lista preenchida exige valor presente e igual (perfil sem diferenciar caixa)', () => {
    assert.equal(eventoConclusaoCompativel({ ...SEG, segmentar_perfis: ['Admin'] }, { ...EV, perfil: 'admin' }), true)
    assert.equal(eventoConclusaoCompativel({ ...SEG, segmentar_perfis: ['Admin'] }, EV), false)
    assert.equal(eventoConclusaoCompativel({ ...SEG, segmentar_cliente_ids: ['A'] }, { ...EV, cliente_id: 'a' }), false)
    assert.equal(eventoConclusaoCompativel({ ...SEG, segmentar_cliente_ids: ['A'] }, { ...EV, cliente_id: 'A' }), true)
  })
})

describe('ultimaInteracaoEmDias', () => {
  const agora = new Date('2026-07-10T12:00:00.000Z')
  test('sem datas devolve null; ignora nulos', () => {
    assert.equal(ultimaInteracaoEmDias([], agora), null)
    assert.equal(ultimaInteracaoEmDias([null, undefined], agora), null)
  })
  test('usa a mais recente e arredonda dias para baixo', () => {
    const r = ultimaInteracaoEmDias([new Date('2026-06-01T00:00:00Z'), null, new Date('2026-07-08T13:00:00Z')], agora)
    assert.equal(r?.diasDesde, 1)
    assert.equal(r?.maisRecente.toISOString(), '2026-07-08T13:00:00.000Z')
  })
})
