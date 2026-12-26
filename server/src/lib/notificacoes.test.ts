import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  tiposVisiveis, chaveDedup, validarNotificacaoNova, destinoDaNotificacao, corteEfetivo, estaNaoLida,
  proximoLidasAte, limitePagina, tipoValido, moduloDoTipo, lerPreferencias, validarPreferencias, tiposAtivos,
  notificacoesHabilitadas,
} from './notificacoes'

const ID = '11111111-1111-4111-8111-111111111111'
const ok = { tipo: 'CAMPANHA_A_VENCER', assunto: 'Campanha termina em 3 dias', resumo: 'Revise ou prorrogue a campanha.', ref_id: ID }

describe('notificacoes (domínio)', () => {
  test('allowlist de tipos e módulo derivado do tipo', () => {
    assert.equal(tipoValido('CAMPANHA_A_VENCER'), true)
    assert.equal(tipoValido('toString'), false)
    assert.equal(tipoValido('MARKETING'), false)
    assert.equal(moduloDoTipo('FEEDBACK_DETRATOR_RESUMO'), 'CAMPANHAS')
  })

  test('RBAC por módulo: VIEWER vê; personalizado sem CAMPANHAS não vê; SUPER_ADMIN vê', () => {
    assert.equal(tiposVisiveis({ role: 'VIEWER', permissoes_personalizadas: false, permissoes: [] }).length, 2)
    assert.equal(tiposVisiveis({ role: 'ADMIN', permissoes_personalizadas: true, permissoes: [{ modulo: 'TOURS', nivel: 'GERENCIAR' }] }).length, 0)
    assert.equal(tiposVisiveis({ role: 'ADMIN', permissoes_personalizadas: true, permissoes: [{ modulo: 'CAMPANHAS', nivel: 'VISUALIZAR' }] }).length, 2)
    assert.equal(tiposVisiveis({ role: 'SUPER_ADMIN', permissoes_personalizadas: false, permissoes: [] }).length, 2)
  })

  test('chave de dedup estável por tipo+ref+dia UTC', () => {
    const a = chaveDedup('CAMPANHA_A_VENCER', ID, new Date('2026-09-29T01:00:00Z'))
    assert.equal(a, chaveDedup('CAMPANHA_A_VENCER', ID, new Date('2026-09-29T23:59:00Z')))
    assert.notEqual(a, chaveDedup('CAMPANHA_A_VENCER', ID, new Date('2026-09-30T00:00:00Z')))
    assert.notEqual(a, chaveDedup('FEEDBACK_DETRATOR_RESUMO', ID, new Date('2026-09-29T01:00:00Z')))
  })

  test('validação: texto simples, sem HTML/URL/e-mail, ref uuid, contagem inteira', () => {
    assert.deepEqual(validarNotificacaoNova(ok), { ...ok, contagem: 1 })
    for (const ruim of [
      { ...ok, tipo: 'OUTRO' }, { ...ok, assunto: '<b>x</b>' }, { ...ok, resumo: 'veja https://x.com' },
      { ...ok, resumo: 'fale com a@b.com' }, { ...ok, ref_id: 'abc' }, { ...ok, assunto: 'a'.repeat(121) },
      { ...ok, contagem: 0 }, { ...ok, contagem: 1.5 },
    ]) assert.equal(typeof validarNotificacaoNova(ruim), 'string')
  })

  test('destino derivado, nunca URL arbitrária', () => {
    assert.deepEqual(destinoDaNotificacao('CAMPANHA_A_VENCER', ID), { rota: `/campanhas/${ID}/dashboard` })
    assert.equal(destinoDaNotificacao('CAMPANHA_A_VENCER', 'javascript:alert(1)'), null)
    assert.equal(destinoDaNotificacao('X', ID), null)
  })

  test('não lida: corte efetivo, posteriores ficam não lidas, leitura individual vale', () => {
    const criadoUsuario = new Date('2026-09-01T00:00:00Z')
    const lidasAte = new Date('2026-09-10T00:00:00Z')
    assert.equal(corteEfetivo(null, criadoUsuario).getTime(), criadoUsuario.getTime())
    const corte = corteEfetivo(lidasAte, criadoUsuario)
    assert.equal(estaNaoLida(new Date('2026-09-10T00:00:00Z'), corte, false), false)
    assert.equal(estaNaoLida(new Date('2026-09-10T00:00:01Z'), corte, false), true)
    assert.equal(estaNaoLida(new Date('2026-09-11T00:00:00Z'), corte, true), false)
    assert.equal(estaNaoLida(new Date('2026-08-31T00:00:00Z'), corteEfetivo(null, criadoUsuario), false), false)
  })

  test('marcar todas: corte só avança', () => {
    const agora = new Date('2026-09-20T00:00:00Z')
    assert.equal(proximoLidasAte(null, agora).getTime(), agora.getTime())
    assert.equal(proximoLidasAte(new Date('2026-09-25T00:00:00Z'), agora).getTime(), new Date('2026-09-25T00:00:00Z').getTime())
  })

  test('preferências: null = ambos ativos; só booleans e tipos da allowlist; combina com RBAC', () => {
    const todas = lerPreferencias(null)
    assert.deepEqual(todas, { CAMPANHA_A_VENCER: true, FEEDBACK_DETRATOR_RESUMO: true })
    assert.deepEqual(validarPreferencias({ CAMPANHA_A_VENCER: false, FEEDBACK_DETRATOR_RESUMO: true }), { CAMPANHA_A_VENCER: false, FEEDBACK_DETRATOR_RESUMO: true })
    for (const ruim of [
      {}, [], null, { CAMPANHA_A_VENCER: false }, // parcial: substituição exige os dois tipos
      { CAMPANHA_A_VENCER: 'false', FEEDBACK_DETRATOR_RESUMO: true }, { OUTRO: true, FEEDBACK_DETRATOR_RESUMO: true },
      { CAMPANHA_A_VENCER: true, FEEDBACK_DETRATOR_RESUMO: true, x: 1 },
    ]) assert.equal(typeof validarPreferencias(ruim), 'string')
    const admin = { role: 'ADMIN' as const, permissoes_personalizadas: false, permissoes: [] }
    assert.deepEqual(tiposAtivos(admin, { FEEDBACK_DETRATOR_RESUMO: false }), ['CAMPANHA_A_VENCER'])
    const semModulo = { role: 'ADMIN' as const, permissoes_personalizadas: true, permissoes: [] }
    assert.deepEqual(tiposAtivos(semModulo, null), [])
  })

  test('flag NOTIFICACOES_ENABLED default OFF', () => {
    assert.equal(notificacoesHabilitadas({}), false)
    assert.equal(notificacoesHabilitadas({ NOTIFICACOES_ENABLED: 'true' }), true)
    assert.equal(notificacoesHabilitadas({ NOTIFICACOES_ENABLED: '1' }), false)
  })

  test('limite de página: default 20, máx 50, inválido rejeitado', () => {
    assert.equal(limitePagina(undefined), 20)
    assert.equal(limitePagina('500'), 50)
    assert.equal(limitePagina('10'), 10)
    for (const v of ['0', '-1', 'abc', '1.5']) assert.equal(limitePagina(v), 'invalido')
  })
})
