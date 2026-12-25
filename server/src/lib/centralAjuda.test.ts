import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { centralAjudaDoSistema, centralAjudaExposta, validarOptInCentral } from './centralAjuda'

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

test('HELP-06: opt-in é do Sistema — só cadastrado, ativo e com central_ajuda=true (soft delete nega); flag global manda', () => {
  process.env.CENTRAL_AJUDA_ENABLED = 'true'
  assert.equal(centralAjudaDoSistema({ ativo: true, central_ajuda: true }), true)
  for (const s of [{ ativo: false, central_ajuda: true }, { ativo: true, central_ajuda: false }, null, undefined]) assert.equal(centralAjudaDoSistema(s), false)
  delete process.env.CENTRAL_AJUDA_ENABLED
  assert.equal(centralAjudaDoSistema({ ativo: true, central_ajuda: true }), false)
})

test('SELF-03A: contexto interno dispensa só o rollout GLOBAL; opt-in e sistema ativo continuam obrigatórios; padrão = público', () => {
  delete process.env.CENTRAL_AJUDA_ENABLED // global OFF
  assert.equal(centralAjudaDoSistema({ ativo: true, central_ajuda: true }, true), true)
  assert.equal(centralAjudaDoSistema({ ativo: true, central_ajuda: true }), false) // público/cliente: global OFF → sem Central
  assert.equal(centralAjudaDoSistema({ ativo: true, central_ajuda: true }, false), false)
  for (const s of [{ ativo: false, central_ajuda: true }, { ativo: true, central_ajuda: false }, null, undefined]) assert.equal(centralAjudaDoSistema(s, true), false)
  assert.equal(centralAjudaExposta(false, true), false); assert.equal(centralAjudaExposta(undefined, true), false)
})

test('HELP-06: configuração exige booleano estrito; ligar exige sistema ativo, desligar sempre pode', () => {
  for (const corpo of [undefined, null, [], {}, { central_ajuda: 'true' }, { central_ajuda: 1 }, { central_ajuda: null }]) assert.ok('erro' in validarOptInCentral(corpo, true), JSON.stringify(corpo))
  assert.deepEqual(validarOptInCentral({ central_ajuda: true }, true), { valor: true })
  assert.ok('erro' in validarOptInCentral({ central_ajuda: true }, false))
  assert.deepEqual(validarOptInCentral({ central_ajuda: false }, false), { valor: false })
})
