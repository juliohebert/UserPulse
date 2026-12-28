-- PGT-02 — estado da retentativa de webhooks Asaas. Estritamente aditiva.
-- reprocessamento_proxima_em NÃO tem default nem backfill: NULL = fora da fila
-- automática. Assim nenhum evento anterior a esta migration é recuperado
-- sozinho; a aplicação preenche o campo nos eventos que passar a receber.
ALTER TABLE "asaas_webhook_events"
  ADD COLUMN "reprocessamento_tentativas" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reprocessamento_reservado_em" TIMESTAMP(3),
  ADD COLUMN "reprocessamento_proxima_em" TIMESTAMP(3);

-- Índice parcial (não expressável no schema.prisma): só o que está na fila.
CREATE INDEX "asaas_webhook_events_reprocessamento_idx"
  ON "asaas_webhook_events" ("reprocessamento_proxima_em", "criado_em")
  WHERE "processado" = false AND "reprocessamento_proxima_em" IS NOT NULL;
