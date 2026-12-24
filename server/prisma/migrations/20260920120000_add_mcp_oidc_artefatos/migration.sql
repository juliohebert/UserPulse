-- MCP-P07b: persistência genérica dos artefatos do oidc-provider (aditivo; só hashes + payload cifrado).
-- Escrita à mão (CHECKs não são representáveis no schema Prisma). Não altera tabelas existentes.

-- CreateTable
CREATE TABLE "mcp_oidc_artefatos" (
    "model_nome" TEXT NOT NULL,
    "id_hash" TEXT NOT NULL,
    "payload_cifrado" BYTEA NOT NULL,
    "grant_hash" TEXT,
    "uid_hash" TEXT,
    "user_code_hash" TEXT,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "consumido_em" TIMESTAMP(3),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_oidc_artefatos_pkey" PRIMARY KEY ("model_nome", "id_hash"),
    CONSTRAINT "mcp_oidc_artefatos_modelo_check" CHECK ("model_nome" IN ('Session', 'Interaction', 'Grant', 'AuthorizationCode', 'AccessToken')),
    CONSTRAINT "mcp_oidc_artefatos_hashes_check" CHECK (
        "id_hash" ~ '^[0-9a-f]{64}$'
        AND ("grant_hash" IS NULL OR "grant_hash" ~ '^[0-9a-f]{64}$')
        AND ("uid_hash" IS NULL OR "uid_hash" ~ '^[0-9a-f]{64}$')
        AND ("user_code_hash" IS NULL OR "user_code_hash" ~ '^[0-9a-f]{64}$')
    ),
    -- iv (12) + tag (16) + pelo menos 1 byte cifrado
    CONSTRAINT "mcp_oidc_artefatos_cifrado_check" CHECK (octet_length("payload_cifrado") >= 29),
    CONSTRAINT "mcp_oidc_artefatos_expira_check" CHECK ("expira_em" > "criado_em")
);

-- CreateIndex
CREATE UNIQUE INDEX "mcp_oidc_artefatos_model_nome_uid_hash_key" ON "mcp_oidc_artefatos"("model_nome", "uid_hash");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_oidc_artefatos_model_nome_user_code_hash_key" ON "mcp_oidc_artefatos"("model_nome", "user_code_hash");

-- CreateIndex
CREATE INDEX "mcp_oidc_artefatos_grant_hash_idx" ON "mcp_oidc_artefatos"("grant_hash");

-- CreateIndex
CREATE INDEX "mcp_oidc_artefatos_expira_em_idx" ON "mcp_oidc_artefatos"("expira_em");
