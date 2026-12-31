import type { Prisma } from '@prisma/client'
import prisma from './prisma'
import { contarUsoAcessos, planoEfetivoParaLimite, type TenantComPlano } from './tenantGuards'

// Observação de consumo do plano: SOMENTE leitura. Nada aqui bloqueia, cobra ou
// define consumo faturável — limite_eventos_mes é exibido apenas como referência.

/** Mês calendário UTC que contém `agora`, como intervalo [inicio, fim). */
export function mesCalendarioUtc(agora: Date): { inicio: Date; fim: Date } {
  const ano = agora.getUTCFullYear()
  const mes = agora.getUTCMonth()
  return { inicio: new Date(Date.UTC(ano, mes, 1)), fim: new Date(Date.UTC(ano, mes + 1, 1)) }
}

export async function obterUsoPlano(
  tenant: TenantComPlano,
  agora: Date = new Date(),
  db: Pick<typeof prisma, '$transaction'> = prisma,
) {
  const { inicio, fim } = mesCalendarioUtc(agora)
  const criado_em = { gte: inicio, lt: fim }
  const tenantId = tenant.id

  // Snapshot único (ativos e usados não divergem), uma consulta por vez e com
  // teto de tempo: nem toda tabela de evento tem índice por data, então o custo cresce com o histórico do tenant.
  // Estourou o teto, o painel de uso falha sozinho (nunca a assinatura).
  const contagem = await db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SET LOCAL statement_timeout = '2s'`
    const campanhas = await tx.eventoCampanha.count({ where: { criado_em, campanha: { tenant_id: tenantId } } })
    const tours = await tx.eventoTour.count({ where: { criado_em, tour: { tenant_id: tenantId } } })
    const jornadas = await tx.eventoJornada.count({ where: { criado_em, jornada: { tenant_id: tenantId } } })
    const usuario = await tx.eventoUsuario.count({ where: { criado_em, tenant_id: tenantId } })
    const ativos = await tx.adminUser.count({ where: { tenant_id: tenantId, ativo: true } })
    const usados = await contarUsoAcessos(tenantId, tx)
    return { eventos: { campanhas, tours, jornadas, usuario }, ativos, usados }
  }, { isolationLevel: 'RepeatableRead', maxWait: 1_000, timeout: 5_000 })

  const { campanhas, tours, jornadas, usuario } = contagem.eventos
  return {
    periodo: { fuso: 'UTC' as const, inicio: inicio.toISOString(), fim: fim.toISOString() },
    eventos: {
      total: campanhas + tours + jornadas + usuario,
      porOrigem: contagem.eventos,
      // ?? (nunca ||): zero é um limite configurado, null é "sem limite".
      limiteReferencia: tenant.plano?.limite_eventos_mes ?? null,
    },
    usuarios: {
      ativos: contagem.ativos,
      usados: contagem.usados, // ativos + convites pendentes, mesma regra de GET /usuarios
      limite: planoEfetivoParaLimite(tenant)?.limite_usuarios_admin ?? null,
    },
    whiteLabelPrevisto: tenant.plano?.permite_white_label ?? false,
  }
}
