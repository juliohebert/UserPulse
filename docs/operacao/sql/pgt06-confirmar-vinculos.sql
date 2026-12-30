-- PGT-06: confirmação dos vínculos Asaas antes e depois do corte. Só leitura; sem nome, e-mail ou documento.
BEGIN TRANSACTION READ ONLY;

SELECT id AS tenant_id, asaas_customer_id, asaas_subscription_id, asaas_status, status, plano_id, licenca_fim,
       valor_assinatura_atual,
       (plano_pendente_id IS NOT NULL OR plano_pendente_payment_id IS NOT NULL OR plano_downgrade_id IS NOT NULL
        OR cancelamento_solicitado_em IS NOT NULL OR cancelamento_confirmado_em IS NOT NULL) AS tem_pendencia
  FROM tenants
 WHERE asaas_customer_id IS NOT NULL OR asaas_subscription_id IS NOT NULL
 ORDER BY id;

SELECT tenant_id, escopo, estado FROM operacoes_cobranca WHERE ativa;

-- Indício do ambiente de origem: host das faturas recebidas por webhook (esperado: sandbox.asaas.com).
SELECT t.id AS tenant_id, split_part(e.payload->'payment'->>'invoiceUrl', '/', 3) AS host_fatura, count(*)
  FROM tenants t
  JOIN asaas_webhook_events e ON e.customer_id = t.asaas_customer_id OR e.subscription_id = t.asaas_subscription_id
 WHERE e.payload->'payment'->>'invoiceUrl' IS NOT NULL
 GROUP BY 1, 2 ORDER BY 1, 2;

ROLLBACK;
