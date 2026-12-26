-- MCP-REMOTO-01B: índice por conta para o dono listar os próprios Grants (aditivo; sem backfill).
-- Só HMAC-SHA256 (hex) da conta, preenchido em Grant novo. Demais modelos e linhas antigas ficam NULL.

-- AlterTable
ALTER TABLE "mcp_oidc_artefatos" ADD COLUMN "account_hash" TEXT;

ALTER TABLE "mcp_oidc_artefatos" ADD CONSTRAINT "mcp_oidc_artefatos_account_hash_check"
    CHECK ("account_hash" IS NULL OR "account_hash" ~ '^[0-9a-f]{64}$');

-- CreateIndex
CREATE INDEX "mcp_oidc_artefatos_account_hash_criado_em_id_hash_idx" ON "mcp_oidc_artefatos"("account_hash", "criado_em", "id_hash");
