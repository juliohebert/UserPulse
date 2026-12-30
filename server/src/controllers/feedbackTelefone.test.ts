import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { atualizarTelefone, registrarFeedback } from './widget'
import { emitirTokenTelefone } from '../lib/feedbackTelefoneToken'

// SAAS-006 — sem banco: Prisma substituído por tabelas em memória. Qualquer
// método não stubado falha o teste. Cobre emissão no registrarFeedback e o PATCH.
const SEGREDO = 'telefone-secret-'.padEnd(48, 'x')
let feedbacks: Array<Record<string, any>>
let atualizacoes: any[]
let erros: unknown[][]
const salvos: Record<string, unknown> = {}
const errOriginal = console.error

beforeEach(() => {
  process.env.WIDGET_FEEDBACK_TOKEN_SECRET = SEGREDO
  process.env.ADMIN_JWT_SECRET = 'admin-jwt-secret-diferente-'.padEnd(48, 'y')
  feedbacks = [
    { id: 'fb-A', campanha_id: 'camp-A', telefone_contato: null, campanha: { tenant_id: 'tenant-A' } },
    { id: 'fb-B', campanha_id: 'camp-B', telefone_contato: null, campanha: { tenant_id: 'tenant-B' } },
  ]
  atualizacoes = []; erros = []
  console.error = (...a: unknown[]) => { erros.push(a) }
  const p = prisma as unknown as Record<string, any>
  for (const k of ['reguaComprovacao', 'feedback', 'tenant', 'campanha', 'eventoCampanha', 'confirmacaoLeitura', '$transaction', '$executeRaw']) salvos[k] = p[k]
  p.feedback = {
    findUnique: async (a: any) => feedbacks.find(f => f.id === a.where.id) ?? null,
    updateMany: async (a: any) => {
      atualizacoes.push(a)
      const alvo = feedbacks.find(f => f.id === a.where.id && f.telefone_contato === a.where.telefone_contato)
      if (!alvo) return { count: 0 }
      Object.assign(alvo, a.data); return { count: 1 }
    },
    findFirst: async () => null,
    create: async (a: any) => { const f = { id: 'fb-novo', telefone_contato: null, ...a.data, campanha: { tenant_id: 'tenant-A' } }; feedbacks.push(f); return f },
  }
  p.tenant = { findUnique: async (a: any) => (a.where.public_key === 'pk-A' ? { id: 'tenant-A', status: 'ACTIVE' } : null) }
  p.campanha = { findUnique: async (a: any) => (a.where.id === 'camp-A'
    ? { id: 'camp-A', tenant_id: 'tenant-A', sistema: 'ERP', status: 'ATIVA', data_inicio: null, data_fim: null, politica_reexibicao: 'ate_responder_ou_confirmar', reexibir_apos_dias: null, intervalo_reexibicao_dias: null,
        exige_confirmacao_leitura: false, feedback_habilitado: true, tipo_avaliacao_feedback: 'nps', observacao_obrigatoria: false } : null) }
  p.eventoCampanha = { findFirst: async () => null }
  p.confirmacaoLeitura = { findFirst: async () => null }
  p.$transaction = async (fn: any) => fn(p)
  p.$executeRaw = async () => 0 // A4: lock advisory (sem banco, no-op)
})
afterEach(() => {
  console.error = errOriginal
  for (const [k, v] of Object.entries(salvos)) Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true })
  delete process.env.WIDGET_FEEDBACK_TOKEN_SECRET
  delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
})

const tokenPara = (feedbackId: string, tenantId: string, agora?: Date) => emitirTokenTelefone({ feedbackId, tenantId, agora })!.token
async function chamar(handler: (q: Request, r: Response) => Promise<unknown>, req: Partial<Request>) {
  let status = 200; let corpo: any
  const res = { status(c: number) { status = c; return res }, json(b: unknown) { corpo = b; return res } }
  await handler({ params: {}, body: {}, query: {}, ...req } as Request, res as unknown as Response)
  return { status, corpo }
}
const patch = (id: string, body: Record<string, unknown>) => chamar(atualizarTelefone, { params: { id }, body })
const GENERICO = { erro: 'Não autorizado a alterar este feedback.' }

