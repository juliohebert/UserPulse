import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destinoRetornoMcp } from './mcp'

const busca = (valor: string) => `?retorno=${encodeURIComponent(valor)}`

test('retorno pós-login aceita só o caminho interno exato da interação', () => {
  assert.equal(destinoRetornoMcp(busca('/interaction/Ab_9-x')), '/interaction/Ab_9-x')
  for (const valor of [
    '', '/', '/campanhas', '//evil.example.com/interaction/a', 'https://evil.example.com/interaction/a', '/\\evil.example.com',
    '/interaction/', '/interaction/a/confirm', '/interaction/a?x=1', '/interaction/a#x', '/interaction/../api', '/interaction/%2e%2e',
    encodeURIComponent('/interaction/a'), '/interaction/<script>', `/interaction/${'a'.repeat(65)}`, '/interaction/a\n',
  ]) assert.equal(destinoRetornoMcp(busca(valor)), null, JSON.stringify(valor))
  assert.equal(destinoRetornoMcp(''), null)
  assert.equal(destinoRetornoMcp(`${busca('/interaction/a')}&retorno=/interaction/b`), null)
})
