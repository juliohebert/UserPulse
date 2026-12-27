import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError, put } from '../services/api'
import { ehEdicaoConcorrente } from './edicaoConcorrente'

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal })

describe('ehEdicaoConcorrente', () => {
  test('só o 409 com o código de edição concorrente', () => {
    assert.equal(ehEdicaoConcorrente(new HttpError('x', 409, true, 'EDICAO_CONCORRENTE')), true)
    for (const erro of [new HttpError('troca de sistema', 409, true), new HttpError('x', 409, true, 'OUTRO'), new HttpError('x', 400, true, 'EDICAO_CONCORRENTE'), new Error('x'), null]) {
      assert.equal(ehEdicaoConcorrente(erro), false)
    }
  })

  test('o código chega da resposta HTTP junto da mensagem', async () => {
    globalThis.fetch = (async () => ({ status: 409, ok: false, text: async () => JSON.stringify({ codigo: 'EDICAO_CONCORRENTE', erro: 'Motivo.' }) })) as unknown as typeof fetch
    await assert.rejects(put('/jornadas/j1', {}), (e: unknown) => ehEdicaoConcorrente(e) && e.message === 'Motivo.')
  })
})
