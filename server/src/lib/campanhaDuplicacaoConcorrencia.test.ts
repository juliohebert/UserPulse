import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { duplicarCampanha } from './campanhaDuplicacao'

// BUG-001 — contrato da duplicação sob concorrência, sem banco: lock por tenant antes do limite e do slug, dentro
// da transação; UMA nova tentativa só para conflito de slug; nenhuma para outros erros. O comportamento real contra
// PostgreSQL está em controllers/campanhasDuplicacaoConcorrencia.pgitest.ts.

const p = prisma as any
const salvos: Record<string, unknown> = {}
let eventos: string[] = []
let opcoes: any
let falhasCreate: unknown[] = []
const ORIGINAL = { id: 'o', tenant_id: 'tA', nome_interno: 'Base', titulo: 'T', destaques: [], conteudos: [], regras: [], descricao_rich: null, observacao_categorias: null, data_inicio: null, data_fim: null }
const conflito = (target: unknown) => new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: 'test', meta: { target } })

beforeEach(() => {
  for (const m of ['campanha', '$transaction', '$executeRaw']) salvos[m] = p[m]
  eventos = []; opcoes = undefined; falhasCreate = []
  const tx = {
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (s: any, chave: string) => { if (String(s.join('?')).includes('pg_advisory_xact_lock')) eventos.push(`lock:${chave}`); return 0 },
    campanha: {
      findFirst: async (a: any) => { if (a.where.slug !== undefined) { eventos.push(`slug?${a.where.slug}`); return null } return ORIGINAL },
      count: async () => { eventos.push('count'); return 0 },
      create: async (a: any) => { eventos.push(`create:${a.data.slug}`); const f = falhasCreate.shift(); if (f) throw f; return { id: 'copia' } },
    },
  }
  p.campanha = { findFirst: async () => { eventos.push('busca-original'); return ORIGINAL }, count: async () => { eventos.push('count'); return 0 } }
  p.$transaction = async (fn: any, o: any) => { opcoes = o; eventos.push('tx'); return fn(tx) }
})
afterEach(() => { for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const TRIAL = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 5 }
const tenant = (plano: unknown): any => ({ id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano, plano_downgrade: null })

describe('duplicarCampanha: concorrência', () => {
  test('busca fora da transação; dentro dela o lock do tenant vem antes do limite, do slug e do create', async () => {
    const r = await duplicarCampanha('o', 'tA', tenant(TRIAL))
    assert.equal(r.resultado, 'duplicada')
    assert.deepEqual(eventos, ['busca-original', 'tx', 'lock:campanha_duplicar:tA', 'count', 'slug?copia-de-base', 'create:copia-de-base'])
    assert.deepEqual([opcoes.isolationLevel, opcoes.maxWait, opcoes.timeout], ['ReadCommitted', 10_000, 15_000])
  })

  test('o lock é por tenant (chave inclui o tenant), nunca global', async () => {
    await duplicarCampanha('o', 'tB', tenant(null))
    assert.ok(eventos.includes('lock:campanha_duplicar:tB'))
    assert.ok(!eventos.includes('lock:campanha_duplicar:tA'))
  })

  test('uma nova tentativa, e só uma, quando o slug conflita com uma escrita fora da duplicação', async () => {
    falhasCreate = [conflito(['tenant_id', 'slug'])]
    const r = await duplicarCampanha('o', 'tA', tenant(null))
    assert.equal(r.resultado, 'duplicada')
    assert.equal(eventos.filter(e => e === 'tx').length, 2)
    assert.equal(eventos.filter(e => e.startsWith('lock:')).length, 2)

    eventos = []; falhasCreate = [conflito(['tenant_id', 'slug']), conflito('campanhas_tenant_id_slug_key')]
    await assert.rejects(duplicarCampanha('o', 'tA', tenant(null)), (e: any) => e.code === 'P2002')
    assert.equal(eventos.filter(e => e === 'tx').length, 2)
  })

  test('outros erros (outra restrição única, falha genérica) sobem sem nova tentativa', async () => {
    for (const erro of [conflito(['tenant_id', 'identificador']), new Error('falha'), new Prisma.PrismaClientKnownRequestError('x', { code: 'P2003', clientVersion: 'test' })]) {
      eventos = []; falhasCreate = [erro]
      await assert.rejects(duplicarCampanha('o', 'tA', tenant(null)), e => e === erro)
      assert.equal(eventos.filter(e => e === 'tx').length, 1)
    }
  })

  test('campanha inexistente no tenant: não abre transação nem toma lock', async () => {
    p.campanha = { findFirst: async () => null }
    const r = await duplicarCampanha('o', 'tA', tenant(null))
    assert.equal(r.resultado, 'nao_encontrada')
    assert.deepEqual(eventos, [])
  })
})
