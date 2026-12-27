import { Prisma } from '@prisma/client'
import type { Response } from 'express'
import prisma from './prisma'
import { CODIGO_EDICAO_CONCORRENTE, ErroEdicaoConcorrente, proximoCarimbo } from './edicaoConcorrente'
import { adquirirLockTransacional, OPCOES_TRANSACAO_COM_LOCK } from './lockTransacional'

// CONS-02E — única porta de escrita de Sistema em requisições do painel (criar, editar, desativar, opt-in da Central).
// Toda leitura que decide uma escrita acontece DEPOIS do lock do tenant; a gravação é condicional ao carimbo lido e o
// avança de forma estritamente crescente.
const NAMESPACE_LOCK = 'sistemas:'

export async function comLockSistemas<T>(tenantId: string, operacao: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async tx => {
    await adquirirLockTransacional(tx, NAMESPACE_LOCK + tenantId)
    return operacao(tx)
  }, OPCOES_TRANSACAO_COM_LOCK)
}

export interface SistemaLido {
  id: string
  tenant_id: string
  atualizado_em: Date
}

/** CAS por tenant + carimbo lido. Sem efeito (linha mudou fora do lock ou condição extra) = conflito. */
export async function gravarSistema(
  tx: Prisma.TransactionClient,
  lido: SistemaLido,
  data: Prisma.SistemaUncheckedUpdateManyInput,
  condicao: Prisma.SistemaWhereInput = {},
): Promise<void> {
  const { count } = await tx.sistema.updateMany({
    where: { ...condicao, id: lido.id, tenant_id: lido.tenant_id, atualizado_em: lido.atualizado_em },
    data: { ...data, atualizado_em: proximoCarimbo(lido.atualizado_em) },
  })
  if (!count) throw new ErroEdicaoConcorrente()
}

/** Desmarca só quem ainda é padrão (normalmente um); os demais mantêm o carimbo. */
export async function rebaixarOutrosPadroes(tx: Prisma.TransactionClient, tenantId: string, idPadrao: string): Promise<void> {
  const outros = await tx.sistema.findMany({
    where: { tenant_id: tenantId, padrao: true, id: { not: idPadrao } },
    select: { id: true, tenant_id: true, atualizado_em: true },
  })
  for (const outro of outros) await gravarSistema(tx, outro, { padrao: false })
}

export function responderConflitoSistema(res: Response) {
  return res.status(409).json({
    codigo: CODIGO_EDICAO_CONCORRENTE,
    erro: 'Este sistema foi alterado por outra pessoa ou em outra aba depois que você o abriu. Nada foi salvo.',
  })
}
