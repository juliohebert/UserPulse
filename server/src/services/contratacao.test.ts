import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rejeicaoInequivoca, estadoVisivel, JANELA_PROCESSANDO_MS } from './contratacao'

const asaas = (status: number, corpo: unknown = [{ code: 'invalid_value' }]) =>
  new Error(`Asaas respondeu ${status}: ${JSON.stringify(corpo)}`)

test('só 401 e 400 de validação provam que nada foi criado', () => {
  assert.equal(rejeicaoInequivoca(asaas(401)), true)
  assert.equal(rejeicaoInequivoca(asaas(400)), true)
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_value' }, { code: 'invalid_dueDate' }])), true)
})

test('resposta ambígua mantém o resultado incerto', () => {
  for (const status of [403, 404, 408, 409, 422, 429, 500, 502, 503]) assert.equal(rejeicaoInequivoca(asaas(status)), false, String(status))
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_action' }])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_value' }, { code: 'duplicated' }])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, [])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, 'corpo inesperado')), false)
  assert.equal(rejeicaoInequivoca(new Error('Asaas respondeu 400: <html>')), false)
  assert.equal(rejeicaoInequivoca(new Error('fetch failed')), false)
  assert.equal(rejeicaoInequivoca(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), false)
})

test('operação abandonada passa de processando a incerta; o tempo não a encerra', () => {
  const agora = 1_900_000_000_000
  const op = { estado: 'PROCESSANDO' as const, criado_em: new Date(agora) }
  assert.equal(estadoVisivel(op, agora + 1000), 'processando')
  assert.equal(estadoVisivel(op, agora + JANELA_PROCESSANDO_MS + 1), 'incerta')
  assert.equal(estadoVisivel(op, agora + 365 * 86_400_000), 'incerta')
  assert.equal(estadoVisivel({ ...op, estado: 'INCERTA' }, agora), 'incerta')
  assert.equal(estadoVisivel({ ...op, estado: 'CONFERENCIA' }, agora), 'conferencia')
})
