-- MCP-P05: state de uso único do vínculo MCP, compartilhado entre réplicas (aditivo; só hashes).
-- Escrita à mão (CHECKs não são representáveis no schema Prisma). Não altera tabelas existentes.

-- CreateTable
CREATE TABLE "mcp_estados_vinculo" (
    "estado_hash" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "sessao_hash" TEXT NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_estados_vinculo_pkey" PRIMARY KEY ("estado_hash"),
    CONSTRAINT "mcp_estados_vinculo_hashes_check" CHECK (
        "estado_hash" ~ '^[0-9a-f]{64}$' AND "sessao_hash" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "mcp_estados_vinculo_expira_check" CHECK ("expira_em" > "criado_em")
);

-- CreateIndex
CREATE INDEX "mcp_estados_vinculo_expira_em_idx" ON "mcp_estados_vinculo"("expira_em");

-- CreateIndex
CREATE INDEX "mcp_estados_vinculo_admin_user_id_idx" ON "mcp_estados_vinculo"("admin_user_id");

-- AddForeignKey
ALTER TABLE "mcp_estados_vinculo" ADD CONSTRAINT "mcp_estados_vinculo_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
