import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import * as S from './sistemas'
import { definirOptIn } from './centralAjudaConfig'

// CONS-02E — ordem lock → leitura → CAS, sem banco. Concorrência e rollback reais: sistemasEdicaoConcorrencia.pgitest.ts.

const p = prisma as any
const original = p.$transaction
afterEach(() => { p.$transaction = original })

const LIDO = '2026-01-01T00:00:00.000Z'
const VELHO = '2025-01-01T00:00:00.000Z'
const tenant = { id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null, plano_downgrade: null }
const corpo = { nome: 'S', slug: 's', identificador: 's', ativo: true, padrao: false }

function falso(existente: object | null) {
  const ev: string[] = []
  const gravacoes: any[] = []
  const registro = existente && { id: 's1', tenant_id: 'tA', identificador: 's', ativo: true, padrao: false, central_ajuda: false, atualizado_em: new Date(LIDO), ...existente }
  const filhas = (nome: string) => ({ updateMany: async () => { ev.push(nome); return { count: 1 } } })
  const tx: any = {
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (s: any, chave: string) => {
      const comando = String(s.join('?'))
      if (comando.includes('pg_advisory_xact_lock')) ev.push(`lock:${chave}`)
      if (comando.includes('UPDATE telas_catalogo')) ev.push('telas')
      return 0
    },
    sistema: {
      findFirst: async () => { ev.push('le'); return registro },
      findMany: async () => [],
      count: async () => 1,
      updateMany: async (a: any) => { ev.push('grava'); gravacoes.push(a); return { count: 1 } },
    },
    aparenciaWidget: filhas('aparencias'),
  }
  p.$transaction = async (fn: any) => fn(tx)
  return { ev, gravacoes }
}

async function chamar(handler: (req: any, res: any) => unknown, req: object) {
  const res = { code: 200, body: undefined as any, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this }, send() { return this } }
  await handler({ adminUser: { tenant_id: 'tA', tenant }, params: { id: 's1' }, query: {}, body: {}, ...req }, res)
  return res
}

const acoes = {
  editar: (t: unknown) => [S.atualizar, { body: { ...corpo, atualizado_em: t } }] as const,
  desativar: (t: unknown) => [S.remover, { query: { atualizado_em: t } }] as const,
  optin: (t: unknown) => [definirOptIn, { body: { central_ajuda: true, atualizado_em: t } }] as const,
}

describe('Sistema: lock, token e gravação condicional', () => {
  for (const [nome, acao] of Object.entries(acoes)) {
    test(`${nome}: versão velha é 409 com codigo, 400 para token inválido, 404 sem registro; nada é gravado`, async () => {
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
        assert.deepEqual([where.id, where.tenant_id, where.atualizado_em.toISOString()], ['s1', 'tA', LIDO])
        assert.ok(data.atualizado_em.getTime() > Date.parse(LIDO))
      }
    })
  }

  test('versão velha vence a regra do padrão', async () => {
    falso({ padrao: true })
    assert.equal((await chamar(S.remover, { query: { atualizado_em: VELHO } })).body.codigo, 'EDICAO_CONCORRENTE')
    falso({ padrao: true })
    assert.equal((await chamar(S.atualizar, { body: { ...corpo, atualizado_em: VELHO } })).code, 409)
  })

  test('filhas só são tocadas quando o identificador muda', async () => {
    const igual = falso({})
    await chamar(S.atualizar, { body: corpo })
    assert.ok(!igual.ev.includes('telas') && !igual.ev.includes('aparencias'))
    const mudou = falso({})
    await chamar(S.atualizar, { body: { ...corpo, identificador: 'novo' } })
    assert.ok(mudou.ev.includes('telas') && mudou.ev.includes('aparencias'))
  })

  test('opt-in com o mesmo valor não grava nem muda o carimbo', async () => {
    const f = falso({ central_ajuda: true })
    const r = await chamar(definirOptIn, { body: { central_ajuda: true } })
    assert.equal(r.code, 200)
    assert.equal(r.body.atualizado_em.toISOString(), LIDO)
    assert.equal(f.gravacoes.length, 0)
  })
})
