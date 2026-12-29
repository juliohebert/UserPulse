import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classificarSituacao, prazosRelevantes } from './clientes'

const passado = '2000-01-01T12:00:00.000Z'
const futuro = '2999-01-01T12:00:00.000Z'
const base = { trial_fim: null, licenca_fim: null, proxima_cobranca: null }

test('situação deriva o vencimento a partir do status e das datas', () => {
  assert.equal(classificarSituacao({ ...base, status: 'TRIAL', trial_fim: passado }), 'trial_vencido')
  assert.equal(classificarSituacao({ ...base, status: 'ACTIVE', licenca_fim: passado }), 'licenca_vencida')
  assert.equal(classificarSituacao({ ...base, status: 'ACTIVE' }), 'licenca_ativa')
  assert.equal(classificarSituacao({ ...base, status: 'EXPIRED' }), 'trial_vencido')
  assert.equal(classificarSituacao({ ...base, status: 'SUSPENDED', licenca_fim: passado }), 'suspenso')
})

test('licença e próxima cobrança são datas distintas', () => {
  assert.deepEqual(
    prazosRelevantes({ status: 'ACTIVE', trial_fim: passado, licenca_fim: futuro, proxima_cobranca: passado }),
    [{ rotulo: 'Licença até', data: futuro }, { rotulo: 'Próxima cobrança', data: passado }],
  )
  assert.deepEqual(
    prazosRelevantes({ ...base, status: 'TRIAL', trial_fim: futuro, licenca_fim: passado }),
    [{ rotulo: 'Teste até', data: futuro }],
  )
})

test('cobrança não vira licença; suspenso e cancelado não exibem datas no resumo', () => {
  assert.deepEqual(
    prazosRelevantes({ ...base, status: 'ACTIVE', proxima_cobranca: futuro }),
    [{ rotulo: 'Próxima cobrança', data: futuro }],
  )
  assert.deepEqual(prazosRelevantes({ ...base, status: 'SUSPENDED', licenca_fim: futuro, proxima_cobranca: futuro }), [])
  assert.deepEqual(prazosRelevantes({ status: 'CANCELED', trial_fim: futuro, licenca_fim: futuro, proxima_cobranca: futuro }), [])
})
