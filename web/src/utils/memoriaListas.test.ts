import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { AdminUser } from '../types'
import { criarMemoriaListas, escopoListas, LIMITE_ESTADOS } from './memoriaListas'

const user = (dados: { tenant?: string; campanhas?: string; role?: string; situacao?: string } = {}) =>
  ({
    id: 'u1',
    role: dados.role ?? 'ADMIN',
    tenant: { id: dados.tenant ?? 't1', situacao_comercial: dados.situacao ?? 'licenca_ativa' },
    permissoes_efetivas: { CAMPANHAS: dados.campanhas ?? 'GERENCIAR' },
  }) as unknown as AdminUser

const escopo = escopoListas(user())

const nova = () => {
  const memoria = criarMemoriaListas()
  memoria.definirEscopo(escopo)
  return memoria
}

describe('memória das listagens', () => {
  test('voltar no histórico e retorno do fluxo restauram; entrada nova abre o padrão', () => {
    const m = nova()
    m.salvar(escopo, 'lista', { page: 2 })
    assert.deepEqual(m.restaurar('lista'), { page: 2 })
    assert.deepEqual(m.restaurar('retorno', 'lista'), { page: 2 })
    assert.equal(m.restaurar('menu'), undefined)

    m.salvar(escopo, 'retorno', { page: 3 })
    assert.deepEqual(m.restaurar('retorno', 'lista'), { page: 3 })
  })

  test('guarda só as entradas salvas mais recentemente, até o limite', () => {
    const m = nova()
    for (let i = 0; i < LIMITE_ESTADOS; i++) m.salvar(escopo, `e${i}`, { page: i })
    m.salvar(escopo, 'e0', { page: 0 })
    m.salvar(escopo, 'extra', { page: 1 })
    assert.deepEqual(m.restaurar('e0'), { page: 0 })
    assert.equal(m.restaurar('e1'), undefined)
    assert.equal(m.restaurar('novo', 'e1'), undefined)
    assert.deepEqual(m.restaurar('e2'), { page: 2 })
  })

  test('escopo muda com tenant, papel, permissão ou bloqueio e nada antigo ressuscita', () => {
    assert.notEqual(escopoListas(user({ tenant: 't2' })), escopo)
    assert.notEqual(escopoListas(user({ role: 'VIEWER' })), escopo)
    assert.notEqual(escopoListas(user({ campanhas: 'VISUALIZAR' })), escopo)
    assert.equal(escopoListas(user({ campanhas: 'NENHUM' })), null)
    assert.equal(escopoListas(user({ situacao: 'trial_vencido' })), null)
    assert.equal(escopoListas(null), null)

    const m = nova()
    m.salvar(escopo, 'lista', { busca: 'x' })
    m.definirEscopo(null)
    m.salvar(escopo, 'lista', { busca: 'y' })
    m.definirEscopo(escopo)
    assert.equal(m.restaurar('lista'), undefined)

    // Efeito atrasado da conta anterior não grava na nova.
    m.definirEscopo(escopoListas(user({ tenant: 't2' })))
    m.salvar(escopo, 'lista', { busca: 'z' })
    assert.equal(m.restaurar('lista'), undefined)
  })
})
