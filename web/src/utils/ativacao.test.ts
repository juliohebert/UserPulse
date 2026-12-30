import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { evidenciaAtivacao, passosAtivacao, type PassoAtivacao } from './ativacao'

const novo: Parameters<typeof passosAtivacao>[0] = {
  sistemasAtivos: 0,
  campanhas: { total: 0, ativas: 0 },
  tours: { total: 0, ativos: 0 },
  ausenciaConfirmada: true,
  podeVerConfiguracoes: true,
  podeGerenciarConfiguracoes: true,
  podeGerenciarCampanhas: true,
  podeGerenciarTours: true,
}
const passo = (p: Partial<typeof novo>, id: PassoAtivacao['id']) =>
  passosAtivacao({ ...novo, ...p }).find((x) => x.id === id)!

describe('passosAtivacao (ONB-01 / SAAS-11)', () => {
  test('conta nova: nada feito e cada passo acionável leva ao lugar certo', () => {
    const passos = passosAtivacao(novo)
    assert.equal(passos.some((p) => p.situacao === 'feito'), false)
    assert.deepEqual(passos.map((p) => p.acoes), [['configurar_sistema'], ['ver_integracao'], ['criar_campanha', 'criar_tour'], [], []])
  })

  test('instalação do widget nunca é dada como feita e conteúdo ativo não prova exibição', () => {
    const tudo = { sistemasAtivos: 1, campanhas: { total: 1, ativas: 1 }, tours: { total: 1, ativos: 1 } }
    assert.equal(passo(tudo, 'widget').situacao, 'nao_verificado')
    assert.equal(passo(tudo, 'exibicao').situacao, 'pendente')
  })

  test('criado não é publicado; campanha ou tour ativo conclui o passo', () => {
    assert.equal(passo({ campanhas: { total: 1, ativas: 0 } }, 'conteudo').situacao, 'pendente')
    assert.equal(passo({ campanhas: { total: 1, ativas: 1 } }, 'conteudo').situacao, 'feito')
    assert.equal(passo({ tours: { total: 1, ativos: 1 } }, 'conteudo').situacao, 'feito')
  })

  test('consulta indisponível não vira pendência nem conclusão', () => {
    assert.equal(passo({ sistemasAtivos: null }, 'sistema').situacao, 'nao_verificado')
    assert.equal(passo({ campanhas: null, tours: null }, 'conteudo').situacao, 'nao_verificado')
    assert.equal(passo({ ausenciaConfirmada: false }, 'exibicao').situacao, 'nao_verificado')
    assert.equal(passo({ campanhas: null }, 'conteudo').situacao, 'nao_verificado')
    assert.equal(passo({ tours: null }, 'conteudo').situacao, 'nao_verificado')
  })

  test('exibição de campanha ou início de tour conclui, mesmo com a outra consulta indisponível', () => {
    const campanha = { criado_em: '2026-03-02T09:00:00.000Z', campanha: { id: 'c1', nome: 'C' } }
    const tour = { criado_em: '2026-03-01T09:00:00.000Z', tour: { id: 't1', nome: 'T' } }
    assert.equal(evidenciaAtivacao(campanha, undefined).marco?.tipo, 'campanha')
    assert.equal(evidenciaAtivacao(undefined, tour).marco?.tipo, 'tour')
    assert.equal(evidenciaAtivacao(campanha, tour).marco?.tipo, 'tour')
  })

  test('ausência só é confirmada quando as duas consultas responderam', () => {
    assert.deepEqual(evidenciaAtivacao(null, null), { marco: null, ausenciaConfirmada: true })
    assert.equal(evidenciaAtivacao(null, undefined).ausenciaConfirmada, false)
    assert.equal(evidenciaAtivacao(undefined, null).ausenciaConfirmada, false)
  })

  test('leitor não recebe ação de escrita', () => {
    const acoes = passosAtivacao({
      ...novo, podeGerenciarConfiguracoes: false, podeGerenciarCampanhas: false, podeGerenciarTours: false,
    }).flatMap((p) => p.acoes)
    assert.deepEqual(acoes, ['ver_sistemas', 'ver_integracao'])
  })

  test('sem acesso a configurações não há link para sistemas nem integração', () => {
    const p = { sistemasAtivos: null, podeVerConfiguracoes: false, podeGerenciarConfiguracoes: false }
    assert.deepEqual(passo(p, 'sistema').acoes, [])
    assert.deepEqual(passo(p, 'widget').acoes, [])
  })
})
