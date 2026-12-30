import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { listar } from './campanhas'
import { statusTemporalCampanha } from '../lib/campanhaListagem'
import { getStatus } from '../../../web/src/pages/campanhas/campanhaForm.utils'
import { STATUS_LABEL } from '../../../web/src/pages/campanhas/campanhaStatusCopy'
import { agruparCampanhasConcorrentes } from '../../../web/src/pages/campanhas/grupoConcorrente'

// PERFORMANCE-02 — GET /campanhas?page=&pageSize=, sem banco. O oráculo é o filtro/ordenação que a tela
// fazia sobre o array integral.

const p = prisma as any
let original: unknown
let fixture: any[] = []
let consultas: any[] = []

const PASSADO = new Date('2000-01-01T00:00:00Z')
const FUTURO = new Date('2999-01-01T00:00:00Z')
const NOMES = ['Ação', 'acao', 'Álbum', 'Zebra', 'item 2', 'item 10', 'ITEM 1']

// `i` menor = mais recente.
function campanha(tenant: string, i: number) {
  return {
    id: `${tenant}-${String(i).padStart(4, '0')}`, tenant_id: tenant, slug: `aviso-${i}`,
    nome_interno: `${NOMES[i % NOMES.length]} ${i % 3}`, titulo: `Título ${tenant} ${i}`,
    tipo: ['comunicado', 'melhoria', 'pesquisa'][i % 3], sistema: i % 2 ? 'ERP' : 'CRM', tela: `tela-${i}`,
    status: ['ATIVA', 'ATIVA', 'ATIVA', 'INATIVA', 'RASCUNHO'][i % 5],
    data_inicio: i % 5 === 1 ? FUTURO : null, data_fim: i % 5 === 2 ? PASSADO : null,
    gatilho: 'ao_abrir_tela', evento: null, modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null,
    criado_em: new Date(Date.UTC(2026, 0, 1) - i * 60_000), descricao: 'x'.repeat(500),
    _count: { feedbacks: i % 4 },
    conteudos: [{ id: `c${i}`, ordem: 1, descricao: 'y'.repeat(300) }],
    regras: [] as any[],
  }
}

const escolher = (c: any, select: any) => Object.fromEntries(Object.keys(select).map(k => [k, c[k]]))

beforeEach(() => {
  original = p.campanha
  consultas = []
  p.campanha = {
    findMany: async (args: any) => {
      consultas.push(args)
      const linhas = fixture
        .filter(c => c.tenant_id === args.where.tenant_id && (!args.where.id || args.where.id.in.includes(c.id)))
        .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())
      // Página completa volta fora de ordem, como um IN sem orderBy pode voltar.
      if (args.where.id) linhas.reverse()
      return linhas.map(c => (args.select ? escolher(c, args.select) : c))
    },
  }
})
afterEach(() => { p.campanha = original })

async function chamar(tenantId: string, query: Record<string, string> = {}) {
  let corpo = ''
  const res = { status() { return res }, json(b: unknown) { corpo = JSON.stringify(b) } }
  await listar({ query, adminUser: { tenant_id: tenantId } } as unknown as Request, res as unknown as Response)
  return { dados: JSON.parse(corpo) as any, bytes: Buffer.byteLength(corpo) }
}

const COLLATOR = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })
function esperado(lista: any[], q: Record<string, string>) {
  const valor = (c: any) => ({
    campanha: c.nome_interno, tipo: c.tipo, sistema: `${c.sistema} ${c.tela}`,
    status: STATUS_LABEL[getStatus(c)], respostas: c._count.feedbacks,
  } as Record<string, string | number>)[q.sortKey]
  const filtradas = lista.filter(c =>
    (!q.busca || `${c.nome_interno} ${c.titulo}`.toLowerCase().includes(q.busca.trim().toLowerCase()))
    && (!q.status || q.status === 'todas' || getStatus(c) === q.status)
    && (!q.tipo || c.tipo === q.tipo)
    && (!q.sistema || c.sistema === q.sistema)
    && (q.respostas !== 'com' || c._count.feedbacks > 0)
    && (q.respostas !== 'sem' || c._count.feedbacks === 0))
  if (q.sortKey) filtradas.sort((a, b) => {
    const va = valor(a), vb = valor(b)
    const r = typeof va === 'number' ? va - (vb as number) : COLLATOR.compare(String(va), String(vb))
    return q.sortDirection === 'asc' ? r : -r
  })
  return filtradas.map(c => c.id)
}

const CONSULTAS: Record<string, string>[] = [
  {},
  { status: 'ativa' }, { status: 'agendada' }, { status: 'encerrada' }, { status: 'inativa' }, { status: 'rascunho' },
  { busca: ' AÇÃO ' }, { busca: 'acao' }, { busca: 'inexistente' },
  { tipo: 'pesquisa', sistema: 'CRM', respostas: 'com' }, { respostas: 'sem' },
  ...['campanha', 'tipo', 'sistema', 'status', 'respostas'].flatMap(sortKey =>
    ['asc', 'desc'].map(sortDirection => ({ sortKey, sortDirection }))),
  { status: 'ativa', sortKey: 'campanha', sortDirection: 'desc' },
]

