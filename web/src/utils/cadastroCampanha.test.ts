import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import { avaliarFalhaCadastro, criarRegistroDuplicacoes, montarTentativa, novaChaveCriacao } from './cadastroCampanha'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('chave de criação', () => {
  test('UUID v4 nativo ou, sem randomUUID, por getRandomValues', () => {
    assert.match(novaChaveCriacao(), UUID_V4)
    for (const preenchimento of [0, 255]) {
      assert.match(novaChaveCriacao({ getRandomValues: b => b.fill(preenchimento) }), UUID_V4)
    }
  })

  test('o corpo guardado não acompanha mudanças posteriores', () => {
    const corpo = { nome_interno: 'A', conteudos: [{ titulo: 't' }] }
    const t = montarTentativa(corpo)
    corpo.conteudos[0].titulo = 'outro'
    assert.deepEqual(t.corpo, { nome_interno: 'A', conteudos: [{ titulo: 't' }], chave_criacao: t.chave })
  })

  test('envio novo sem pendência ganha chave nova; com pendência mantém a chave no corpo editado', () => {
    const primeira = montarTentativa({ a: 1 })
    assert.notEqual(montarTentativa({ a: 1 }).chave, primeira.chave)
    const editada = montarTentativa({ a: 2 }, { ...primeira, incerta: true })
    assert.deepEqual([editada.chave, editada.incerta, editada.corpo.a], [primeira.chave, true, 2])
  })
})

describe('falha do envio', () => {
  const nova = montarTentativa({})
  const incerta = { ...nova, incerta: true }
  const api = (status: number, codigo?: string) => new HttpError('Motivo da API.', status, true, codigo)

  test('recusa conhecida no primeiro envio não deixa pendência', () => {
    for (const status of [400, 401, 403, 404]) {
      assert.deepEqual(avaliarFalhaCadastro(nova, api(status)), { tipo: 'recusa', mensagem: 'Motivo da API.', tentativa: null })
    }
  })

  test('recusa num reenvio mantém a chave: o primeiro pode ter gravado', () => {
    assert.equal(avaliarFalhaCadastro(incerta, api(403)).tentativa, incerta)
  })

  test('rede, timeout, 5xx, HTML, 429 e 409 de outro motivo são incertos e mantêm chave e corpo', () => {
    const erros = [
      new TypeError('Failed to fetch'), new DOMException('timeout', 'TimeoutError'), api(500), api(429), api(409),
      new HttpError('<html>502</html>', 502), new HttpError('<html>Forbidden</html>', 403), new SyntaxError('Unexpected token <'),
    ]
    for (const erro of erros) {
      const falha = avaliarFalhaCadastro(nova, erro)
      assert.equal(falha.tipo, 'incerto')
      assert.deepEqual(falha.tentativa, incerta)
      assert.ok(!falha.mensagem.includes('<'))
    }
  })

  test('409 de chave reutilizada é conflito', () => {
    assert.equal(avaliarFalhaCadastro(incerta, api(409, 'CHAVE_CRIACAO_REUTILIZADA')).tipo, 'conflito')
  })
})

describe('registro de duplicações', () => {
  test('separa por conta e origem e trava um envio por vez na conta', () => {
    const registro = criarRegistroDuplicacoes()
    let avisos = 0
    const sair = registro.assinar(() => { avisos++ })
    const item = { conta: 'u1:tA', origemId: 'c1', nome: 'X', estado: 'enviando' as const, tentativa: montarTentativa({}) }
    registro.gravar(item)
    assert.equal(registro.enviando('u1:tA'), true)
    assert.equal(registro.enviando('u2:tA'), false)
    assert.equal(registro.buscar('u1:tB', 'c1'), undefined)

    registro.gravar({ ...item, estado: 'incerta' })
    assert.deepEqual([registro.ler().length, registro.enviando('u1:tA')], [1, false])
    registro.remover('u2:tA', 'c1')
    assert.equal(registro.ler().length, 1)
    registro.remover('u1:tA', 'c1')
    assert.equal(registro.ler().length, 0)
    sair()
    registro.gravar(item)
    assert.equal(avisos, 4)
  })
})
