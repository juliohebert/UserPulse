import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from './prisma'
import { ativarCampanhaNoLimite } from './campanhaCadastro'

// BUG-003 — regra de negócio da ativação sob lock por tenant, com cliente falso (sem banco).
// A prova de concorrência real está em controllers/campanhasAtivacaoConcorrencia.pgitest.ts.

const original = (prisma as any).$transaction
afterEach(() => { (prisma as any).$transaction = original })

function simular(ativas: number, total = ativas, statusAtual = 'RASCUNHO') {
  const eventos: string[] = []
  const filtros: any[] = []
  const locks: unknown[][] = []
  const tx: any = {
    $queryRaw: async () => [{ valor: '0' }],
    $executeRaw: async (...a: any[]) => { if (String(a[0].join('?')).includes('pg_advisory_xact_lock')) { eventos.push('lock'); locks.push(a) } },
    campanha: { findFirst: async () => { eventos.push('status'); return { status: statusAtual } }, count: async ({ where }: any) => { eventos.push('count'); filtros.push(where); return where.status === 'ATIVA' ? ativas : total } },
  }
  ;(prisma as any).$transaction = async (fn: (t: unknown) => unknown, opcoes: unknown) => { eventos.push('tx'); filtros.push(opcoes); return fn(tx) }
  return { eventos, filtros, locks }
}
const pago = (limite: number | null) => ({ id: 'p', eh_plano_trial: false, limite_campanhas_ativas: limite })
const tenant = (plano: unknown) => ({ id: 't1', status: 'ACTIVE', plano, plano_downgrade: null }) as any

describe('ativarCampanhaNoLimite', () => {
  test('último slot ocupado: 403 com a mensagem de sempre e nada gravado', async () => {
    const { eventos } = simular(2)
    let gravou = false
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(2)), 'c1', async () => { gravou = true; return 'x' })
    assert.deepEqual(r, { resultado: 'limite_atingido', motivo: 'Limite de 2 campanha(s) ativa(s) do plano atingido.' })
    assert.equal(gravou, false)
    assert.deepEqual(eventos, ['tx', 'lock', 'status', 'count'])
  })

  test('último slot livre: lock → contagem → gravação, tudo na mesma transação', async () => {
    const { eventos } = simular(1)
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(2)), 'c1', async tx => { eventos.push('grava'); assert.ok(tx); return 'ok' })
    assert.deepEqual(r, { resultado: 'cadastrada', campanha: 'ok' })
    assert.deepEqual(eventos, ['tx', 'lock', 'status', 'count', 'grava'])
  })

  test('contagem de plano pago é por status ATIVA, do tenant, sem contar a própria campanha', async () => {
    const { filtros } = simular(0)
    await ativarCampanhaNoLimite('t1', tenant(pago(3)), 'c1', async () => 1)
    const where = filtros.find(f => f && f.status)
    assert.deepEqual(where, { tenant_id: 't1', status: 'ATIVA', id: { not: 'c1' } })
  })

  test('lock usa o namespace por tenant já existente (campanha_duplicar:<tenant>)', async () => {
    const { locks } = simular(0)
    await ativarCampanhaNoLimite('tX', tenant(pago(3)), 'c1', async () => 1)
    assert.equal(locks.length, 1)
    assert.ok(locks[0].includes('campanha_duplicar:tX'))
  })

  test('plano ilimitado (null): não conta, só grava', async () => {
    const { eventos } = simular(999)
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(null)), 'c1', async () => 'ok')
    assert.equal(r.resultado, 'cadastrada')
    assert.deepEqual(eventos, ['tx', 'lock', 'status'])
  })

  test('trial preservado: conta o TOTAL e usa a mensagem do trial', async () => {
    const { filtros } = simular(0, 3)
    const trial = { id: 'p', eh_plano_trial: true, limite_campanhas_ativas: 3 }
    const r = await ativarCampanhaNoLimite('t1', tenant(trial), 'c1', async () => 1)
    assert.equal(r.resultado, 'limite_atingido')
    assert.match((r as any).motivo, /^Limite do teste grátis atingido/)
    assert.equal(filtros.some(f => f && f.status), false)
  })

  test('status relido sob o lock: continua ATIVA → re-salvar passa mesmo lotado, sem contar', async () => {
    const { eventos } = simular(2, 2, 'ATIVA')
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(2)), 'c1', async () => { eventos.push('grava'); return 'ok' })
    assert.equal(r.resultado, 'cadastrada')
    assert.deepEqual(eventos, ['tx', 'lock', 'status', 'grava'])
  })

  test('status velho: a requisição leu ATIVA, mas outra desativou antes do lock → relê INATIVA e limita', async () => {
    const { eventos } = simular(2, 2, 'INATIVA')
    let gravou = false
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(2)), 'c1', async () => { gravou = true; return 'x' })
    assert.deepEqual(r, { resultado: 'limite_atingido', motivo: 'Limite de 2 campanha(s) ativa(s) do plano atingido.' })
    assert.equal(gravou, false)
    assert.deepEqual(eventos, ['tx', 'lock', 'status', 'count'])
  })

  test('status velho com vaga livre: relê INATIVA, conta e grava', async () => {
    const { eventos } = simular(1, 1, 'INATIVA')
    const r = await ativarCampanhaNoLimite('t1', tenant(pago(2)), 'c1', async () => { eventos.push('grava'); return 'ok' })
    assert.equal(r.resultado, 'cadastrada')
    assert.deepEqual(eventos, ['tx', 'lock', 'status', 'count', 'grava'])
  })

  test('tenants distintos: cada chamada usa a contagem e o lock do próprio tenant', async () => {
    const a = simular(2)
    const ra = await ativarCampanhaNoLimite('tA', tenant(pago(2)), 'c1', async () => 1)
    const b = simular(0)
    const rb = await ativarCampanhaNoLimite('tB', tenant(pago(2)), 'c2', async () => 1)
    assert.equal(ra.resultado, 'limite_atingido')
    assert.equal(rb.resultado, 'cadastrada')
    assert.ok(a.locks[0].includes('campanha_duplicar:tA'))
    assert.ok(b.locks[0].includes('campanha_duplicar:tB'))
  })
})
