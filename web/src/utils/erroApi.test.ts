import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import { mensagemLeituraApi } from './erroApi'

const GENERICA = 'Não foi possível carregar as campanhas. Verifique a conexão e tente novamente.'
const ler = (erro: unknown) => mensagemLeituraApi(erro, 'as campanhas')
const HTML = '<html><body><h1>502 Bad Gateway</h1></body></html>'

describe('mensagemLeituraApi', () => {
  test('rede, 5xx e erro inesperado usam o texto genérico', () => {
    for (const erro of [
      new HttpError(HTML, 502),
      new HttpError('Erro ao listar campanhas.', 500, true),
      new HttpError('{"message":"upstream"}', 503),
      new TypeError('Failed to fetch'),
      new Error('Unexpected token < in JSON at position 0'),
      'falha',
      undefined,
    ]) assert.equal(ler(erro), GENERICA)
  })

  test('recusa sem campo erro seguro não expõe o corpo', () => {
    const fixa = 'Você não tem permissão para carregar as campanhas.'
    assert.equal(ler(new HttpError(HTML, 403)), fixa)
    assert.equal(ler(new HttpError('{"message":"x"}', 403)), fixa)
    assert.equal(ler(new HttpError('Forbidden', 403)), fixa)
    assert.equal(ler(new HttpError('PrismaClientKnownRequestError', 403, true)), fixa)
    assert.equal(ler(new HttpError('a'.repeat(301), 403, true)), fixa)
  })

  test('400/403/404/409 aproveitam a frase curta da API', () => {
    for (const status of [400, 403, 404, 409]) {
      assert.equal(ler(new HttpError('Motivo da recusa.', status, true)), 'Motivo da recusa.')
    }
  })

  test('429 orienta aguardar, sem repassar o corpo', () => {
    const texto = ler(new HttpError(HTML, 429))
    assert.match(texto, /Aguarde/)
    assert.doesNotMatch(texto, /<|429/)
  })

  test('não altera o erro recebido', () => {
    const erro = new HttpError(HTML, 502, false, 'CODIGO')
    ler(erro)
    assert.deepEqual([erro.message, erro.status, erro.daApi, erro.codigo], [HTML, 502, false, 'CODIGO'])
  })
})
