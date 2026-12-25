import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { dadosSistemaOnboarding, dadosTenantOnboarding, montarDadosResetSenhaAdministrativo, planoServeParaOnboarding } from './adminTenants'

import { bloquearBillingTenantInterno, tenantInternoBloqueado } from '../middleware/bloquearTenantInterno'
import billingRouter from '../routes/billing'
import adminTenantsRouter from '../routes/adminTenants'

describe('tenant interno — bloqueio financeiro/comercial (regra pura + fiação)', () => {
  test('só onboarding_interno === false libera; true/ausente bloqueiam (fail closed)', () => {
    assert.equal(tenantInternoBloqueado({ onboarding_interno: false }), false)
    assert.equal(tenantInternoBloqueado({ onboarding_interno: true }), true)
    assert.equal(tenantInternoBloqueado({}), true)
    assert.equal(tenantInternoBloqueado(null), true)
  })
  test('billing: guard é o 1º layer do router e responde 403 sem chamar next', () => {
    const stack = (billingRouter as unknown as { stack: Array<{ handle: unknown }> }).stack
    assert.equal(stack[0].handle, bloquearBillingTenantInterno)
    let status = 0; let chamouNext = false
    const res = { status(s: number) { status = s; return this }, json() { return this } }
    bloquearBillingTenantInterno({ adminUser: { tenant: { onboarding_interno: true } } } as never, res as never, () => { chamouNext = true })
    assert.equal(status, 403); assert.equal(chamouNext, false)
    bloquearBillingTenantInterno({ adminUser: { tenant: { onboarding_interno: false } } } as never, res as never, () => { chamouNext = true })
    assert.equal(chamouNext, true)
  })
  test('admin: o guard do prefixo /:id/asaas vem antes de qualquer rota asaas', () => {
    const stack = (adminTenantsRouter as unknown as { stack: Array<{ regexp: RegExp; route?: { path: string } }> }).stack
    const idxGuard = stack.findIndex(l => !l.route && String(l.regexp).includes('asaas'))
    const idxPrimeiraAsaas = stack.findIndex(l => l.route?.path.includes('/asaas'))
    assert.ok(idxGuard >= 0 && idxGuard < idxPrimeiraAsaas)
  })
})

// SELF-05A — regras do provisionamento do tenant de onboarding interno (integração com PG fica com o mentor).
describe('provisionamento onboarding interno — regras puras', () => {
  const ilimitado = { interno: true, ativo: true, permite_tours: true, permite_jornadas: true, limite_campanhas_ativas: null, limite_tours_ativos: null, limite_jornadas_ativas: null, limite_eventos_mes: null, limite_usuarios_admin: null }
  test('só o plano interno, ativo, ilimitado e com tours/jornadas serve', () => {
    assert.equal(planoServeParaOnboarding(ilimitado), true)
    assert.equal(planoServeParaOnboarding(null), false)
    assert.equal(planoServeParaOnboarding({ ...ilimitado, interno: false }), false)
    assert.equal(planoServeParaOnboarding({ ...ilimitado, ativo: false }), false)
    assert.equal(planoServeParaOnboarding({ ...ilimitado, permite_tours: false }), false)
    assert.equal(planoServeParaOnboarding({ ...ilimitado, permite_jornadas: false }), false)
    for (const campo of ['limite_campanhas_ativas', 'limite_tours_ativos', 'limite_jornadas_ativas', 'limite_eventos_mes', 'limite_usuarios_admin'] as const) {
      assert.equal(planoServeParaOnboarding({ ...ilimitado, [campo]: 10 }), false, campo)
    }
  })
  test('tenant: dados fixos, ACTIVE, marcado, sem trial/licença/Asaas; sistema ativo com opt-in da Central', () => {
    const t = dadosTenantOnboarding('plano-1')
    assert.deepEqual(t, { nome: 'UserPulse', slug: 'userpulse-onboarding', plano_id: 'plano-1', status: 'ACTIVE', onboarding_interno: true })
    for (const k of ['trial_inicio', 'trial_fim', 'licenca_inicio', 'licenca_fim', 'asaas_customer_id']) assert.ok(!(k in t), k)
    assert.deepEqual(dadosSistemaOnboarding('t1'), { tenant_id: 't1', nome: 'Painel UserPulse', slug: 'painel-userpulse', identificador: 'painel-userpulse', ativo: true, central_ajuda: true })
  })
})

// Correção de segurança pós-revisão: resetarSenha (SUPER_ADMIN resetando a
// senha de outro usuário) precisa SEMPRE atualizar senha_alterada_em junto
// com o hash novo — requireAdminAuth usa esse campo pra invalidar sessões
// JWT emitidas antes da troca (ver sessaoInvalidadaPorTrocaSenha em
// lib/auth.ts). Antes desta correção, um reset administrativo trocava a
// senha mas deixava sessões já abertas com a senha antiga continuarem
// válidas.
describe('montarDadosResetSenhaAdministrativo — invariante de segurança do reset administrativo', () => {
  test('sempre inclui senha_alterada_em junto com o hash novo', () => {
    const agora = new Date('2026-08-08T12:00:00Z')
    const dados = montarDadosResetSenhaAdministrativo('hash-bcrypt-simulado', agora)
    assert.equal(dados.senha_alterada_em.getTime(), agora.getTime())
  })
  test('senha_temporaria é sempre true (troca obrigatória no próximo login)', () => {
    const dados = montarDadosResetSenhaAdministrativo('hash-bcrypt-simulado', new Date())
    assert.equal(dados.senha_temporaria, true)
  })
  test('password_hash é o hash recebido, nunca a senha em texto puro', () => {
    const dados = montarDadosResetSenhaAdministrativo('hash-bcrypt-simulado', new Date())
    assert.equal(dados.password_hash, 'hash-bcrypt-simulado')
  })
  test('sem `agora` explícito, usa a hora atual (nunca fica sem valor)', () => {
    const antes = Date.now()
    const dados = montarDadosResetSenhaAdministrativo('hash')
    const depois = Date.now()
    assert.ok(dados.senha_alterada_em.getTime() >= antes && dados.senha_alterada_em.getTime() <= depois)
  })
})
