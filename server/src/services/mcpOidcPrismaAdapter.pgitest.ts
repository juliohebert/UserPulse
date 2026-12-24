import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

// MCP-P07b — adapter Prisma do oidc-provider contra PostgreSQL real (2 instâncias Prisma = 2 "réplicas"). NÃO entra no `npm test`.
// ATENÇÃO: este teste apaga TODA a tabela mcp_oidc_artefatos (before/after/limpar). Exige um banco local EXCLUSIVO,
// descartável, já migrado, com nome exato `mcp_p07b_descartavel` (nenhum outro é aceito):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/mcp_p07b_descartavel npx tsx --test src/services/mcpOidcPrismaAdapter.pgitest.ts
// Chaves e dados 100% sintéticos; nada é montado nem exposto.

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/mcp_p07b_descartavel') throw new Error('REF009_PG_URL precisa apontar para o banco local exclusivo "mcp_p07b_descartavel".')
  process.env.DATABASE_URL = url
}

describe('MCP-P07b: artefatos do oidc-provider persistidos (cifrados) em PostgreSQL', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let pA: any
  let pB: any
  let A: any // armazenamento "réplica" A
  let B: any // armazenamento "réplica" B (mesma chave mestra injetada)
  let criarAdapter: any
  let ArmazenamentoOidc: any
  const chave = randomBytes(32)
  const DIA = 86_400

  const limpar = () => pA.$executeRaw`DELETE FROM "mcp_oidc_artefatos"`
  const tudoEmTexto = async () => {
    const rows: any[] = await pA.$queryRaw`SELECT * FROM "mcp_oidc_artefatos"`
    return rows.map((r) => JSON.stringify({ ...r, payload_cifrado: undefined }) + Buffer.from(r.payload_cifrado).toString('latin1') + Buffer.from(r.payload_cifrado).toString('hex')).join('\n')
  }
  const vencer = (model: string) => pA.$executeRaw`UPDATE "mcp_oidc_artefatos" SET "expira_em" = timezone('UTC', now()) - interval '1 minute', "criado_em" = timezone('UTC', now()) - interval '2 minutes' WHERE "model_nome" = ${model}`

  before(async () => {
    const { PrismaClient } = await import('@prisma/client')
    ;({ ArmazenamentoOidc, criarAdapterOidcPrisma: criarAdapter } = await import('./mcpOidcPrismaAdapter'))
    pA = new PrismaClient({ datasources: { db: { url } } })
    pB = new PrismaClient({ datasources: { db: { url } } })
    A = new ArmazenamentoOidc(pA, chave)
    B = new ArmazenamentoOidc(pB, chave)
    await limpar()
  })
  after(async () => {
    try { if (pA) await limpar() } finally { await pA?.$disconnect(); await pB?.$disconnect() } // se o before falhou, pA pode não existir
  })

  test('chave mestra: sem fallback, exatamente 32 bytes', () => {
    for (const k of [undefined, null, 'x'.repeat(32), Buffer.alloc(31), Buffer.alloc(33)]) assert.throws(() => new ArmazenamentoOidc(pA, k), /32 bytes/)
  })

  test('ida e volta entre réplicas; nada em claro (ids, grant, uid, payload) em nenhuma coluna', async () => {
    const payload = { jti: 'p07b-tok-plain', grantId: 'p07b-grant-plain', accountId: 'p07b-adm-secreto', kind: 'AccessToken', segredo: 'p07b-SEGREDO-PAYLOAD' }
    await A.upsert('AccessToken', 'p07b-tok-plain', payload, 300)
    await A.upsert('Session', 'p07b-sess-plain', { uid: 'p07b-uid-plain', accountId: 'p07b-adm-secreto' }, 300)
    assert.deepEqual(await B.find('AccessToken', 'p07b-tok-plain'), payload)
    assert.equal((await B.findByUid('Session', 'p07b-uid-plain')).accountId, 'p07b-adm-secreto')
    assert.equal(await B.findByUid('AccessToken', 'p07b-uid-plain'), undefined, 'uid só vale no modelo Session')
    const texto = await tudoEmTexto()
    for (const claro of ['p07b-tok-plain', 'p07b-grant-plain', 'p07b-adm-secreto', 'p07b-SEGREDO-PAYLOAD', 'p07b-uid-plain', 'p07b-sess-plain']) {
      assert.ok(!texto.includes(claro), `"${claro}" não pode aparecer em claro`)
    }
    const idx: any[] = await pA.$queryRaw`SELECT indexname FROM pg_indexes WHERE tablename = 'mcp_oidc_artefatos'`
    const nomes = idx.map((i) => i.indexname)
    for (const n of ['mcp_oidc_artefatos_pkey', 'mcp_oidc_artefatos_model_nome_uid_hash_key', 'mcp_oidc_artefatos_model_nome_user_code_hash_key', 'mcp_oidc_artefatos_grant_hash_idx', 'mcp_oidc_artefatos_expira_em_idx']) assert.ok(nomes.includes(n), n)
  })

  test('consume: 10 tentativas entre 2 réplicas → 1 vencedor; consumed preservado na leitura; upsert não reativa', async () => {
    await A.upsert('AuthorizationCode', 'p07b-code-1', { grantId: 'p07b-g-c', accountId: 'x' }, 300)
    const rs = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => (i % 2 ? A : B).consume('AuthorizationCode', 'p07b-code-1')))
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1)
    const lido = await B.find('AuthorizationCode', 'p07b-code-1')
    assert.equal(typeof lido.consumed, 'number'); assert.ok(lido.consumed > 1_700_000_000)
    await assert.rejects(A.consume('AuthorizationCode', 'p07b-code-1'), /consumido/)
    await assert.rejects(A.upsert('AuthorizationCode', 'p07b-code-1', { grantId: 'p07b-g-c', accountId: 'outro' }, 300), /reativação negada/)
    const depois = await A.find('AuthorizationCode', 'p07b-code-1')
    assert.equal(depois.accountId, 'x'); assert.ok(depois.consumed)
    await assert.rejects(A.consume('AuthorizationCode', 'p07b-inexistente'), /inexistente/)
  })

  test('TTL obrigatório e fail-closed; expirado some, não consome e é limpo de forma limitada sem tocar nos ativos', async () => {
    for (const ttl of [undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, '300', 400 * DIA + 1]) {
      await assert.rejects(A.upsert('AccessToken', 'p07b-ttl', { grantId: 'g' }, ttl), /TTL/)
    }
    await assert.rejects(A.upsert('RefreshToken', 'p07b-rt', { grantId: 'g' }, 300), /não persistido/)
    assert.equal(await A.find('RefreshToken', 'p07b-rt'), undefined)
    await limpar()
    for (const i of [1, 2, 3]) await A.upsert('Interaction', `p07b-int-${i}`, { uid: `u${i}` }, 300)
    await A.upsert('Grant', 'p07b-grant-ativo', { accountId: 'x' }, 300)
    await vencer('Interaction')
    assert.equal(await B.find('Interaction', 'p07b-int-1'), undefined, 'expirado = não encontrado')
    await assert.rejects(B.consume('Interaction', 'p07b-int-1'), /expirado|inexistente/)
    assert.equal(await B.limparExpirados(2), 2)
    assert.equal(await A.limparExpirados(), 1)
    assert.equal(await A.limparExpirados(), 0)
    assert.ok(await A.find('Grant', 'p07b-grant-ativo'), 'ativo intacto')
    for (const l of [0, 1.5, 1001, Number.NaN]) await assert.rejects(A.limparExpirados(l), /limite/)
  })

  test('limpeza vs renovação concorrente: linha travada por renovação é pulada (SKIP LOCKED) e continua ativa após o commit', async () => {
    await limpar()
    await A.upsert('Session', 'p07b-ren', { uid: 'p07b-ren-uid' }, 300)
    await vencer('Session') // expirada o suficiente para ser candidata
    let travou!: () => void; let liberar!: () => void
    const noLock = new Promise<void>((r) => { travou = r })
    const soltar = new Promise<void>((r) => { liberar = r })
    const renovacao = pB.$transaction(async (tx: any) => {
      await tx.$executeRaw`UPDATE "mcp_oidc_artefatos" SET "expira_em" = timezone('UTC', now()) + interval '5 minutes' WHERE "model_nome" = 'Session'`
      travou() // a linha está travada por esta transação (renovação ainda não commitada)
      await soltar
    }, { timeout: 30_000 })
    await noLock
    assert.equal(await A.limparExpirados(), 0, 'candidata travada pela renovação não é apagada nem bloqueia a limpeza')
    liberar(); await renovacao
    assert.ok(await B.find('Session', 'p07b-ren'), 'renovada e ativa após o commit')
    assert.equal(await A.limparExpirados(), 0, 'DELETE reafirma expira_em <= agora: ativa nunca é apagada')
  })

  test('integridade: cifrado adulterado ou movido para outra linha falha (AAD), sem vazar conteúdo', async () => {
    await limpar()
    await A.upsert('Grant', 'p07b-i-1', { accountId: 'a1' }, 300)
    await A.upsert('Grant', 'p07b-i-2', { accountId: 'a2' }, 300)
    const rows: any[] = await pA.$queryRaw`SELECT "id_hash", "payload_cifrado" FROM "mcp_oidc_artefatos" ORDER BY "id_hash"`
    const [r1, r2] = rows
    const adulterado = Buffer.from(r1.payload_cifrado); adulterado[adulterado.length - 1] ^= 1
    await pA.$executeRaw`UPDATE "mcp_oidc_artefatos" SET "payload_cifrado" = ${adulterado}::bytea WHERE "id_hash" = ${r1.id_hash}`
    await pA.$executeRaw`UPDATE "mcp_oidc_artefatos" SET "payload_cifrado" = ${Buffer.from(r1.payload_cifrado)}::bytea WHERE "id_hash" = ${r2.id_hash}` // cifrado da linha 1 na linha 2
    for (const id of ['p07b-i-1', 'p07b-i-2']) {
      await assert.rejects(B.find('Grant', id), (e: Error) => /integridade/.test(e.message) && !/a1|a2/.test(e.message))
    }
    const outraChave = new ArmazenamentoOidc(pB, randomBytes(32))
    await A.upsert('Grant', 'p07b-i-3', { accountId: 'a3' }, 300)
    assert.equal(await outraChave.find('Grant', 'p07b-i-3'), undefined, 'outra chave mestra: lookup HMAC diferente, nada é encontrado nem decifrado')
  })

  test('revokeByGrantId remove só AuthorizationCode/AccessToken do grant; outros grants, Grant, Session e modelos ficam; idempotente', async () => {
    await limpar()
    await A.upsert('AccessToken', 'p07b-a1', { grantId: 'p07b-G1' }, 300)
    await A.upsert('AuthorizationCode', 'p07b-c1', { grantId: 'p07b-G1' }, 300)
    await A.upsert('AccessToken', 'p07b-a2', { grantId: 'p07b-G2' }, 300)
    await A.upsert('Grant', 'p07b-G1', { accountId: 'x' }, 300)
    await A.upsert('Session', 'p07b-s1', { uid: 'p07b-su1', grantId: 'p07b-G1' }, 300)
    await B.revokeByGrantId('p07b-G1')
    await B.revokeByGrantId('p07b-G1')
    assert.equal(await A.find('AccessToken', 'p07b-a1'), undefined)
    assert.equal(await A.find('AuthorizationCode', 'p07b-c1'), undefined)
    assert.ok(await A.find('AccessToken', 'p07b-a2'), 'outro grant intacto')
    assert.ok(await A.find('Grant', 'p07b-G1'), 'Grant é destruído pela lib via destroy, não por revokeByGrantId')
    assert.ok(await A.find('Session', 'p07b-s1'))
  })

  test('isolamento de modelos e destroy; uid reindexado no upsert', async () => {
    await limpar()
    await A.upsert('AccessToken', 'p07b-mesmo', { v: 'token' }, 300)
    await A.upsert('Interaction', 'p07b-mesmo', { v: 'interacao' }, 300)
    assert.equal((await B.find('AccessToken', 'p07b-mesmo')).v, 'token')
    assert.equal((await B.find('Interaction', 'p07b-mesmo')).v, 'interacao')
    await B.destroy('AccessToken', 'p07b-mesmo'); await B.destroy('AccessToken', 'p07b-mesmo')
    assert.equal(await A.find('AccessToken', 'p07b-mesmo'), undefined)
    assert.ok(await A.find('Interaction', 'p07b-mesmo'))
    await A.upsert('Session', 'p07b-sx', { uid: 'p07b-uid-a' }, 300)
    await A.upsert('Session', 'p07b-sx', { uid: 'p07b-uid-b' }, 300)
    assert.equal(await B.findByUid('Session', 'p07b-uid-a'), undefined)
    assert.ok(await B.findByUid('Session', 'p07b-uid-b'))
    assert.equal(await B.findByUserCode('Session', 'nenhum'), undefined)
  })

  test('falha fechada: erro de banco propaga (não vira "não encontrado" nem consumo)', async () => {
    const quebrado: any = { $queryRaw: async () => { throw new Error('db fora') }, mcpOidcArtefato: { deleteMany: async () => { throw new Error('db fora') } } }
    const Q = new ArmazenamentoOidc(quebrado, chave)
    await assert.rejects(Q.find('Grant', 'x'), /db fora/)
    await assert.rejects(Q.consume('Grant', 'x'), /db fora/)
    await assert.rejects(Q.upsert('Grant', 'x', { a: 1 }, 10), /db fora/)
    await assert.rejects(Q.revokeByGrantId('g'), /db fora/)
  })

  test('compatibilidade com o Provider real (sem montar app): Grant e AuthorizationCode salvos, lidos e consumidos pelo adapter', async () => {
    let Provider: any
    try { Provider = (require('oidc-provider') as any).default ?? (require('oidc-provider') as any) } catch {
      Provider = (await (new Function('s', 'return import(s)'))('oidc-provider')).default
    }
    const { generateKeyPairSync } = await import('node:crypto')
    const jwk: any = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' })
    Object.assign(jwk, { kid: 'k-p07b', use: 'sig', alg: 'RS256' })
    const provider = new Provider('http://127.0.0.1:1/oidc', {
      adapter: criarAdapter(A), jwks: { keys: [jwk] },
      features: { devInteractions: { enabled: false } }, // sem UI de interação de desenvolvimento
      ttl: { Grant: 600, AuthorizationCode: 60, AccessToken: 300, Session: 600, Interaction: 600 }, // TTLs explícitos, sem defaults
      clients: [{ client_id: 'cli-p07b', token_endpoint_auth_method: 'none', application_type: 'native', redirect_uris: ['http://127.0.0.1:1/cb'], response_types: ['code'], grant_types: ['authorization_code'] }],
    })
    const grant = new provider.Grant({ clientId: 'cli-p07b', accountId: 'p07b-conta' })
    grant.addOIDCScope('openid')
    const grantId = await grant.save()
    assert.equal((await provider.Grant.find(grantId)).accountId, 'p07b-conta')
    const code = new provider.AuthorizationCode({ accountId: 'p07b-conta', clientId: 'cli-p07b', grantId, redirectUri: 'http://127.0.0.1:1/cb', scope: 'openid', codeChallenge: 'x'.repeat(43), codeChallengeMethod: 'S256' })
    const valor = await code.save()
    const achado = await provider.AuthorizationCode.find(valor)
    assert.ok(achado && !achado.consumed)
    await achado.consume()
    assert.ok((await provider.AuthorizationCode.find(valor)).consumed, 'consumed preservado na leitura')
    await provider.AuthorizationCode.adapter.revokeByGrantId(grantId)
    assert.equal(await provider.AuthorizationCode.find(valor), undefined)
    assert.ok(await provider.Grant.find(grantId), 'Grant sobrevive a revokeByGrantId do code')
    assert.ok(!(await tudoEmTexto()).includes('p07b-conta'))
  })
})
