import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { atualizar as atualizarTour, criar as criarTour, duplicar as duplicarTour, importar as importarTour } from './tours'
import { atualizar as atualizarJornada } from './jornadas'

// Limites de Tours/Jornadas sob lock por tenant, com cliente falso (sem banco): a leitura FORA da transação ainda vê
// vaga e a de dentro já não vê. Concorrência real: limiteToursJornadas.pgitest.ts.

const p = prisma as any
const GLOBAIS = ['$transaction', 'tourGuiado', 'jornada', 'blocoJornada']
const salvos: Record<string, unknown> = {}
let eventos: string[] = []
let contagens: any[] = []

const CARIMBO = new Date('2026-01-01T00:00:00.000Z')
const tour = {
  id: 'r1', tenant_id: 'tA', titulo: 'T', slug: 't', sistema: 'erp', modo_identificacao: 'sistema_tela', tela: 'home',
  data_cy: null, url_contem: null, ativo: false, permite_autonomo: true, permite_jornada: true, publico_geral: true,
  gatilhos: [{ tipo: 'manual' }],frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: null, prioridade: 0,
  segmentacao_regras: null, atualizado_em: CARIMBO, passos: [{ ordem: 0, titulo: 'P', seletor: 'a', navegacao: null }],
}
const jornada = { id: 'r1', tenant_id: 'tA', titulo: 'J', sistema_id: null, ativo: false, atualizado_em: CARIMBO }

function instalar(noLock: number, versaoNoLock = CARIMBO) {
  eventos = []
  contagens = []
  const modelo = (nome: string, registro: any) => ({
    // Dentro da tx: releitura da versão ou busca de slug livre.
    findFirst: async ({ where }: any) => (where.slug ? null : { ...registro, atualizado_em: versaoNoLock }),
    count: async ({ where }: any) => { eventos.push(`count:${nome}`); contagens.push(where); return noLock },
    create: async () => { eventos.push('grava'); return { id: 'novo' } },
    update: async () => { eventos.push('grava'); return { id: 'r1' } },
    updateMany: async () => { eventos.push('grava'); return { count: 1 } },
  })
  const tx = {
    tourGuiado: modelo('tour', tour),
    jornada: modelo('jornada', jornada),
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (s: TemplateStringsArray, chave: string) => { if (s.join('?').includes('pg_advisory_xact_lock')) eventos.push(`lock:${chave}`) },
  }
  p.$transaction = async (fn: any) => fn(tx)
  p.tourGuiado = { findFirst: async () => tour, count: async () => 0 }
  p.jornada = { findFirst: async () => jornada, count: async () => 0 }
  p.blocoJornada = { findMany: async () => [{ titulo: 'B', ativo: true, etapas: [{ titulo: 'E', tipo: 'link', url: 'https://exemplo.invalid', ativo: true }] }] }
}

beforeEach(() => { for (const m of GLOBAIS) salvos[m] = p[m] })
afterEach(() => {
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

const plano = (extra: Record<string, unknown>) => ({ permite_tours: true, permite_jornadas: true, eh_plano_trial: false, limite_tours_ativos: 1, limite_jornadas_ativas: 1, ...extra })
const chamar = async (controlador: any, eh_plano_trial: boolean, body: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }
  const tenant = { status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: plano({ eh_plano_trial, ...extra }), plano_downgrade: null }
  await controlador({ adminUser: { tenant_id: 'tA', tenant }, query: {}, params: { id: 'r1' }, body }, r)
  return r
}
const LOCK = 'lock:campanha_duplicar:tA'

describe('cadastro de Tour: limite relido sob o lock por tenant', () => {
  for (const [nome, controlador, body] of [
    ['criar', criarTour, { titulo: 'T', sistema: 'erp' }],
    ['duplicar', duplicarTour, {}],
    ['importar', importarTour, { titulo: 'T', sistema: 'erp' }],
  ] as const) {
    test(`${nome}: vaga ocupada entre a checagem e o lock → 403 e nada gravado`, async () => {
      instalar(1)
      const r = await chamar(controlador, true, body)
      assert.equal(r.code, 403)
      assert.match(r.body.erro, /^Limite do teste grátis atingido/)
      assert.deepEqual(eventos, [LOCK, 'count:tour'])
      assert.deepEqual(contagens, [{ tenant_id: 'tA' }])
    })
    test(`${nome}: com vaga → lock, contagem e gravação`, async () => {
      instalar(0)
      assert.equal((await chamar(controlador, true, body)).code, 201)
      assert.deepEqual(eventos, [LOCK, 'count:tour', 'grava'])
    })
  }
})

for (const [nome, controlador, chave, mensagem] of [
  ['tour', atualizarTour, 'limite_tours_ativos', 'Limite de 1 tour(s) ativo(s) do plano atingido.'],
  ['jornada', atualizarJornada, 'limite_jornadas_ativas', 'Limite de 1 jornada(s) ativa(s) do plano atingido.'],
] as const) {
  describe(`reativar ${nome}`, () => {
    test('vaga ocupada entre a checagem e o lock → 403 antes de travar a linha', async () => {
      instalar(1)
      const r = await chamar(controlador, false, { ativo: true })
      assert.deepEqual([r.code, r.body.erro], [403, mensagem])
      assert.deepEqual(eventos, [LOCK, `count:${nome}`])
      assert.deepEqual(contagens, [{ tenant_id: 'tA', ativo: true, id: { not: 'r1' } }])
    })
    test('versão mudou antes do lock → 409, não "limite atingido"', async () => {
      instalar(1, new Date(CARIMBO.getTime() + 1))
      const r = await chamar(controlador, false, { ativo: true })
      assert.deepEqual([r.code, r.body.codigo], [409, 'EDICAO_CONCORRENTE'])
      assert.deepEqual(eventos, [LOCK])
    })
    test('limite nulo não conta; limite zero bloqueia', async () => {
      instalar(0)
      assert.equal((await chamar(controlador, false, { ativo: true }, { [chave]: null })).code, 200)
      assert.equal(eventos.includes(`count:${nome}`), false)
      instalar(0)
      assert.equal((await chamar(controlador, false, { ativo: true }, { [chave]: 0 })).code, 403)
      assert.equal(eventos.includes('grava'), false)
    })
  })
}
