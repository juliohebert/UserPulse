import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { montarResultadosJornada, taxaConclusao } from './jornadaResultados'

// JORNADA-F05 — regra de negócio dos resultados (sem banco). A agregação SQL (tenant, DISTINCT por usuário) é validada no PG descartável.
describe('taxaConclusao', () => {
  test('iniciaram E concluíram ÷ iniciaram; sem denominador = null (n/d)', () => {
    assert.equal(taxaConclusao(1, 3), 33.3)
    assert.equal(taxaConclusao(3, 3), 100)
    assert.equal(taxaConclusao(0, 0), null)
  })
})

describe('montarResultadosJornada', () => {
  const blocos = [
    { id: 'b2', titulo: 'Segundo', ordem: 2, ativo: false },
    { id: 'b1', titulo: 'Primeiro', ordem: 1, ativo: true },
  ]

  test('sem eventos: zeros, taxa n/d, pacotes atuais (ativos e inativos) por ordem', () => {
    const r = montarResultadosJornada(undefined, [], blocos)
    assert.equal(r.usuarios.taxa_conclusao, null)
    assert.equal(r.usuarios.ainda_nao_concluiram, 0)
    assert.deepEqual(r.pacotes.map(p => [p.bloco_id, p.ativo, p.iniciaram, p.taxa_conclusao]), [['b1', true, 0, null], ['b2', false, 0, null]])
    assert.equal(r.pacotes_removidos, null)
  })

  test('conclusão sem início fica fora da taxa e é informada; ainda não concluíram = iniciaram − (iniciaram e concluíram)', () => {
    const r = montarResultadosJornada({ abriram: 10, iniciaram: 4, concluiram: 3, iniciaram_e_concluiram: 2, concluiram_sem_inicio: 1 }, [], blocos)
    assert.equal(r.usuarios.taxa_conclusao, 50)
    assert.equal(r.usuarios.ainda_nao_concluiram, 2)
    assert.equal(r.usuarios.concluiram_sem_inicio_registrado, 1)
  })

  test('pacote removido (bloco_id nulo) preserva histórico sem título; pacote sem eventos fica zerado', () => {
    const r = montarResultadosJornada(undefined, [
      { bloco_id: 'b1', iniciaram: 5, concluiram: 4, iniciaram_e_concluiram: 3 },
      { bloco_id: null, iniciaram: 2, concluiram: 1, iniciaram_e_concluiram: 1 },
    ], blocos)
    assert.deepEqual(r.pacotes[0], { bloco_id: 'b1', titulo: 'Primeiro', ordem: 1, ativo: true, iniciaram: 5, concluiram: 4, iniciaram_e_concluiram: 3, ainda_nao_concluiram: 2, taxa_conclusao: 60 })
    assert.equal(r.pacotes[1].iniciaram, 0)
    assert.deepEqual(r.pacotes_removidos, { iniciaram: 2, concluiram: 1, iniciaram_e_concluiram: 1, ainda_nao_concluiram: 1 })
  })
})
