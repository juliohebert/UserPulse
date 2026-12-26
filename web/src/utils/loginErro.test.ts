import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import { mensagemErroLogin } from './loginErro'

const CREDENCIAIS = 'E-mail ou senha inválidos.'
const GENERICA = 'Não foi possível acessar sua conta. Tente novamente.'
const VERIFICACAO = 'Não foi possível verificar seu acesso. Recarregue a página e tente novamente.'
const LIMITE = 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'
const INDISPONIVEL = 'O serviço está indisponível no momento. Tente novamente em instantes.'
const CONEXAO = 'Não foi possível conectar. Verifique sua conexão e tente novamente.'

const HTML = '<html><body><h1>502 Bad Gateway</h1></body></html>'
const http = (status: number, message: string) => mensagemErroLogin(new HttpError(message, status))

describe('mensagemErroLogin', () => {
  test('400/401 só indicam credenciais com a mensagem conhecida do backend', () => {
    for (const status of [400, 401]) {
      assert.equal(http(status, CREDENCIAIS), CREDENCIAIS)
      for (const corpo of [HTML, 'Unauthorized', '{"message":"token abc"}', 'Outra mensagem.', '']) {
        assert.equal(http(status, corpo), GENERICA)
      }
    }
  })

  test('status conhecidos usam frase fixa, seja qual for o corpo', () => {
    const casos: [number, string][] = [
      [403, VERIFICACAO],
      [429, LIMITE],
      [408, INDISPONIVEL],
      [500, INDISPONIVEL],
      [502, INDISPONIVEL],
      [503, INDISPONIVEL],
      [599, INDISPONIVEL],
    ]
    for (const [status, esperado] of casos) {
      for (const corpo of [HTML, 'stack trace', CREDENCIAIS]) assert.equal(http(status, corpo), esperado)
    }
  })

  test('outros status usam a genérica', () => {
    for (const status of [302, 404, 409, 413, 422]) assert.equal(http(status, HTML), GENERICA)
  })

  test('falha de rede e cancelamento viram mensagem de conexão', () => {
    assert.equal(mensagemErroLogin(new TypeError('Failed to fetch')), CONEXAO)
    assert.equal(mensagemErroLogin(new DOMException('aborted', 'AbortError')), CONEXAO)
  })

  test('parser e erros desconhecidos usam a genérica', () => {
    const casos: unknown[] = [
      new SyntaxError('Unexpected token < in JSON at position 0'),
      new Error(CREDENCIAIS),
      'texto solto',
      { erro: 'json arbitrário' },
      null,
      undefined,
    ]
    for (const erro of casos) assert.equal(mensagemErroLogin(erro), GENERICA)
  })
})
