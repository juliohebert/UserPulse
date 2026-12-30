import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { listar } from './campanhas'
import { resumoCampanhas } from '../../../web/src/utils/dashboard'

// PERFORMANCE-01 — GET /campanhas?visao=resumo (Dashboard e busca global), sem banco: o fake aplica where/select/include
// sobre uma fixture determinística. O resumo tem que produzir na tela o mesmo que a lista completa.

const p = prisma as any
let original: unknown
let fixture: any[] = []
let consultas: any[] = []

const PASSADO = new Date('2000-01-01T00:00:00Z')
const FUTURO = new Date('2999-01-01T00:00:00Z')
const STATUS = ['ATIVA', 'ATIVA', 'ATIVA', 'INATIVA', 'RASCUNHO']

// `i` menor = mais recente. Varia status, vigência, feedback habilitado e nº de respostas.
function campanha(tenant: string, i: number) {
  return {
    id: `${tenant}-${i}`, tenant_id: tenant, slug: `aviso-${i}`, nome_interno: `Ação ${tenant} ${i}`, titulo: `Título ${i}`,
    subtitulo: i % 2 ? null : 'Novo', tipo: 'comunicado', sistema: 'ERP', tela: `tela-${i % 7}`,
    status: STATUS[i % 5], data_inicio: i % 5 === 1 ? FUTURO : null, data_fim: i % 5 === 2 ? PASSADO : null,
    feedback_habilitado: i % 3 !== 0, atualizado_em: PASSADO, criado_em: new Date(Date.UTC(2026, 0, 1) - i * 60_000),
    descricao: 'x'.repeat(500), descricao_rich: null, segmentar_perfis: [], segmentar_dominios: [],
    _count: { feedbacks: i % 4 === 0 ? 0 : i % 4 },
    conteudos: [1, 2].map(ordem => ({ id: `${tenant}-${i}-c${ordem}`, ordem, titulo: 'Bloco', descricao: 'y'.repeat(300) })),
    regras: [{ id: `${tenant}-${i}-r`, ordem: 0, modo_identificacao: 'sistema_tela', sistema: 'ERP', tela: 'tela' }],
  }
}

function projetar(c: any, args: any) {
  if (args.select) return Object.fromEntries(Object.keys(args.select).map(k => [k, c[k]]))
  const { conteudos, regras, ...escalares } = c
  return { ...escalares, ...(args.include.conteudos && { conteudos }), ...(args.include.regras && { regras }) }
}

beforeEach(() => {
  original = p.campanha
  consultas = []
  p.campanha = {
    findMany: async (args: any) => {
      consultas.push(args)
      return fixture
        .filter(c => c.tenant_id === args.where.tenant_id)
        .sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())
        .map(c => projetar(c, args))
    },
  }
})
afterEach(() => { p.campanha = original })

// Devolve o que chegaria ao navegador (JSON serializado) e o tamanho em bytes.
async function chamar(tenantId: string, query: Record<string, string> = {}) {
  let corpo = ''
  const res = { status() { return res }, json(b: unknown) { corpo = JSON.stringify(b) } }
  await listar({ query, adminUser: { tenant_id: tenantId } } as unknown as Request, res as unknown as Response)
  return { lista: JSON.parse(corpo) as any[], bytes: Buffer.byteLength(corpo) }
}

// Mesmo filtro da Topbar (web/src/components/layout/Topbar.tsx): sensível a acento, ignora caixa, top 5.
const buscar = (lista: any[], q: string) => lista
  .filter(c => [c.nome_interno, c.titulo, c.subtitulo ?? '', c.slug, c.sistema, c.tela, c.tipo].some(v => v.toLowerCase().includes(q)))
  .slice(0, 5)
  .map(c => c.id)

describe('GET /campanhas?visao=resumo', () => {
  for (const n of [0, 1, 5, 100, 1000]) {
    test(`${n} campanhas: mesmos totais, alertas, recentes e busca; payload menor`, async t => {
      fixture = ['A', 'B'].flatMap(tenant => Array.from({ length: n }, (_, i) => campanha(tenant, i)))
      for (const tenant of ['A', 'B']) {
        consultas = []
        const completa = await chamar(tenant)
        const resumo = await chamar(tenant, { visao: 'resumo' })

        assert.equal(consultas.length, 2, 'um findMany por requisição')
        assert.deepEqual(consultas.map(c => c.where), [{ tenant_id: tenant }, { tenant_id: tenant }])
        assert.equal(resumo.lista.length, n)
        assert.ok(resumo.lista.every(c => c.id.startsWith(`${tenant}-`)))
        assert.deepEqual(resumo.lista.map(c => c.id), completa.lista.map(c => c.id))
        assert.deepEqual(resumoCampanhas(resumo.lista), resumoCampanhas(completa.lista))
        for (const q of ['', 'ação', 'acao', ' 1', 'tela-3', 'novo', 'comunicado', 'aviso-4', 'inexistente']) {
          assert.deepEqual(buscar(resumo.lista, q), buscar(completa.lista, q), q)
        }
        if (n) assert.ok(resumo.bytes < completa.bytes)
        t.diagnostic(`tenant ${tenant}, n=${n}: completa ${completa.bytes} B, resumo ${resumo.bytes} B`)
      }
    })
  }

  test('sem o parâmetro (ou com outro valor) a lista legada segue completa', async () => {
    fixture = [campanha('A', 0)]
    for (const query of [{}, { visao: 'outra' }]) {
      const [c] = (await chamar('A', query as Record<string, string>)).lista
      assert.deepEqual([c.descricao.length, c.conteudos.length, c.regras.length], [500, 2, 1])
    }
  })

  test('resumo não traz conteúdo, regras nem segmentação, e o tenant não vem da query', async () => {
    fixture = [campanha('A', 0), campanha('B', 0)]
    const { lista } = await chamar('A', { visao: 'resumo', tenant_id: 'B' })
    assert.deepEqual(lista.map(c => c.id), ['A-0'])
    assert.deepEqual(Object.keys(lista[0]).sort(), [
      '_count', 'atualizado_em', 'data_fim', 'data_inicio', 'feedback_habilitado', 'id', 'nome_interno', 'sistema',
      'slug', 'status', 'subtitulo', 'tela', 'tipo', 'titulo',
    ])
  })
})
