import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import type { Sistema } from '../types'
import { conferirStatus, criacaoPodeExistir, mesmoConteudo, prepararStatus, recusaSistema } from './sistemas'

const sistema = (extra: Partial<Sistema> = {}): Sistema => ({
  id: '1', nome: 'Portal', slug: 'portal', identificador: 'portal', descricao: null, url_base: null,
  ativo: false, padrao: false, dominios: [], central_ajuda: false, criado_em: '', atualizado_em: '', ...extra,
})

describe('recusaSistema', () => {
  test('400/403/404/409 são recusas com o motivo da API', () => {
    for (const status of [400, 403, 404, 409]) {
      assert.equal(recusaSistema(new HttpError('Motivo.', status, true)), 'Motivo.')
    }
  })
  test('não expõe corpo técnico', () => {
    assert.notEqual(recusaSistema(new HttpError('<html>x</html>', 403)), '<html>x</html>')
  })
  test('rede e 5xx são incertos', () => {
    assert.equal(recusaSistema(new TypeError('Failed to fetch')), null)
    assert.equal(recusaSistema(new HttpError('Erro.', 500, true)), null)
  })
})

describe('prepararStatus', () => {
  test('envia os dados atuais, sem metadados', () => {
    const r = prepararStatus(sistema(), sistema({ nome: 'Novo nome' }))
    assert.deepEqual(r, {
      payload: { nome: 'Novo nome', slug: 'portal', identificador: 'portal', descricao: null, url_base: null, padrao: false, dominios: [], ativo: true },
    })
  })
  test('não envia se sumiu ou mudou status/padrão', () => {
    for (const atual of [undefined, sistema({ ativo: true }), sistema({ padrao: true })]) {
      assert.ok('motivo' in prepararStatus(sistema(), atual))
    }
  })
  test('desativação também exige o registro ainda ativo', () => {
    assert.ok('payload' in prepararStatus(sistema({ ativo: true }), sistema({ ativo: true })))
    assert.ok('motivo' in prepararStatus(sistema({ ativo: true }), sistema()))
  })
})

describe('conferência após resultado incerto', () => {
  test('status persistido é a autoridade', () => {
    assert.equal(conferirStatus(sistema({ ativo: true }), true).tipo, 'sucesso')
    assert.equal(conferirStatus(sistema(), true).tipo, 'aviso')
    assert.equal(conferirStatus(undefined, false).tipo, 'aviso')
  })
  test('registro só é o mesmo quando conteúdo, status e padrão conferem', () => {
    assert.equal(mesmoConteudo(sistema(), sistema()), true)
    for (const extra of [{ nome: 'Outro' }, { ativo: true }, { padrao: true }, { dominios: ['a.com'] }]) {
      assert.equal(mesmoConteudo(sistema(extra), sistema()), false)
    }
    assert.equal(mesmoConteudo(undefined, sistema()), false)
  })
  test('criação: coincidência de slug ou identificador bloqueia novo envio', () => {
    assert.equal(criacaoPodeExistir([sistema()], sistema({ identificador: 'x' })), true)
    assert.equal(criacaoPodeExistir([sistema()], sistema({ slug: 'x' })), true)
    assert.equal(criacaoPodeExistir([sistema()], sistema({ slug: 'x', identificador: 'x' })), false)
  })
})
