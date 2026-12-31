import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mesCalendarioUtc, obterUsoPlano } from './usoPlano'
import type { TenantComPlano } from './tenantGuards'

// Sem banco: o db falso registra os filtros e devolve contagens fixas.
function dbFalso() {
  const filtros: Record<string, any> = {}
  const modelo = (nome: string, total: number) => ({
    count: async ({ where }: { where: unknown }) => { filtros[nome] = where; return total },
  })
  const tx = {
    $executeRaw: async () => 0,
    eventoCampanha: modelo('campanhas', 4),
    eventoTour: modelo('tours', 3),
    eventoJornada: modelo('jornadas', 2),
    eventoUsuario: modelo('usuario', 1),
    adminUser: modelo('ativos', 2),
    conviteUsuario: modelo('convites', 1),
  }
  const db = { $transaction: async (cb: (t: typeof tx) => unknown) => cb(tx) } as unknown as Parameters<typeof obterUsoPlano>[2]
  return { db, filtros }
}

function tenant(plano: Record<string, unknown> | null, extra: Record<string, unknown> = {}): TenantComPlano {
  return { id: 'tenant-a', plano, plano_downgrade: null, ...extra } as unknown as TenantComPlano
}

const AGORA = new Date('2026-12-31T23:59:59.999Z')

test('mês calendário UTC é [início, próximo mês), inclusive na virada de ano', () => {
  const dezembro = mesCalendarioUtc(AGORA)
  assert.equal(dezembro.inicio.toISOString(), '2026-12-01T00:00:00.000Z')
  assert.equal(dezembro.fim.toISOString(), '2027-01-01T00:00:00.000Z')
  // 21h de 31/01 em Brasília já é fevereiro em UTC.
  assert.equal(mesCalendarioUtc(new Date('2027-01-31T21:00:00-03:00')).inicio.toISOString(), '2027-02-01T00:00:00.000Z')
})

test('todas as contagens são isoladas pelo tenant e as de evento pelo período', async () => {
  const { db, filtros } = dbFalso()
  const uso = await obterUsoPlano(tenant(null), AGORA, db)
  const criado_em = { gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') }

  assert.deepEqual(filtros.campanhas, { criado_em, campanha: { tenant_id: 'tenant-a' } })
  assert.deepEqual(filtros.tours, { criado_em, tour: { tenant_id: 'tenant-a' } })
  assert.deepEqual(filtros.jornadas, { criado_em, jornada: { tenant_id: 'tenant-a' } })
  assert.deepEqual(filtros.usuario, { criado_em, tenant_id: 'tenant-a' })
  assert.equal(filtros.ativos.tenant_id, 'tenant-a')
  assert.equal(filtros.convites.tenant_id, 'tenant-a')
  assert.deepEqual(uso.eventos.porOrigem, { campanhas: 4, tours: 3, jornadas: 2, usuario: 1 })
  assert.equal(uso.eventos.total, 10)
})

test('limite de eventos preserva null e zero, sem marcar bloqueio ao exceder', async () => {
  const semLimite = await obterUsoPlano(tenant({ limite_eventos_mes: null }), AGORA, dbFalso().db)
  const zero = await obterUsoPlano(tenant({ limite_eventos_mes: 0 }), AGORA, dbFalso().db)

  assert.equal(semLimite.eventos.limiteReferencia, null)
  assert.equal(zero.eventos.limiteReferencia, 0)
  assert.equal(zero.eventos.total, 10)
  assert.equal('bloqueado' in zero.eventos, false)
})

test('capacidade soma convites pendentes e respeita downgrade agendado completo', async () => {
  const uso = await obterUsoPlano(tenant(
    { limite_usuarios_admin: 10, permite_white_label: true },
    {
      plano_downgrade: { limite_usuarios_admin: 5 }, plano_downgrade_id: 'menor',
      downgrade_efetivar_em: new Date('2027-01-15T00:00:00Z'), downgrade_valor_origem: 200, downgrade_valor_destino: 100,
    },
  ), AGORA, dbFalso().db)

  assert.deepEqual(uso.usuarios, { ativos: 2, usados: 3, limite: 5 })
  assert.equal(uso.whiteLabelPrevisto, true)
})
