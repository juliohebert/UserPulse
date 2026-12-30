import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { listar } from './jornadas'

// PERFORMANCE-03 — GET /jornadas?page=&pageSize=, sem banco. O oráculo é o filtro/ordenação que a tela
// fazia sobre o array integral.

const p = prisma as any
let original: unknown
let fixture: any[] = []
let consultas: any[] = []

const NOMES = ['Ação', 'acao', 'Álbum', 'Zebra', 'item 2', 'item 10', 'ITEM 1']
const COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

// `i` menor = mais recente.
function jornada(tenant: string, i: number) {
  return {
    id: `${tenant}-${String(i).padStart(4, '0')}`, tenant_id: tenant, slug: `trilha-${i}`,
    titulo: `${NOMES[i % NOMES.length]} ${i % 3}`, descricao: 'x'.repeat(200), ativo: i % 3 !== 0,
    atualizado_em: new Date(Date.UTC(2026, 0, 1) + (i % 11) * 60_000),
    criado_em: new Date(Date.UTC(2026, 0, 1) - i * 60_000), sistema: null,
    blocos: Array.from({ length: i % 3 }, () => ({ _count: { etapas: i % 4 } })),
  }
}

const etapas = (j: any) => j.blocos.reduce((s: number, b: any) => s + b._count.etapas, 0)

beforeEach(() => {
  original = p.jornada
  consultas = []
  p.jornada = {
    findMany: async (args: any) => {
      consultas.push(args)
      const ids = args.where.id?.in
      const linhas = fixture
        .filter(j => j.tenant_id === args.where.tenant_id && (!ids || ids.includes(j.id)))
        .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())
      return args.select ? linhas.map(j => Object.fromEntries(Object.keys(args.select).map(k => [k, (j as any)[k]]))) : linhas
    },
  }
})
afterEach(() => { p.jornada = original })

async function chamar(query: Record<string, string>, tenant = 't1') {
  let corpo: any
  const res = { status: () => res, json: (c: any) => { corpo = c } } as unknown as Response
  await listar({ query, adminUser: { tenant_id: tenant } } as unknown as Request, res)
  return corpo
}

const popular = (n: number) => { fixture = [...Array(n)].flatMap((_, i) => [jornada('t1', i), jornada('t2', i)]) }

describe('GET /jornadas paginado', () => {
  for (const n of [0, 1, 5, 100, 1000]) {
    test(`${n} jornadas: página, totais e resumo do próprio tenant`, async () => {
      popular(n)
      const doTenant = fixture.filter(j => j.tenant_id === 't1')
      const r = await chamar({ page: '1', pageSize: '10' })
      assert.deepEqual(r.items.map((j: any) => j.id), doTenant.slice(0, 10).map(j => j.id))
      assert.equal(r.total, n)
      assert.equal(r.total_pages, Math.max(1, Math.ceil(n / 10)))
      const ativas = doTenant.filter(j => j.ativo).length
      assert.deepEqual(r.resumo, { total: n, ativas, inativas: n - ativas, etapas: doTenant.reduce((s, j) => s + etapas(j), 0) })
      assert.ok(consultas.every(c => c.where.tenant_id === 't1'))
      assert.ok((consultas[1]?.where.id.in.length ?? 0) <= 10)
    })
  }

  test('filtros e ordenação são globais e iguais aos da tela antiga; resumo ignora filtros', async () => {
    popular(100)
    const doTenant = fixture.filter(j => j.tenant_id === 't1')
    const valor: Record<string, (j: any) => string | number> = {
      jornada: j => j.titulo, status: j => (j.ativo ? 'Ativa' : 'Inativa'), etapas, atualizado: j => j.atualizado_em.getTime(),
    }
    for (const busca of ['', ' ITEM ', 'trilha-1', '0 trilha']) for (const ativo of ['', 'true', 'false'])
      for (const filtroEtapas of ['', 'com', 'sem']) for (const sortKey of ['', ...Object.keys(valor)]) for (const sortDirection of ['asc', 'desc']) {
        const termo = busca.trim().toLowerCase()
        const esperado = doTenant.filter(j =>
          (!ativo || String(j.ativo) === ativo) &&
          (!filtroEtapas || (filtroEtapas === 'com') === etapas(j) > 0) &&
          `${j.titulo} ${j.slug}`.toLowerCase().includes(termo))
        if (sortKey) esperado.sort((a, b) => {
          const va = valor[sortKey](a), vb = valor[sortKey](b)
          const c = typeof va === 'number' ? va - (vb as number) : COLLATOR.compare(va, String(vb))
          return sortDirection === 'asc' ? c : -c
        })
        const query = { page: '2', pageSize: '7', busca, ativo, etapas: filtroEtapas, sortKey, sortDirection }
        const r = await chamar(query)
        assert.deepEqual(r.items.map((j: any) => j.id), esperado.slice(7, 14).map(j => j.id), JSON.stringify(query))
        assert.equal(r.total, esperado.length)
        assert.equal(r.resumo.total, 100)
      }
  })

  test('limites de page/pageSize, sortKey desconhecida e página além do fim', async () => {
    popular(1000)
    assert.equal((await chamar({ pageSize: '999' })).items.length, 100)
    const r = await chamar({ page: '-3', pageSize: 'abc', sortKey: 'toString' })
    assert.deepEqual([r.page, r.per_page, r.items[0].id], [1, 10, 't1-0000'])
    const fim = await chamar({ page: '999', pageSize: '10' })
    assert.deepEqual([fim.items, fim.total, fim.total_pages], [[], 1000, 100])
  })

  test('item paginado tem o mesmo formato do array legado, que segue integral', async () => {
    popular(100)
    const legado = await chamar({})
    assert.equal(legado.length, 100)
    assert.deepEqual((await chamar({ page: '1' })).items, legado.slice(0, 10))
    assert.deepEqual(legado[5]._count, { blocos: 2, etapas: 2 })
    assert.equal('blocos' in legado[5], false)
  })
})
