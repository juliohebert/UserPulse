import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../../services/api'
import type { Campanha } from '../../types'
import { ERRO_INCERTO, inicioAgendado, mensagemErroPublicacao, podeConfirmarPublicacao, resultadoConferencia } from './publicacao'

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
