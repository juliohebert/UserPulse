// ─── PGT-03B — cancelamento voluntário da assinatura ────────────────────────
// Encerra a renovação, mantém o período pago e nunca apaga débito anterior.
//   - intenção: operação CANCELAMENTO ativa + Tenant.cancelamento_solicitado_em;
//   - prova: assinatura INACTIVE no provedor e nenhuma cobrança de ciclo não
//     adquirido → Tenant.cancelamento_confirmado_em.
// Débito anterior inequívoco é preservado: retratado antes da primeira escrita e
// conferido a cada releitura; se sumir ou mudar, não há confirmação. Cobrança de
// situação indefinida bloqueia. Todas as escritas são idempotentes; retomar repete
// o mesmo caminho e nunca cria cobrança. DELETE da assinatura não é usado.
import { Prisma, type OperacaoCobranca, type Tenant } from '@prisma/client'
import prisma from '../lib/prisma'
import {
  buscarAssinaturaAsaas, inativarAssinaturaAsaas, listarTodasCobrancasDaAssinaturaAsaas, cancelarCobrancaAsaas,
  bloqueioOperacaoFinanceiraSelfService, dataCivilBRT, type AssinaturaAsaas, type CobrancaAsaas,
} from './asaasClient'
import {
  ErroContratacao, estadoVisivel, referenciaOperacao, rejeicaoInequivoca, travarTenant,
} from './contratacao'

export interface ResultadoCancelamento {
  situacao: 'nenhum' | 'processando' | 'incerta' | 'conferencia' | 'confirmado'
  mensagem: string
  referencia: string | null
  solicitadoEm: string | null
  /** Fim do período já pago. */
  acessoAte: string | null
}

const MENSAGEM: Record<ResultadoCancelamento['situacao'], string> = {
  nenhum: 'Não há cancelamento em andamento.',
  processando: 'O cancelamento está sendo processado. Aguarde um instante e verifique novamente.',
  incerta: 'Ainda não confirmamos o cancelamento no provedor de pagamento. Considere a assinatura ativa até a confirmação e use "Verificar novamente": nenhuma cobrança nova é criada.',
  conferencia: 'O cancelamento precisa de conferência do suporte antes de ser concluído.',
  confirmado: 'Assinatura cancelada. Não haverá novas renovações.',
}
const MENSAGEM_SUPORTE = 'Não foi possível cancelar por aqui com segurança. Nada foi alterado; fale com o suporte.'
const MENSAGEM_INDEFINIDA = 'Há uma cobrança em análise ou com situação indefinida nesta assinatura. Nada foi alterado; o cancelamento precisa ser feito com o suporte.'
const MENSAGEM_DEBITO_ALTERADO = 'Uma cobrança anterior não está como antes no provedor de pagamento. O cancelamento não foi confirmado; fale com o suporte.'
const MENSAGEM_PAGAMENTO_EM_TRANSITO = 'Há um pagamento recente aguardando confirmação. Nada foi alterado; tente cancelar novamente depois que o período pago for atualizado.'
const MENSAGEM_INDISPONIVEL = 'Não foi possível consultar o provedor de pagamento agora. Nada foi alterado; tente novamente em instantes.'
const MENSAGEM_RECUSADO = 'O provedor de pagamento recusou o cancelamento. Nada foi alterado; fale com o suporte.'

type TenantCancelavel = Pick<Tenant,
  'status' | 'licenca_fim' | 'asaas_customer_id' | 'asaas_subscription_id' | 'plano_pendente_id' | 'plano_downgrade_id'>

/** Por que o cliente não pode cancelar sozinho agora; null = pode. */
export function motivoCancelamentoIndisponivel(
  tenant: TenantCancelavel, contratacaoEmAberto: boolean, agora: Date = new Date(),
): string | null {
  const bloqueio = bloqueioOperacaoFinanceiraSelfService(tenant.status)
  if (bloqueio) return bloqueio
  if (!tenant.asaas_subscription_id || !tenant.asaas_customer_id) return 'Não há assinatura ativa para cancelar.'
  if (contratacaoEmAberto) return 'Há um pagamento em andamento. Conclua a verificação dele antes de cancelar, ou fale com o suporte.'
  if (tenant.plano_pendente_id) return 'Há uma contratação ou troca de plano aguardando pagamento. Cancele o upgrade pendente ou fale com o suporte antes de cancelar a assinatura.'
  if (tenant.plano_downgrade_id) return 'Há um downgrade agendado. Cancele o downgrade antes de cancelar a assinatura.'
  if (tenant.status !== 'ACTIVE' || !tenant.licenca_fim || tenant.licenca_fim.toISOString().slice(0, 10) < dataCivilBRT(agora)) {
    return 'Não há um período pago vigente confirmado. Para cancelar, fale com o suporte.'
  }
  return null
}

