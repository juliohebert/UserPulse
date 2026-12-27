import { test, describe, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import * as C from './conteudosAjuda'

// CONS-02D — regras do token no controller, com Prisma simulado (sem banco).
const LIDO = new Date('2100-01-01T00:00:00.000Z')
const registro = { id: 'c1', tenant_id: 't1', sistema_id: 's1', tipo: 'NOVIDADE', status: 'RASCUNHO', titulo: 'Guia', resumo: 'R', categoria: null, url: null, atualizado_em: LIDO }
const original = { delegate: (prisma as any).conteudoAjuda.findFirst, sistema: (prisma as any).sistema.findFirst, transacao: (prisma as any).$transaction }

let atual: any // o que a releitura dentro da transação encontra
let casou = 1
let gravacoes: any[] = []
let falhaNaReleitura = false

const tx = {
  conteudoAjuda: {
    updateMany: async (args: any) => { gravacoes.push(args); return { count: casou } },
    findFirst: async () => { if (falhaNaReleitura) throw new Error('releitura'); return atual },
  },
}

const chamar = async (fn: any, body: unknown) => {
  const r = { code: 200, body: undefined as any, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this } }
  await fn({ adminUser: { tenant_id: 't1', tenant: { status: 'ACTIVE' } }, params: { id: 'c1' }, body }, r)
  return r
}

describe('conteúdo de ajuda: token de edição', () => {
  beforeEach(() => {
    atual = registro; casou = 1; gravacoes = []; falhaNaReleitura = false
    ;(prisma as any).conteudoAjuda.findFirst = async () => registro // leitura inicial (fora da transação)
    ;(prisma as any).sistema.findFirst = async () => ({ id: 's1' }) // publicar confere o sistema ativo
    ;(prisma as any).$transaction = async (fn: any) => fn(tx)
  })
  after(() => {
    ;(prisma as any).conteudoAjuda.findFirst = original.delegate
    ;(prisma as any).sistema.findFirst = original.sistema
    ;(prisma as any).$transaction = original.transacao
  })

  for (const [nome, acao] of [['PUT', C.atualizar], ['publicar', C.publicar], ['arquivar', C.arquivar]] as const) {
    test(`${nome}: formato inválido 400 e versão antiga 409, sem gravar`, async () => {
      for (const atualizado_em of [null, 'ontem', '2100-01-01']) assert.equal((await chamar(acao, { atualizado_em })).code, 400)
      const r = await chamar(acao, { atualizado_em: '2000-01-01T00:00:00.000Z' })
      assert.deepEqual([r.code, r.body.codigo], [409, 'EDICAO_CONCORRENTE'])
      assert.equal(gravacoes.length, 0)
    })

    test(`${nome}: CAS pela versão lida e carimbo estritamente maior, com ou sem token`, async () => {
      for (const body of [{}, { atualizado_em: LIDO.toISOString() }]) assert.equal((await chamar(acao, body)).code, 200)
      for (const g of gravacoes) {
        assert.equal(g.where.atualizado_em, LIDO)
        assert.equal(g.where.tenant_id, 't1')
        assert.equal(g.data.atualizado_em.getTime(), LIDO.getTime() + 1)
      }
    })

    test(`${nome}: CAS sem efeito distingue sumiu (404), divergiu e mudança de estado`, async () => {
      casou = 0
      atual = null
      assert.equal((await chamar(acao, {})).code, 404)
      atual = { ...registro, atualizado_em: new Date(LIDO.getTime() + 1) }
      assert.equal((await chamar(acao, {})).body.codigo, 'EDICAO_CONCORRENTE')
      atual = registro
      const estado = await chamar(acao, {})
      assert.deepEqual([estado.code, estado.body.codigo], [409, undefined])
    })
  }

  test('o conflito vem antes das regras de status e de conteúdo', async () => {
    const velho = '2000-01-01T00:00:00.000Z'
    for (const body of [{ atualizado_em: velho, status: 'PUBLICADO' }, { atualizado_em: velho, titulo: '<b>x</b>' }]) {
      assert.equal((await chamar(C.atualizar, body)).body.codigo, 'EDICAO_CONCORRENTE')
    }
  })

  test('falha na releitura sai pela transação (rollback) como 500', async () => {
    falhaNaReleitura = true
    const erro = console.error
    console.error = () => undefined
    try { assert.equal((await chamar(C.atualizar, { titulo: 'X' })).code, 500) } finally { console.error = erro }
  })
})
