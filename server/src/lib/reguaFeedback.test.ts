import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  aceitaResposta, calcularJanelaEntrega, proximaDisponibilidade, regraSeAplica, reguaInAppExposta, selecionarRegra, situacaoEntrega, validarRegraFeedback, validarRespostaComplementar,
  type EntregaParaDecisao, type RegraConfig, type RegraParaSelecao,
} from './reguaFeedback'

const base: RegraConfig = {
  campanhaTipoAvaliacao: 'nps', status: 'RASCUNHO', canal: 'IN_APP', notaMin: 0, notaMax: 6, publico: 'SEM_OBSERVACAO',
  mensagem: 'Conte-nos mais sobre sua nota.', atrasoMinutos: 60, validadeHoras: 168, maxTentativas: 1, prioridade: 100,
}
const regra = (o: Partial<RegraParaSelecao> = {}): RegraParaSelecao => ({ id: 'r1', criadoEm: new Date('2026-01-01'), status: 'ATIVA', canal: 'IN_APP', notaMin: 0, notaMax: 6, publico: 'SEM_OBSERVACAO', prioridade: 100, ...o })
const fb = (o = {}) => ({ tipoAvaliacao: 'nps', nota: 4, observacao: null, usuarioId: 'u1', sistema: 'SIS', ...o })

describe('validação da regra', () => {
  test('rascunho padrão válido; canal externo só ativa com provider configurado E consentimento confirmado (padrão nega)', () => {
    assert.deepEqual(validarRegraFeedback(base), [])
    assert.deepEqual(validarRegraFeedback({ ...base, canal: 'EMAIL' }), [])
    assert.equal(validarRegraFeedback({ ...base, canal: 'WHATSAPP', status: 'ATIVA' }).length, 1)
    assert.equal(validarRegraFeedback({ ...base, canal: 'EMAIL', status: 'ATIVA' }, { EMAIL: { configurado: true, consentimentoConfirmado: false } }).length, 1)
    assert.equal(validarRegraFeedback({ ...base, canal: 'EMAIL', status: 'ATIVA' }, { EMAIL: { configurado: false, consentimentoConfirmado: true } }).length, 1)
    assert.deepEqual(validarRegraFeedback({ ...base, canal: 'EMAIL', status: 'ATIVA' }, { EMAIL: { configurado: true, consentimentoConfirmado: true } }), [])
    assert.deepEqual(validarRegraFeedback({ ...base, status: 'ATIVA' }, {}, { inAppHabilitado: true }), [])
  })
  test('REG-03: ativar in-app exige a flag de capacidade (padrão desligada); rascunho/pausada sempre salvam', () => {
    assert.equal(validarRegraFeedback({ ...base, status: 'ATIVA' }).length, 1)
    for (const status of ['RASCUNHO', 'PAUSADA'] as const) assert.deepEqual(validarRegraFeedback({ ...base, status }), [])
  })
  test('só NPS; faixa inteira 0–10 com min ≤ max; limites de atraso/validade/tentativas/prioridade', () => {
    assert.equal(validarRegraFeedback({ ...base, campanhaTipoAvaliacao: 'csat' }).length, 1)
    for (const o of [{ notaMin: -1 }, { notaMax: 11 }, { notaMin: 7, notaMax: 6 }, { notaMin: 1.5 }, { atrasoMinutos: 10_081 }, { validadeHoras: 0 }, { validadeHoras: 721 }, { maxTentativas: 4 }, { maxTentativas: 0 }, { prioridade: 1001 }]) {
      assert.ok(validarRegraFeedback({ ...base, ...o }).length >= 1, JSON.stringify(o))
    }
  })
  test('mensagem: obrigatória, até 500, texto simples (sem HTML nem controle)', () => {
    for (const mensagem of ['', '   ', 'x'.repeat(501), '<b>oi</b>', 'oi\u0000']) assert.equal(validarRegraFeedback({ ...base, mensagem }).length, 1, mensagem)
    assert.deepEqual(validarRegraFeedback({ ...base, mensagem: 'Nota 3 < 5? Fale conosco.\nObrigado' }), [])
  })
})

