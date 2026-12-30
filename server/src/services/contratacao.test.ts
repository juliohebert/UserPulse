import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Plano } from '@prisma/client'
import prisma from '../lib/prisma'
import { rejeicaoInequivoca, estadoVisivel, contratarAssinatura, contratarUpgrade, JANELA_PROCESSANDO_MS } from './contratacao'

const asaas = (status: number, corpo: unknown = [{ code: 'invalid_value' }]) =>
  new Error(`Asaas respondeu ${status}: ${JSON.stringify(corpo)}`)

test('produção bloqueada ou mal configurada não reserva operação nem chama o Asaas; só o piloto reserva', async t => {
  const original = { ...process.env }
  const transacaoOriginal = prisma.$transaction
  t.after(() => { process.env = original; prisma.$transaction = transacaoOriginal })
  let reservas = 0
  prisma.$transaction = (async () => { reservas++; throw new Error('reservou') }) as typeof prisma.$transaction
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('sem rede') })

  Object.assign(process.env, {
    ASAAS_ENV: 'production', ASAAS_PRODUCTION_API_KEY: '$aact_prod_ficticia',
    ASAAS_PRODUCTION_WEBHOOK_TOKEN: 'token-producao', ASAAS_PRODUCTION_CONTRATACAO_LIBERADA: '',
    ASAAS_PRODUCTION_TENANT_PILOTO: 'piloto',
  })
  const assinar = (id: string) => contratarAssinatura({
    tenant: { id }, plano: { id: 'p1' } as Plano, billingType: 'PIX', nextDueDate: '2026-01-01',
    dadosCliente: null, aplicarPlano: true,
  })
  const upgrade = (id: string) => contratarUpgrade(id, 'cus_1', 'p1', { value: 10, dueDate: '2026-01-01', description: 'x' })
  const recusada = { codigo: 'CONTRATACAO_NAO_LIBERADA', status: 503 }

  await assert.rejects(assinar('outro'), recusada)
  await assert.rejects(upgrade('outro'), recusada)
  process.env.ASAAS_ENV = 'prod'
  await assert.rejects(assinar('piloto'), recusada)
  assert.equal(reservas, 0)

  process.env.ASAAS_ENV = 'production'
  await assert.rejects(assinar('piloto'), /reservou/)
  assert.equal(reservas, 1)
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('só 401 e 400 de validação provam que nada foi criado', () => {
  assert.equal(rejeicaoInequivoca(asaas(401)), true)
  assert.equal(rejeicaoInequivoca(asaas(400)), true)
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_value' }, { code: 'invalid_dueDate' }])), true)
})

test('resposta ambígua mantém o resultado incerto', () => {
  for (const status of [403, 404, 408, 409, 422, 429, 500, 502, 503]) assert.equal(rejeicaoInequivoca(asaas(status)), false, String(status))
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_action' }])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, [{ code: 'invalid_value' }, { code: 'duplicated' }])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, [])), false)
  assert.equal(rejeicaoInequivoca(asaas(400, 'corpo inesperado')), false)
  assert.equal(rejeicaoInequivoca(new Error('Asaas respondeu 400: <html>')), false)
  assert.equal(rejeicaoInequivoca(new Error('fetch failed')), false)
  assert.equal(rejeicaoInequivoca(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), false)
})

test('operação abandonada passa de processando a incerta; o tempo não a encerra', () => {
  const agora = 1_900_000_000_000
  const op = { estado: 'PROCESSANDO' as const, criado_em: new Date(agora) }
  assert.equal(estadoVisivel(op, agora + 1000), 'processando')
  assert.equal(estadoVisivel(op, agora + JANELA_PROCESSANDO_MS + 1), 'incerta')
  assert.equal(estadoVisivel(op, agora + 365 * 86_400_000), 'incerta')
  assert.equal(estadoVisivel({ ...op, estado: 'INCERTA' }, agora), 'incerta')
  assert.equal(estadoVisivel({ ...op, estado: 'CONFERENCIA' }, agora), 'conferencia')
})
