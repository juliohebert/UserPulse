import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { TELA_PADRAO, linhaSistema, sistemasDoEscopo, tagLoader } from './snippetIntegracao'
import { formInicial, montarRegrasExibicaoPayload } from '../pages/campanhas/campanhaForm.utils'

describe('primeira campanha com o snippet copiado', () => {
  test('campanha sem tela escolhida grava a mesma tela que o init() de exemplo envia', () => {
    const [regra] = montarRegrasExibicaoPayload({ ...formInicial, modo_identificacao: 'sistema_tela', tela: '' })
    assert.equal(regra.tela, TELA_PADRAO)
  })

  test('loader é síncrono: window.UserPulse existe antes do init() inline', () => {
    assert.doesNotMatch(tagLoader('userpulse.com.br'), /\b(async|defer)\b/)
  })
})

describe('escopo da resposta de /sistemas', () => {
  const resposta = { escopo: 't1:u1', sistemas: ['a'] }

  test('mesmo tenant/usuário autorizado: usa a lista', () => {
    assert.deepEqual(sistemasDoEscopo(resposta, 't1:u1'), ['a'])
  })

  test('troca de tenant, logout, perda de permissão ou sem resposta: descarta', () => {
    assert.equal(sistemasDoEscopo(resposta, 't2:u1'), null)
    assert.equal(sistemasDoEscopo(resposta, null), null)
    assert.equal(sistemasDoEscopo(null, 't1:u1'), null)
  })
})

describe('sistema no init() copiado', () => {
  const s = (identificador: string, ativo = true) => ({ identificador, ativo })
  const exemplo = /sistema: "NomeDoSistema", \/\/ troque/

  test('um único ativo: usa o identificador dele, ignorando inativos', () => {
    assert.match(linhaSistema([s('Meu ERP'), s('antigo', false)]), /^sistema: "Meu ERP", /)
  })

  test('não consultado (carregando, falha, sem permissão), nenhum ou vários: mantém o exemplo', () => {
    for (const lista of [null, [], [s('a', false)], [s('a'), s('b')]]) assert.match(linhaSistema(lista), exemplo)
  })

  test('identificador com aspas, quebra de linha ou </script> não escapa da string', () => {
    const valor = 'a"\n</script>'
    const literal = linhaSistema([s(valor)]).match(/^sistema: (".*"), \/\//)![1]
    assert.equal(JSON.parse(literal), valor)
    assert.doesNotMatch(literal, /</)
  })
})