const PAGAS = new Set(['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'])
const ENCERRADAS = new Set([...PAGAS, 'REFUNDED'])

/**
 * Cobrança ainda não devida quando o cliente pediu o cancelamento: vence no dia
 * do pedido ou depois. O que venceu antes é débito anterior e nunca é apagado.
 */
export function cobrancaDeCicloNaoAdquirido(
  c: Pick<CobrancaAsaas, 'status' | 'dueDate'>, solicitadoEm: Date | null | undefined,
): boolean {
  return Boolean(solicitadoEm) && (c.status === 'PENDING' || c.status === 'OVERDUE') && c.dueDate >= dataCivilBRT(solicitadoEm!)
}

export function classificarCobrancas(cobrancas: CobrancaAsaas[], solicitadoEm: Date, licencaFim: Date | null) {
  const vivas = cobrancas.filter(c => !c.deleted)
  const fimPago = licencaFim?.toISOString().slice(0, 10)
  const abertas = vivas.filter(c => !ENCERRADAS.has(c.status))
  // Só é inequívoca a cobrança aberta, num status conhecido e sem data de pagamento.
  const inequivoca = (c: CobrancaAsaas) => (c.status === 'PENDING' || c.status === 'OVERDUE') && !c.paymentDate
  const futuras = abertas.filter(c => inequivoca(c) && cobrancaDeCicloNaoAdquirido(c, solicitadoEm))
  const debitos = abertas.filter(c => inequivoca(c) && c.dueDate < dataCivilBRT(solicitadoEm))
  return {
    futuras,
    debitos,
    // Qualquer outra situação aberta: na dúvida, não mexe.
    indefinidas: abertas.filter(c => !futuras.includes(c) && !debitos.includes(c)),
    // Pago além do fim da licença local: o webhook ainda não refletiu o período.
    emTransito: vivas.filter(c => PAGAS.has(c.status) && (!fimPago || c.dueDate >= fimPago)),
  }
}

export type DebitoAnterior = Pick<CobrancaAsaas, 'id' | 'status' | 'dueDate' | 'value'>

/**
 * Débitos que o provedor deixou de preservar: sumiram, mudaram de valor ou
 * vencimento, ou de status sem ser por atraso ou pagamento.
 */
export function debitosNaoPreservados(antes: DebitoAnterior[], agora: CobrancaAsaas[]): DebitoAnterior[] {
  return antes.filter(d => {
    const c = agora.find(x => x.id === d.id && !x.deleted)
    return !c || c.value !== d.value || c.dueDate !== d.dueDate
      || !(c.status === d.status || (d.status === 'PENDING' && c.status === 'OVERDUE') || PAGAS.has(c.status))
  })
}

/** Grava o retrato uma única vez (antes de qualquer escrita) e devolve o gravado. */
async function registrarDebitos(opId: string, debitos: CobrancaAsaas[]): Promise<DebitoAnterior[]> {
  await prisma.operacaoCobranca.updateMany({
    where: { id: opId, ativa: true, debitos_anteriores: { equals: Prisma.DbNull } },
    data: { debitos_anteriores: debitos.map(({ id, status, dueDate, value }) => ({ id, status, dueDate, value })) },
  })
  const { debitos_anteriores } = await prisma.operacaoCobranca.findUniqueOrThrow({ where: { id: opId } })
  return (debitos_anteriores ?? []) as unknown as DebitoAnterior[]
}

const operacaoDeCancelamento = (tenantId: string) =>
  prisma.operacaoCobranca.findFirst({ where: { tenant_id: tenantId, escopo: 'CANCELAMENTO', ativa: true } })

/** Data civil (AAAA-MM-DD) do fim do período pago, como a tela exibe. */
export const diaPago = (licencaFim: Date | null) => licencaFim?.toISOString().slice(0, 10) ?? null

/** Estado persistido (sem chamar o provedor); null = nunca pediu. */
export async function situacaoCancelamento(
  tenant: Pick<Tenant, 'id' | 'licenca_fim' | 'cancelamento_solicitado_em' | 'cancelamento_confirmado_em'>,
): Promise<ResultadoCancelamento | null> {
  if (!tenant.cancelamento_solicitado_em) return null
  const op = tenant.cancelamento_confirmado_em ? null : await operacaoDeCancelamento(tenant.id)
  const situacao = tenant.cancelamento_confirmado_em ? 'confirmado' : op ? estadoVisivel(op) : 'conferencia'
  return {
    situacao,
    mensagem: MENSAGEM[situacao],
    referencia: op ? referenciaOperacao(op.id) : null,
    solicitadoEm: tenant.cancelamento_solicitado_em.toISOString(),
    acessoAte: diaPago(tenant.licenca_fim),
  }
}

