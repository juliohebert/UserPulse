import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import router from '../routes/campanhas'
import { reordenar } from './campanhas'

// REF-009 — CARACTERIZAÇÃO de POST /api/campanhas/reordenar (ARQ-002/M7d), escrita ANTES de extrair o
// fluxo de controllers/campanhas.ts. Fixa status, corpo e todas as operações Prisma na ORDEM, inclusive
// o que entra na $transaction. Sem banco: rollback real é provado em campanhasReordenacao.pgitest.ts.
// Regerar SÓ se a regra mudar: CARACTERIZACAO_GERAR=1 npx tsx --test <este arquivo>

const p = prisma as any
let salvos: { campanha: unknown; tx: unknown }
const errOriginal = console.error
beforeEach(() => { salvos = { campanha: p.campanha, tx: p.$transaction }; console.error = () => undefined })
afterEach(() => {
  console.error = errOriginal
  Object.defineProperty(p, 'campanha', { value: salvos.campanha, configurable: true, writable: true })
  Object.defineProperty(p, '$transaction', { value: salvos.tx, configurable: true, writable: true })
})

const C = (id: string, extra: Record<string, unknown> = {}) => ({
  id, sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null, gatilho: 'ao_abrir_tela', evento: null, regras: [], ...extra,
})
const URL_ = (url: string, extra: Record<string, unknown> = {}) => ({ modo_identificacao: 'url_contem', tela: null, url_contem: url, data_cy: null, ...extra })
interface Cenario { nome: string; ids?: unknown; status?: string; solicitadas?: any[]; grupo?: any[]; falha?: 'busca' | 'grupo' | 'update' | 'tx' }

const G = [C('a'), C('b'), C('c')]
const CENARIOS: Cenario[] = [
  { nome: 'sucesso: inverte a ordem', ids: ['c', 'b', 'a'], solicitadas: G, grupo: [...G, C('x', { tela: 'outra' })] },
  { nome: 'sucesso: grupo de um', ids: ['a'], solicitadas: [C('a')], grupo: [C('a')] },
  { nome: 'sucesso: segunda chave comum é a que bate', ids: ['a', 'b'], solicitadas: [C('a', { regras: [URL_('/1'), URL_('/2')] }), C('b', { regras: [URL_('/1'), URL_('/2')] })], grupo: [C('a', { regras: [URL_('/1'), URL_('/2')] }), C('b', { regras: [URL_('/1'), URL_('/2')] }), C('z', { regras: [URL_('/1')] })] },
  { nome: 'sucesso: apos_evento', ids: ['b', 'a'], solicitadas: [C('a', { gatilho: 'apos_evento', evento: 'e' }), C('b', { gatilho: 'apos_evento', evento: 'e' })], grupo: [C('a', { gatilho: 'apos_evento', evento: 'e' }), C('b', { gatilho: 'apos_evento', evento: 'e' }), C('c')] },
  { nome: 'tenant SUSPENDED', ids: ['a'], status: 'SUSPENDED' },
  { nome: 'tenant CANCELED', ids: ['a'], status: 'CANCELED' },
  { nome: 'ids ausente' },
  { nome: 'ids vazio', ids: [] },
  { nome: 'ids não lista', ids: 'a' },
  { nome: 'id não string', ids: ['a', 1] },
  { nome: 'id em branco', ids: ['a', '  '] },
  { nome: 'id de outro tenant ou inexistente', ids: ['a', 'z'], solicitadas: [C('a')] },
  { nome: 'id duplicado (busca devolve menos)', ids: ['a', 'a'], solicitadas: [C('a')] },
  { nome: 'sem chave comum', ids: ['a', 'b'], solicitadas: [C('a'), C('b', { tela: 'outra' })] },
  { nome: 'grupo incompleto', ids: ['a', 'b'], solicitadas: [C('a'), C('b')], grupo: G },
  { nome: 'erro na primeira busca', ids: ['a'], falha: 'busca' },
  { nome: 'erro na busca do grupo', ids: ['a'], solicitadas: [C('a')], falha: 'grupo' },
  { nome: 'erro no segundo update', ids: ['c', 'b', 'a'], solicitadas: G, grupo: G, falha: 'update' },
  { nome: 'erro no commit', ids: ['c', 'b', 'a'], solicitadas: G, grupo: G, falha: 'tx' },
]

async function executar(c: Cenario) {
  const chamadas: unknown[] = []
  let buscas = 0
  let updates = 0
  p.campanha = {
    findMany: async (args: unknown) => {
      chamadas.push(['findMany', args])
      const n = ++buscas
      if ((c.falha === 'busca' && n === 1) || (c.falha === 'grupo' && n === 2)) throw new Error('falha')
      return (n === 1 ? c.solicitadas : c.grupo) ?? []
    },
    // como no Prisma, update devolve uma promessa que a $transaction em lote consome
    update: (args: unknown) => {
      chamadas.push(['update', args])
      const r = c.falha === 'update' && ++updates === 2 ? Promise.reject(new Error('falha')) : Promise.resolve({})
      r.catch(() => undefined)
      return r
    },
  }
  p.$transaction = async (ops: Promise<unknown>[], ...resto: unknown[]) => {
    chamadas.push(['$transaction', Array.isArray(ops), ops.length, resto])
    const r = await Promise.all(ops)
    if (c.falha === 'tx') throw new Error('falha')
    return r
  }
  const out: { code: number; body: any } = { code: 200, body: undefined }
  const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
  await reordenar({ body: { ids: c.ids }, adminUser: { tenant_id: 'tenantA', tenant: { id: 'tenantA', status: c.status ?? 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null } } } as any, res)
  return { ...out, chamadas }
}

describe('reordenar: status, corpo e operações Prisma idênticos', () => {
  test(`${CENARIOS.length} cenários`, async () => {
    const saida = []
    for (const c of CENARIOS) saida.push([c.nome, await executar(c)])
    const h = createHash('sha256').update(JSON.stringify(saida)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h}`, saida.map(([n, r]: any) => `\n${r.code} ${n} ${JSON.stringify(r.body)}`).join(''))
    assert.equal(h, GOLDEN)
  })

  test('RBAC: a rota exige escrita de conteúdo antes do handler', () => {
    const camada = (router as any).stack.find((l: any) => l.route?.path === '/reordenar')
    const [guard, handler] = camada.route.stack.map((s: any) => s.handle)
    assert.equal(camada.route.stack.length, 2)
    assert.equal(handler, reordenar)
    let code = 0
    let passou = false
    guard({ adminUser: { role: 'VIEWER', permissoes_personalizadas: false, permissoes: [] } }, { status: (s: number) => { code = s; return { json: () => undefined } } }, () => { passou = true })
    assert.deepEqual([code, passou], [403, false])
  })
})

const GOLDEN = 'a1928a8d6735bff593fd909d69c567759a6edf48c1be8916ca0b761605361c6e'
