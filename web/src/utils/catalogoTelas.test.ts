import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import type { TelaCatalogo } from '../types'
import { conferirEdicaoTela, conferirStatusTela, mesmaTela, mesmaVersaoTela, payloadDaTela, prepararStatusTela, recusaTela } from './catalogoTelas'

const tela = (extra: Partial<TelaCatalogo> = {}): TelaCatalogo => ({
  id: '1', sistema_id: 's1', nome: 'Agenda', sistema: 'portal', categoria: 'Produto',
  modo_identificacao: 'url_contem', tela: null, url_contem: '/agenda', data_cy: null,
  ativo: false, criado_em: '', atualizado_em: '', ...extra,
})

describe('recusaTela', () => {
  test('400/403/404/409 são recusas com o motivo da API', () => {
    for (const status of [400, 403, 404, 409]) {
      assert.equal(recusaTela(new HttpError('Motivo.', status, true)), 'Motivo.')
    }
  })
  test('rede e 5xx são incertos', () => {
    assert.equal(recusaTela(new TypeError('Failed to fetch')), null)
    assert.equal(recusaTela(new HttpError('Erro.', 500, true)), null)
  })
})

describe('mesmaTela', () => {
  test('ignora o identificador textual e metadados; vazio equivale a nulo', () => {
    assert.equal(mesmaTela(tela({ sistema: 'renomeado', atualizado_em: 'x', tela: '' }), tela()), true)
  })
  test('detecta mudança de sistema, alvo ou status, e registro ausente', () => {
    for (const extra of [{ sistema_id: 's2' }, { url_contem: '/outra' }, { ativo: true }]) {
      assert.equal(mesmaTela(tela(extra), tela()), false)
    }
    assert.equal(mesmaTela(undefined, tela()), false)
  })
})

describe('prepararStatusTela', () => {
  test('reativa com os campos atuais, sem metadados', () => {
    assert.deepEqual(prepararStatusTela(tela(), tela()), {
      payload: {
        nome: 'Agenda', sistema_id: 's1', sistema: 'portal', categoria: 'Produto',
        modo_identificacao: 'url_contem', tela: null, url_contem: '/agenda', data_cy: null, ativo: true,
      },
    })
  })
  test('não envia se sumiu, mudou status, sistema, conteúdo ou só a versão', () => {
    for (const atual of [undefined, tela({ ativo: true }), tela({ sistema_id: 's2' }), tela({ nome: 'Outra' }), tela({ atualizado_em: 'v2' })]) {
      assert.ok('motivo' in prepararStatusTela(tela(), atual))
    }
  })
})

describe('versão da tela', () => {
  test('conteúdo igual com outra versão é mudança', () => {
    assert.equal(mesmaVersaoTela(tela(), tela()), true)
    assert.equal(mesmaVersaoTela(tela({ atualizado_em: 'v2' }), tela()), false)
  })
  test('conferência: aplicado, intacto só na mesma versão, senão mudou', () => {
    const enviado = { ...payloadDaTela(tela()), nome: 'Nova' }
    assert.equal(conferirEdicaoTela(tela({ nome: 'Nova', atualizado_em: 'v2' }), enviado, tela()), 'aplicado')
    assert.equal(conferirEdicaoTela(tela(), enviado, tela()), 'intacto')
    assert.equal(conferirEdicaoTela(tela({ atualizado_em: 'v2' }), enviado, tela()), 'mudou')
    assert.equal(conferirEdicaoTela(undefined, enviado, tela()), 'mudou')
  })
})

describe('conferirStatusTela', () => {
  test('só é sucesso com o status desejado', () => {
    assert.equal(conferirStatusTela(tela({ ativo: true }), true).tipo, 'sucesso')
    assert.equal(conferirStatusTela(tela(), true).tipo, 'aviso')
    assert.equal(conferirStatusTela(undefined, false).tipo, 'aviso')
  })
})
