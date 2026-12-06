import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { buscarDashboard } from './dashboard'

// SAAS-005/A1 — isolamento por tenant do controller do dashboard, sem banco:
// prisma.campanha.findFirst é substituído por um fake em memória e qualquer
// OUTRA consulta falha o teste (a propriedade da campanha precisa ser
// verificada ANTES de qualquer leitura de feedbacks/eventos).
// O guard de permissão (CAMPANHAS:VISUALIZAR) é coberto em middleware/rbac.test.ts.
const CAMPANHAS = [{ id: 'camp-A', tenant_id: 'tenant-A' }, { id: 'camp-B', tenant_id: 'tenant-B' }]
const original: Record<string, unknown> = {}
let consultas: string[] = []

beforeEach(() => {
  consultas = []
  const p = prisma as unknown as Record<string, unknown>
  for (const k of ['campanha', 'feedback', 'eventoCampanha', 'confirmacaoLeitura', '$queryRaw']) original[k] = p[k]
  p.campanha = {
    findFirst: async (a: { where: { id: string; tenant_id: string } }) => {
      consultas.push(`campanha.findFirst:${a.where.tenant_id}`)
      return CAMPANHAS.find(c => c.id === a.where.id && c.tenant_id === a.where.tenant_id) ?? null
    },
  }
  const proibida = (nome: string) => new Proxy({}, { get: () => async () => { consultas.push(nome); throw new Error(`consulta proibida: ${nome}`) } })
  p.feedback = proibida('feedback'); p.eventoCampanha = proibida('eventoCampanha'); p.confirmacaoLeitura = proibida('confirmacaoLeitura')
  p.$queryRaw = async () => { consultas.push('$queryRaw'); throw new Error('consulta proibida: $queryRaw') }
})
afterEach(() => { for (const [k, v] of Object.entries(original)) Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true }) })

function executar(tenantId: string, campanhaId: string) {
  let status = 200; let corpo: unknown
  const res = { status(c: number) { status = c; return res }, json(b: unknown) { corpo = b; return res } }
  const req = { params: { id: campanhaId }, query: {}, adminUser: { tenant_id: tenantId } } as unknown as Request
  return buscarDashboard(req, res as unknown as Response).then(() => ({ status, corpo }))
}

describe('buscarDashboard — isolamento entre tenants', () => {
  test('usuário do tenant B pedindo campanha do tenant A → 404 e nenhuma leitura de feedback/evento', async () => {
    const r = await executar('tenant-B', 'camp-A')
    assert.equal(r.status, 404)
    assert.deepEqual(r.corpo, { erro: 'Campanha não encontrada.' })
    assert.deepEqual(consultas, ['campanha.findFirst:tenant-B'])
  })
  test('usuário do tenant A pedindo campanha do tenant B → 404', async () => {
    assert.equal((await executar('tenant-A', 'camp-B')).status, 404)
    assert.deepEqual(consultas, ['campanha.findFirst:tenant-A'])
  })
  test('id inexistente ou inválido → 404 sem outras consultas', async () => {
    for (const id of ['nao-existe', '', "' OR 1=1 --", '../camp-A']) {
      consultas = []
      assert.equal((await executar('tenant-A', id)).status, 404, id)
      assert.deepEqual(consultas, ['campanha.findFirst:tenant-A'])
    }
  })
  test('o tenant usado na verificação vem sempre de req.adminUser, nunca da query', async () => {
    const res = { status() { return res }, json() { return res } }
    const req = { params: { id: 'camp-A' }, query: { tenant_id: 'tenant-A' }, adminUser: { tenant_id: 'tenant-B' } } as unknown as Request
    await buscarDashboard(req, res as unknown as Response)
    assert.deepEqual(consultas, ['campanha.findFirst:tenant-B'])
  })
})
