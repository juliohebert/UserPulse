import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { Campanha } from '../../types'
import { mapaVersoes, mesclarStatus, reordenacaoNoRascunho, versaoDoRascunho } from './versaoCampanha'

const V1 = '2026-01-01T00:00:00.000Z'
const V2 = '2026-01-01T00:00:00.001Z'
const V3 = '2026-01-01T00:00:00.002Z'
const registro = (atualizado_em: string, titulo = 'antigo') => ({ id: 'a', titulo, status: 'ATIVA', atualizado_em }) as Campanha

describe('versaoDoRascunho', () => {
  test('só avança por resposta feita sobre a versão do rascunho', () => {
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'resposta', enviado: V1, retornado: V2 }), { versao: V2, conflito: false })
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'resposta', enviado: V2, retornado: V3 }), { versao: V1, conflito: true })
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'resposta', enviado: V1 }), { versao: V1, conflito: false })
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'resposta', retornado: V2 }), { versao: V1, conflito: true })
  })

  test('conferência nunca avança: carimbo diferente é conflito', () => {
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'conferencia', registro: registro(V1) }), { versao: V1, conflito: false })
    assert.deepEqual(versaoDoRascunho(V1, { tipo: 'conferencia', registro: registro(V2) }), { versao: V1, conflito: true })
  })
})

describe('mesclarStatus', () => {
  const dados = { status: 'INATIVA' as const }

  test('resposta própria avança só o registro que foi enviado', () => {
    const origem = { tipo: 'resposta' as const, enviado: V1, retornado: V2 }
    assert.deepEqual(mesclarStatus(registro(V1), dados, origem), { ...registro(V2), status: 'INATIVA' })
    assert.deepEqual(mesclarStatus(registro(V3), dados, origem), registro(V3))
  })

  test('sem carimbo na resposta, mantém o token antigo', () => {
    assert.equal(mesclarStatus(registro(V1), dados, { tipo: 'resposta', enviado: V1 }).atualizado_em, V1)
  })

  test('conferência troca conteúdo e carimbo juntos', () => {
    const atual = registro(V2, 'novo')
    assert.deepEqual(mesclarStatus(registro(V1), {}, { tipo: 'conferencia', registro: atual }), atual)
  })
})

describe('reordenação', () => {
  const gravadas = [{ id: 'a', atualizado_em: V2, prioridade: 2 }]
  const acao = { ids: ['a'], enviadas: { a: V1 }, gravadas }

  test('o mapa cobre o grupo inteiro ou não vai', () => {
    assert.deepEqual(mapaVersoes([registro(V1)]), { a: V1 })
    assert.equal(mapaVersoes([registro(V1), registro('')]), undefined)
  })

  test('rascunho só recebe prioridade e token se a versão enviada era a dele', () => {
    assert.deepEqual(reordenacaoNoRascunho(V1, 'a', acao), { tipo: 'atualizar', versao: V2, prioridade: 2 })
    assert.deepEqual(reordenacaoNoRascunho(V3, 'a', acao), { tipo: 'conflito' })
    assert.deepEqual(reordenacaoNoRascunho(V1, 'a', { ...acao, gravadas: [] }), { tipo: 'conflito' })
    assert.deepEqual(reordenacaoNoRascunho(V1, 'b', acao), { tipo: 'fora' })
  })
})
