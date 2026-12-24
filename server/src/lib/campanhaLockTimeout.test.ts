import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from './prisma'
import { adquirirLockTenant, ativarCampanhaNoLimite, cadastrarCampanhaNoLimite, resolverLockTimeoutMs, LOCK_TIMEOUT_PADRAO_MS } from './campanhaCadastro'

// OPS-001 — limite de espera do advisory lock por tenant, sem banco. O comportamento real (55P03, rollback, pool,
// liberação) está em controllers/campanhasLockTimeout.pgitest.ts.

const p = prisma as any
const original = p.$transaction
afterEach(() => { p.$transaction = original })

function fakeTx(opts: { anterior?: string; falhaNoLock?: Error } = {}) {
  const eventos: string[] = []
  const tx: any = {
    $queryRaw: async () => { eventos.push('le-anterior'); return [{ valor: opts.anterior ?? '0' }] },
    $executeRaw: async (s: any, ...v: unknown[]) => {
      const sql = String(s.join('?'))
      if (sql.includes('pg_advisory_xact_lock')) {
        eventos.push(`lock:${v[0]}`)
        if (opts.falhaNoLock) throw opts.falhaNoLock
      } else if (sql.includes('set_config')) eventos.push(`set:${v[0]}`)
      return 0
    },
    campanha: { findFirst: async (a: any) => { if (a.where.slug !== undefined) return null; eventos.push('status'); return { status: 'RASCUNHO' } }, count: async () => { eventos.push('count'); return 0 } },
  }
  p.$transaction = async (fn: any) => fn(tx)
  return eventos
}
const pago = { id: 'p', eh_plano_trial: false, limite_campanhas_ativas: 5 }
const tenant: any = { id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: pago, plano_downgrade: null }
const erroLock = Object.assign(new Error('canceling statement due to lock timeout (55P03)'), { code: 'P2010' })

describe('resolverLockTimeoutMs', () => {
  test('ausente ou vazio → padrão de 5 s (acima da fila saudável de ~3 s, abaixo dos 15 s da transação)', () => {
    assert.equal(LOCK_TIMEOUT_PADRAO_MS, 5000)
    assert.equal(resolverLockTimeoutMs(undefined), 5000)
    assert.equal(resolverLockTimeoutMs(''), 5000)
  })
  test('inteiro dentro de 500–10000 ms é aceito', () => {
    for (const [e, s] of [['500', 500], ['3000', 3000], [' 7000 ', 7000], ['10000', 10000]] as const) assert.equal(resolverLockTimeoutMs(e), s)
  })
  test('inválido ou fora da faixa → padrão (nunca 0/ilimitado, nunca acima do timeout da transação)', () => {
    const aviso = console.warn; console.warn = () => undefined
    try {
      for (const e of ['abc', '0', '-1', '499', '10001', '15000', '1.5', '1e3', '5s', '99999999999999999999']) assert.equal(resolverLockTimeoutMs(e), 5000, e)
    } finally { console.warn = aviso }
  })
})

describe('adquirirLockTenant', () => {
  test('lê o valor anterior, aplica o prazo local, adquire o lock do tenant e restaura o anterior', async () => {
    const ev = fakeTx({ anterior: '30s' })
    let tx: any
    await p.$transaction((t: unknown) => { tx = t })
    await adquirirLockTenant(tx, 'tX', 2500)
    assert.deepEqual(ev, ['le-anterior', 'set:2500ms', 'lock:campanha_duplicar:tX', 'set:30s'])
  })

  test('cadastro e ativação usam o mesmo caminho: prazo → lock → restauração antes de contar/gravar', async () => {
    const ev = fakeTx()
    await cadastrarCampanhaNoLimite('tA', tenant, 'Nova', async () => { ev.push('insert'); return 1 })
    assert.deepEqual(ev.slice(0, 4), ['le-anterior', 'set:5000ms', 'lock:campanha_duplicar:tA', 'set:0'])
    assert.equal(ev[ev.length - 1], 'insert')
    const ev2 = fakeTx()
    await ativarCampanhaNoLimite('tA', tenant, 'c1', async () => { ev2.push('grava'); return 1 })
    assert.deepEqual(ev2, ['le-anterior', 'set:5000ms', 'lock:campanha_duplicar:tA', 'set:0', 'status', 'count', 'grava'])
  })

  test('lock_timeout estourado: erro sobe (sem sucesso falso), sem restauração, sem retry, nada gravado — cadastro', async () => {
    const ev = fakeTx({ falhaNoLock: erroLock })
    await assert.rejects(cadastrarCampanhaNoLimite('tA', tenant, 'Nova', async () => { ev.push('insert'); return 1 }), erroLock)
    assert.deepEqual(ev, ['le-anterior', 'set:5000ms', 'lock:campanha_duplicar:tA'])
  })

  test('lock_timeout estourado: erro sobe, nada gravado — ativação', async () => {
    const ev = fakeTx({ falhaNoLock: erroLock })
    await assert.rejects(ativarCampanhaNoLimite('tA', tenant, 'c1', async () => { ev.push('grava'); return 1 }), erroLock)
    assert.deepEqual(ev, ['le-anterior', 'set:5000ms', 'lock:campanha_duplicar:tA'])
  })
})