describe('aplicabilidade e seleção (uma abordagem por feedback)', () => {
  test('faixa, público, anônimo, tipo e canal externo', () => {
    assert.equal(regraSeAplica(regra(), fb()), true)
    assert.equal(regraSeAplica(regra(), fb({ nota: 7 })), false)
    assert.equal(regraSeAplica(regra(), fb({ observacao: 'já comentei' })), false)
    assert.equal(regraSeAplica(regra({ publico: 'TODOS_DA_FAIXA' }), fb({ observacao: 'já comentei' })), true)
    assert.equal(regraSeAplica(regra(), fb({ observacao: '   ' })), true)
    assert.equal(regraSeAplica(regra(), fb({ usuarioId: null })), false)
    assert.equal(regraSeAplica(regra(), fb({ usuarioId: ' ' })), false)
    assert.equal(regraSeAplica(regra(), fb({ sistema: null })), false) // identidade in-app = tenant + sistema + usuário
    assert.equal(regraSeAplica(regra(), fb({ sistema: '  ' })), false)
    assert.equal(regraSeAplica(regra({ canal: 'EMAIL' }), fb(), { EMAIL: { configurado: true, consentimentoConfirmado: true } }), true)
    assert.equal(regraSeAplica(regra(), fb({ tipoAvaliacao: 'csat' })), false)
    assert.equal(regraSeAplica(regra({ status: 'PAUSADA' }), fb()), false)
    assert.equal(regraSeAplica(regra({ canal: 'EMAIL' }), fb()), false)
  })
  test('sobreposição: maior prioridade; empate → mais antiga; empate → menor id; ordem de entrada não importa', () => {
    const a = regra({ id: 'b', prioridade: 50 }); const b = regra({ id: 'a', prioridade: 200 })
    const c = regra({ id: 'c', prioridade: 200, criadoEm: new Date('2025-12-01') }); const d = regra({ id: 'd', prioridade: 200, criadoEm: new Date('2025-12-01') })
    assert.equal(selecionarRegra([a, b], fb())?.id, 'a')
    assert.equal(selecionarRegra([d, c, b, a], fb())?.id, 'c'); assert.equal(selecionarRegra([a, b, c, d], fb())?.id, 'c')
    assert.equal(selecionarRegra([regra({ notaMin: 9, notaMax: 10 })], fb()), null)
  })
})

describe('capacidade in-app exposta e resposta complementar', () => {
  test('só com flag global E opt-in do tenant', () => {
    assert.equal(reguaInAppExposta(true, { REGUA_FEEDBACK_ENABLED: 'true' }), true)
    assert.equal(reguaInAppExposta(false, { REGUA_FEEDBACK_ENABLED: 'true' }), false)
    assert.equal(reguaInAppExposta(true, {}), false)
  })
  test('resposta: texto simples, não vazio, até 2000, aparado', () => {
    assert.equal(validarRespostaComplementar('  ótimo  '), 'ótimo')
    assert.equal(validarRespostaComplementar('a'.repeat(2000)), 'a'.repeat(2000))
    for (const ruim of ['', '   ', 'a'.repeat(2001), '<b>x</b>', 42, null]) assert.equal(validarRespostaComplementar(ruim), null)
  })
})

