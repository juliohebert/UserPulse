import type { Prisma } from '@prisma/client'

// A4: serializa "consulta + gravação" de registros únicos por (campanha, usuário) entre réplicas,
// sem constraint no banco. Mesmo mecanismo de lib/campanhaCadastro.ts: lock advisory transacional,
// liberado no commit/rollback da transação que o tomou. Por isso o chamador DEVE consultar e gravar
// pelo MESMO `tx` depois de chamar esta função (consultar pelo cliente global não enxerga o que a
// transação concorrente ainda não commitou e, sob carga, esgota o pool enquanto há locks pendentes).
// O namespace separa tipos de registro (confirmação x conclusão) para que não disputem o mesmo lock.
export const NAMESPACE_CONFIRMACAO_LEITURA = 'confirmacao_leitura:'
export const NAMESPACE_CONCLUSAO_EVENTO = 'conclusao_evento:'
export const NAMESPACE_FEEDBACK_GERAL = 'feedback_geral:'

export const NAMESPACE_REGUA_IDENTIDADE = 'regua_identidade:'

/** Lock advisory transacional NÃO bloqueante (false = outra transação já o detém). Liberado no commit/rollback. */
export async function tentarBloquearPorChave(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, chave: string): Promise<boolean> {
  const [r] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${chave}, 0)) AS ok`
  return r?.ok === true
}

export function chaveBloqueioIdempotencia(namespace: string, campanhaId: string, usuarioId: string): string {
  return `${namespace}${campanhaId}:${usuarioId}`
}

export async function bloquearPorCampanhaUsuario(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  namespace: string,
  campanhaId: string,
  usuarioId: string,
): Promise<void> {
  const chave = chaveBloqueioIdempotencia(namespace, campanhaId, usuarioId)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chave}, 0))`
}
