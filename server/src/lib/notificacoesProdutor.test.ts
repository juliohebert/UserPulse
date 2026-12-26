import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  produtoresHabilitados, tenantElegivel, janelaVencimento, diasFechadosRecuperacao, diaUtc, notificacaoVencimento, notificacaoDetratores,
} from './notificacoesProdutor'

const ID = '11111111-1111-4111-8111-111111111111'
const T = '22222222-2222-4222-8222-222222222222'

test('produtores: só com as duas flags estritamente true', () => {
  assert.equal(produtoresHabilitados({}), false)
  assert.equal(produtoresHabilitados({ NOTIFICACOES_ENABLED: 'true' }), false)
  assert.equal(produtoresHabilitados({ NOTIFICACOES_PRODUTORES_ENABLED: 'true' }), false)
  assert.equal(produtoresHabilitados({ NOTIFICACOES_ENABLED: 'true', NOTIFICACOES_PRODUTORES_ENABLED: '1' }), false)
  assert.equal(produtoresHabilitados({ NOTIFICACOES_ENABLED: 'true', NOTIFICACOES_PRODUTORES_ENABLED: 'true' }), true)
})

test('tenant elegível: mesma regra do guard operacional (sem bypass)', () => {
  const agora = new Date('2026-10-10T12:00:00Z')
  const futuro = new Date('2026-12-01T00:00:00Z')
  const passado = new Date('2026-09-01T00:00:00Z')
  assert.equal(tenantElegivel({ status: 'TRIAL', trial_fim: futuro, licenca_fim: null }, agora), true)
  assert.equal(tenantElegivel({ status: 'ACTIVE', trial_fim: null, licenca_fim: futuro }, agora), true)
  assert.equal(tenantElegivel({ status: 'TRIAL', trial_fim: passado, licenca_fim: null }, agora), false)
  assert.equal(tenantElegivel({ status: 'SUSPENDED', trial_fim: null, licenca_fim: futuro }, agora), false)
  assert.equal(tenantElegivel({ status: 'CANCELED', trial_fim: null, licenca_fim: futuro }, agora), false)
})

test('janela de vencimento: (agora, agora+72h]', () => {
  const agora = new Date('2026-10-10T12:00:00Z')
  const j = janelaVencimento(agora)
  assert.equal(j.de.getTime(), agora.getTime())
  assert.equal(j.ate.toISOString(), '2026-10-13T12:00:00.000Z')
})

test('vencimento: chave por campanha + dia UTC do vencimento; prorrogar para outro dia gera nova; texto fixo', () => {
  const a = notificacaoVencimento({ id: ID, tenant_id: T, data_fim: new Date('2026-10-12T03:00:00Z') })!
  const mesmoDia = notificacaoVencimento({ id: ID, tenant_id: T, data_fim: new Date('2026-10-12T23:59:00Z') })!
  const outroDia = notificacaoVencimento({ id: ID, tenant_id: T, data_fim: new Date('2026-10-13T00:00:00Z') })!
  assert.equal(a.chave_dedup, mesmoDia.chave_dedup)
  assert.notEqual(a.chave_dedup, outroDia.chave_dedup)
  assert.equal(a.tipo, 'CAMPANHA_A_VENCER')
  assert.equal(a.contagem, 1)
  assert.equal(a.tenant_id, T)
})

test('detrator: no máx. 2 dias UTC fechados (anteontem e ontem), nunca o dia corrente', () => {
  const dias = diasFechadosRecuperacao(new Date('2026-10-10T00:30:00Z'))
  assert.deepEqual(dias.map(d => d.rotulo), ['2026-10-08', '2026-10-09'])
  assert.equal(dias[1].fim.toISOString(), '2026-10-10T00:00:00.000Z')
  assert.equal(diaUtc(new Date('2026-10-10T23:59:00Z')), '2026-10-10')
})

test('detrator: um resumo agregado por campanha/dia, só contagem (sem PII); contagem inválida não gera', () => {
  const dia = diasFechadosRecuperacao(new Date('2026-10-10T10:00:00Z'))[1]
  const n = notificacaoDetratores({ id: ID, tenant_id: T }, dia, 3)!
  assert.equal(n.contagem, 3)
  assert.equal(n.chave_dedup, `FEEDBACK_DETRATOR_RESUMO:${ID}:2026-10-09`)
  assert.match(n.resumo, /3 avaliações de detratores/)
  assert.equal(notificacaoDetratores({ id: ID, tenant_id: T }, dia, 0), null)
  assert.match(notificacaoDetratores({ id: ID, tenant_id: T }, dia, 1)!.resumo, /1 avaliação de detrator /)
})
