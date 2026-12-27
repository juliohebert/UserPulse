import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { criarGuardaAlvo } from './guardaAlvo'

describe('criarGuardaAlvo', () => {
  it('troca de alvo cancela e invalida a leitura anterior', () => {
    const guarda = criarGuardaAlvo()
    const antiga = guarda.abrir('t1:admin')
    const nova = guarda.abrir('t1:viewer')
    antiga.pronta()

    assert.equal(antiga.signal.aborted, true)
    assert.equal(antiga.vigente(), false)
    assert.equal(nova.vigente(), true)
    assert.equal(guarda.iniciarEnvio('t1:viewer'), null)
  })

  it('só envia o alvo corrente já carregado, uma vez por vez', () => {
    const guarda = criarGuardaAlvo()
    guarda.abrir('t1:admin').pronta()

    assert.equal(guarda.iniciarEnvio('t2:admin'), null)
    const envio = guarda.iniciarEnvio('t1:admin')
    assert.notEqual(envio, null)
    assert.equal(guarda.iniciarEnvio('t1:admin'), null)
    envio?.concluir()
    assert.equal(guarda.enviando(), false)
  })

  it('fechar (ou unmount) torna a conclusão do envio obsoleta', () => {
    const guarda = criarGuardaAlvo()
    const leitura = guarda.abrir('t1:admin')
    leitura.pronta()
    const envio = guarda.iniciarEnvio('t1:admin')
    guarda.fechar()

    assert.equal(leitura.signal.aborted, true)
    assert.equal(envio?.vigente(), false)
  })
})
