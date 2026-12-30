import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bloqueioContratacaoAsaas, configAsaas, tokenWebhookAsaas } from './asaasConfig'
import { buscarAssinaturaAsaas } from '../services/asaasClient'

const CHAVE_PROD = '$aact_prod_ficticia'
const sandbox = { ASAAS_API_KEY: 'chave-ficticia', ASAAS_WEBHOOK_TOKEN: 'token-sandbox' }
const producao = {
  ...sandbox, ASAAS_ENV: 'production',
  ASAAS_PRODUCTION_API_KEY: CHAVE_PROD, ASAAS_PRODUCTION_WEBHOOK_TOKEN: 'token-producao',
}

test('a chamada usa a URL e a chave do ambiente, mesmo com as duas configuradas', async t => {
  const original = { ...process.env }
  t.after(() => { process.env = original })
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))

  for (const [env, url, chave] of [
    [{ ...producao, ASAAS_ENV: 'sandbox' }, 'https://api-sandbox.asaas.com/v3/subscriptions/sub_1', 'chave-ficticia'],
    [producao, 'https://api.asaas.com/v3/subscriptions/sub_1', CHAVE_PROD],
  ] as const) {
    Object.assign(process.env, env)
    await buscarAssinaturaAsaas('sub_1')
    const [destino, init] = fetchMock.mock.calls.at(-1)!.arguments as unknown as [string, RequestInit]
    assert.equal(destino, url)
    assert.equal((init.headers as Record<string, string>).access_token, chave)
  }
})

test('produção não herda credenciais do sandbox', () => {
  const env = { ...sandbox, ASAAS_ENV: 'production' }
  assert.throws(() => configAsaas(env), /ASAAS_PRODUCTION_API_KEY não configurada/)
  assert.equal(tokenWebhookAsaas(env), null)
})

test('chave do outro ambiente é recusada sem expor o valor', () => {
  for (const env of [{ ...sandbox, ASAAS_API_KEY: CHAVE_PROD }, { ...producao, ASAAS_PRODUCTION_API_KEY: 'chave-ficticia' }]) {
    assert.throws(() => configAsaas(env), (err: Error) =>
      /não é uma chave do ambiente/.test(err.message) && !err.message.includes('ficticia'))
  }
})

test('token copiado do sandbox e ambiente desconhecido recusam o webhook', () => {
  assert.equal(tokenWebhookAsaas({ ...producao, ASAAS_PRODUCTION_WEBHOOK_TOKEN: 'token-sandbox' }), null)
  assert.equal(tokenWebhookAsaas({ ...sandbox, ASAAS_ENV: 'prod' }), null)
  assert.throws(() => configAsaas({ ...sandbox, ASAAS_ENV: 'prod' }), /inválido/)
})

test('produção só contrata com "true" ou para o tenant piloto, sempre com credenciais válidas', () => {
  assert.equal(bloqueioContratacaoAsaas('t1', sandbox), null)
  for (const valor of [undefined, '', 'false', '1', 'TRUE']) {
    assert.ok(bloqueioContratacaoAsaas('t1', { ...producao, ASAAS_PRODUCTION_CONTRATACAO_LIBERADA: valor }))
  }
  const liberada = { ...producao, ASAAS_PRODUCTION_CONTRATACAO_LIBERADA: 'true' }
  assert.equal(bloqueioContratacaoAsaas('t1', liberada), null)

  const piloto = { ...producao, ASAAS_PRODUCTION_TENANT_PILOTO: 't1' }
  assert.equal(bloqueioContratacaoAsaas('t1', piloto), null)
  assert.ok(bloqueioContratacaoAsaas('t2', piloto))

  for (const invalida of [{ ASAAS_PRODUCTION_API_KEY: '' }, { ASAAS_PRODUCTION_WEBHOOK_TOKEN: 'token-sandbox' }]) {
    assert.ok(bloqueioContratacaoAsaas('t1', { ...liberada, ...piloto, ...invalida }))
  }
})