async function atual(tenantId: string): Promise<ResultadoCancelamento> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })
  return await situacaoCancelamento(tenant) ?? {
    situacao: 'nenhum', mensagem: MENSAGEM.nenhum, referencia: null, solicitadoEm: null,
    acessoAte: diaPago(tenant.licenca_fim),
  }
}

async function marcar(opId: string, data: Prisma.OperacaoCobrancaUpdateManyMutationInput): Promise<void> {
  await prisma.operacaoCobranca.updateMany({ where: { id: opId, ativa: true }, data })
}

/**
 * Desiste sem ter escrito no provedor: encerra a operação e apaga a intenção.
 * Se outra execução já escreveu (ou concluiu), não desfaz nada e devolve false.
 */
async function desistir(op: OperacaoCobranca, estado: 'LIBERADA' | 'REJEITADA', semEscrita = true): Promise<boolean> {
  return prisma.$transaction(async tx => {
    await travarTenant(tx, op.tenant_id)
    const { count } = await tx.operacaoCobranca.updateMany({
      where: { id: op.id, ativa: true, ...(semEscrita ? { cobranca_enviada: false } : {}) },
      data: { ativa: null, estado, encerrado_em: new Date() },
    })
    if (count) await tx.tenant.update({ where: { id: op.tenant_id }, data: { cancelamento_solicitado_em: null } })
    return count === 1
  })
}

async function reservar(tenantId: string): Promise<OperacaoCobranca | null> {
  return prisma.$transaction(async tx => {
    await travarTenant(tx, tenantId)
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } })
    // Outra requisição chegou antes: quem responde é o estado dela.
    if (tenant.cancelamento_solicitado_em) return null
    const emAberto = await tx.operacaoCobranca.count({ where: { tenant_id: tenantId, ativa: true } })
    const motivo = motivoCancelamentoIndisponivel(tenant, emAberto > 0)
    if (motivo) throw new ErroContratacao(409, motivo, 'CANCELAMENTO_INDISPONIVEL')
    await tx.tenant.update({ where: { id: tenantId }, data: { cancelamento_solicitado_em: new Date() } })
    return tx.operacaoCobranca.create({
      data: { tenant_id: tenantId, escopo: 'CANCELAMENTO', plano_id: tenant.plano_id ?? '', provedor_id: tenant.asaas_subscription_id },
    })
  })
}

async function retrato(subscriptionId: string): Promise<{ assinatura: AssinaturaAsaas; cobrancas: CobrancaAsaas[] | null }> {
  const assinatura = await buscarAssinaturaAsaas(subscriptionId)
  return { assinatura, cobrancas: await listarTodasCobrancasDaAssinaturaAsaas(subscriptionId) }
}

const encerradaNoProvedor = (a: AssinaturaAsaas) => a.deleted === true || a.status === 'INACTIVE'

