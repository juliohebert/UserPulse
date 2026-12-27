import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import {
  conferirEdicaoRegra, ehConflitoRegra, mensagemLeituraRegua, payloadCriacao, payloadEdicao, recusaRegra, regraDe, relatoPausa,
  type Regra,
} from './reguaFeedback'

const LEGADO = 'A regra foi alterada por outra pessoa. Recarregue e tente novamente.'
const base: Regra = {
  id: 'r1', campanha_id: 'c1', status: 'RASCUNHO', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'SEM_OBSERVACAO',
  mensagem: 'Conte mais.', atraso_minutos: 60, validade_horas: 168, max_tentativas: 1, prioridade: 100, versao: 3,
}
const daApi = { ...base, capacidades: {}, criado_em: 'x', atualizado_em: 'y' } as Regra

describe('régua: payload', () => {
  test('metadados da API não entram no editor nem no envio', () => {
    assert.deepEqual(regraDe(daApi), base)
    const edicao = payloadEdicao(daApi, base.versao)
    assert.equal(edicao.versao, 3)
    for (const chave of ['id', 'campanha_id', 'capacidades', 'criado_em', 'atualizado_em']) assert.equal(chave in edicao, false, chave)
    const criacao = payloadCriacao(daApi)
    assert.equal(criacao.campanha_id, 'c1')
    for (const chave of ['id', 'status', 'versao', 'capacidades']) assert.equal(chave in criacao, false, chave)
    assert.ok(Object.isFrozen(edicao) && Object.isFrozen(criacao))
  })
})

describe('régua: conferência de edição sem resposta', () => {
  const enviado = payloadEdicao({ ...base, mensagem: '  Nova mensagem.  ' }, base.versao)

  test('conteúdo desejado (mensagem aparada) coincide', () => {
    assert.equal(conferirEdicaoRegra({ ...base, mensagem: 'Nova mensagem.', versao: 4 }, enviado, base), 'coincide')
  })
  test('mesma versão e mesmos campos da base: intacta', () => {
    assert.equal(conferirEdicaoRegra(base, enviado, base), 'intacta')
  })
  test('outra versão, outro conteúdo, outra regra ou campanha: mudou', () => {
    for (const atual of [
      { ...base, versao: 4 },
      { ...base, prioridade: 7 },
      { ...base, mensagem: 'Nova mensagem.', campanha_id: 'c2' },
      { ...base, id: 'r2' },
    ]) assert.equal(conferirEdicaoRegra(atual, enviado, base), 'mudou', JSON.stringify(atual))
  })
})

describe('régua: classificação de erros', () => {
  test('conflito: código novo ou o 409 legado exato vindo da API', () => {
    assert.equal(ehConflitoRegra(new HttpError('outro texto', 409, true, 'EDICAO_CONCORRENTE')), true)
    assert.equal(ehConflitoRegra(new HttpError(LEGADO, 409, true)), true)
    for (const erro of [new HttpError(LEGADO, 409), new HttpError('outra pessoa', 409, true), new HttpError(LEGADO, 500, true), new TypeError(LEGADO)]) {
      assert.equal(ehConflitoRegra(erro), false)
    }
  })
  test('400/403/404 são recusas; rede, 5xx e 409 desconhecido são incertos', () => {
    assert.equal(recusaRegra(new HttpError('Faixa de notas inválida.', 400, true)), 'Faixa de notas inválida.')
    assert.doesNotMatch(recusaRegra(new HttpError('<html>x</html>', 403))!, /</)
    assert.ok(recusaRegra(new HttpError('x', 404)))
    for (const erro of [new HttpError('Erro ao atualizar regra.', 500, true), new HttpError('x', 409, true), new TypeError('Failed to fetch')]) {
      assert.equal(recusaRegra(erro), null)
    }
  })
  test('leitura nunca expõe HTML nem erro cru', () => {
    for (const erro of [new HttpError('<html>502</html>', 502), new HttpError('<pre>x</pre>', 404), new TypeError('Failed to fetch')]) {
      assert.doesNotMatch(mensagemLeituraRegua(erro, 'as regras'), /<|Failed/)
    }
  })
  test('relato de pausa descreve o estado atual', () => {
    assert.equal(relatoPausa({ ...base, status: 'PAUSADA' }), 'Estado conferido: a regra está pausada.')
    assert.match(relatoPausa({ ...base, status: 'ATIVA' }), /como ativa\. Nada foi reenviado/)
  })
})
