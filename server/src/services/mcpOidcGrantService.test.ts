import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { criarRevogacaoOidcProprio, criarVinculoOidcProprio, revogarGrantOidcProprio, type GrantLike } from './mcpOidcGrantService'

const ISS = 'http://127.0.0.1:4010/oidc'
const REC = 'http://127.0.0.1:4010/mcp'
const ESC = ['userpulse:connection:read', 'userpulse:campaigns:read']

function montar(grants: Record<string, GrantLike>, falha = false) {
  const chamadas: string[] = []
  const provider = {
    Grant: {
      async find(id: string) { chamadas.push(`find:${id}`); if (falha) throw new Error('db fora'); return grants[id] },
      adapter: {
        async destroy(id: string) { chamadas.push(`destroy:${id}`); delete grants[id] },
        async revokeByGrantId(id: string) { chamadas.push(`limpar:${id}`) },
      },
    },
  }
  return { provider, chamadas, cfg: { provider, issuer: ISS, recurso: REC, clientId: 'cli' } }
}
const grant = (accountId = 'a1', clientId = 'cli', escopos = ESC.join(' '), recurso = REC): GrantLike =>
  ({ accountId, clientId, getResourceScope: (r) => (r === recurso ? escopos : '') })
const consulta = (o: Record<string, unknown> = {}) => ({ issuer: ISS, subject: 'a1', jti: 'j', clientId: 'cli', grantId: 'g1', scopes: [ESC[0]], ...o }) as any

describe('revogação do OAuth próprio (Grant vivo a cada chamada)', () => {
  test('válido → não revogado; consulta o Grant em TODA chamada', async () => {
    const { cfg, chamadas } = montar({ g1: grant() })
    const s = criarRevogacaoOidcProprio(cfg)
    assert.equal(await s.estaRevogado(consulta()), false); assert.equal(await s.estaRevogado(consulta()), false)
    assert.deepEqual(chamadas, ['find:g1', 'find:g1'])
  })
  test('nega: sem grantId/escopos, grant ausente, subject/client/issuer diferentes, recurso sem escopo, escopo fora do grant', async () => {
    const { cfg } = montar({ g1: grant(), g2: grant('a1', 'cli', ESC.join(' '), 'http://127.0.0.1:4010/outro') })
    const s = criarRevogacaoOidcProprio(cfg)
    for (const o of [{ grantId: undefined }, { scopes: undefined }, { scopes: [] }, { grantId: 'nao-existe' }, { subject: 'a2' }, { clientId: 'x' },
      { issuer: 'http://127.0.0.1:4010/oidc2' }, { grantId: 'g2' }, { scopes: ['userpulse:campaigns:write'] }, { scopes: [ESC[0], 'userpulse:campaigns:metrics:read'] }]) {
      assert.equal(await s.estaRevogado(consulta(o)), true, JSON.stringify(o))
    }
  })
  test('falha de DB propaga (handler → 503), nunca vira "não revogado"', async () => {
    const { cfg } = montar({ g1: grant() }, true)
    await assert.rejects(criarRevogacaoOidcProprio(cfg).estaRevogado(consulta()), /db fora/)
  })
})

describe('vínculo do modo próprio', () => {
  test('só issuer exato; sub vira o próprio AdminUser.id', async () => {
    const v = criarVinculoOidcProprio({ issuer: ISS })
    assert.equal(await v.resolver(ISS, 'a1'), 'a1')
    assert.equal(await v.resolver('http://127.0.0.1:4010/oidc2', 'a1'), null); assert.equal(await v.resolver(ISS, ''), null)
  })
})

describe('revogarGrantOidcProprio', () => {
  test('só o próprio accountId e o client estático; destrói o grant ANTES de limpar artefatos; demais intactos', async () => {
    const g = { g1: grant('a1'), g2: grant('a2'), g3: grant('a1', 'outro-cli') }
    const { cfg, chamadas } = montar(g)
    assert.equal(await revogarGrantOidcProprio(cfg, { adminId: 'a1' }, 'g2'), 'nao_encontrado') // de outro usuário
    assert.equal(await revogarGrantOidcProprio(cfg, { adminId: 'a1' }, 'g3'), 'nao_encontrado') // de outro client
    assert.equal(await revogarGrantOidcProprio(cfg, { adminId: 'a1' }, 'nao-existe'), 'nao_encontrado')
    assert.ok(!chamadas.some((c) => c.startsWith('destroy') || c.startsWith('limpar')))
    assert.equal(await revogarGrantOidcProprio(cfg, { adminId: 'a1' }, 'g1'), 'revogado')
    assert.deepEqual(chamadas.slice(-2), ['destroy:g1', 'limpar:g1'])
    assert.ok(g.g2 && g.g3 && !('g1' in g))
  })
})
