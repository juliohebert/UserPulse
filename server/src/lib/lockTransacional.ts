import { Prisma } from '@prisma/client'

// Advisory lock transacional com prazo de espera (OPS-001), sem conhecer o domínio: cada chamador monta a própria chave
// (namespace + tenant). `set_config(..., true)` vale só para a transação corrente; o valor anterior é restaurado logo
// após a aquisição para que as demais instruções não herdem o prazo do lock. Se a aquisição falhar (55P03), a
// transação já está abortada: nada é gravado e o valor local morre com o rollback.
export const LOCK_TIMEOUT_PADRAO_MS = 5_000

// Prazo finito da transação que espera o lock (padrões do Prisma, 2s/5s, são curtos para uma fila).
export const OPCOES_TRANSACAO_COM_LOCK = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 15_000,
}

export async function adquirirLockTransacional(tx: Prisma.TransactionClient, chave: string, lockTimeoutMs: number = LOCK_TIMEOUT_PADRAO_MS): Promise<void> {
  const anterior = await tx.$queryRaw<Array<{ valor: string }>>`SELECT current_setting('lock_timeout') AS valor`
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chave}, 0))`
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${anterior[0]?.valor ?? '0'}, true)`
}
