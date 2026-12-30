// ─── PGT-03A — contratação/upgrade sem duplicidade e recuperação segura ─────
// Cada escrita no Asaas passa por uma OperacaoCobranca: uma ativa por
// tenant+escopo (índice único, vale entre abas e processos). O id da operação vai
// no externalReference, e é por ele que um resultado incerto é reencontrado.
//
// Regra de liberação (nunca por tempo decorrido nem por listagem vazia):
//   - a assinatura/cobrança nunca chegou a ser enviada; ou
//   - o Asaas recusou o envio sem ambiguidade (rejeicaoInequivoca); ou
//   - o item criado por esta operação aparece como excluído no Asaas E nada
//     do cliente ainda cobra, foi pago ou conflita (ver semRisco*).
// Fora disso a operação segue ativa e bloqueia SÓ nova contratação/upgrade.
import { Prisma, type EscopoOperacaoCobranca, type OperacaoCobranca, type Plano, type Tenant } from '@prisma/client'
import prisma from '../lib/prisma'
import { bloqueioContratacaoAsaas, problemaConfigAsaas } from '../lib/asaasConfig'
import {
  criarClienteAsaas, criarAssinaturaAsaas, criarCobrancaAvulsaAsaas, listarCobrancasAsaas, buscarCobrancaAsaas,
  listarClientesAsaasPorTenant, listarAssinaturasDoClienteAsaas, listarCobrancasDoClienteAsaas,
  retratoFinanceiroDoCliente, erroAsaasStatus, urlDePagamentoSegura, PREFIXO_DESCRICAO_UPGRADE,
  type AssinaturaAsaas, type CobrancaAsaas, type DadosCobrancaAsaas, type DadosCobrancaAvulsaAsaas,
} from './asaasClient'

// Só decide o texto ("processando" x "incerta") e quando a verificação pode agir
// sobre uma requisição possivelmente viva. Acima do pior caso de uma requisição.
export const JANELA_PROCESSANDO_MS = 2 * 60_000

export type EstadoVisivel = 'processando' | 'incerta' | 'conferencia'

export function estadoVisivel(op: Pick<OperacaoCobranca, 'estado' | 'criado_em'>, agora = Date.now()): EstadoVisivel {
  if (op.estado === 'CONFERENCIA') return 'conferencia'
  return op.estado === 'PROCESSANDO' && agora - op.criado_em.getTime() <= JANELA_PROCESSANDO_MS ? 'processando' : 'incerta'
}

/** Referência curta para a pessoa citar ao suporte. */
export const referenciaOperacao = (id: string) => id.slice(0, 8).toUpperCase()

/** Contratação/upgrade em aberto. O cancelamento (PGT-03B) tem fluxo próprio em cancelamento.ts. */
export function operacaoAtiva(tenantId: string): Promise<OperacaoCobranca | null> {
  return prisma.operacaoCobranca.findFirst({
    where: { tenant_id: tenantId, ativa: true, escopo: { in: ['ASSINATURA', 'UPGRADE'] } }, orderBy: { criado_em: 'desc' },
  })
}

/** Erro com texto seguro para o cliente. */
export class ErroContratacao extends Error {
  constructor(readonly status: number, mensagem: string, readonly codigo: string, readonly causa?: unknown) {
    super(mensagem)
  }
}

export const MENSAGEM_EM_ANDAMENTO = 'Já existe uma solicitação de pagamento em andamento. Use "Verificar situação" antes de tentar de novo.'
export const MENSAGEM_ASSINATURA_EM_CANCELAMENTO = 'Há um cancelamento desta assinatura registrado. Para voltar a contratar ou trocar de plano, fale com o suporte.'
export const MENSAGEM_UPGRADE_BLOQUEIA_DOWNGRADE = 'Há um upgrade aguardando confirmação, e agendar um downgrade agora poderia conflitar com ele. Em Minha Assinatura, use "Verificar situação" (ou fale com o suporte) antes de agendar.'
const MENSAGEM_NAO_LIBERADA = 'A contratação on-line ainda não está disponível. Nada foi cobrado; fale com o suporte.'
const MENSAGEM_INCERTA = 'Não recebemos a confirmação do provedor de pagamento. Para não gerar cobrança em duplicidade, não repita o pedido: use "Verificar situação".'
const MENSAGEM_AINDA_INCERTA = 'Ainda não foi possível confirmar no provedor se a cobrança foi criada. Nada novo será gerado. Verifique mais tarde ou fale com o suporte informando a referência.'
const MENSAGEM_RECUSADA = 'O provedor de pagamento recusou a solicitação. Confira os dados de cobrança e tente novamente.'
const MENSAGEM_INDISPONIVEL = 'Não foi possível falar com o provedor de pagamento agora. Nada foi cobrado; tente novamente em instantes.'
const MENSAGEM_CONFERENCIA = 'Há um registro de pagamento que precisa de conferência. Fale com o suporte antes de continuar.'
const MENSAGEM_LIBERADA = 'Confirmamos que nenhuma cobrança ficou ativa. Você já pode tentar contratar novamente.'