describe('registrarFeedback — emissão do token', () => {
  const novo = (extra: Record<string, unknown> = {}) => chamar(registrarFeedback, { body: { public_key: 'pk-A', campanha_id: 'camp-A', usuario_id: 'u1', nota: 9, ...extra } })

  test('feedback válido devolve token vinculado ao feedback criado e ao tenant da chave', async () => {
    const r = await novo()
    assert.equal(r.status, 201)
    assert.equal(r.corpo.id, 'fb-novo'); assert.ok(r.corpo.telefone_token); assert.ok(r.corpo.telefone_token_expira_em)
    assert.equal((await patch('fb-novo', { telefone_contato: '(11) 91234-5678', telefone_token: r.corpo.telefone_token })).status, 200)
    assert.equal((await patch('fb-A', { telefone_contato: '1', telefone_token: r.corpo.telefone_token })).status, 403, 'token do feedback novo não serve a outro')
  })
  test('usuário ANÔNIMO e identificado seguem o mesmo fluxo (token independe de usuario_id)', async () => {
    for (const usuario_id of ['anon-123', 'maria@exemplo.invalid', '42']) {
      const r = await novo({ usuario_id }); assert.equal(r.status, 201); assert.ok(r.corpo.telefone_token, usuario_id)
    }
  })
  test('recusas (chave inválida, campanha de outro tenant, nota inválida) NÃO emitem token', async () => {
    for (const body of [{ public_key: 'pk-X' }, { campanha_id: 'camp-B' }, { nota: 99 }]) {
      const r = await novo(body); assert.equal(r.status, 400); assert.equal(r.corpo.telefone_token, undefined)
    }
  })
  test('sem segredo configurado: feedback é gravado (201) sem token, e o PATCH fica recusado', async () => {
    delete process.env.WIDGET_FEEDBACK_TOKEN_SECRET
    const r = await novo(); assert.equal(r.status, 201); assert.equal(r.corpo.telefone_token, undefined)
    assert.equal((await patch('fb-novo', { telefone_contato: '1', telefone_token: 'qualquer' })).status, 403)
  })
})

describe('registrarFeedback — comprovação da régua (REG-06C)', () => {
  test('só vincula quando o sistema informado é o da campanha; o feedback é gravado nos dois casos', async () => {
    process.env.REGUA_FEEDBACK_EMAIL_ENABLED = 'true'
    let consultas = 0
    ;(prisma as any).reguaComprovacao = { findFirst: async () => { consultas++; return null } }
    for (const [sistema, esperado] of [['CRM', 0], [undefined, 0], ['ERP', 1]] as const) {
      const r = await chamar(registrarFeedback, { body: { public_key: 'pk-A', campanha_id: 'camp-A', usuario_id: 'u1', nota: 9, sistema, comprovacao: 'a'.repeat(43) } })
      assert.equal(r.status, 201)
      assert.equal(consultas, esperado, String(sistema))
    }
  })
})

