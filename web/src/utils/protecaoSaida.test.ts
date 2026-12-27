import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { decidirSaida, proximaSessaoEditor } from './protecaoSaida'
import { assinaturaTour, payloadTour } from '../pages/tours/tourForm.utils'
import type { RegraSegmentacaoTour } from '../types'

describe('proteção de saída', () => {
  test('mutação bloqueia, rascunho alterado confirma, limpo sai', () => {
    assert.equal(decidirSaida({ sujo: true, ocupado: true }), 'bloquear')
    assert.equal(decidirSaida({ sujo: true, ocupado: false }), 'confirmar')
    assert.equal(decidirSaida({ sujo: false, ocupado: false }), 'sair')
    assert.equal(decidirSaida(null), 'sair')
  })

  test('troca de destino ou de identidade gera formulário novo', () => {
    const a = { escopo: 'u1:t1', destino: 'A', versao: 1 }
    assert.equal(proximaSessaoEditor(a, 'u1:t1', 'A', false), a)
    assert.equal(proximaSessaoEditor(a, 'u1:t1', 'B', false).versao, 2)
    assert.equal(proximaSessaoEditor(a, 'u1:t1', 'novo:k1', false).versao, 2)
    assert.equal(proximaSessaoEditor(a, 'u2:t1', 'A', false).versao, 2)
    const novo = { escopo: 'u1:t1', destino: 'novo:k1', versao: 3 }
    assert.equal(proximaSessaoEditor(novo, 'u1:t1', 'novo:k2', false).versao, 4)
  })

  test('só o pós-criação mantém a mesma instância', () => {
    const novo = { escopo: 'u1:t1', destino: 'novo:k1', versao: 3 }
    assert.equal(proximaSessaoEditor(novo, 'u1:t1', 'A', true).versao, 3)
    assert.equal(proximaSessaoEditor(novo, 'u1:t1', 'A', false).versao, 4)
    assert.equal(proximaSessaoEditor(novo, 'u2:t1', 'A', true).versao, 4)
  })
})

describe('assinatura do Tour', () => {
  const form = {
    titulo: 'A', descricao: '', modo_identificacao: 'sistema_tela', tela: 'agenda', data_cy: '', url_contem: '',
    prioridade: '0', frequencia: 'sempre', frequencia_intervalo_dias: '',
  }
  const passo = {
    titulo: 'P', descricao: '', seletor_tipo: 'data_cy', seletor: 'x', tooltip_posicao: 'auto',
    acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual', seletor_confirmacao: '', secao: '',
  }
  const regras: RegraSegmentacaoTour[] = [
    { campo: 'perfil', operador: 'em_lista', valor: 'admin' },
    { campo: 'estado', operador: 'em_lista', valor: 'RN' },
  ]

  test('ignora campos não persistidos e a ordem das regras', () => {
    const base = assinaturaTour(form, [passo], regras)
    assert.equal(assinaturaTour({ ...form, data_cy: 'oculto', url_contem: '/oculto' }, [{ ...passo, seletor: ' x ' }], [...regras].reverse()), base)
  })

  test('detecta mudança de dado persistido', () => {
    const base = assinaturaTour(form, [passo], regras)
    assert.notEqual(assinaturaTour({ ...form, titulo: 'B' }, [passo], regras), base)
    assert.notEqual(assinaturaTour(form, [passo, passo], regras), base)
    assert.notEqual(assinaturaTour(form, [passo], []), base)
  })

  test('payload deriva público geral e destino do modo escolhido', () => {
    const payload = payloadTour({ ...form, modo_identificacao: 'data_cy', data_cy: 'pagina' }, [passo], [])
    assert.deepEqual([payload.publico_geral, payload.tela, payload.data_cy, payload.url_contem], [true, '', 'pagina', null])
  })
})
