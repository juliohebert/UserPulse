/** MCP-REMOTO-01B — regras de gestão de conexões com dependências falsas (nenhuma consulta a banco). */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, test } from 'node:test'
import express from 'express'
import { criarRouterMcpConexoes } from '../routes/mcpConexoes'
import { criarServicoConexoesMcp, type ServicoConexoesMcp } from './mcpConexoesService'
import { ArmazenamentoOidc, type LinhaGrantConta } from './mcpOidcPrismaAdapter'
import type { AdminPilotoMcp } from './mcpRemotoElegibilidade'

const AGORA = 1_800_000_000_000
const IAT = AGORA / 1000 - 60
const REC = 'https://app.example.com/mcp'
const admin = (o: Partial<AdminPilotoMcp> = {}): AdminPilotoMcp => ({
  ativo: true, role: 'ADMIN', tenant_id: 'piloto', senha_temporaria: false, senha_alterada_em: null,
  permissoes_personalizadas: false, permissoes: [],
  tenant: { status: 'ACTIVE', trial_fim: null, licenca_fim: null } as AdminPilotoMcp['tenant'], ...o,
})
const linha = (jti: string, p: Record<string, unknown> = {}): LinhaGrantConta => ({
  criado: '2027-01-15 08:00:00.000', idHash: 'a'.repeat(64),
  payload: { jti, accountId: 'a1', clientId: 'cli', iat: IAT, exp: IAT + 86_400, resources: { [REC]: 'userpulse:connection:read' }, ...p },
})

function montar(o: { linhas?: LinhaGrantConta[]; admin?: AdminPilotoMcp } = {}) {
  const chamadas: string[] = []
  const grants: Record<string, { accountId: string; clientId: string; getResourceScope: () => string }> = {
    meu: { accountId: 'a1', clientId: 'cli', getResourceScope: () => '' },
    alheio: { accountId: 'a2', clientId: 'cli', getResourceScope: () => '' },
  }
  const servico = criarServicoConexoesMcp({
    armazenamento: { async listarGrantsDaConta(conta, limite) { chamadas.push(`listar:${conta}`); return (o.linhas ?? []).slice(0, limite) } },
    oidc: {
      issuer: 'https://app.example.com/oidc', recurso: REC, clientId: 'cli',
      provider: { Grant: {
        find: async (id) => grants[id],
        adapter: { destroy: async (id) => { chamadas.push(`destroy:${id}`); delete grants[id] }, revokeByGrantId: async () => undefined },
      } },
    },
    tenantId: 'piloto',
    carregarAdmin: async () => o.admin ?? admin(),
    agora: () => AGORA,
  })
  return { servico, chamadas }
}

describe('serviço de conexões', () => {
  test('só a própria conta, o cliente e o recurso esperados; expirada fica fora; nada além dos campos públicos', async () => {
    const { servico } = montar({ linhas: [
      linha('ok'), linha('outro-usuario', { accountId: 'a2' }), linha('outro-cliente', { clientId: 'x' }),
      linha('outro-recurso', { resources: { 'https://x/mcp': 'userpulse:connection:read' } }), linha('expirada', { exp: AGORA / 1000 - 1 }),
    ] })
    const r = await servico.listar('a1')
    assert.deepEqual(r.itens.map((i) => i.id), ['ok'])
    assert.deepEqual(Object.keys(r.itens[0]).sort(), ['cliente', 'criada_em', 'escopos', 'estado', 'expira_em', 'id', 'revogavel'])
    assert.equal(r.itens[0].estado, 'ativa')
  })
  test('estados: bloqueada após perder permissão; invalidada após troca de senha', async () => {
    const estado = async (a: AdminPilotoMcp) => (await montar({ admin: a, linhas: [linha('g')] }).servico.listar('a1')).itens[0].estado
    assert.equal(await estado(admin({ role: 'VIEWER' })), 'bloqueada')
    assert.equal(await estado(admin({ senha_alterada_em: new Date(AGORA) })), 'invalidada')
  })
  test('fora do tenant piloto não lê Grants; cursor inválido é recusado', async () => {
    const { servico, chamadas } = montar({ admin: admin({ tenant_id: 'outro' }), linhas: [linha('g')] })
    assert.deepEqual(await servico.listar('a1'), { itens: [], proximo_cursor: null })
    assert.deepEqual(chamadas, [])
    await assert.rejects(servico.listar('a1', { cursor: 'lixo' }), /cursor/)
  })
  test('paginação: há próximo cursor só quando sobra linha', async () => {
    const { servico } = montar({ linhas: [linha('g1'), linha('g2'), linha('g3')] })
    const r = await servico.listar('a1', { limite: 2 })
    assert.equal(r.itens.length, 2); assert.ok(r.proximo_cursor)
    assert.equal((await servico.listar('a1', { limite: 3 })).proximo_cursor, null)
  })
  test('revoga o próprio mesmo sem permissão atual; alheio e inexistente são iguais', async () => {
    const { servico, chamadas } = montar({ admin: admin({ role: 'VIEWER' }) })
    assert.equal(await servico.revogar('a1', 'alheio'), 'nao_encontrado')
    assert.equal(await servico.revogar('a1', 'nao-existe'), 'nao_encontrado')
    assert.deepEqual(chamadas, [])
    assert.equal(await servico.revogar('a1', 'meu'), 'revogado')
    assert.deepEqual(chamadas, ['destroy:meu'])
  })
})