describe('PATCH telefone — autorização', () => {
  test('legítimo: grava só o telefone e responde ok', async () => {
    const r = await patch('fb-A', { telefone_contato: ' (11) 91234-5678 ', telefone_token: tokenPara('fb-A', 'tenant-A') })
    assert.deepEqual([r.status, r.corpo], [200, { ok: true }])
    assert.equal(feedbacks[0].telefone_contato, '(11) 91234-5678')
  })
  test('PATCH legado (só o UUID, sem token) é recusado e não consulta nem altera nada', async () => {
    const antes = JSON.stringify(feedbacks)
    const r = await patch('fb-A', { telefone_contato: '999' })
    assert.deepEqual([r.status, r.corpo], [403, GENERICO])
    assert.equal(JSON.stringify(feedbacks), antes); assert.equal(atualizacoes.length, 0)
  })
  test('token ausente/expirado/adulterado/de outro feedback/de outro tenant → mesmo 403 genérico, sem gravar', async () => {
    const velho = new Date(Date.now() - 20 * 60 * 1000)
    const valido = tokenPara('fb-A', 'tenant-A')
    const adulterado = valido.slice(0, -3) + (valido.endsWith('AAA') ? 'BBB' : 'AAA')
    const casos: Array<[string, unknown]> = [
      ['ausente', undefined], ['vazio', ''], ['expirado', tokenPara('fb-A', 'tenant-A', velho)], ['adulterado', adulterado],
      ['de outro feedback', tokenPara('fb-B', 'tenant-B')], ['tenant errado p/ este feedback', tokenPara('fb-A', 'tenant-B')],
      ['tipo errado', { x: 1 }],
    ]
    const antes = JSON.stringify(feedbacks)
    for (const [nome, tok] of casos) {
      const r = await patch('fb-A', { telefone_contato: '999', telefone_token: tok })
      assert.deepEqual([nome, r.status, r.corpo], [nome, 403, GENERICO])
    }
    assert.equal(JSON.stringify(feedbacks), antes); assert.equal(atualizacoes.length, 0)
  })
  test('feedback inexistente com token válido responde igual (não revela existência)', async () => {
    const r = await patch('nao-existe', { telefone_contato: '1', telefone_token: tokenPara('nao-existe', 'tenant-A') })
    assert.deepEqual([r.status, r.corpo], [403, GENERICO])
  })
  test('outro tenant: token do tenant B para o feedback do tenant A e vice-versa → 403, nada gravado', async () => {
    assert.equal((await patch('fb-A', { telefone_contato: '1', telefone_token: tokenPara('fb-B', 'tenant-B') })).status, 403)
    assert.equal((await patch('fb-B', { telefone_contato: '1', telefone_token: tokenPara('fb-A', 'tenant-A') })).status, 403)
    assert.ok(feedbacks.every(f => f.telefone_contato === null))
  })
  test('só telefone_contato é alterado — outros campos do corpo são ignorados', async () => {
    await patch('fb-A', { telefone_contato: '123', telefone_token: tokenPara('fb-A', 'tenant-A'), nota: 0, campanha_id: 'camp-B', usuario_email: 'x@y.invalid', observacao: 'hack', id: 'fb-B' })
    assert.deepEqual(Object.keys(atualizacoes[0].data), ['telefone_contato'])
    assert.deepEqual(atualizacoes[0].where, { id: 'fb-A', telefone_contato: null })
    assert.equal(feedbacks[1].telefone_contato, null)
  })
  test('validações de telefone preservadas: vazio e >20 caracteres → 400 (token válido)', async () => {
    const t = tokenPara('fb-A', 'tenant-A')
    assert.equal((await patch('fb-A', { telefone_contato: '  ', telefone_token: t })).status, 400)
    assert.equal((await patch('fb-A', { telefone_contato: '1'.repeat(21), telefone_token: t })).status, 400)
    assert.equal(feedbacks[0].telefone_contato, null)
  })
  test('reutilização: segundo envio com o mesmo token → 409 e o valor original permanece', async () => {
    const t = tokenPara('fb-A', 'tenant-A')
    assert.equal((await patch('fb-A', { telefone_contato: '111', telefone_token: t })).status, 200)
    const r = await patch('fb-A', { telefone_contato: '222', telefone_token: t })
    assert.equal(r.status, 409); assert.equal(feedbacks[0].telefone_contato, '111')
  })
  test('concorrência: 10 PATCH simultâneos com o mesmo token → exatamente 1 sucesso, 9 conflitos', async () => {
    const t = tokenPara('fb-A', 'tenant-A')
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => patch('fb-A', { telefone_contato: `1${i}`, telefone_token: t })))
    assert.equal(rs.filter(r => r.status === 200).length, 1)
    assert.equal(rs.filter(r => r.status === 409).length, 9)
    assert.match(feedbacks[0].telefone_contato, /^1\d$/)
  })
  test('o token nunca aparece em resposta de erro nem em logs (inclusive em falha interna)', async () => {
    const t = tokenPara('fb-A', 'tenant-A')
    ;(prisma as any).feedback.findUnique = async () => { throw new Error('falha sintética do banco') }
    const r = await patch('fb-A', { telefone_contato: '1', telefone_token: t })
    assert.equal(r.status, 500)
    assert.ok(!JSON.stringify(r.corpo).includes(t))
    assert.ok(erros.length >= 1 && !JSON.stringify(erros.map(e => e.map(String))).includes(t))
  })
})
