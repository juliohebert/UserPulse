import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { AdminUser } from '../types'
import { criarMemoriaListas, escopoListas, LIMITE_ESTADOS, memoriaListas } from './memoriaListas'

const user = (dados: { tenant?: string; campanhas?: string; jornadas?: string; role?: string; situacao?: string } = {}) =>
  ({
    id: 'u1',
    role: dados.role ?? 'ADMIN',
    tenant: { id: dados.tenant ?? 't1', situacao_comercial: dados.situacao ?? 'licenca_ativa' },
    permissoes_efetivas: { CAMPANHAS: dados.campanhas ?? 'GERENCIAR', JORNADAS: dados.jornadas ?? 'GERENCIAR' },
  }) as unknown as AdminUser

const escopo = escopoListas(user(), 'CAMPANHAS')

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
    assert.notEqual(escopoListas(user({ tenant: 't2' }), 'CAMPANHAS'), escopo)
    assert.notEqual(escopoListas(user({ role: 'VIEWER' }), 'CAMPANHAS'), escopo)
    assert.notEqual(escopoListas(user({ campanhas: 'VISUALIZAR' }), 'CAMPANHAS'), escopo)
    assert.equal(escopoListas(user({ campanhas: 'NENHUM' }), 'CAMPANHAS'), null)
    assert.equal(escopoListas(user({ situacao: 'trial_vencido' }), 'CAMPANHAS'), null)
    assert.equal(escopoListas(user({ situacao: 'trial_vencido' }), 'JORNADAS'), null)
    assert.equal(escopoListas(null, 'CAMPANHAS'), null)

    const m = nova()
    m.salvar(escopo, 'lista', { busca: 'x' })
    m.definirEscopo(null)
    m.salvar(escopo, 'lista', { busca: 'y' })
    m.definirEscopo(escopo)
    assert.equal(m.restaurar('lista'), undefined)

    // Efeito atrasado da conta anterior não grava na nova.
    m.definirEscopo(escopoListas(user({ tenant: 't2' }), 'CAMPANHAS'))
    m.salvar(escopo, 'lista', { busca: 'z' })
    assert.equal(m.restaurar('lista'), undefined)
  })

  test('cada módulo segue o próprio nível de permissão', () => {
    const soJornadas = user({ campanhas: 'NENHUM' })
    assert.equal(escopoListas(soJornadas, 'CAMPANHAS'), null)
    assert.notEqual(escopoListas(soJornadas, 'JORNADAS'), null)
    assert.equal(escopoListas(user({ jornadas: 'NENHUM' }), 'JORNADAS'), null)
    assert.equal(escopoListas(user({ jornadas: 'VISUALIZAR' }), 'CAMPANHAS'), escopo)
    assert.notEqual(escopoListas(user({ jornadas: 'VISUALIZAR' }), 'JORNADAS'), escopoListas(user(), 'JORNADAS'))
  })

  test('TOURS tem escopo e memória próprios', () => {
    const comTours = (nivel: string, tenant = 't1') => {
      const u = user({ tenant })
      return { ...u, permissoes_efetivas: { ...u.permissoes_efetivas, TOURS: nivel } } as AdminUser
    }
    const doUsuario = escopoListas(comTours('GERENCIAR'), 'TOURS')
    assert.equal(escopoListas(comTours('NENHUM'), 'TOURS'), null)
    assert.notEqual(escopoListas(comTours('VISUALIZAR'), 'TOURS'), doUsuario)
    assert.notEqual(escopoListas(comTours('GERENCIAR', 't2'), 'TOURS'), doUsuario)

    const { TOURS, JORNADAS } = memoriaListas
    TOURS.definirEscopo(doUsuario)
    TOURS.salvar(doUsuario, 'lista', { page: 2 })
    assert.equal(JORNADAS.restaurar('lista'), undefined)
    TOURS.definirEscopo(escopoListas(comTours('GERENCIAR', 't2'), 'TOURS'))
    assert.equal(TOURS.restaurar('lista'), undefined)
    TOURS.definirEscopo(null)
  })

  test('limite e descarte de um módulo não afetam o outro', () => {
    const { CAMPANHAS, JORNADAS } = memoriaListas
    const doUsuario = escopoListas(user(), 'JORNADAS')
    CAMPANHAS.definirEscopo(escopo)
    JORNADAS.definirEscopo(doUsuario)
    CAMPANHAS.salvar(escopo, 'lista', { page: 2 })
    for (let i = 0; i <= LIMITE_ESTADOS; i++) JORNADAS.salvar(doUsuario, `e${i}`, { page: i })
    assert.deepEqual(CAMPANHAS.restaurar('lista'), { page: 2 })
    assert.equal(JORNADAS.restaurar('e0'), undefined)
    assert.equal(JORNADAS.restaurar('lista'), undefined)

    JORNADAS.definirEscopo(null)
    assert.deepEqual(CAMPANHAS.restaurar('lista'), { page: 2 })
    CAMPANHAS.definirEscopo(null)
  })
})
