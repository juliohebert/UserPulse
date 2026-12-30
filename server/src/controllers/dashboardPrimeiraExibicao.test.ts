import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { buscarPrimeiraExibicao, wherePrimeiraExibicao, buscarPrimeiroInicioTour, wherePrimeiroInicioTour } from './dashboard'
import router from '../routes/dashboard'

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

describe('primeiro início de tour (ONB-UX01)', () => {
  let salvoTour: unknown
  beforeEach(() => { salvoTour = p.eventoTour })
  afterEach(() => { p.eventoTour = salvoTour })

  test('consulta só início, do tenant autenticado, sem contas internas, e só id/nome/data', async () => {
    let consulta: any
    p.eventoTour = { findFirst: async (a: any) => { consulta = a; return { criado_em: new Date('2026-03-01T09:00:00Z'), tour: { id: 't1', titulo: 'Guia' } } } }
    const r: any = { status() { return r }, json(b: unknown) { r.body = b; return r } }
    await buscarPrimeiroInicioTour({ adminUser: { tenant_id: 'A' }, query: { tenant_id: 'B' } } as any, r)
    assert.deepEqual(consulta.where, wherePrimeiroInicioTour('A'))
    assert.deepEqual(consulta.where.AND[0], { tipo_evento: 'inicio', tour: { tenant_id: 'A' } })
    assert.ok(JSON.stringify(consulta.where).includes('SUPER_USUARIO'))
    assert.deepEqual(consulta.select, { criado_em: true, tour: { select: { id: true, titulo: true } } })
    assert.deepEqual(r.body, { primeiro: { criado_em: new Date('2026-03-01T09:00:00Z'), tour: { id: 't1', nome: 'Guia' } } })
  })

  test('rota exige TOURS:VISUALIZAR; acesso a Campanhas não basta', () => {
    const camada = (router as any).stack.find((c: any) => c.route?.path === '/primeiro-inicio-tour')
    const guard = camada.route.stack[0].handle
    const tentar = (nivelTours: string) => {
      let status = 200; let seguiu = false
      const res: any = { status(c: number) { status = c; return res }, json() { return res } }
      const adminUser = { role: 'VIEWER', permissoes_personalizadas: true, permissoes: [{ modulo: 'CAMPANHAS', nivel: 'GERENCIAR' }, { modulo: 'TOURS', nivel: nivelTours }] }
      guard({ adminUser }, res, () => { seguiu = true })
      return [status, seguiu]
    }
    assert.deepEqual(tentar('NENHUM'), [403, false])
    assert.deepEqual(tentar('VISUALIZAR'), [200, true])
  })
})
