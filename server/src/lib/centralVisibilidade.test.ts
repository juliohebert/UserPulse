import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conteudoElegivel, decidirEscrita, ehTipoVisibilidade, jornadaElegivel, validarEscritaVisibilidade } from './centralVisibilidade'

test('elegibilidade: jornada ativa global ou do próprio sistema; conteúdo publicado do sistema e tipo', () => {
  assert.equal(jornadaElegivel({ ativo: true, sistema_id: null }, 's1'), true)
  assert.equal(jornadaElegivel({ ativo: true, sistema_id: 's1' }, 's1'), true)
  assert.equal(jornadaElegivel({ ativo: true, sistema_id: 's2' }, 's1'), false)
  assert.equal(jornadaElegivel({ ativo: false, sistema_id: null }, 's1'), false)
  const c = { status: 'PUBLICADO', sistema_id: 's1', tipo: 'NOVIDADE' }
  assert.equal(conteudoElegivel(c, 's1', 'NOVIDADE'), true)
  assert.equal(conteudoElegivel(c, 's1', 'DOCUMENTACAO'), false)
  assert.equal(conteudoElegivel(c, 's2', 'NOVIDADE'), false)
  for (const status of ['RASCUNHO', 'ARQUIVADO']) assert.equal(conteudoElegivel({ ...c, status }, 's1', 'NOVIDADE'), false, status)
})

test('estado desejado: só booleano estrito; tipo conhecido', () => {
  for (const corpo of [null, [], {}, { exibir: 'false' }, { exibir: 0 }, { exibir: false, anterior: 'true' }, { exibir: true, anterior: null }]) {
    assert.ok('erro' in validarEscritaVisibilidade(corpo), JSON.stringify(corpo))
  }
  assert.deepEqual(validarEscritaVisibilidade({ exibir: false, outro: 1 }), { exibir: false })
  assert.deepEqual(validarEscritaVisibilidade({ exibir: true, anterior: false }), { exibir: true, anterior: false })
  assert.equal(ehTipoVisibilidade('JORNADA'), true)
  assert.equal(ehTipoVisibilidade('TOUR'), false)
})

test('escrita: repetir é sucesso sem gravar; `anterior` divergente é conflito', () => {
  assert.equal(decidirEscrita(false, false), 'igual')
  assert.equal(decidirEscrita(false, false, true), 'igual', 'repetição de um envio já aplicado')
  assert.equal(decidirEscrita(true, false, true), 'gravar')
  assert.equal(decidirEscrita(true, false), 'gravar', 'sem `anterior` vale o estado desejado')
  assert.equal(decidirEscrita(true, false, false), 'conflito')
})
