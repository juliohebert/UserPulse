-- PGT-03B — cancelamento voluntário da assinatura. Estritamente aditiva: sem
-- backfill, nenhuma coluna ou valor existente muda.
ALTER TYPE "EscopoOperacaoCobranca" ADD VALUE 'CANCELAMENTO';

ALTER TABLE "tenants"
  ADD COLUMN "cancelamento_solicitado_em" TIMESTAMP(3),
  ADD COLUMN "cancelamento_confirmado_em" TIMESTAMP(3);

ALTER TABLE "operacoes_cobranca" ADD COLUMN "debitos_anteriores" JSONB;
