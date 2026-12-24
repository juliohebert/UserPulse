import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { estadoAtivacao } from './ativacao'

const PRIMEIRA = { criado_em: '2026-03-01T09:00:00.000Z', campanha: { id: 'c1', nome: 'Boas-vindas' } }
const base = { totalCampanhas: 2, totalTours: 0, campanhasAtivas: 1, primeira: null, podeGerenciarCampanhas: true, podeVerIntegracao: true }

describe('estadoAtivacao (ONB-01)', () => {
  test('sem campanhas e sem tours não há card (o "Vamos começar" cobre)', () => {
    assert.equal(estadoAtivacao({ ...base, totalCampanhas: 0, campanhasAtivas: 0 }), null)
  })

  test('com tours e sem campanhas: orienta criar campanha só para quem gerencia', () => {
    const s = { ...base, totalCampanhas: 0, campanhasAtivas: 0, totalTours: 2 }
    assert.deepEqual(estadoAtivacao(s), { estado: 'sem_campanha', acoes: ['criar_campanha'] })
    assert.equal(estadoAtivacao({ ...s, podeGerenciarCampanhas: false }), null)
  })

  test('com campanhas e sem exibição registrada: orientação sem afirmar falha de instalação', () => {
    assert.deepEqual(estadoAtivacao(base), { estado: 'sem_exibicao', acoes: ['ver_integracao', 'ver_campanhas'] })
  })

  test('Ver integração só aparece para quem tem acesso à integração', () => {
    assert.deepEqual(estadoAtivacao({ ...base, podeVerIntegracao: false })!.acoes, ['ver_campanhas'])
  })

  test('sem campanha ativa, quem gerencia recebe a ação de ativar; leitor não', () => {
    const sem = { ...base, campanhasAtivas: 0 }
    assert.deepEqual(estadoAtivacao(sem)!.acoes, ['ver_integracao', 'ver_campanhas', 'ativar_campanha'])
    assert.deepEqual(estadoAtivacao({ ...sem, podeGerenciarCampanhas: false })!.acoes, ['ver_integracao', 'ver_campanhas'])
  })

  test('com exibição registrada: marco atingido; criar campanha só para quem gerencia', () => {
    assert.deepEqual(estadoAtivacao({ ...base, primeira: PRIMEIRA }), { estado: 'com_exibicao', acoes: ['ver_campanhas', 'criar_campanha'] })
    assert.deepEqual(estadoAtivacao({ ...base, primeira: PRIMEIRA, podeGerenciarCampanhas: false }), { estado: 'com_exibicao', acoes: ['ver_campanhas'] })
  })

  test('leitor nunca recebe ação de escrita em nenhum estado', () => {
    for (const primeira of [null, PRIMEIRA]) {
      const r = estadoAtivacao({ ...base, campanhasAtivas: 0, primeira, podeGerenciarCampanhas: false })!
      assert.equal(r.acoes.includes('ativar_campanha') || r.acoes.includes('criar_campanha'), false)
    }
  })
})
