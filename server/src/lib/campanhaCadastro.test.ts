import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { cadastrarCampanhaNoLimite } from './campanhaCadastro'

// BUG-002 — contrato do cadastro compartilhado por criar e duplicar, sem banco: lock por tenant antes do limite e do
// slug, tudo na mesma transação (contagem e slug pela própria tx), uma nova tentativa só para conflito de slug.
// O comportamento real contra PostgreSQL está em controllers/campanhasCadastroConcorrencia.pgitest.ts.

const p = prisma as any
const salvos: Record<string, unknown> = {}
let eventos: string[] = []
let opcoes: any
let falhas: unknown[] = []
let total = 0
const conflito = (target: unknown) => new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: 'test', meta: { target } })
const TRIAL = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 3 }
const tenant = (plano: unknown): any => ({ id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano, plano_downgrade: null })

beforeEach(() => {
  for (const m of ['campanha', '$transaction', '$executeRaw']) salvos[m] = p[m]
  eventos = []; opcoes = undefined; falhas = []; total = 0
  const tx = {
    // set_config do lock_timeout (OPS-001) não é "lock": só a instrução do advisory lock entra na sequência
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (s: any, chave: string) => { if (String(s.join('?')).includes('pg_advisory_xact_lock')) eventos.push(`lock:${chave}`); return 0 },
    campanha: {
      findFirst: async (a: any) => { eventos.push(`slug?${a.where.slug}`); return null },
      count: async () => { eventos.push('count-tx'); return total },
    },
  }
  p.campanha = { count: async () => { eventos.push('count-GLOBAL'); return 0 }, findFirst: async () => { eventos.push('slug-GLOBAL'); return null } }
  p.$transaction = async (fn: any, o: any) => { opcoes = o; eventos.push('tx'); return fn(tx) }
})
afterEach(() => { for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const inserir = async (_tx: unknown, slug: string) => { eventos.push(`insert:${slug}`); const f = falhas.shift(); if (f) throw f; return { slug } }

describe('cadastrarCampanhaNoLimite', () => {
  test('ordem: tx, lock do tenant, limite, slug, insert — contagem e slug pela transação, nunca pelo cliente global', async () => {
    const r = await cadastrarCampanhaNoLimite('tA', tenant(TRIAL), 'Nova Campanha', inserir)
    assert.deepEqual(r, { resultado: 'cadastrada', campanha: { slug: 'nova-campanha' } })
    assert.deepEqual(eventos, ['tx', 'lock:campanha_duplicar:tA', 'count-tx', 'slug?nova-campanha', 'insert:nova-campanha'])
    assert.deepEqual([opcoes.isolationLevel, opcoes.maxWait, opcoes.timeout], ['ReadCommitted', 10_000, 15_000])
  })

  test('trial no limite: devolve o motivo atual e não insere', async () => {
    total = 3
    const r = await cadastrarCampanhaNoLimite('tA', tenant(TRIAL), 'X', inserir)
    assert.deepEqual(r, { resultado: 'limite_atingido', motivo: 'Limite do teste grátis atingido. Seu plano permite até 3 campanhas durante o período gratuito.' })
    assert.ok(!eventos.some(e => e.startsWith('insert') || e.startsWith('slug')))
  })

  test('plano pago ou sem plano: não conta, mas continua serializado pelo lock', async () => {
    for (const plano of [null, { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 1 }]) {
      eventos = []
      const r = await cadastrarCampanhaNoLimite('tB', tenant(plano), 'Y', inserir)
      assert.equal(r.resultado, 'cadastrada')
      assert.deepEqual(eventos, ['tx', 'lock:campanha_duplicar:tB', 'slug?y', 'insert:y'])
    }
  })

  test('uma nova tentativa, e só uma, para conflito de slug', async () => {
    falhas = [conflito(['tenant_id', 'slug'])]
    assert.equal((await cadastrarCampanhaNoLimite('tA', tenant(null), 'Z', inserir)).resultado, 'cadastrada')
    assert.equal(eventos.filter(e => e === 'tx').length, 2)
    eventos = []; falhas = [conflito(['tenant_id', 'slug']), conflito('campanhas_tenant_id_slug_key')]
    await assert.rejects(cadastrarCampanhaNoLimite('tA', tenant(null), 'Z', inserir), (e: any) => e.code === 'P2002')
    assert.equal(eventos.filter(e => e === 'tx').length, 2)
  })

  test('outros erros sobem sem nova tentativa', async () => {
    for (const erro of [conflito(['tenant_id', 'identificador']), new Error('falha')]) {
      eventos = []; falhas = [erro]
      await assert.rejects(cadastrarCampanhaNoLimite('tA', tenant(null), 'Z', inserir), e => e === erro)
      assert.equal(eventos.filter(e => e === 'tx').length, 1)
    }
  })
})