async function executar(op: OperacaoCobranca): Promise<ResultadoCancelamento> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: op.tenant_id } })
  const assinaturaId = op.provedor_id!
  const solicitadoEm = tenant.cancelamento_solicitado_em
  if (!solicitadoEm) return atual(op.tenant_id)
  let escrito = op.cobranca_enviada

  // Antes de qualquer escrita: desiste sem deixar rastro de cancelamento.
  const parar = async (mensagem: string, codigo: string, status = 409): Promise<ResultadoCancelamento> => {
    if (!escrito && await desistir(op, 'LIBERADA')) throw new ErroContratacao(status, mensagem, codigo)
    await marcar(op.id, { estado: codigo === 'PROVEDOR_INDISPONIVEL' ? 'INCERTA' : 'CONFERENCIA' })
    return atual(op.tenant_id)
  }

  await marcar(op.id, { verificado_em: new Date() })
  try {
    let { assinatura, cobrancas } = await retrato(assinaturaId)
    if (!cobrancas || tenant.asaas_subscription_id !== assinaturaId
      || (assinatura.customer !== undefined && assinatura.customer !== tenant.asaas_customer_id)) {
      return parar(MENSAGEM_SUPORTE, 'CONFERENCIA_NECESSARIA')
    }
    const situacao = classificarCobrancas(cobrancas, solicitadoEm, tenant.licenca_fim)
    if (situacao.indefinidas.length) return parar(MENSAGEM_INDEFINIDA, 'COBRANCA_INDEFINIDA')
    if (!escrito && situacao.emTransito.length) return parar(MENSAGEM_PAGAMENTO_EM_TRANSITO, 'PAGAMENTO_EM_CONFIRMACAO')

    const antes = await registrarDebitos(op.id, situacao.debitos)
    const perdeuDebito = (lista: CobrancaAsaas[]) => {
      const perdidos = debitosNaoPreservados(antes, lista)
      if (perdidos.length) {
        console.error(`RISCO cancelamento (operação ${op.id}): débito anterior não preservado no provedor:`, perdidos.map(d => d.id).join(', '))
      }
      return perdidos.length > 0
    }
    if (perdeuDebito(cobrancas)) return parar(MENSAGEM_DEBITO_ALTERADO, 'DEBITO_ALTERADO')

    if (!encerradaNoProvedor(assinatura)) {
      // Marca antes do envio; operação já encerrada não envia.
      const { count } = await prisma.operacaoCobranca.updateMany({
        where: { id: op.id, ativa: true }, data: { cobranca_enviada: true },
      })
      if (!count) return atual(op.tenant_id)
      const primeiroEnvio = !escrito
      escrito = true
      try {
        await inativarAssinaturaAsaas(assinaturaId)
      } catch (err) {
        if (primeiroEnvio && rejeicaoInequivoca(err)) {
          await desistir(op, 'REJEITADA', false)
          throw new ErroContratacao(502, MENSAGEM_RECUSADO, 'CANCELAMENTO_RECUSADO', err)
        }
        throw err
      }
      ;({ assinatura, cobrancas } = await retrato(assinaturaId))
      if (!cobrancas || !encerradaNoProvedor(assinatura)) return parar(MENSAGEM_INDISPONIVEL, 'PROVEDOR_INDISPONIVEL', 502)
    }

    // Antes de excluir: se a inativação mexeu em débito, nada mais é tocado.
    if (perdeuDebito(cobrancas)) return parar(MENSAGEM_DEBITO_ALTERADO, 'DEBITO_ALTERADO')
    const removiveis = classificarCobrancas(cobrancas, solicitadoEm, tenant.licenca_fim).futuras
      .filter(c => !antes.some(d => d.id === c.id))
    for (const cobranca of removiveis) {
      escrito = true
      await marcar(op.id, { cobranca_enviada: true })
      // O erro não decide nada: a releitura abaixo é a prova.
      await cancelarCobrancaAsaas(cobranca.id).catch(err => console.error(`Cancelamento: cobrança não removida (${op.id}):`, err))
    }

    const final = await retrato(assinaturaId)
    if (!final.cobrancas || !encerradaNoProvedor(final.assinatura)) return parar(MENSAGEM_INDISPONIVEL, 'PROVEDOR_INDISPONIVEL', 502)
    const resto = classificarCobrancas(final.cobrancas, solicitadoEm, tenant.licenca_fim)
    if (resto.futuras.length) return parar(MENSAGEM_INDISPONIVEL, 'PROVEDOR_INDISPONIVEL', 502)
    if (perdeuDebito(final.cobrancas)) return parar(MENSAGEM_DEBITO_ALTERADO, 'DEBITO_ALTERADO')
    if (resto.indefinidas.length) return parar(MENSAGEM_INDEFINIDA, 'COBRANCA_INDEFINIDA')
  } catch (err) {
    if (err instanceof ErroContratacao) throw err
    console.error(`Cancelamento sem confirmação (operação ${op.id}):`, err)
    return parar(MENSAGEM_INDISPONIVEL, 'PROVEDOR_INDISPONIVEL', 502)
  }

  // Operação e Tenant mudam juntos.
  await prisma.$transaction(async tx => {
    await travarTenant(tx, op.tenant_id)
    const { count } = await tx.operacaoCobranca.updateMany({
      where: { id: op.id, ativa: true }, data: { ativa: null, estado: 'CONCLUIDA', encerrado_em: new Date() },
    })
    if (count) {
      await tx.tenant.update({
        where: { id: op.tenant_id },
        data: {
          cancelamento_confirmado_em: new Date(), asaas_status: 'INACTIVE',
          asaas_ultima_sincronizacao: new Date(), proxima_cobranca: null,
        },
      })
    }
  })
  return atual(op.tenant_id)
}

async function retomar(op: OperacaoCobranca): Promise<ResultadoCancelamento> {
  // Requisição possivelmente viva: não disputa com ela.
  if (estadoVisivel(op) === 'processando') return atual(op.tenant_id)
  return executar(op)
}

/** Pedido explícito do cliente. Repetir o pedido retoma o mesmo cancelamento. */
export async function solicitarCancelamento(tenantId: string): Promise<ResultadoCancelamento> {
  const existente = await operacaoDeCancelamento(tenantId)
  if (existente) return retomar(existente)
  const nova = await reservar(tenantId)
  return nova ? executar(nova) : atual(tenantId)
}

/** Reconcilia um pedido já feito; nunca inicia um cancelamento. */
export async function verificarCancelamento(tenantId: string): Promise<ResultadoCancelamento> {
  const op = await operacaoDeCancelamento(tenantId)
  return op ? retomar(op) : atual(tenantId)
}
