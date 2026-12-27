import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import { aplicarConfigCentral, aplicarOptIn, conferirConteudo, corpoConfigCentral, formConfigCentral,recusaAjuda, temAlteracoes, textoImpactoArquivar } from './centralAjuda'
import type { Sistema } from '../types'

const base = { titulo: 'Guia', resumo: 'Resumo', categoria: '', url: 'https://exemplo.com' }

describe('conferirConteudo', () => {
  const registro = { ...base, categoria: null, id: 'c1', sistema_id: 's1', tipo: 'NOVIDADE', status: 'RASCUNHO' as const }
  const esperado = { id: 'c1', sistema_id: 's1', tipo: 'NOVIDADE', publicado: false, base, enviado: null, publicacao: false }
  const enviado = { ...base, titulo: ' Novo título ', categoria: '  ' }

  test('salvamento: aplicado após normalizar, intacto ou alterado por outro', () => {
    assert.equal(conferirConteudo({ ...registro, titulo: 'Novo título' }, { ...esperado, enviado }), 'aplicado')
    assert.equal(conferirConteudo(registro, { ...esperado, enviado }), 'intacto')
    assert.equal(conferirConteudo({ ...registro, titulo: 'Outro' }, { ...esperado, enviado }), 'mudou')
    assert.equal(conferirConteudo({ ...registro, status: 'PUBLICADO' }, { ...esperado, enviado }), 'mudou')
  })
  test('salvamento não é confirmado se o status mudou desde a abertura, nem com status desconhecido', () => {
    const salvo = { ...registro, titulo: 'Novo título' }
    assert.equal(conferirConteudo({ ...salvo, status: 'PUBLICADO' }, { ...esperado, enviado }), 'mudou')
    assert.equal(conferirConteudo(salvo, { ...esperado, publicado: true, enviado }), 'mudou')
    assert.equal(conferirConteudo({ ...salvo, status: 'PUBLICADO' }, { ...esperado, publicado: true, enviado }), 'aplicado')
    assert.equal(conferirConteudo({ ...salvo, status: 'OUTRO' as string as 'RASCUNHO' }, { ...esperado, enviado }), 'invalido')
  })
  test('publicação só é confirmada com o conteúdo da base', () => {
    const publicado = { ...registro, status: 'PUBLICADO' as const }
    assert.equal(conferirConteudo(publicado, { ...esperado, publicacao: true }), 'publicado')
    assert.equal(conferirConteudo(registro, { ...esperado, publicacao: true }), 'intacto')
    assert.equal(conferirConteudo({ ...publicado, resumo: 'x' }, { ...esperado, publicacao: true }), 'mudou')
  })
  test('intacto exige a mesma versão; sem token (legado) não compara', () => {
    const token = '2026-12-27T10:00:00.000Z'
    const lido = { ...registro, atualizado_em: token }
    const outro = { ...registro, atualizado_em: '2026-12-27T10:00:00.001Z' }
    assert.equal(conferirConteudo(lido, { ...esperado, token, enviado }), 'intacto')
    assert.equal(conferirConteudo(outro, { ...esperado, token, enviado }), 'divergiu')
    assert.equal(conferirConteudo(outro, { ...esperado, token, publicacao: true }), 'divergiu')
    assert.equal(conferirConteudo(outro, { ...esperado, token: null }), 'intacto')
    // Conteúdo aplicado ou publicado confirma o estado observado, mesmo com versão nova.
    assert.equal(conferirConteudo({ ...outro, titulo: 'Novo título' }, { ...esperado, token, enviado }), 'aplicado')
    assert.equal(conferirConteudo({ ...outro, status: 'PUBLICADO' }, { ...esperado, token, publicacao: true }), 'publicado')
  })
  test('arquivado e registro de outro item, sistema ou tipo', () => {
    assert.equal(conferirConteudo({ ...registro, status: 'ARQUIVADO' }, esperado), 'arquivado')
    for (const campo of ['id', 'sistema_id', 'tipo'] as const) {
      assert.equal(conferirConteudo({ ...registro, [campo]: 'outro' }, esperado), 'invalido')
    }
  })
})

