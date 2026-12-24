import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { validarConfigProviderOidcLocal, type ConfigProviderOidcLocal } from './mcpOidcProviderLocal'

const priv: any = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' })
priv.kid = 'k1'
const base = (): ConfigProviderOidcLocal => ({
  issuer: 'http://127.0.0.1:4010/oidc', recurso: 'http://127.0.0.1:4010/mcp',
  cliente: { clientId: 'cli-teste', redirectUri: 'http://127.0.0.1:4010/cb' },
  jwks: { keys: [priv] }, cookieKeys: [randomBytes(32).toString('hex')], adapter: (() => ({})) as any,
})
const com = (f: (c: any) => void) => { const c: any = base(); f(c); return c as ConfigProviderOidcLocal }

describe('validarConfigProviderOidcLocal (fail-closed, sem carregar o provider)', () => {
  test('config válida passa', () => assert.doesNotThrow(() => validarConfigProviderOidcLocal(base())))
  const ruins: Array<[string, ConfigProviderOidcLocal]> = [
    ['issuer https/não loopback', com((c) => { c.issuer = 'https://app.example.com/oidc' })],
    ['issuer com barra final', com((c) => { c.issuer = 'http://127.0.0.1:4010/oidc/' })],
    ['redirect de outra origem', com((c) => { c.cliente.redirectUri = 'http://127.0.0.1:4011/cb' })],
    ['redirect com query', com((c) => { c.cliente.redirectUri = 'http://127.0.0.1:4010/cb?x=1' })],
    ['recurso diferente de <origem>/mcp', com((c) => { c.recurso = 'http://127.0.0.1:4010/outro' })],
    ['cookieKeys curtas', com((c) => { c.cookieKeys = ['curta'] })],
    ['jwks sem chave privada', com((c) => { c.jwks = { keys: [{ kty: 'RSA', kid: 'k', n: 'x', e: 'AQAB' }] } })],
    ['adapter ausente', com((c) => { c.adapter = undefined })],
    ['client_id inválido', com((c) => { c.cliente.clientId = 'a b' })],
  ]
  for (const [nome, cfg] of ruins) test(`recusa: ${nome}`, () => assert.throws(() => validarConfigProviderOidcLocal(cfg)))
})

test('P07c não é montado em index.ts nem importado fora de rotas/serviços próprios', () => {
  const src = readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8')
  assert.ok(!/mcpOidc/i.test(src))
})