describe('GET /campanhas paginado', () => {
  for (const n of [0, 1, 5, 100, 1000]) {
    test(`${n} campanhas em 2 tenants: mesmas linhas e ordem do cálculo no cliente`, async t => {
      fixture = ['A', 'B'].flatMap(tenant => Array.from({ length: n }, (_, i) => campanha(tenant, i)))
      for (const tenant of ['A', 'B']) {
        const legado = await chamar(tenant)
        assert.ok(Array.isArray(legado.dados), 'sem page/pageSize segue o array')
        for (const q of CONSULTAS) {
          const ids = esperado(legado.dados, q)
          const totalPaginas = Math.max(1, Math.ceil(ids.length / 10))
          for (const page of new Set([1, 2, totalPaginas, totalPaginas + 1])) {
            consultas = []
            const { dados } = await chamar(tenant, { ...q, page: String(page), pageSize: '10' })
            const daPagina = ids.slice((page - 1) * 10, page * 10)
            assert.deepEqual(dados.items.map((c: any) => c.id), daPagina, `${JSON.stringify(q)} p${page}`)
            assert.deepEqual([dados.total, dados.total_pages, dados.page, dados.per_page], [ids.length, totalPaginas, page, 10])
            assert.equal(consultas.length, daPagina.length ? 2 : 1)
            assert.ok(consultas.every(c => c.where.tenant_id === tenant))
          }
        }
        const { dados, bytes } = await chamar(tenant, { page: '1', pageSize: '10' })
        assert.deepEqual(dados.resumo, {
          total: n,
          ativas: legado.dados.filter((c: any) => getStatus(c) === 'ativa').length,
          respostas: legado.dados.reduce((s: number, c: any) => s + c._count.feedbacks, 0),
          tem_concorrentes: false,
        })
        assert.deepEqual(dados.sistemas, [...new Set(legado.dados.map((c: any) => c.sistema))])
        if (n > 10) assert.ok(bytes < legado.bytes)
        const leitura = Buffer.byteLength(JSON.stringify(fixture.filter(c => c.tenant_id === tenant)
          .map(c => escolher(c, consultas[0].select))))
        t.diagnostic(`tenant ${tenant}, n=${n}: legado ${legado.bytes} B, pagina ${bytes} B, leitura leve do banco ${leitura} B`)
      }
    })
  }

  test('concorrentes em páginas diferentes: o resumo avisa e o array integral traz o grupo inteiro', async () => {
    const lista = Array.from({ length: 30 }, (_, i) => campanha('A', i * 5)) // todas ATIVA vigentes
    lista[0].regras = [{ modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: 'x' }]
    lista[29].regras = [{ modo_identificacao: 'data_cy', tela: null, url_contem: null, data_cy: 'x' }]
    lista[29].sistema = lista[0].sistema
    // Mesma chave em outro tenant ou fora da vigência não conta.
    fixture = [...lista, { ...lista[0], id: 'B-x', tenant_id: 'B' }]
    const { dados } = await chamar('A', { page: '1', pageSize: '10' })
    assert.equal(dados.resumo.tem_concorrentes, true)
    assert.ok(!dados.items.some((c: any) => c.id === lista[29].id))
    const grupos = agruparCampanhasConcorrentes((await chamar('A')).dados)
    assert.deepEqual(grupos.map(g => g.campanhas.map(c => c.id)), [[lista[0].id, lista[29].id]])
    assert.equal((await chamar('B', { page: '1' })).dados.resumo.tem_concorrentes, false)
    lista[29].status = 'INATIVA'
    assert.equal((await chamar('A', { page: '1' })).dados.resumo.tem_concorrentes, false)
  })

  test('status nas fronteiras de vigência igual ao da tela', t => {
    const agora = new Date('2026-06-15T12:00:00.000Z')
    t.mock.timers.enable({ apis: ['Date'], now: agora.getTime() })
    const datas = [null, new Date(agora.getTime() - 1), new Date(agora.getTime()), new Date(agora.getTime() + 1)]
    for (const status of ['RASCUNHO', 'ATIVA', 'INATIVA'] as const) {
      for (const data_inicio of datas) {
        for (const data_fim of datas) {
          const c = { status, data_inicio, data_fim }
          const naTela = getStatus({ status, data_inicio: data_inicio?.toISOString() ?? null, data_fim: data_fim?.toISOString() ?? null })
          assert.equal(statusTemporalCampanha(c, agora), naTela, JSON.stringify(c))
        }
      }
    }
  })
})
