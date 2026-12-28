import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseListaSegmentacao } from '../campanhas/campanhaForm.utils'
import { payloadTour, sincronizarTextoLista, tipoSeletorGatilho } from './tourForm.utils'

// Reproduz o ciclo do campo: cada tecla sobe a lista, que volta unida pela regra salva.
function digitar(entrada: string) {
  let texto = ''
  let valor = ''
  for (const tecla of entrada) {
    texto += tecla
    valor = parseListaSegmentacao(texto).join(',')
    texto = sincronizarTextoLista(texto, valor ? valor.split(',') : [])
  }
  return { texto, valor }
}

describe('lista de segmentação digitada', () => {
  test('mantém vírgula, espaço e palavras compostas enquanto a pessoa digita', () => {
    assert.deepEqual(digitar('Gestor de Unidade, '), { texto: 'Gestor de Unidade, ', valor: 'Gestor de Unidade' })
    assert.deepEqual(digitar(' Gestor de Unidade ,, Enfermeiro,'), {
      texto: ' Gestor de Unidade ,, Enfermeiro,', valor: 'Gestor de Unidade,Enfermeiro',
    })
  })

  test('mudança externa (recarregar, trocar versão) reescreve o texto', () => {
    assert.equal(sincronizarTextoLista('A, B', ['C']), 'C')
    assert.equal(sincronizarTextoLista('A,', []), '')
  })

  test('salvar com o campo ainda focado envia a lista completa', () => {
    const { valor } = digitar('Gestor de Unidade, Enfermeiro')
    const form = {
      descricao: '', modo_identificacao: 'sistema_tela', tela: 'home', data_cy: '', url_contem: '',
      prioridade: '0', frequencia: 'sempre', frequencia_intervalo_dias: '',
    }
    const payload = payloadTour(form, [], [{ campo: 'perfil', operador: 'em_lista', valor }])
    assert.equal(payload.segmentacao_regras?.[0].valor, 'Gestor de Unidade,Enfermeiro')
  })
})

describe('tipo do seletor no gatilho elemento', () => {
  test('preserva o tipo salvo, inclusive com o valor apagado', () => {
    for (const seletor_tipo of ['data_cy', 'id', 'css'] as const) {
      assert.equal(tipoSeletorGatilho({ tipo: 'elemento', seletor_tipo, seletor: '' }), seletor_tipo)
    }
  })

  test('sem tipo: valor existente segue como data-cy (leitura do widget); gatilho novo é CSS', () => {
    assert.equal(tipoSeletorGatilho({ tipo: 'elemento', seletor: 'agenda' }), 'data_cy')
    assert.equal(tipoSeletorGatilho({ tipo: 'elemento' }), 'css')
  })
})
