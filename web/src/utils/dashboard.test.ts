import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { AdminUser, Campanha, PlanoResumo } from '../types'
import { acessoComercial, avisoCriacao, resumoCampanhas } from './dashboard'

const user = (situacao_comercial: string, tolerancia: number | null = null, role = 'ADMIN') =>
  ({ role, tenant: { situacao_comercial, tolerancia_dias_restantes: tolerancia } }) as unknown as AdminUser

describe('acessoComercial', () => {
  test('trial e licença ativos operam e leem', () => {
    for (const s of ['trial_ativo', 'licenca_ativa']) {
      assert.deepEqual(acessoComercial(user(s)), { podeOperar: true, leituraBloqueada: false })
    }
  })

  test('licença vencida: tolerância opera; fora dela bloqueia também a leitura', () => {
    assert.deepEqual(acessoComercial(user('licenca_vencida', 2)), { podeOperar: true, leituraBloqueada: false })
    assert.deepEqual(acessoComercial(user('licenca_vencida', 0)), { podeOperar: false, leituraBloqueada: true })
  })

  test('suspenso e cancelado só bloqueiam escrita', () => {
    for (const s of ['suspenso', 'cancelado']) {
      assert.deepEqual(acessoComercial(user(s)), { podeOperar: false, leituraBloqueada: false })
    }
  })

  test('trial vencido bloqueia leitura; SUPER_ADMIN lê mas não escreve', () => {
    assert.equal(acessoComercial(user('trial_vencido')).leituraBloqueada, true)
    assert.deepEqual(acessoComercial(user('trial_vencido', null, 'SUPER_ADMIN')), { podeOperar: false, leituraBloqueada: false })
  })
})

describe('avisoCriacao', () => {
  const trial = { eh_plano_trial: true } as PlanoResumo
  const pago = { eh_plano_trial: false } as PlanoResumo

  test('trial com limite: total desconhecido bloqueia; conhecido segue o limite', () => {
    assert.match(avisoCriacao(trial, 1, undefined, 'campanha')!, /Ainda não foi possível conferir/)
    assert.equal(avisoCriacao(trial, 1, 0, 'campanha'), null)
    assert.match(avisoCriacao(trial, 1, 1, 'campanha')!, /Limite do teste grátis atingido/)
  })

  test('limite zero no trial bloqueia com total zero ou desconhecido', () => {
    for (const total of [0, undefined]) {
      assert.match(avisoCriacao(trial, 0, total, 'campanha')!, /permite até 0 campanhas/)
    }
  })

  test('sem limite ou plano pago não dependem do total', () => {
    for (const limite of [null, undefined]) {
      assert.equal(avisoCriacao(trial, limite, undefined, 'tour'), null)
      assert.equal(avisoCriacao(trial, limite, 0, 'tour'), null)
    }
    assert.equal(avisoCriacao(pago, 0, 0, 'tour'), null)
    assert.equal(avisoCriacao(pago, 0, undefined, 'tour'), null)
    assert.equal(avisoCriacao(pago, 1, undefined, 'tour'), null)
    assert.equal(avisoCriacao(pago, 1, 5, 'tour'), null)
  })
})

const campanha = ({ respostas = 0, ...extra }: Partial<Campanha> & { respostas?: number } = {}) =>
  ({
    status: 'ATIVA', data_inicio: null, data_fim: null, feedback_habilitado: true,
    _count: { feedbacks: respostas }, ...extra,
  }) as unknown as Campanha

describe('resumoCampanhas', () => {
  test('sem resposta conta só campanha ativa com feedback habilitado', () => {
    const r = resumoCampanhas([
      campanha(),
      campanha({ feedback_habilitado: false }),
      campanha({ status: 'RASCUNHO' }),
      campanha({ status: 'INATIVA' }),
      campanha({ data_inicio: '2999-01-01T00:00:00.000Z' }),
      campanha({ data_fim: '2000-01-01T00:00:00.000Z' }),
    ])
    assert.equal(r.ativasSemResposta, 1)
    assert.equal(r.ativas, 2)
    assert.equal(r.total, 6)
    assert.equal(r.inativas, 1)
    assert.equal(r.nenhumaRespostaColetada, false)
  })

  test('alerta global só para campanhas com feedback já veiculadas e sem nenhuma resposta', () => {
    const global = (...c: Campanha[]) => resumoCampanhas(c).nenhumaRespostaColetada
    assert.equal(global(campanha({ status: 'INATIVA' })), true)
    assert.equal(global(campanha({ status: 'RASCUNHO' })), false)
    assert.equal(global(campanha({ status: 'INATIVA', feedback_habilitado: false })), false)
    assert.equal(global(campanha({ status: 'INATIVA' }), campanha({ status: 'INATIVA', respostas: 3 })), false)
  })
})
