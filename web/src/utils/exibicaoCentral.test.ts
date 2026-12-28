import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aplicarConfirmados, chaveBloco, type Confirmados } from './exibicaoCentral'

test('blocos irmãos têm keys distintas e trocar de sistema remonta cada um', () => {
  const chaves = ['s1', 's2'].flatMap(id => [chaveBloco('botao', id), chaveBloco('exibicao', id)])
  assert.equal(new Set(chaves).size, chaves.length)
})

test('resposta de lista atrasada não desfaz o que foi confirmado depois do pedido', () => {
  const itens = [{ id: 'a', titulo: 'A', exibir: true }, { id: 'b', titulo: 'B', exibir: true }]
  const confirmados: Confirmados = new Map([['a', { exibir: false, ordem: 2 }]])
  assert.deepEqual(aplicarConfirmados(itens, confirmados, 1).map(i => i.exibir), [false, true])
  // Pedido feito depois da confirmação: vale o servidor (outra pessoa pode ter mudado).
  assert.deepEqual(aplicarConfirmados(itens, confirmados, 2).map(i => i.exibir), [true, true])
})