/**
 * Só estas respostas provam que NADA foi criado: 401 (não autenticado) e 400 de
 * validação (todos os códigos `invalid_*`, exceto `invalid_action`). 403, 404,
 * 408, 409, 422, 429, 5xx, rede e timeout são ambíguos.
 */
export function rejeicaoInequivoca(err: unknown): boolean {
  const status = erroAsaasStatus(err)
  if (status === 401) return true
  if (status !== 400) return false
  try {
    const erros = JSON.parse((err as Error).message.replace(/^Asaas respondeu 400: /, ''))
    return Array.isArray(erros) && erros.length > 0
      && erros.every(e => typeof e?.code === 'string' && /^invalid_/.test(e.code) && e.code !== 'invalid_action')
  } catch {
    return false
  }
}

const referenciaExterna = (base: string | null | undefined, opId: string) => `${base ? `${base}|` : ''}op:${opId}`
const daOperacao = (item: AssinaturaAsaas | CobrancaAsaas, opId: string) =>
  typeof item.externalReference === 'string' && item.externalReference.endsWith(`op:${opId}`)

/** Serializa decisões financeiras concorrentes do mesmo tenant (upgrade x downgrade). */
export async function travarTenant(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`
}

function recusarSe(motivo: string | null): void {
  if (motivo) throw new ErroContratacao(503, MENSAGEM_NAO_LIBERADA, 'CONTRATACAO_NAO_LIBERADA', new Error(motivo))
}

// Chamar antes de reservar ou consultar o Asaas.
export const exigirContratacaoLiberada = (tenantId: string) => recusarSe(bloqueioContratacaoAsaas(tenantId))
export const exigirConfigAsaas = () => recusarSe(problemaConfigAsaas())

async function reservar(
  tenantId: string, escopo: EscopoOperacaoCobranca, planoId: string, origemSaas = false,
): Promise<OperacaoCobranca> {
  exigirContratacaoLiberada(tenantId)
  const emAndamento = new ErroContratacao(409, MENSAGEM_EM_ANDAMENTO, 'OPERACAO_EM_ANDAMENTO')
  try {
    return await prisma.$transaction(async tx => {
      await travarTenant(tx, tenantId)
      if (await tx.tenant.count({ where: { id: tenantId, cancelamento_solicitado_em: { not: null } } })) {
        throw new ErroContratacao(409, MENSAGEM_ASSINATURA_EM_CANCELAMENTO, 'ASSINATURA_EM_CANCELAMENTO')
      }
      const livre = await tx.tenant.count({
        where: {
          id: tenantId,
          ...(escopo === 'ASSINATURA' ? { asaas_subscription_id: null } : { plano_pendente_id: null, plano_downgrade_id: null }),
        },
      })
      if (!livre) throw emAndamento
      return tx.operacaoCobranca.create({
        data: { tenant_id: tenantId, escopo, plano_id: planoId, origem_saas: origemSaas },
      })
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw emAndamento
    throw err
  }
}

const encerrada = (estado: 'CONCLUIDA' | 'REJEITADA' | 'LIBERADA' | 'CONFERENCIA') =>
  ({ ativa: null, estado, encerrado_em: new Date() })

async function atualizarAtiva(opId: string, data: Prisma.OperacaoCobrancaUpdateManyMutationInput): Promise<boolean> {
  return (await prisma.operacaoCobranca.updateMany({ where: { id: opId, ativa: true }, data })).count === 1
}

// Consulta anterior a qualquer escrita desta operação: se falhar, nada foi enviado.
async function consultarOuEncerrar<T>(op: OperacaoCobranca, consulta: () => Promise<T>): Promise<T> {
  try {
    return await consulta()
  } catch (err) {
    await atualizarAtiva(op.id, encerrada('LIBERADA'))
    throw new ErroContratacao(502, MENSAGEM_INDISPONIVEL, 'PROVEDOR_INDISPONIVEL', err)
  }
}

async function enviar<T>(
  op: OperacaoCobranca, marco: 'cliente_enviado' | 'cobranca_enviada', escrita: () => Promise<T>,
): Promise<T> {
  // Marca antes do envio; se a operação já foi encerrada, não envia.
  if (!(await atualizarAtiva(op.id, { [marco]: true }))) {
    throw new ErroContratacao(409, MENSAGEM_EM_ANDAMENTO, 'OPERACAO_EM_ANDAMENTO')
  }
  try {
    return await escrita()
  } catch (err) {
    if (rejeicaoInequivoca(err)) {
      await atualizarAtiva(op.id, encerrada('REJEITADA'))
      throw new ErroContratacao(502, MENSAGEM_RECUSADA, 'PAGAMENTO_RECUSADO', err)
    }
    await atualizarAtiva(op.id, { estado: 'INCERTA' })
    throw new ErroContratacao(502, MENSAGEM_INCERTA, 'RESULTADO_INCERTO', err)
  }
}

// Achado incompatível antes de escrever: encerra (nada foi enviado) e pede conferência.
async function pararParaConferencia(op: OperacaoCobranca): Promise<never> {
  await atualizarAtiva(op.id, encerrada('CONFERENCIA'))
  throw new ErroContratacao(409, MENSAGEM_CONFERENCIA, 'CONFERENCIA_NECESSARIA')
}

const assinaturaDoPlano = (a: AssinaturaAsaas, plano: Pick<Plano, 'asaas_subscription_value' | 'asaas_billing_cycle'>) =>
  a.status === 'ACTIVE' && Number(a.value) === Number(plano.asaas_subscription_value)
  && (!a.cycle || a.cycle === (plano.asaas_billing_cycle || 'MONTHLY').toUpperCase())

// Eventos que ficaram aguardando este vínculo voltam à fila (inclusive esgotados).
// Legado nunca enfileirado (tentativas = 0) continua intocado.
async function reenfileirarEventos(onde: Prisma.AsaasWebhookEventWhereInput): Promise<void> {
  await prisma.asaasWebhookEvent.updateMany({
    where: { ...onde, processado: false, reprocessamento_tentativas: { gt: 0 } },
    data: { reprocessamento_tentativas: 1, reprocessamento_proxima_em: new Date() },
  })
}

// Operação e Tenant mudam juntos, ou nada muda.
async function concluir(
  op: OperacaoCobranca, provedorId: string, onde: Prisma.TenantWhereInput, dados: Prisma.TenantUncheckedUpdateManyInput,
): Promise<void> {
  await prisma.$transaction(async tx => {
    const operacao = await tx.operacaoCobranca.updateMany({
      where: { id: op.id, ativa: true }, data: { ...encerrada('CONCLUIDA'), provedor_id: provedorId },
    })
    const tenant = operacao.count
      ? await tx.tenant.updateMany({ where: { id: op.tenant_id, ...onde }, data: dados })
      : { count: 0 }
    if (tenant.count !== 1) throw new ErroContratacao(409, MENSAGEM_CONFERENCIA, 'CONFERENCIA_NECESSARIA')
  })
}

async function registrarAssinatura(op: OperacaoCobranca, customerId: string, assinatura: AssinaturaAsaas): Promise<void> {
  await concluir(op, assinatura.id, { asaas_subscription_id: null }, {
    asaas_customer_id: customerId,
    asaas_subscription_id: assinatura.id,
    asaas_status: assinatura.status,
    asaas_ultima_sincronizacao: new Date(),
    ...(op.origem_saas ? {} : { plano_pendente_id: op.plano_id }),
  })
  await reenfileirarEventos({ subscription_id: assinatura.id })
}

async function registrarUpgrade(op: OperacaoCobranca, paymentId: string): Promise<void> {
  await concluir(op, paymentId, { plano_pendente_id: null }, {
    plano_pendente_id: op.plano_id, plano_pendente_payment_id: paymentId,
  })
  await reenfileirarEventos({ payment_id: paymentId })
}

export async function contratarAssinatura(params: {
  tenant: Pick<Tenant, 'id'>
  plano: Plano
  billingType: 'BOLETO' | 'PIX' | 'CREDIT_CARD' | 'UNDEFINED'
  nextDueDate: string
  dadosCliente: DadosCobrancaAsaas | null
  aplicarPlano: boolean
}): Promise<AssinaturaAsaas> {
  const { tenant, plano, billingType, nextDueDate, dadosCliente, aplicarPlano } = params
  const op = await reservar(tenant.id, 'ASSINATURA', plano.id, !aplicarPlano)

  // Releitura após a reserva: a sessão pode estar desatualizada.
  let customerId = (await prisma.tenant.findUniqueOrThrow({
    where: { id: tenant.id }, select: { asaas_customer_id: true },
  })).asaas_customer_id

  if (!customerId) {
    const [existente] = await consultarOuEncerrar(op, () => listarClientesAsaasPorTenant(tenant.id))
    if (existente) customerId = existente.id
    else if (!dadosCliente) {
      await atualizarAtiva(op.id, encerrada('LIBERADA'))
      throw new ErroContratacao(400, 'Preencha os dados de cobrança (nome e CPF/CNPJ) antes de assinar.', 'DADOS_INCOMPLETOS')
    } else {
      customerId = (await enviar(op, 'cliente_enviado', () => criarClienteAsaas({ id: tenant.id }, dadosCliente))).id
    }
    // Guardado antes da assinatura: falha adiante não cria outro cliente.
    await prisma.tenant.updateMany({ where: { id: tenant.id, asaas_customer_id: null }, data: { asaas_customer_id: customerId } })
  }
  const cliente = customerId

  // Legado/órfão: uma única assinatura compatível é reaproveitada; o resto é conferência.
  const existentes = (await consultarOuEncerrar(op, () => listarAssinaturasDoClienteAsaas(cliente))).filter(a => !a.deleted)
  if (existentes.length > 1 || (existentes[0] && !assinaturaDoPlano(existentes[0], plano))) return pararParaConferencia(op)

  const assinatura = existentes[0] ?? await enviar(op, 'cobranca_enviada', () => criarAssinaturaAsaas(
    cliente, { ...plano, asaas_external_reference: referenciaExterna(plano.asaas_external_reference, op.id) },
    { billingType, nextDueDate },
  ))
  await atualizarAtiva(op.id, { provedor_id: assinatura.id })
  await registrarAssinatura(op, cliente, assinatura)
  return assinatura
}

const upgradeAvulso = (c: CobrancaAsaas) => !c.subscription && Boolean(c.description?.startsWith(PREFIXO_DESCRICAO_UPGRADE))
const referenciaDoPlano = (c: CobrancaAsaas, planoId: string) => String(c.externalReference ?? '').split('|')[0] === planoId
const emAberto = (c: CobrancaAsaas) => c.status === 'PENDING' || c.status === 'OVERDUE'
const paga = (c: CobrancaAsaas) => c.status === 'CONFIRMED' || c.status === 'RECEIVED' || c.status === 'RECEIVED_IN_CASH'

export async function contratarUpgrade(
  tenantId: string, customerId: string, planoId: string, dados: Omit<DadosCobrancaAvulsaAsaas, 'externalReference'>,
): Promise<CobrancaAsaas> {
  const op = await reservar(tenantId, 'UPGRADE', planoId)
  const abertas = (await consultarOuEncerrar(op, () => listarCobrancasDoClienteAsaas(customerId)))
    .filter(c => !c.deleted && upgradeAvulso(c) && emAberto(c))
  // Legado/órfão: só reaproveita cobrança idêntica à que seria criada.
  if (abertas.length > 1 || (abertas[0] && (!referenciaDoPlano(abertas[0], planoId) || Number(abertas[0].value) !== dados.value))) {
    return pararParaConferencia(op)
  }
  const cobranca = abertas[0] ?? await enviar(op, 'cobranca_enviada', () =>
    criarCobrancaAvulsaAsaas(customerId, { ...dados, externalReference: referenciaExterna(planoId, op.id) }))
  await atualizarAtiva(op.id, { provedor_id: cobranca.id })
  await registrarUpgrade(op, cobranca.id)
  return cobranca
}

export type SituacaoPendencia =
  | 'nenhuma' | 'processando' | 'incerta' | 'liberada' | 'aguardando_pagamento' | 'pago_em_confirmacao' | 'conferencia'

export interface ResultadoPendencia {
  situacao: SituacaoPendencia
  invoiceUrl: string | null
  mensagem: string
}

const resultado = (situacao: SituacaoPendencia, mensagem: string, invoiceUrl: string | null = null): ResultadoPendencia =>
  ({ situacao, mensagem, invoiceUrl })

function resultadoDaCobranca(cobranca: CobrancaAsaas | undefined): ResultadoPendencia {
  if (!cobranca) return resultado('aguardando_pagamento', 'A cobrança ainda está sendo gerada. Verifique novamente em instantes.')
  if (paga(cobranca)) {
    return resultado('pago_em_confirmacao', 'Pagamento recebido pelo provedor. Aguardando a confirmação para liberar o plano.')
  }
  const link = urlDePagamentoSegura(cobranca.invoiceUrl, cobranca.bankSlipUrl)
  if (emAberto(cobranca) && link) return resultado('aguardando_pagamento', 'Seu pagamento está pronto. Continue na mesma cobrança.', link)
  return resultado('conferencia', MENSAGEM_CONFERENCIA)
}

async function liberar(op: OperacaoCobranca, condicao: Prisma.OperacaoCobrancaWhereInput = {}): Promise<ResultadoPendencia> {
  const { count } = await prisma.operacaoCobranca.updateMany({
    where: { id: op.id, ativa: true, ...condicao }, data: encerrada('LIBERADA'),
  })
  return count ? resultado('liberada', MENSAGEM_LIBERADA) : resultado('processando', MENSAGEM_EM_ANDAMENTO)
}

async function conferir(op: OperacaoCobranca): Promise<ResultadoPendencia> {
  await atualizarAtiva(op.id, { estado: 'CONFERENCIA' })
  return resultado('conferencia', MENSAGEM_CONFERENCIA)
}

/** Excluída enquanto ainda não paga. Qualquer outro status é ambíguo. */
export const excluidaSemLiquidacao = (c: Pick<CobrancaAsaas, 'deleted' | 'status' | 'paymentDate'>) =>
  c.deleted === true && (c.status === 'PENDING' || c.status === 'OVERDUE') && !c.paymentDate

// Pagamento que o webhook já nos contou vale mais que uma listagem.
async function houvePagamentoConfirmado(onde: Prisma.AsaasWebhookEventWhereInput): Promise<boolean> {
  return (await prisma.asaasWebhookEvent.count({
    where: { ...onde, evento: { in: ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'] } },
  })) > 0
}

// O item foi excluído: só libera se nada mais puder cobrar ou já tiver cobrado.
async function semRiscoAposExcluirAssinatura(customerId: string, ids: string[]): Promise<boolean> {
  const retrato = await retratoFinanceiroDoCliente(customerId)
  if (!retrato || retrato.assinaturas.some(a => !a.deleted)) return false
  const arriscada = retrato.cobrancas.some(c =>
    c.subscription && ids.includes(c.subscription) ? !excluidaSemLiquidacao(c) : !c.deleted && emAberto(c))
  return !arriscada && !(await houvePagamentoConfirmado({ subscription_id: { in: ids } }))
}

async function semRiscoAposExcluirUpgrade(customerId: string, planoId: string, excluidas: CobrancaAsaas[]): Promise<boolean> {
  if (!excluidas.every(excluidaSemLiquidacao)) return false
  const retrato = await retratoFinanceiroDoCliente(customerId)
  if (!retrato) return false
  const conflitante = retrato.cobrancas.some(c => !c.deleted && upgradeAvulso(c)
    && (emAberto(c) || c.status === 'AWAITING_RISK_ANALYSIS' || referenciaDoPlano(c, planoId)))
  return !conflitante && !(await houvePagamentoConfirmado({ payment_id: { in: excluidas.map(c => c.id) } }))
}

// Reencontra o que ESTA operação enviou. Nunca cria nada.
async function reconciliar(op: OperacaoCobranca): Promise<ResultadoPendencia> {
  await atualizarAtiva(op.id, { verificado_em: new Date() })
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: op.tenant_id }, select: { asaas_customer_id: true } })
  const customerId = tenant.asaas_customer_id
    ?? (await listarClientesAsaasPorTenant(op.tenant_id))[0]?.id ?? null

  if (!op.cobranca_enviada) {
    // Cliente enviado e ainda não encontrado: não arriscar um segundo cadastro.
    if (op.cliente_enviado && !customerId) return resultado('incerta', MENSAGEM_AINDA_INCERTA)
    if (customerId) {
      await prisma.tenant.updateMany({ where: { id: op.tenant_id, asaas_customer_id: null }, data: { asaas_customer_id: customerId } })
    }
    return liberar(op, { cobranca_enviada: false })
  }
  if (!customerId) return resultado('incerta', MENSAGEM_AINDA_INCERTA)

  if (op.escopo === 'ASSINATURA') {
    const achadas = (await listarAssinaturasDoClienteAsaas(customerId))
      .filter(a => a.id === op.provedor_id || daOperacao(a, op.id))
    const ativas = achadas.filter(a => !a.deleted)
    if (ativas.length === 0) {
      if (!achadas.length) return resultado('incerta', MENSAGEM_AINDA_INCERTA)
      return await semRiscoAposExcluirAssinatura(customerId, achadas.map(a => a.id)) ? liberar(op) : conferir(op)
    }
    const plano = await prisma.plano.findUnique({ where: { id: op.plano_id } })
    if (ativas.length > 1 || !plano || !assinaturaDoPlano(ativas[0], plano)) return conferir(op)
    await registrarAssinatura(op, customerId, ativas[0])
    const { data } = await listarCobrancasAsaas(ativas[0].id)
    return resultadoDaCobranca(data.find(emAberto) ?? data[0])
  }

  const achadas = op.provedor_id
    ? [await buscarCobrancaAsaas(op.provedor_id)]
    : (await listarCobrancasDoClienteAsaas(customerId, referenciaExterna(op.plano_id, op.id))).filter(c => daOperacao(c, op.id))
  const ativas = achadas.filter(c => !c.deleted && c.customer === customerId && upgradeAvulso(c))
  if (ativas.length === 0) {
    if (!achadas.length || !achadas.every(c => c.deleted && c.customer === customerId)) {
      return resultado('incerta', MENSAGEM_AINDA_INCERTA)
    }
    return await semRiscoAposExcluirUpgrade(customerId, op.plano_id, achadas) ? liberar(op) : conferir(op)
  }
  if (ativas.length > 1 || !(emAberto(ativas[0]) || paga(ativas[0]))) return conferir(op)
  await registrarUpgrade(op, ativas[0].id)
  return resultadoDaCobranca(ativas[0])
}

/** Situação da contratação do tenant da sessão e o link da MESMA cobrança. */
export async function verificarPendencia(tenantId: string): Promise<ResultadoPendencia> {
  const op = await operacaoAtiva(tenantId)
  try {
    if (op && estadoVisivel(op) === 'processando') {
      return resultado('processando', 'Sua solicitação ainda está sendo processada. Aguarde um instante e verifique novamente.')
    }
    if (op) return await reconciliar(op)

    // Sem operação ativa (inclusive o que foi contratado antes dela existir).
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { asaas_customer_id: true, asaas_subscription_id: true, plano_pendente_id: true, plano_pendente_payment_id: true },
    })
    if (tenant.plano_pendente_id && tenant.plano_pendente_payment_id) {
      const cobranca = await buscarCobrancaAsaas(tenant.plano_pendente_payment_id)
      // Defesa de isolamento: só devolve link de cobrança do customer deste tenant.
      if (cobranca.customer !== tenant.asaas_customer_id || cobranca.deleted) return resultado('conferencia', MENSAGEM_CONFERENCIA)
      return resultadoDaCobranca(cobranca)
    }
    if (tenant.plano_pendente_id && tenant.asaas_subscription_id) {
      const { data } = await listarCobrancasAsaas(tenant.asaas_subscription_id)
      return resultadoDaCobranca(data.find(emAberto) ?? data[0])
    }
    return resultado('nenhuma', 'Não há contratação aguardando pagamento.')
  } catch (err) {
    if (err instanceof ErroContratacao) return resultado('conferencia', err.message)
    console.error(`Erro ao verificar contratação pendente do tenant ${tenantId}:`, err)
    return resultado(op ? 'incerta' : 'aguardando_pagamento', 'Não foi possível consultar o provedor agora. Nada foi alterado; tente verificar novamente em instantes.')
  }
}
