// PGT-03B — regras puras do cancelamento voluntário (sem banco nem rede).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { classificarCobrancas, debitosNaoPreservados, motivoCancelamentoIndisponivel } from './cancelamento'
import { calcularAtualizacaoTenant } from './asaasClient'
import {
  motivoBloqueioEscrita, motivoBloqueioOperacionalInadimplencia, situacaoAdimplenciaTenant,
  diasRestantesTolerancia, obterSituacaoComercialTenant, MENSAGEM_ASSINATURA_ENCERRADA,
} from '../lib/tenantGuards'

// 09/03 às 22h em Brasília (10/03 em UTC): o corte usa o dia de Brasília.
const agora = new Date('2027-03-10T01:00:00Z')
const fim = new Date('2027-03-20')
const cobranca = (status: string, dueDate: string, extra = {}) =>
  ({ id: `${status}-${dueDate}`, status, dueDate, value: 1, customer: 'c', paymentDate: null, ...extra })

describe('classificarCobrancas', () => {
  const ids = (lista: { id: string }[]) => lista.map(c => c.id)

  test('débito preservado: igual, atrasado ou pago; sumir, mudar ou estornar não vale', () => {
    const antes = [{ id: 'd', status: 'PENDING', dueDate: '2027-03-01', value: 1 }]
    const depois = (extra: Record<string, unknown>) =>
      debitosNaoPreservados(antes, [{ ...cobranca('PENDING', '2027-03-01'), id: 'd', ...extra }]).length
    assert.deepEqual([depois({}), depois({ status: 'OVERDUE' }), depois({ status: 'RECEIVED' })], [0, 0, 0])
    assert.deepEqual(
      [depois({ deleted: true }), depois({ value: 0 }), depois({ dueDate: '2027-04-01' }), depois({ status: 'REFUNDED' })],
      [1, 1, 1, 1],
    )
    assert.equal(debitosNaoPreservados(antes, []).length, 1)
  })

  test('cobrança aberta com data de pagamento é indefinida, mesmo futura', () => {
    const r = classificarCobrancas([cobranca('PENDING', '2027-03-20', { paymentDate: '2027-03-09' })], agora, fim)
    assert.deepEqual([r.futuras.length, r.debitos.length, r.indefinidas.length], [0, 0, 1])
  })

  test('só o que ainda não venceu no dia do pedido é removível', () => {
    const r = classificarCobrancas([
      cobranca('PENDING', '2027-03-08'), cobranca('PENDING', '2027-03-09'), cobranca('PENDING', '2027-03-20'),
      cobranca('OVERDUE', '2027-02-20'),
    ], agora, fim)
    assert.deepEqual(ids(r.futuras), ['PENDING-2027-03-09', 'PENDING-2027-03-20'])
    assert.deepEqual(ids(r.debitos), ['PENDING-2027-03-08', 'OVERDUE-2027-02-20'])
  })

  test('cobrança futura no pedido continua removível se vencer depois', () => {
    const r = classificarCobrancas([cobranca('OVERDUE', '2027-03-20')], agora, fim)
    assert.deepEqual([r.futuras.length, r.debitos.length], [1, 0])
  })

  test('status desconhecido é indefinido; paga, estornada e excluída não entram', () => {
    const r = classificarCobrancas([
      cobranca('DUNNING_REQUESTED', '2027-03-30'), cobranca('RECEIVED', '2027-02-20'), cobranca('REFUNDED', '2027-01-20'),
      cobranca('OVERDUE', '2027-01-01', { deleted: true }),
    ], agora, fim)
    assert.deepEqual([ids(r.indefinidas), r.debitos.length, r.futuras.length], [['DUNNING_REQUESTED-2027-03-30'], 0, 0])
    assert.equal(r.emTransito.length, 0)
  })

  test('paga com vencimento no fim da licença (ou depois) está em trânsito', () => {
    assert.equal(classificarCobrancas([cobranca('CONFIRMED', '2027-03-20')], agora, fim).emTransito.length, 1)
  })
})

describe('motivoCancelamentoIndisponivel', () => {
  const tenant = {
    status: 'ACTIVE' as const, licenca_fim: fim, asaas_customer_id: 'c', asaas_subscription_id: 's',
    plano_pendente_id: null, plano_downgrade_id: null,
  }
  test('assinante com período pago vigente pode, inclusive no último dia', () => {
    assert.equal(motivoCancelamentoIndisponivel(tenant, false, agora), null)
    assert.equal(motivoCancelamentoIndisponivel({ ...tenant, licenca_fim: new Date('2027-03-09') }, false, agora), null)
  })
  test('bloqueia situações sem política definida', () => {
    for (const extra of [
      { status: 'TRIAL' as const }, { status: 'EXPIRED' as const }, { status: 'SUSPENDED' as const },
      { status: 'CANCELED' as const }, { licenca_fim: null }, { licenca_fim: new Date('2027-03-08') },
      { asaas_subscription_id: null }, { plano_pendente_id: 'p' }, { plano_downgrade_id: 'p' },
    ]) {
      assert.ok(motivoCancelamentoIndisponivel({ ...tenant, ...extra }, false, agora), JSON.stringify(extra))
    }
    assert.ok(motivoCancelamentoIndisponivel(tenant, true, agora))
  })
})

