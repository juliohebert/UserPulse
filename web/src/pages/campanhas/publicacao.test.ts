import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../../services/api'
import type { Campanha } from '../../types'
import { ERRO_INCERTO, inicioAgendado, mensagemErroPublicacao, motivoRecusaStatus, podeConfirmarPublicacao, resultadoConferencia, resultadoConferenciaStatus } from './publicacao'

describe('desativar e encerrar', () => {
  const persistida = (status: Campanha['status'], data_inicio: string | null, data_fim: string | null) =>
    ({ status, data_inicio, data_fim }) as Campanha

  test('a conferência só confirma o estado que a ação produz', () => {
    const passada = '2000-01-01T12:00:00.000Z'
    const futura = '2999-01-01T12:00:00.000Z'
    assert.equal(resultadoConferenciaStatus('desativar', persistida('INATIVA', null, null)).tipo, 'sucesso')
    assert.equal(resultadoConferenciaStatus('desativar', persistida('ATIVA', null, null)).tipo, 'aviso')
    assert.equal(resultadoConferenciaStatus('encerrar', persistida('ATIVA', null, passada)).tipo, 'sucesso')
    assert.equal(resultadoConferenciaStatus('encerrar', persistida('ATIVA', null, futura)).tipo, 'aviso')
    assert.equal(resultadoConferenciaStatus('encerrar', persistida('ATIVA', futura, null)).tipo, 'aviso')
    assert.equal(resultadoConferenciaStatus('encerrar', persistida('INATIVA', null, passada)).tipo, 'aviso')
  })

  test('só 400/403/404 são recusa; o resto é incerto', () => {
    assert.equal(motivoRecusaStatus('encerrar', new HttpError('Motivo da recusa.', 400, true)), 'Motivo da recusa.')
    assert.equal(motivoRecusaStatus('desativar', new HttpError('Motivo da recusa.', 403, true)), 'Motivo da recusa.')
    assert.equal(motivoRecusaStatus('encerrar', new HttpError('Erro ao encerrar campanha.', 500, true)), null)
    assert.equal(motivoRecusaStatus('desativar', new TypeError('Failed to fetch')), null)
  })
})

const campanha = (data_inicio: string | null) => ({ status: 'RASCUNHO', data_inicio, data_fim: null }) as Campanha

describe('inicioAgendado', () => {
  test('só informa data quando o início é futuro', () => {
    assert.equal(inicioAgendado(campanha('2999-09-01T12:00:00.000Z')), '01/09/2999 às 09:00')
    assert.equal(inicioAgendado(campanha('2000-01-01T12:00:00.000Z')), null)
    assert.equal(inicioAgendado(campanha(null)), null)
  })
})

describe('resultadoConferencia', () => {
  test('só status ATIVA confirma a publicação', () => {
    for (const status of ['RASCUNHO', 'INATIVA'] as const) {
      assert.equal(resultadoConferencia({ ...campanha(null), status }).tipo, 'aviso')
    }
    assert.equal(resultadoConferencia({ ...campanha(null), status: 'ATIVA' }).tipo, 'sucesso')
    assert.match(resultadoConferencia({ ...campanha('2999-09-01T12:00:00.000Z'), status: 'ATIVA' }).texto, /01\/09\/2999/)
  })
})

describe('mensagemErroPublicacao', () => {
  test('mantém o motivo da recusa do backend', () => {
    for (const status of [400, 403, 404]) {
      assert.equal(mensagemErroPublicacao(new HttpError('Motivo da recusa.', status, true)), 'Motivo da recusa.')
    }
  })

  test('não exibe HTML, JSON nem stack, mesmo vindos do campo erro', () => {
    for (const corpo of [
      '<html>Forbidden</html>',
      '{"detail":"x"}',
      '["x"]',
      'Error: x\n    at y',
      'TypeError: Cannot read properties of undefined',
      'falha at salvar (/app/src/campanhas.ts:10:5)',
      'Invalid prisma.campanha.update() invocation',
      '',
    ]) {
      const texto = mensagemErroPublicacao(new HttpError(corpo, 403, true))
      assert.notEqual(texto, corpo)
      assert.ok(texto.length > 0)
    }
  })

  test('corpo que não veio da API (proxy) vira texto fixo', () => {
    for (const corpo of ['Forbidden', '404 page not found', 'error code: 1020']) {
      assert.notEqual(mensagemErroPublicacao(new HttpError(corpo, 403)), corpo)
    }
  })

  test('500, timeout e rede são resultado incerto', () => {
    for (const erro of [new HttpError('detalhe', 500), new HttpError('x', 504), new HttpError('x', 408), new TypeError('Failed to fetch')]) {
      assert.equal(mensagemErroPublicacao(erro), ERRO_INCERTO)
    }
  })
})

describe('podeConfirmarPublicacao', () => {
  const base = { podeEscrever: true, contextoDialogo: 'a', contextoAtual: 'a', incerto: false }

  test('exige permissão, mesmo contexto e nenhum resultado incerto', () => {
    assert.equal(podeConfirmarPublicacao(base), true)
    assert.equal(podeConfirmarPublicacao({ ...base, podeEscrever: false }), false)
    assert.equal(podeConfirmarPublicacao({ ...base, contextoAtual: 'b' }), false)
    assert.equal(podeConfirmarPublicacao({ ...base, incerto: true }), false)
  })
})
