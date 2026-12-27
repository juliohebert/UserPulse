import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { lerTokenEdicao, proximoCarimbo, tokenDivergente } from './edicaoConcorrente'

const ISO = '2026-12-27T10:00:00.123Z'

describe('lerTokenEdicao', () => {
  test('omitido é cliente legado', () => {
    assert.deepEqual(lerTokenEdicao(undefined), { invalido: false, token: null })
  })
  test('aceita a forma ISO UTC canônica', () => {
    const r = lerTokenEdicao(ISO)
    assert.equal(r.invalido, false)
    assert.equal(r.token!.toISOString(), ISO)
  })
  test('recusa null, tipos, formatos não canônicos e datas impossíveis', () => {
    for (const v of [null, 0, Date.now(), {}, [ISO], '', 'ontem', '2026-12-27', '2026-12-27T10:00:00Z', '2026-12-27T07:00:00.123-03:00', '2026-02-30T10:00:00.000Z', ` ${ISO}`]) {
      assert.deepEqual(lerTokenEdicao(v), { invalido: true, token: null }, JSON.stringify(v))
    }
  })
})

describe('tokenDivergente', () => {
  test('sem token não diverge; com token compara o instante', () => {
    assert.equal(tokenDivergente(null, new Date(ISO)), false)
    assert.equal(tokenDivergente(new Date(ISO), new Date(ISO)), false)
    assert.equal(tokenDivergente(new Date(ISO), new Date('2026-12-27T10:00:00.124Z')), true)
  })
})

describe('proximoCarimbo', () => {
  const anterior = new Date(ISO)
  test('usa o relógio quando ele já avançou', () => {
    assert.equal(proximoCarimbo(anterior, anterior.getTime() + 5000).getTime(), anterior.getTime() + 5000)
  })
  test('no mesmo milissegundo ou com relógio atrasado ainda cresce', () => {
    for (const agora of [anterior.getTime(), anterior.getTime() - 60_000]) {
      assert.equal(proximoCarimbo(anterior, agora).getTime(), anterior.getTime() + 1)
    }
  })
})
