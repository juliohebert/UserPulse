import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import * as C from './catalogoTelas'

// CONS-02F — ordem lock → leitura → token → CAS, sem banco. Concorrência e rollback reais: o .pgitest.ts ao lado.

const p = prisma as any
const original = p.$transaction
afterEach(() => { p.$transaction = original })

const LIDO = '2026-01-01T00:00:00.000Z'
const VELHO = '2025-01-01T00:00:00.000Z'
const tenant = { id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null, plano_downgrade: null }
const corpo = { nome: 'T', sistema_id: 's1', categoria: 'c', modo_identificacao: 'url_contem', url_contem: '/a' }

function falso(existente: object | null, count = 1) {
  const ev: string[] = []
  const gravacoes: any[] = []
  const registro = existente && { id: 't1', tenant_id: 'tA', ativo: true, atualizado_em: new Date(LIDO), ...existente }
  const tx: any = {
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (s: any, chave: string) => { if (String(s.join('?')).includes('pg_advisory_xact_lock')) ev.push(`lock:${chave}`); return 0 },
    sistema: { findFirst: async () => { ev.push('sistema'); return { id: 's1', identificador: 's' } } },
    telaCatalogo: {
      findFirst: async () => { ev.push('le'); return registro },
      create: async (a: any) => { ev.push('cria'); return a.data },
      updateMany: async (a: any) => { ev.push('grava'); gravacoes.push(a); return { count } },
    },
  }
  p.$transaction = async (fn: any) => fn(tx)
  return { ev, gravacoes }
}

async function chamar(handler: (req: any, res: any) => unknown, req: object) {
  const res = { code: 200, body: undefined as any, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this }, send() { return this } }
  await handler({ adminUser: { tenant_id: 'tA', tenant }, params: { id: 't1' }, query: {}, body: {}, ...req }, res)
  return res
}

const acoes = {
  editar: (t: unknown) => [C.atualizar, { body: { ...corpo, atualizado_em: t } }] as const,
  desativar: (t: unknown) => [C.remover, { query: { atualizado_em: t } }] as const,
}

describe('Catálogo de telas: lock, token e gravação condicional', () => {
  for (const [nome, acao] of Object.entries(acoes)) {
    test(`${nome}: 409 para versão velha, 400 para token inválido, 404 sem registro; nada é gravado`, async () => {
      for (const [existente, token, code, codigo] of [
        [{}, VELHO, 409, 'EDICAO_CONCORRENTE'],
        [{}, 'ontem', 400, undefined],
        [{}, null, 400, undefined],
        [null, VELHO, 404, undefined],
      ] as const) {
        const f = falso(existente)
        const [handler, req] = acao(token)
        const r = await chamar(handler, req)
        assert.deepEqual([r.code, r.body.codigo], [code, codigo])
        assert.deepEqual(f.ev, ['lock:sistemas:tA', 'le'])
      }
    })

    test(`${nome}: grava sob o carimbo lido e o avança, mesmo sem token`, async () => {
      for (const token of [LIDO, undefined]) {
        const f = falso({})
        const [handler, req] = acao(token)
        assert.ok((await chamar(handler, req)).code < 300)
        assert.equal(f.ev[0], 'lock:sistemas:tA')
        const { where, data } = f.gravacoes[0]
        assert.deepEqual([where.id, where.tenant_id, where.atualizado_em.toISOString()], ['t1', 'tA', LIDO])
        assert.ok(data.atualizado_em.getTime() > Date.parse(LIDO))
      }
    })

    test(`${nome}: CAS sem efeito vira 409`, async () => {
      falso({}, 0)
      const [handler, req] = acao(LIDO)
      assert.equal((await chamar(handler, req)).body.codigo, 'EDICAO_CONCORRENTE')
    })
  }

  test('versão velha vence a validação de campos', async () => {
    falso({})
    assert.equal((await chamar(C.atualizar, { body: { atualizado_em: VELHO } })).code, 409)
  })

  test('criar resolve o sistema depois do lock', async () => {
    const f = falso({})
    const r = await chamar(C.criar, { body: corpo })
    assert.deepEqual([r.code, r.body.sistema], [201, 's'])
    assert.deepEqual(f.ev, ['lock:sistemas:tA', 'sistema', 'cria'])
  })

  test('desativar tela já inativa não grava; com versão velha segue 409', async () => {
    const f = falso({ ativo: false })
    assert.equal((await chamar(C.remover, {})).code, 204)
    assert.equal(f.gravacoes.length, 0)
    assert.equal((await chamar(C.remover, { query: { atualizado_em: VELHO } })).code, 409)
  })
})
