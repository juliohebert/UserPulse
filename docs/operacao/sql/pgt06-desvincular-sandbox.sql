-- PGT-06: desvincula exatamente dois tenants já confirmados como Sandbox. Não toca licença, plano, valor nem status.
-- Uso (ensaio com fim=ROLLBACK, depois fim=COMMIT); c/s vazio = o tenant não tem aquele ID:
--   psql "$URL" -v t1=.. -v c1=.. -v s1=.. -v t2=.. -v c2=.. -v s2=.. \
--        -v desfazer=/caminho/fora-do-repo/pgt06-desfazer.sql -v fim=ROLLBACK -f pgt06-desvincular-sandbox.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE alvo (tenant_id text PRIMARY KEY, customer_id text, subscription_id text) ON COMMIT DROP;
INSERT INTO alvo VALUES
  (:'t1', NULLIF(:'c1', ''), NULLIF(:'s1', '')),
  (:'t2', NULLIF(:'c2', ''), NULLIF(:'s2', ''));
SELECT id FROM tenants WHERE id IN (SELECT tenant_id FROM alvo) FOR UPDATE;

DO $$
BEGIN
  IF (SELECT count(*) FROM tenants WHERE asaas_customer_id IS NOT NULL OR asaas_subscription_id IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'abortado: o banco não tem exatamente dois tenants vinculados';
  END IF;
  IF (SELECT count(*) FROM tenants t JOIN alvo a ON a.tenant_id = t.id
       WHERE t.asaas_customer_id IS NOT DISTINCT FROM a.customer_id
         AND t.asaas_subscription_id IS NOT DISTINCT FROM a.subscription_id
         AND (t.asaas_customer_id IS NOT NULL OR t.asaas_subscription_id IS NOT NULL)
         AND t.plano_pendente_id IS NULL AND t.plano_pendente_payment_id IS NULL AND t.plano_downgrade_id IS NULL
         AND t.cancelamento_solicitado_em IS NULL AND t.cancelamento_confirmado_em IS NULL) <> 2 THEN
    RAISE EXCEPTION 'abortado: IDs divergem do informado ou há pendência financeira';
  END IF;
  IF EXISTS (SELECT 1 FROM operacoes_cobranca WHERE ativa) THEN
    RAISE EXCEPTION 'abortado: há operação de cobrança em aberto';
  END IF;
END $$;

-- Valores anteriores, como script de desfazer (só IDs técnicos).
\pset tuples_only on
\pset format unaligned
\o :desfazer
SELECT format('UPDATE tenants SET asaas_customer_id = %L, asaas_subscription_id = %L, asaas_status = %L, '
              || 'asaas_ultima_sincronizacao = %L WHERE id = %L AND asaas_customer_id IS NULL AND asaas_subscription_id IS NULL;',
              asaas_customer_id, asaas_subscription_id, asaas_status, asaas_ultima_sincronizacao, id)
  FROM tenants WHERE id IN (SELECT tenant_id FROM alvo);
\o

UPDATE tenants
   SET asaas_customer_id = NULL, asaas_subscription_id = NULL, asaas_status = NULL, asaas_ultima_sincronizacao = NULL
 WHERE id IN (SELECT tenant_id FROM alvo);

SELECT 'vinculos_restantes=' || count(*) FROM tenants
 WHERE asaas_customer_id IS NOT NULL OR asaas_subscription_id IS NOT NULL;

:fim;