describe('acesso depois do cancelamento comprovado', () => {
  const cancelado = { status: 'ACTIVE' as const, trial_fim: null, licenca_fim: fim, cancelamento_confirmado_em: agora }
  const ultimoInstante = new Date('2027-03-20T23:59:59-03:00')
  const depois = new Date('2027-03-21T00:00:00-03:00')

  test('vale até o fim do dia exibido, em Brasília', () => {
    assert.equal(obterSituacaoComercialTenant(cancelado, ultimoInstante), 'licenca_ativa')
    assert.equal(motivoBloqueioEscrita(cancelado, ultimoInstante), null)
  })
  test('encerra sem tolerância e com mensagem própria', () => {
    assert.equal(situacaoAdimplenciaTenant(cancelado, depois), 'tolerancia_expirada')
    assert.equal(diasRestantesTolerancia(cancelado, depois), 0)
    assert.equal(motivoBloqueioEscrita(cancelado, depois), MENSAGEM_ASSINATURA_ENCERRADA)
    assert.equal(motivoBloqueioOperacionalInadimplencia(cancelado, depois), MENSAGEM_ASSINATURA_ENCERRADA)
  })
  test('sem cancelamento, a inadimplência mantém a tolerância', () => {
    assert.equal(situacaoAdimplenciaTenant({ ...cancelado, cancelamento_confirmado_em: null }, depois), 'tolerancia')
  })
})

describe('webhook com cancelamento pedido', () => {
  const tenant = {
    status: 'ACTIVE' as const, asaas_status: 'INACTIVE', licenca_inicio: null,
    cancelamento_solicitado_em: agora, asaas_subscription_id: 's',
  }
  const encerrada = { tipo: 'assinatura_cancelada' as const, subscriptionId: 's', customerId: 'c', asaasStatus: 'x' }

  test('inativação da própria assinatura não suspende; de outra, continua suspendendo', () => {
    assert.equal(calcularAtualizacaoTenant(encerrada, tenant, 'MONTHLY').dados?.status, undefined)
    assert.equal(calcularAtualizacaoTenant({ ...encerrada, subscriptionId: 'outra' }, tenant, 'MONTHLY').dados?.status, 'SUSPENDED')
  })
  // Pedido em 09/03 (Brasília).
  const pagamento = (pago: string, vence = '2027-03-09', extra: Record<string, unknown> = {}) => calcularAtualizacaoTenant({
    tipo: 'pagamento_confirmado', paymentId: 'p', customerId: 'c', subscriptionId: 's', asaasStatus: 'CONFIRMED',
    dataPagamento: new Date(pago), dataVencimento: new Date(vence), ...extra,
  }, { ...tenant, plano_pendente_id: 'outro', debitos_do_cancelamento: ['debito'] }, 'MONTHLY')
  const campos = (r: ReturnType<typeof pagamento>) => Object.keys(r.dados!).sort()
  const ESTENDE = ['asaas_ultima_sincronizacao', 'licenca_fim', 'status', 'ultimo_pagamento_em']
  const SO_REGISTRA = ['asaas_ultima_sincronizacao', 'ultimo_pagamento_em']

  test('só o que foi pago antes do pedido estende, sem religar renovação nem aplicar plano', () => {
    assert.deepEqual(campos(pagamento('2027-03-08')), ESTENDE)
    assert.deepEqual(campos(pagamento('2027-04-08', '2027-03-09', { dataPagamentoCliente: new Date('2027-03-08') })), ESTENDE)
  })
  test('débito anterior quitado depois: não estende e não alerta', () => {
    const r = pagamento('2027-03-10', '2027-03-08')
    assert.deepEqual([campos(r), r.alerta], [SO_REGISTRA, undefined])
  })
  test('renovação paga no dia do pedido ou depois, débito retroativo e avulsa: não estendem e alertam', () => {
    for (const r of [
      pagamento('2027-03-09'), pagamento('2027-03-12', '2027-03-20'),
      pagamento('2027-03-08', '2027-03-01', { paymentId: 'debito' }),
      pagamento('2027-03-08', '2027-03-09', { subscriptionId: null }),
    ]) {
      assert.deepEqual(campos(r), SO_REGISTRA)
      assert.ok(r.alerta)
    }
  })
})