describe('janela e situação da entrega', () => {
  const t0 = new Date('2026-03-01T10:00:00Z')
  test('disponível = resposta + atraso; expira = disponível + validade', () => {
    const j = calcularJanelaEntrega(t0, { atrasoMinutos: 90, validadeHoras: 24 })
    assert.equal(j.disponivelEm.toISOString(), '2026-03-01T11:30:00.000Z'); assert.equal(j.expiraEm.toISOString(), '2026-03-02T11:30:00.000Z')
  })
  const e = (o: Partial<EntregaParaDecisao> = {}): EntregaParaDecisao => ({ estado: 'PENDENTE', publico: 'SEM_OBSERVACAO', tentativas: 0, maxTentativas: 1, disponivelEm: new Date('2026-03-01T11:00:00Z'), expiraEm: new Date('2026-03-08T11:00:00Z'), ...o })
  const ctx = (o = {}) => ({ agora: new Date('2026-03-02T00:00:00Z'), regraStatus: 'ATIVA' as const, observacaoPosterior: false, ...o })
  test('entregável, aguardando, expirada, pausada (sem alterar a linha), comentou depois, esgotada, finalizada', () => {
    assert.equal(situacaoEntrega(e(), ctx()), 'ENTREGAVEL')
    assert.equal(situacaoEntrega(e(), ctx({ agora: new Date('2026-03-01T10:30:00Z') })), 'AGUARDANDO')
    assert.equal(situacaoEntrega(e(), ctx({ agora: new Date('2026-03-08T11:00:00Z') })), 'EXPIRADA')
    assert.equal(situacaoEntrega(e(), ctx({ regraStatus: 'PAUSADA' })), 'PAUSADA')
    assert.equal(situacaoEntrega(e(), ctx({ observacaoPosterior: true })), 'CANCELAR_COM_OBSERVACAO')
    assert.equal(situacaoEntrega(e({ publico: 'TODOS_DA_FAIXA' }), ctx({ observacaoPosterior: true })), 'ENTREGAVEL') // usa o público do SNAPSHOT
    assert.equal(situacaoEntrega(e({ tentativas: 1 }), ctx()), 'ESGOTADA')
    for (const estado of ['RESPONDIDO', 'EXPIRADO', 'CANCELADO'] as const) assert.equal(situacaoEntrega(e({ estado }), ctx()), 'FINALIZADA')
  })
  test('ENTREGUE sem resposta pode ser reentregue dentro da validade; esgotada não expira a resposta ainda válida', () => {
    const reentrega = e({ estado: 'ENTREGUE', tentativas: 1, maxTentativas: 2, disponivelEm: new Date('2026-03-01T12:00:00Z') })
    assert.equal(situacaoEntrega(reentrega, ctx()), 'ENTREGAVEL')
    assert.equal(situacaoEntrega(reentrega, ctx({ agora: new Date('2026-03-01T11:30:00Z') })), 'AGUARDANDO')
    const esgotada = e({ estado: 'ENTREGUE', tentativas: 1, maxTentativas: 1 })
    assert.equal(situacaoEntrega(esgotada, ctx()), 'ESGOTADA')
    assert.equal(aceitaResposta(esgotada, new Date('2026-03-02T00:00:00Z')), true)
    assert.equal(aceitaResposta(esgotada, new Date('2026-03-08T11:00:00Z')), false)
    assert.equal(aceitaResposta(e({ estado: 'PENDENTE' }), new Date('2026-03-02T00:00:00Z')), false) // sem entrega confirmada não há resposta
    assert.equal(aceitaResposta(e({ estado: 'RESPONDIDO' }), new Date('2026-03-02T00:00:00Z')), false)
  })
  test('retentativa: padrão 1 tentativa não repete; com 2, reprograma após o intervalo e nunca além da validade', () => {
    const agora = new Date('2026-03-02T00:00:00Z')
    assert.equal(proximaDisponibilidade({ tentativas: 0, maxTentativas: 1, expiraEm: new Date('2026-03-08T00:00:00Z') }, agora), null)
    assert.equal(proximaDisponibilidade({ tentativas: 0, maxTentativas: 2, expiraEm: new Date('2026-03-08T00:00:00Z') }, agora)?.toISOString(), '2026-03-02T01:00:00.000Z')
    assert.equal(proximaDisponibilidade({ tentativas: 1, maxTentativas: 2, expiraEm: new Date('2026-03-08T00:00:00Z') }, agora), null)
    assert.equal(proximaDisponibilidade({ tentativas: 0, maxTentativas: 3, expiraEm: new Date('2026-03-02T00:30:00Z') }, agora), null)
  })
})
