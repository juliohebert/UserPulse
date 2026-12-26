import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { AdminUser, NivelAcessoModulo } from '../types'
import { chaveAcessoBusca, destinoBusca, tiposBusca } from './buscaGlobal'

const user = (
  campanhas: NivelAcessoModulo,
  tours: NivelAcessoModulo,
  jornadas: NivelAcessoModulo,
  id = 'u1',
  tenant = 't1',
) =>
  ({ id, tenant: { id: tenant }, permissoes_efetivas: { CAMPANHAS: campanhas, TOURS: tours, JORNADAS: jornadas } }) as unknown as AdminUser

describe('busca global', () => {
  test('consulta só módulos com VISUALIZAR ou mais', () => {
    assert.deepEqual(tiposBusca(user('VISUALIZAR', 'NENHUM', 'GERENCIAR')), ['campanha', 'jornada'])
    assert.deepEqual(tiposBusca(user('NENHUM', 'NENHUM', 'NENHUM')), [])
    assert.deepEqual(tiposBusca(null), [])
  })

  test('chave muda com usuário, tenant, visibilidade e nível', () => {
    const base = chaveAcessoBusca(user('VISUALIZAR', 'VISUALIZAR', 'VISUALIZAR'))
    assert.equal(chaveAcessoBusca(user('VISUALIZAR', 'VISUALIZAR', 'VISUALIZAR')), base)
    for (const outro of [
      user('VISUALIZAR', 'VISUALIZAR', 'VISUALIZAR', 'u2'),
      user('VISUALIZAR', 'VISUALIZAR', 'VISUALIZAR', 'u1', 't2'),
      user('NENHUM', 'VISUALIZAR', 'VISUALIZAR'),
      user('VISUALIZAR', 'VISUALIZAR', 'GERENCIAR'),
    ]) assert.notEqual(chaveAcessoBusca(outro), base)
  })

  test('jornada abre edição só para quem gerencia; campanha e tour abrem dashboard', () => {
    const leitor = user('VISUALIZAR', 'VISUALIZAR', 'VISUALIZAR')
    assert.equal(destinoBusca(leitor, 'campanha', 'x'), '/campanhas/x/dashboard')
    assert.equal(destinoBusca(leitor, 'tour', 'x'), '/tours/x/dashboard')
    assert.equal(destinoBusca(leitor, 'jornada', 'x'), '/jornadas/x/resultados')
    assert.equal(destinoBusca(user('NENHUM', 'NENHUM', 'GERENCIAR'), 'jornada', 'x'), '/jornadas/x/editar')
  })
})
