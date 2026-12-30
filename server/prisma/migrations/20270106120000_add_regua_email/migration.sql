-- REG-06B: aditiva. Colunas nulas + índices; nada é reescrito.
ALTER TABLE "regua_comprovacoes" ADD COLUMN "email_pendente_em" TIMESTAMP(3);
ALTER TABLE "regua_feedback_entregas" ADD COLUMN "email_hash" TEXT, ADD COLUMN "envio_iniciado_em" TIMESTAMP(3), ADD COLUMN "token_hash" TEXT, ADD COLUMN "envio_hash" TEXT;

CREATE INDEX "regua_comprovacoes_email_pendente_em_idx" ON "regua_comprovacoes"("email_pendente_em");
CREATE INDEX "regua_entregas_endereco_idx" ON "regua_feedback_entregas"("tenant_id", "email_hash", "ultima_tentativa_em");
