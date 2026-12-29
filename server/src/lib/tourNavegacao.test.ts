import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  declaraTransicao, edicaoDeclaraNavegacao, erroContinuidadeNavegacao, erroSequenciaNavegacao, introduzNavegacao, lerNavegacao, navegacaoHabilitada, passosExecutaveis, rotaSegura,
  tourEntregavel, VOCABULARIO_ROTA, widgetCompativel,
} from './tourNavegacao'

const nav = (rota: string | null = '/app/agenda') => ({ seletor: '', navegacao: { v: 1, rota } })
const alvo = { seletor: 'btn', navegacao: null }

describe('rota de navegação (MOTOR-01D2)', () => {
  test('aceita só caminho ou hash estático do vocabulário fechado', () => {
    for (const rota of ['/', '/app/agenda', '/app#/agenda', '/#/agenda', '/pedidos']) assert.equal(rotaSegura(rota), true, rota)
  })

  test('recusa URL, origem, query, ID, barra final, nome próprio e hash com identificador', () => {
    for (const rota of [
      'https://host/app', '//host', 'app/agenda', '/app/agenda/', '/app/agenda?x=1', '/app#/agenda?id=1', '/pacientes/123',
      '/pacientes/maria', '/app#/pacientes/9f1c', '/app#secao', '/a#/b#/c', '/app/agenda%20x', `/${'agenda/'.repeat(40)}agenda`,
    ]) assert.equal(rotaSegura(rota), false, rota)
  })

  test('contrato estrito: versão desconhecida e chave extra são inválidas', () => {
    assert.equal(lerNavegacao(undefined), null)
    assert.equal(lerNavegacao(null), null)
    assert.deepEqual(lerNavegacao({ v: 1, rota: null }), { v: 1, rota: null })
    for (const invalido of [{ v: 2, rota: '/app' }, { v: 1 }, { v: 1, rota: '/app', url: 'x' }, { v: 1, rota: '/x/1' }, 'x', []]) {
      assert.equal(lerNavegacao(invalido), undefined, JSON.stringify(invalido))
    }
  })

  test('navegação nunca é a última nem antecede outra', () => {
    assert.equal(erroSequenciaNavegacao([alvo, nav(), alvo]), null)
    assert.equal(erroSequenciaNavegacao([alvo, nav()]), 1)
    assert.equal(erroSequenciaNavegacao([nav(), nav(), alvo]), 0)
    assert.equal(passosExecutaveis([nav(), alvo]), true)
    assert.equal(passosExecutaveis([alvo, nav()]), false)
    assert.equal(passosExecutaveis([{ seletor: ' ' }]), false)
    assert.equal(passosExecutaveis([]), false)
  })

  test('widget sem nav1 não recebe tour com navegação; tour comum não muda', () => {
    assert.equal(tourEntregavel([alvo], undefined), true)
    assert.equal(tourEntregavel([alvo, nav(), alvo], undefined), false)
    assert.equal(tourEntregavel([alvo, nav(), alvo], ['nav1']), false)
    assert.equal(tourEntregavel([alvo, nav(), alvo], 'nav1'), true)
    assert.equal(tourEntregavel([{ seletor: 'a', navegacao: { v: 2 } }, alvo], 'nav1'), false)
  })

  test('rota não verificável não é executável; a prévia ainda recebe o rascunho', () => {
    const manual = [alvo, nav(null), alvo]
    assert.equal(passosExecutaveis(manual), false)
    assert.equal(tourEntregavel(manual, 'nav1'), false)
    assert.equal(widgetCompativel(manual, 'nav1'), true)
    assert.equal(widgetCompativel(manual, undefined), false)
    assert.equal(tourEntregavel([alvo, nav()], 'nav1'), false, 'sequência inválida não é entregue')
  })

  test('MOTOR-01D3: v2 é estrita; só duas v2 podem ser consecutivas; exige nav=2', () => {
    const v2 = (origem: string | null, rota: string | null) => ({ seletor: '', navegacao: { v: 2, origem, rota } })
    const ida = v2('/app/home', '/app/dashboard')
    const volta = v2('/app/dashboard', '/app/home')
    assert.deepEqual(lerNavegacao(ida.navegacao), ida.navegacao)
    for (const invalido of [
      { v: 2, rota: '/app' }, { v: 2, origem: '/app', rota: '/app' }, { v: 2, origem: '/pacientes/1', rota: '/app' },
      { v: 2, origem: '/app', rota: '/home', x: 1 }, { v: 3, origem: '/app', rota: '/home' },
    ]) assert.equal(lerNavegacao(invalido), undefined, JSON.stringify(invalido))

    assert.equal(erroSequenciaNavegacao([ida, volta, alvo]), null)
    assert.equal(erroSequenciaNavegacao([ida, nav(), alvo]), 0)
    assert.equal(erroSequenciaNavegacao([nav(), volta, alvo]), 0)
    assert.equal(erroSequenciaNavegacao([alvo, ida, volta]), 2, 'nunca termina em navegação')
    assert.equal(passosExecutaveis([v2(null, '/app/dashboard'), volta, alvo]), false)

    const quebrada = [ida, v2('/app/agenda', '/app/home'), alvo]
    assert.equal(erroContinuidadeNavegacao(quebrada), 1)
    assert.equal(passosExecutaveis(quebrada), false)
    assert.equal(erroContinuidadeNavegacao([ida, volta, alvo]), null)
    assert.equal(declaraTransicao([ida, alvo], undefined), false)
    assert.equal(declaraTransicao([ida, alvo], '2'), true)
    assert.equal(declaraTransicao([nav(), alvo], undefined), true)

    const passos = [ida, volta, alvo]
    assert.equal(tourEntregavel(passos, 'nav1'), false, 'widget sem nav=2 não recebe nada do tour')
    assert.equal(widgetCompativel(passos, 'nav1'), false)
    assert.equal(tourEntregavel(passos, 'nav1', '2'), true)
    assert.equal(tourEntregavel(passos, undefined, '2'), false)
    assert.equal(tourEntregavel([nav(), alvo], 'nav1'), true, 'v1 não passa a exigir nav=2')

    assert.equal(edicaoDeclaraNavegacao(passos, 'nav1', undefined, passos), false)
    assert.equal(edicaoDeclaraNavegacao(passos, 'nav1', '2', passos), true)
    assert.equal(introduzNavegacao([ida, alvo], [nav('/app/dashboard'), alvo]), true, 'converter para v2 é novidade')
  })

  test('gate desligado por padrão; só "true" liga', () => {
    assert.equal(navegacaoHabilitada({}), false)
    assert.equal(navegacaoHabilitada({ TOUR_NAVEGACAO_ENABLED: '1' }), false)
    assert.equal(navegacaoHabilitada({ TOUR_NAVEGACAO_ENABLED: 'true' }), true)
  })

  test('manter, reordenar ou remover navegação não é introduzir; acrescentar, duplicar ou trocar rota é', () => {
    const salvos = [alvo, nav(), alvo, nav('/app'), alvo]
    assert.equal(introduzNavegacao(salvos, salvos), false)
    assert.equal(introduzNavegacao([nav('/app'), alvo, nav(), alvo], salvos), false)
    assert.equal(introduzNavegacao([alvo], salvos), false)
    assert.equal(introduzNavegacao([nav(), alvo, nav(), alvo], salvos), true)
    assert.equal(introduzNavegacao([nav('/pedidos'), alvo], salvos), true)
    assert.equal(introduzNavegacao([nav(), alvo], [alvo]), true)
  })

  test('vocabulário do servidor é o mesmo do gravador', () => {
    const widget = fs.readFileSync(path.join(__dirname, '../../../web/public/widget.js'), 'utf8')
    const inicio = widget.indexOf("('abrir acao acoes")
    const trecho = widget.slice(inicio, widget.indexOf(".split(' ')", inicio))
    const doWidget = [...trecho.matchAll(/'([^']*)'/g)].map(m => m[1]).join('').split(' ').filter(Boolean)
    assert.deepEqual([...VOCABULARIO_ROTA].filter(Boolean).sort(), [...new Set(doWidget)].sort())
  })
})