describe('temAlteracoes', () => {
  test('compara com a base da abertura', () => {
    assert.equal(temAlteracoes({ ...base }, base), false)
    for (const campo of ['titulo', 'resumo', 'categoria', 'url'] as const) {
      assert.equal(temAlteracoes({ ...base, [campo]: 'outro' }, base), true)
    }
  })
})

describe('textoImpactoArquivar', () => {
  test('publicado sai do público; rascunho não volta a rascunho; nenhum é apagado', () => {
    const publicado = textoImpactoArquivar('PUBLICADO', true, false)
    const rascunho = textoImpactoArquivar('RASCUNHO', true, false)
    assert.match(publicado, /sai do catálogo público/)
    assert.match(rascunho, /não volta a ser rascunho/)
    for (const texto of [publicado, rascunho]) {
      assert.match(texto, /sem ser apagado/)
      assert.match(texto, /publica imediatamente/)
      assert.doesNotMatch(texto, /inativo|descartadas/)
    }
  })
  test('avisa sistema inativo e descarte de alterações', () => {
    const texto = textoImpactoArquivar('RASCUNHO', false, true)
    assert.match(texto, /não é possível reativar/)
    assert.match(texto, /serão descartadas/)
  })
})

describe('aplicarOptIn (CONS-02E)', () => {
  const lista = [
    { id: 'a', central_ajuda: false, atualizado_em: 'v1' },
    { id: 'b', central_ajuda: false, atualizado_em: 'v1' },
  ] as Sistema[]
  test('só o sistema do retorno recebe valor e carimbo novos', () => {
    const [a, b] = aplicarOptIn(lista, { id: 'a', central_ajuda: true, atualizado_em: 'v2' })
    assert.deepEqual([a.central_ajuda, a.atualizado_em], [true, 'v2'])
    assert.equal(b, lista[1])
  })
  test('retorno sem carimbo mantém o anterior', () => {
    assert.equal(aplicarOptIn(lista, { id: 'a', central_ajuda: true })[0].atualizado_em, 'v1')
  })
})

describe('configuração do botão (UX-AJUDA-04)', () => {
  test('ausência = padrão; fora do limite ou não inteiro não é enviado', () => {
    const padrao = formConfigCentral({})
    assert.deepEqual(padrao, { posicao: 'direita', inferior: '88', lateral: '24', abasComConteudo: false })
    assert.ok('valor' in corpoConfigCentral(padrao))
    for (const ruim of [{ inferior: '' }, { inferior: '15' }, { inferior: '241' }, { lateral: '161' }, { lateral: '20.5' }, { lateral: '1e2' }]) {
      assert.ok('erro' in corpoConfigCentral({ ...padrao, ...ruim }), JSON.stringify(ruim))
    }
  })
  test('retorno atualiza a configuração sem tocar o opt-in', () => {
    const lista = [{ id: 'a', central_ajuda: true, atualizado_em: 'v1' }, { id: 'b', atualizado_em: 'v1' }] as Sistema[]
    const [a, b] = aplicarConfigCentral(lista, { id: 'a', central_botao_posicao: 'esquerda', central_botao_inferior: null, central_botao_lateral: null, central_abas_com_conteudo: true, atualizado_em: 'v2' })
    assert.deepEqual([a.central_ajuda, a.central_botao_posicao, a.atualizado_em], [true, 'esquerda', 'v2'])
    assert.equal(b, lista[1])
  })
})

describe('recusaAjuda', () => {
  test('4xx esperado é recusa, sem expor corpo técnico', () => {
    assert.equal(recusaAjuda(new HttpError('Conteúdo já está arquivado.', 409, true)), 'Conteúdo já está arquivado.')
    assert.notEqual(recusaAjuda(new HttpError('<html>x</html>', 403)), '<html>x</html>')
  })
  test('rede e 5xx são incertos', () => {
    assert.equal(recusaAjuda(new TypeError('Failed to fetch')), null)
    assert.equal(recusaAjuda(new HttpError('Erro.', 500, true)), null)
  })
})
