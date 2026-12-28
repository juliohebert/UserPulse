import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from './prisma'
import { criar, duplicar } from '../controllers/campanhas'
import { lerChaveCriacao } from './campanhaChaveCriacao'

// CONS-04A — regras de `chave_criacao` em criar/duplicar, sem banco: o Prisma em memória desfaz a transação em caso de
// erro. Concorrência, constraint e rollback reais: controllers/campanhasCadastroConcorrencia.pgitest.ts.

const p = prisma as any
const MODELOS = ['campanha', 'campanhaCadastroChave', '$transaction', '$queryRaw', '$executeRaw']
const salvos: Record<string, unknown> = {}
let campanhas: any[] = []
let chaves: any[] = []
let consultasChave = 0
let falharNaChave = false

beforeEach(() => {
  for (const m of MODELOS) salvos[m] = p[m]
  campanhas = [{ id: 'orig', tenant_id: 'tA', slug: 'base', nome_interno: 'Base', titulo: 'T', destaques: [], conteudos: [], regras: [], descricao_rich: null, observacao_categorias: null }]
  chaves = []; consultasChave = 0; falharNaChave = false
  p.campanha = {
    findFirst: async ({ where }: any) => campanhas.find(c => Object.entries(where).every(([k, v]) => c[k] === v)) ?? null,
    count: async ({ where }: any) => campanhas.filter(c => c.tenant_id === where.tenant_id).length,
    create: async ({ data }: any) => { const nova = { ...data, id: `c${campanhas.length}` }; campanhas.push(nova); return nova },
  }
  p.campanhaCadastroChave = {
    findUnique: async ({ where }: any) => { consultasChave++; const k = where.tenant_id_chave; return chaves.find(c => c.tenant_id === k.tenant_id && c.chave === k.chave) ?? null },
    create: async ({ data }: any) => { if (falharNaChave) throw new Error('falha'); chaves.push(data); return data },
  }
  p.$queryRaw = async () => [{ valor: '0' }]
  p.$executeRaw = async () => 0
  p.$transaction = async (fn: any) => {
    const antes = [[...campanhas], [...chaves]]
    try { return await fn(p) } catch (e) { [campanhas, chaves] = antes; throw e }
  }
})
afterEach(() => { for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const CHAVE = '3f2b8c1a-9d4e-4f6a-8b2c-1e5d7a9c0b3f'
const CORPO = { nome_interno: 'Nova', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home' }
type Quem = { tenant?: string; usuario?: string; limite?: number; status?: string }
const admin = ({ tenant = 'tA', usuario = 'u1', limite, status = 'ACTIVE' }: Quem) => ({
  id: usuario, tenant_id: tenant,
  tenant: { id: tenant, status, plano: limite ? { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: limite } : null, plano_downgrade: null },
})
async function rodar(handler: typeof criar, body: unknown, params: object, quem: Quem) {
  const out: { code: number; body: any } = { code: 200, body: undefined }
  const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
  await handler({ body, params, adminUser: admin(quem) } as any, res)
  return out
}
const criarCom = (extra: object = { chave_criacao: CHAVE }, quem: Quem = {}) => rodar(criar, { ...CORPO, ...extra }, {}, quem)
const duplicarCom = (body: object = { chave_criacao: CHAVE }, id = 'orig', quem: Quem = {}) => rodar(duplicar, body, { id }, quem)

function assertConflito(r: { code: number; body: any }) {
  assert.equal(r.code, 409)
  assert.deepEqual(Object.keys(r.body), ['codigo', 'erro'])
  assert.equal(r.body.codigo, 'CHAVE_CRIACAO_REUTILIZADA')
}

describe('chave_criacao em criar e duplicar', () => {
  test('repetição devolve a mesma campanha, mesmo com o limite já lotado, sem expor chave ou hash', async () => {
    const primeira = await criarCom(undefined, { limite: 2 })
    const repetida = await criarCom(undefined, { limite: 2 })
    assert.deepEqual([primeira.code, repetida.code, repetida.body.id], [201, 201, primeira.body.id])
    assert.deepEqual([campanhas.length, chaves.length], [2, 1])
    assert.ok(!JSON.stringify([primeira.body, repetida.body]).includes(CHAVE))
    assert.ok(!JSON.stringify([primeira.body, repetida.body]).includes(chaves[0].hash_pedido))
    assert.equal((await criarCom({}, { limite: 2 })).code, 403)
  })

  test('duplicar: repetição devolve a mesma cópia com o limite lotado', async () => {
    const primeira = await duplicarCom(undefined, 'orig', { limite: 2 })
    const repetida = await duplicarCom(undefined, 'orig', { limite: 2 })
    assert.deepEqual([primeira.code, repetida.code, repetida.body.id], [201, 201, primeira.body.id])
    assert.equal(campanhas.length, 2)
  })

  test('outro corpo, usuário, operação ou origem com a mesma chave: 409 sem gravar nem revelar a campanha', async () => {
    await criarCom()
    assertConflito(await criarCom({ chave_criacao: CHAVE, titulo: 'Outro' }))
    assertConflito(await criarCom(undefined, { usuario: 'u2' }))
    assertConflito(await duplicarCom())
    assert.deepEqual([campanhas.length, chaves.length], [2, 1])

    const outra = '7a1c5e90-2b3d-4c8f-a6e1-9d0b4f2c8a15'
    await duplicarCom({ chave_criacao: outra })
    assertConflito(await duplicarCom({ chave_criacao: outra }, campanhas[1].id))
    assert.equal(campanhas.length, 3)
  })

  test('SEC-CTA-01: origem com URL inválida não grava campanha nem consome a chave', async () => {
    campanhas[0].url_botao = 'javascript:marcador'
    const recusada = await duplicarCom()
    assert.equal(recusada.code, 400)
    assert.match(recusada.body.erro, /^Não foi possível duplicar/)
    assert.deepEqual([campanhas.length, chaves.length], [1, 0])
    campanhas[0].url_botao = 'https://exemplo.com'
    assert.equal((await duplicarCom()).code, 201)
    assert.deepEqual([campanhas.length, chaves.length], [2, 1])
  })

  test('SEC-CTA-01: replay, conflito de chave e limite vêm antes, mesmo com a origem já inválida', async () => {
    const primeira = await duplicarCom()
    campanhas[0].url_botao = 'javascript:marcador'
    const repetida = await duplicarCom()
    assert.deepEqual([repetida.code, repetida.body.id], [201, primeira.body.id])
    assertConflito(await duplicarCom({ chave_criacao: CHAVE, extra: 1 }))
    assert.equal((await duplicarCom({}, 'orig', { limite: 2 })).code, 403)
    assert.deepEqual([campanhas.length, chaves.length], [2, 1])
  })

  test('mesma chave em outro tenant é independente', async () => {
    const a = await criarCom()
    const b = await criarCom(undefined, { tenant: 'tB' })
    assert.deepEqual([b.code, b.body.tenant_id], [201, 'tB'])
    assert.notEqual(a.body.id, b.body.id)
  })

  test('bloqueio comercial vale também na repetição', async () => {
    await criarCom()
    assert.equal((await criarCom(undefined, { status: 'SUSPENDED' })).code, 403)
    assert.equal(consultasChave, 1)
  })

  test('falha ao gravar a chave desfaz a campanha; o reenvio cria uma só', async () => {
    const erroOriginal = console.error
    console.error = () => undefined
    try {
      falharNaChave = true
      assert.equal((await criarCom()).code, 500)
      assert.deepEqual([campanhas.length, chaves.length], [1, 0])
    } finally { console.error = erroOriginal }
    falharNaChave = false
    assert.equal((await criarCom()).code, 201)
    assert.equal(campanhas.length, 2)
  })

  test('sem chave: não consulta nem grava chave, e repetir cria outra', async () => {
    await criarCom({}); await criarCom({}); await duplicarCom({})
    assert.deepEqual([campanhas.length, chaves.length, consultasChave], [4, 0, 0])
  })

  test('chave inválida: 400 sem gravar', async () => {
    for (const chave_criacao of ['', 'abc', null, 123, `${CHAVE}x`]) {
      for (const r of [await criarCom({ chave_criacao }), await duplicarCom({ chave_criacao })]) {
        assert.deepEqual([r.code, r.body], [400, { erro: 'chave_criacao deve ser um UUID.' }])
      }
    }
    assert.equal(campanhas.length, 1)
  })

  test('hash ignora a ordem dos campos e a caixa da chave', () => {
    const ler = (corpo: object) => lerChaveCriacao(corpo, { operacao: 'criar', usuarioId: 'u1' })
    assert.deepEqual(
      ler({ chave_criacao: CHAVE.toUpperCase(), a: 1, b: { c: [1, 2], d: 2 } }),
      ler({ b: { d: 2, c: [1, 2] }, a: 1, chave_criacao: CHAVE }),
    )
    assert.notDeepEqual(ler({ chave_criacao: CHAVE, a: [1, 2] }), ler({ chave_criacao: CHAVE, a: [2, 1] }))
  })
})
