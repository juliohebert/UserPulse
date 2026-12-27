import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import prisma from '../lib/prisma'
import router from '../routes/campanhas'
import { reordenar } from './campanhas'

// REF-009 — CARACTERIZAÇÃO de POST /api/campanhas/reordenar (ARQ-002/M7d), escrita ANTES de extrair o
// fluxo de controllers/campanhas.ts. Fixa status, corpo e todas as operações Prisma na ORDEM, inclusive
// o que entra na $transaction. Sem banco: rollback real é provado em campanhasReordenacao.pgitest.ts.
// SEC-002 regerou GOLDEN (lock, transação interativa, confirmação do commit); CONTRATO não mudou.
// Regerar SÓ se a regra mudar: CARACTERIZACAO_GERAR=1 npx tsx --test <este arquivo>

const p = prisma as any
let salvos: { campanha: unknown; tx: unknown; raw: unknown }
const errOriginal = console.error
beforeEach(() => { salvos = { campanha: p.campanha, tx: p.$transaction, raw: p.$queryRaw }; console.error = () => undefined })
afterEach(() => {
  console.error = errOriginal
  Object.defineProperty(p, 'campanha', { value: salvos.campanha, configurable: true, writable: true })
  Object.defineProperty(p, '$transaction', { value: salvos.tx, configurable: true, writable: true })
  Object.defineProperty(p, '$queryRaw', { value: salvos.raw, configurable: true, writable: true })
})

const VERSAO = new Date('2100-01-01T00:00:00.000Z') // no futuro: o próximo carimbo é determinístico (+1 ms)
const C = (id: string, extra: Record<string, unknown> = {}) => ({
  id, sistema: 'erp', tela: 'home', modo_identificacao: 'sistema_tela', url_contem: null, data_cy: null, gatilho: 'ao_abrir_tela', evento: null, atualizado_em: VERSAO, regras: [], ...extra,
})
// CONS-02: os goldens fixam o fluxo de reordenação; o campo atualizado_em e `versoes` são conferidos à parte.
const semVersao = (k: string, v: unknown) => (k === 'atualizado_em' || k === 'versoes' ? undefined : v)
const G = [C('a'), C('b'), C('c')]
const URL_ = (url: string, extra: Record<string, unknown> = {}) => ({ modo_identificacao: 'url_contem', tela: null, url_contem: url, data_cy: null, ...extra })
interface Cenario { nome: string; ids?: unknown; status?: string; solicitadas?: any[]; grupo?: any[]; falha?: 'busca' | 'grupo' | 'update' | 'tx'; statusCommit?: string | null }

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
  p.$queryRaw = async (partes: TemplateStringsArray, ...valores: any[]) => {
    const texto = partes.join('?').replace(/\s+/g, ' ').trim()
    chamadas.push(['sql', texto, valores.map(v => v?.values ?? v)])
    if (texto.includes('txid_status')) return [{ status: c.statusCommit === undefined ? 'committed' : c.statusCommit }]
    return texto.includes('txid_current') ? [{ xid: '1' }] : []
  }
  p.$transaction = async (arg: any, ...resto: unknown[]) => {
    const interativa = typeof arg === 'function'
    chamadas.push(['$transaction', interativa ? 'interativa' : 'lote', resto.length ? resto : interativa ? [] : resto])
    const r = interativa ? await arg(p) : await Promise.all(arg)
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
    const h = createHash('sha256').update(JSON.stringify(saida, semVersao)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`GOLDEN ${h}`, saida.map(([n, r]: any) => `\n${r.code} ${n} ${JSON.stringify(r.body)}`).join(''))
    assert.equal(h, GOLDEN)
  })

  // Status, corpo, leituras e escritas, sem a moldura transacional: capturado no código anterior à
  // SEC-002 e inalterado por ela. O cenário de falha no 2º update fica de fora das escritas: em lote os
  // três eram montados de antemão; na transação interativa o terceiro nem chega a ser pedido.
  test('contrato HTTP, filtros e escritas iguais aos anteriores à SEC-002', async () => {
    const saida = []
    for (const c of CENARIOS) {
      const r = await executar(c)
      const ops = r.chamadas.filter((x: any) => x[0] === 'findMany' || (x[0] === 'update' && c.falha !== 'update'))
      saida.push([c.nome, r.code, r.body, ops])
    }
    const h = createHash('sha256').update(JSON.stringify(saida, semVersao)).digest('hex')
    if (process.env.CARACTERIZACAO_GERAR) console.log(`CONTRATO ${h}`)
    assert.equal(h, CONTRATO)
  })

  test('CONS-02: todo o grupo recebe carimbo crescente e a resposta devolve as versões gravadas', async () => {
    const r = await executar({ nome: 'x', ids: ['c', 'b', 'a'], solicitadas: G, grupo: G })
    const proximo = new Date(VERSAO.getTime() + 1)
    assert.deepEqual(r.body, { ok: true, versoes: [{ id: 'c', atualizado_em: proximo, prioridade: 3 }, { id: 'b', atualizado_em: proximo, prioridade: 2 }, { id: 'a', atualizado_em: proximo, prioridade: 1 }] })
    assert.deepEqual(r.chamadas.filter((x: any) => x[0] === 'update').map((x: any) => x[1].data), [3, 2, 1].map(prioridade => ({ prioridade, atualizado_em: proximo })))
  })

  test('commit não confirmado pelo banco vira 500, mesmo com a $transaction resolvida', async () => {
    for (const statusCommit of ['aborted', 'in progress', null]) {
      const r = await executar({ nome: 'x', ids: ['c', 'b', 'a'], solicitadas: G, grupo: G, statusCommit })
      assert.deepEqual([r.code, r.body], [500, { erro: 'Erro ao reordenar campanhas.' }], String(statusCommit))
    }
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

const CONTRATO = '2ca4051c607b2624e97de83fd85106e4975b2358bf7a9d5c1a977d4f25e56f31'
const GOLDEN = '03af5f622bc16b02f2ea268c69aa56857376d5d688d620e145ed62fb0856c3b7'