async function comApi(servico: ServicoConexoesMcp | null, tenant: string, usar: (pedir: (caminho: string, init?: RequestInit) => Promise<Response>, origem: string) => Promise<void>) {
  const app = express()
  // Substitui requireAdminAuth: identidade vem do middleware, nunca da requisição.
  app.use('/api/mcp', (req, _res, next) => { req.adminUser = { id: 'a1', tenant_id: tenant } as never; next() },
    criarRouterMcpConexoes(servico && Promise.resolve(servico), { producao: false }))
  const s = await new Promise<Server>((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)) })
  const origem = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  try { await usar((c, init) => fetch(`${origem}/api/mcp${c}`, init), origem) } finally { await new Promise<void>((ok) => s.close(() => ok())) }
}

describe('API de conexões', () => {
  test('desligado: indisponível, sem listar nem revogar', async () => {
    await comApi(null, 'piloto', async (pedir, origem) => {
      assert.deepEqual(await (await pedir('/disponibilidade')).json(), { disponivel: false })
      assert.equal((await pedir('/conexoes')).status, 404)
      assert.equal((await pedir('/conexoes/meu', { method: 'DELETE', headers: { origin: origem } })).status, 404)
    })
  })
  test('tenant piloto lista; outro tenant não; parâmetros do cliente não trocam usuário', async () => {
    const m = montar({ linhas: [linha('g')] })
    await comApi(m.servico, 'piloto', async (pedir) => {
      assert.deepEqual(await (await pedir('/disponibilidade')).json(), { disponivel: true })
      const r = await pedir('/conexoes?adminId=a2&tenant_id=outro')
      assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store')
      assert.deepEqual(m.chamadas, ['listar:a1'])
      for (const q of ['limite=1000', 'limite=0', 'limite=01', 'limite=1.0', 'limite=1e1', 'limite=', 'limite=1&limite=2', 'limite[a]=1']) {
        assert.equal((await pedir(`/conexoes?${q}`)).status, 400, q)
      }
      const cursor = (data: string) => Buffer.from(`${data}|${'a'.repeat(64)}`).toString('base64url')
      for (const data of ['2027-02-30 08:00:00', '2027-13-01 08:00:00', '2027-01-15 24:00:00', '0000-01-01 00:00:00']) {
        assert.equal((await pedir(`/conexoes?cursor=${cursor(data)}`)).status, 400, data)
      }
      assert.deepEqual(m.chamadas, ['listar:a1'], 'entrada inválida não chega ao armazenamento')
      assert.equal((await pedir(`/conexoes?limite=50&cursor=${cursor('2028-02-29 23:59:59.999')}`)).status, 200)
    })
    await comApi(m.servico, 'outro', async (pedir) => {
      assert.deepEqual(await (await pedir('/disponibilidade')).json(), { disponivel: false })
      assert.equal((await pedir('/conexoes')).status, 404)
    })
  })
  test('instruções de conexão só para quem pode autorizar', () => {
    const instrucoes = { url: REC, client_id: 'cli', porta: 8765, redirect_uri: 'http://localhost:8765/callback' }
    const servico = criarServicoConexoesMcp({ armazenamento: {} as never, oidc: {} as never, tenantId: 'piloto', carregarAdmin: async () => null, instrucoes })
    assert.deepEqual(servico.instrucoesPara(admin()), instrucoes)
    for (const negado of [
      { role: 'VIEWER' }, { role: 'SUPER_ADMIN' }, { senha_temporaria: true }, { ativo: false }, { tenant_id: 'outro' },
      { tenant: { status: 'TRIAL', trial_fim: new Date(0), licenca_fim: null } as AdminPilotoMcp['tenant'] },
      { permissoes_personalizadas: true, permissoes: [{ modulo: 'CAMPANHAS', nivel: 'NENHUM' }] },
    ]) assert.equal(servico.instrucoesPara(admin(negado)), null, JSON.stringify(negado))
  })
  test('DELETE exige Origin do próprio host', async () => {
    const m = montar()
    await comApi(m.servico, 'piloto', async (pedir, origem) => {
      assert.equal((await pedir('/conexoes/meu', { method: 'DELETE' })).status, 403)
      assert.equal((await pedir('/conexoes/meu', { method: 'DELETE', headers: { origin: 'https://evil.example.com' } })).status, 403)
      assert.deepEqual(m.chamadas, [])
      assert.equal((await pedir('/conexoes/meu', { method: 'DELETE', headers: { origin: origem } })).status, 204)
      for (const id of ['alheio', 'nao-existe', 'x'.repeat(129)]) {
        const r = await pedir(`/conexoes/${id}`, { method: 'DELETE', headers: { origin: origem } })
        assert.equal(r.status, 404, id)
        assert.deepEqual(await r.json(), { erro: 'nao_encontrado' })
      }
    })
  })
})

test('account_hash: só em Grant, HMAC sem o id em claro e distinto por conta', async () => {
  const gravados: unknown[][] = []
  const db = { $queryRaw: async (_s: TemplateStringsArray, ...v: unknown[]) => { gravados.push(v); return [{ ok: 1 }] } }
  const a = new ArmazenamentoOidc(db as never, randomBytes(32))
  await a.upsert('Grant', 'g1', { accountId: 'conta-1' }, 60)
  await a.upsert('Grant', 'g2', { accountId: 'conta-2' }, 60)
  await a.upsert('Session', 's1', { accountId: 'conta-1' }, 60)
  // Ordem dos valores do INSERT: model, id_hash, cifrado, grant, uid, userCode, account, ttl.
  const [h1, h2, sessao] = gravados.map((v) => v[6])
  assert.match(String(h1), /^[0-9a-f]{64}$/); assert.notEqual(h1, h2); assert.equal(sessao, null)
  assert.ok(!gravados.some((v) => v.includes('conta-1')))
  assert.notEqual(h1, gravados[0][1])
})
