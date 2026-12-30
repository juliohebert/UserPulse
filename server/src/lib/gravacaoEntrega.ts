import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { TTL_LANCAMENTO_S } from './autorizacaoPrevia'
import { adquirirLockTransacional, OPCOES_TRANSACAO_COM_LOCK } from './lockTransacional'

// TOUR-RET01 — armazenamento temporário da gravação. Contrato: docs/integracoes/contratos-widget.md.
export const CAPACIDADE_RETORNO = '1' // query `ret` no resgate
export const ENTREGAS_MAX_POR_ADMIN = 20 // inclui tombstones ainda vivos

export const retornoDiretoHabilitado = (env: NodeJS.ProcessEnv = process.env): boolean => env.TOUR_RETORNO_DIRETO_ENABLED === 'true'

export interface NovaEntrega {
  id: string
  tenant_id: string
  admin_user_id: string
  sistema_id: string
  passos: Prisma.InputJsonValue
  passos_hash: string
  expira_em: Date
}
export type DonoEntrega = Pick<NovaEntrega, 'id' | 'tenant_id' | 'admin_user_id' | 'sistema_id'>

// Envio e consumo do mesmo usuário passam pelo mesmo lock. A hora é lida DEPOIS dele: a espera pode vencer a sessão.
const travar = (tx: Prisma.TransactionClient, adminUserId: string) => adquirirLockTransacional(tx, `tour-gravacao:${adminUserId}`)

/** O primeiro envio vence. Consumida nunca volta a ser entrega; o lock torna atômicos a repetição e o teto. */
export function guardarEntrega(nova: NovaEntrega): Promise<'criada' | 'repetida' | 'divergente' | 'consumida' | 'expirada' | 'limite'> {
  return prisma.$transaction(async tx => {
    await travar(tx, nova.admin_user_id)
    const agora = new Date()
    // Impede recriar, após a limpeza do tombstone, com um envio que esperou o lock até a sessão vencer.
    if (nova.expira_em <= agora) return 'expirada'
    const atual = await tx.tourGravacaoEntrega.findUnique({ where: { id: nova.id }, select: { passos_hash: true, expira_em: true, consumida_em: true } })
    if (atual && atual.expira_em > agora) {
      if (atual.consumida_em) return 'consumida'
      return atual.passos_hash === nova.passos_hash ? 'repetida' : 'divergente'
    }
    if (atual) await tx.tourGravacaoEntrega.deleteMany({ where: { id: nova.id } })
    const vivas = await tx.tourGravacaoEntrega.count({ where: { admin_user_id: nova.admin_user_id, expira_em: { gt: agora } } })
    if (vivas >= ENTREGAS_MAX_POR_ADMIN) return 'limite'
    await tx.tourGravacaoEntrega.create({ data: nova })
    return 'criada'
  }, OPCOES_TRANSACAO_COM_LOCK)
}

export const lerEntrega = (dono: DonoEntrega) =>
  prisma.tourGravacaoEntrega.findFirst({
    where: { ...dono, expira_em: { gt: new Date() } },
    select: { passos: true, consumida_em: true, expira_em: true },
  })

/** Apaga os passos e mantém o tombstone. Repetir é sucesso; false = não existe (ou venceu) para este dono. */
export function consumirEntrega(dono: DonoEntrega): Promise<boolean> {
  return prisma.$transaction(async tx => {
    await travar(tx, dono.admin_user_id)
    const agora = new Date()
    const vivo = { ...dono, expira_em: { gt: agora } }
    const atual = await tx.tourGravacaoEntrega.findFirst({ where: vivo, select: { consumida_em: true, expira_em: true } })
    if (!atual) return false
    if (atual.consumida_em) return true
    // As sessões do mesmo lançamento vencem com menos de TTL_LANCAMENTO_S de diferença: o tombstone cobre todas.
    const expira_em = new Date(atual.expira_em.getTime() + TTL_LANCAMENTO_S * 1000)
    // A limpeza não usa o lock: sem linha atualizada, não houve consumo.
    const { count } = await tx.tourGravacaoEntrega.updateMany({
      where: { ...vivo, consumida_em: null },
      data: { passos: Prisma.DbNull, consumida_em: agora, expira_em },
    })
    return count === 1
  }, OPCOES_TRANSACAO_COM_LOCK)
}

export const limparEntregasVencidas = (agora = new Date()) =>
  prisma.tourGravacaoEntrega.deleteMany({ where: { expira_em: { lte: agora } } })
