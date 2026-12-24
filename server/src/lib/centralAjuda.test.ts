import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { centralAjudaDoSistema, centralAjudaExposta } from './centralAjuda'

// HELP-03 — a Central nova só é exposta com rollout global ligado E opt-in persistente explícito.
const anterior = process.env.CENTRAL_AJUDA_ENABLED
afterEach(() => { if (anterior === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = anterior })

test('rollout global desligado (padrão): nunca exposta, mesmo com opt-in', () => {
  delete process.env.CENTRAL_AJUDA_ENABLED
  assert.equal(centralAjudaExposta(true), false)
  process.env.CENTRAL_AJUDA_ENABLED = '1'
  assert.equal(centralAjudaExposta(true), false)
})

test('rollout ligado: só opt-in === true expõe; ausente/false/nulo preservam o legado', () => {
  process.env.CENTRAL_AJUDA_ENABLED = 'true'
  assert.equal(centralAjudaExposta(true), true)
  for (const v of [false, null, undefined]) assert.equal(centralAjudaExposta(v), false)
})

test('HELP-04: só sistema cadastrado e ativo (soft delete = ativo:false nega)', () => {
  process.env.CENTRAL_AJUDA_ENABLED = 'true'
  assert.equal(centralAjudaDoSistema({ ativo: true }, true), true)
  for (const s of [{ ativo: false }, null, undefined]) assert.equal(centralAjudaDoSistema(s, true), false)
  assert.equal(centralAjudaDoSistema({ ativo: true }, false), false)
})
