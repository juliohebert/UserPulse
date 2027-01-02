import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mover, porPosicao } from './centralOrdem'
import { codificarCursor, decodificarCursor } from './cursorPagina'

test('posicionados primeiro; sem posição mantém a ordem padrão recebida (item novo não some)', () => {
  const lista = [{ id: 'novo', p: null }, { id: 'b', p: 2 }, { id: 'velho', p: null }, { id: 'a', p: 1 }]
  assert.deepEqual(porPosicao(lista, (l) => l.p).map((l) => l.id), ['a', 'b', 'novo', 'velho'])
})

test('mover: grava só o prefixo necessário e preserva os já posicionados', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(mover(ids, 0, 'c', 'b', 'subir'), ['a', 'c', 'b'])
  assert.deepEqual(mover(ids, 0, 'b', 'c', 'descer'), ['a', 'c', 'b'])
  assert.deepEqual(mover(ids, 4, 'b', 'a', 'subir'), ['b', 'a', 'c', 'd'])
})

test('mover: vizinho diferente do visto na tela, ponta ou id fora do escopo = conflito', () => {
  const ids = ['a', 'b', 'c']
  assert.equal(mover(ids, 0, 'c', 'a', 'subir'), null)
  assert.equal(mover(ids, 0, 'a', 'b', 'subir'), null)
  assert.equal(mover(ids, 0, 'x', 'a', 'descer'), null)
  assert.equal(mover(ids, 0, 'c', 'x', 'descer'), null)
})

test('cursor com posição: ida e volta com e sem vínculo; sem posição mantém o formato anterior', () => {
  const d = new Date('2026-06-01T12:00:00.000Z')
  assert.deepEqual(decodificarCursor(codificarCursor(d, 'x', undefined, 3)), { data: d, id: 'x', ordem: 3 })
  assert.deepEqual(decodificarCursor(codificarCursor(d, 'x', 'v', 3)), { data: d, id: 'x', vinculo: 'v', ordem: 3 })
  assert.equal(codificarCursor(d, 'x', 'v', null), codificarCursor(d, 'x', 'v'))
  assert.equal(decodificarCursor(Buffer.from(JSON.stringify([d.toISOString(), 'x', null, 'a'])).toString('base64url')), 'invalido')
})
