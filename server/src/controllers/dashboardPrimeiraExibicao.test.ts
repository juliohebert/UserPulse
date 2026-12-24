import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { buscarPrimeiraExibicao, wherePrimeiraExibicao } from './dashboard'

// ONB-01 — marco "primeira exibição registrada". Sem banco: eventoCampanha é uma lista em memória que aplica do `where`
// só o que importa para a regra (tipo_evento e tenant da campanha dona) e a ordenação pedida; o restante do where
// (exclusão de SUPER_USUARIO) é verificado estruturalmente.

const p = prisma as any
const salvo = p.eventoCampanha
const errOriginal = console.error
let eventos: any[] = []
let consultas: any[] = []

const ev = (tenant: string, tipo: string, criado: string, nome = 'Camp') => ({ tenant, tipo_evento: tipo, criado_em: new Date(criado), campanha: { id: `c-${tenant}-${nome}`, nome_interno: nome } })

beforeEach(() => {
  eventos = []; consultas = []
  console.error = () => undefined
  p.eventoCampanha = {
    findFirst: async (a: any) => {
      consultas.push(a)
      const achados = eventos
        .filter(e => e.tipo_evento === a.where.AND[0].tipo_evento && e.tenant === a.where.AND[0].campanha.tenant_id)
        .sort((x, y) => x.criado_em.getTime() - y.criado_em.getTime())
      return achados[0] ? { criado_em: achados[0].criado_em, campanha: achados[0].campanha } : null
    },
  }
})
afterEach(() => { p.eventoCampanha = salvo; console.error = errOriginal })

async function chamar(tenantId: string) {
  const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }
  await buscarPrimeiraExibicao({ adminUser: { tenant_id: tenantId } } as any, r)
  return r
}

describe('primeira exibição registrada (ONB-01)', () => {
  test('sem nenhum evento: primeira é null (estado "sem exibição registrada")', async () => {
    const r = await chamar('A')
    assert.deepEqual([r.code, r.body], [200, { primeira: null }])
  })

  test('só eventos que não são visualizacao não contam como exibição', async () => {
    eventos = [ev('A', 'clique_cta', '2026-01-01T10:00:00Z'), ev('A', 'dispensa', '2026-01-01T11:00:00Z')]
    assert.deepEqual((await chamar('A')).body, { primeira: null })
  })

  test('devolve a visualizacao mais antiga, com data e nome da campanha', async () => {
    eventos = [ev('A', 'visualizacao', '2026-03-02T10:00:00Z', 'Tarde'), ev('A', 'visualizacao', '2026-03-01T09:00:00Z', 'Cedo')]
    const r = await chamar('A')
    assert.equal(r.code, 200)
    assert.deepEqual(r.body, { primeira: { criado_em: new Date('2026-03-01T09:00:00Z'), campanha: { id: 'c-A-Cedo', nome: 'Cedo' } } })
  })

  test('isolamento de tenant: exibição de outro tenant não vale e o where leva o tenant autenticado', async () => {
    eventos = [ev('B', 'visualizacao', '2026-03-01T09:00:00Z', 'DeB')]
    assert.deepEqual((await chamar('A')).body, { primeira: null })
    assert.equal((await chamar('B')).body.primeira.campanha.nome, 'DeB')
    assert.equal(consultas[0].where.AND[0].campanha.tenant_id, 'A')
  })

  test('contas internas SUPER_USUARIO ficam fora do marco', () => {
    assert.ok(JSON.stringify(wherePrimeiraExibicao('A')).includes('SUPER_USUARIO'))
  })
})
