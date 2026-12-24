-- MCP-P03: persistência aditiva das portas de identidade/revogação do MCP remoto.
-- Escrita à mão (CHECKs não são representáveis no schema Prisma). Não altera tabelas existentes.

-- CreateTable
CREATE TABLE "mcp_vinculos_identidade" (
    "id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "aprovado_por_admin_user_id" TEXT NOT NULL,
    "consentimento_em" TIMESTAMP(3) NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revogado_em" TIMESTAMP(3),
    "revogado_motivo" TEXT,

    CONSTRAINT "mcp_vinculos_identidade_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mcp_vinculos_identidade_alvo_check" CHECK (length("issuer") > 0 AND length("subject") > 0),
    CONSTRAINT "mcp_vinculos_identidade_status_check" CHECK (
        ("status" = 'ATIVO' AND "revogado_em" IS NULL)
        OR ("status" = 'REVOGADO' AND "revogado_em" IS NOT NULL)
    ),
    -- Piloto: o admin vincula somente a si mesmo.
    CONSTRAINT "mcp_vinculos_identidade_aprovacao_propria_check" CHECK ("aprovado_por_admin_user_id" = "admin_user_id")
);

-- CreateTable
CREATE TABLE "mcp_revogacoes" (
    "id" TEXT NOT NULL,
    "escopo" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT,
    "jti" TEXT,
    "client_id" TEXT,
    "admin_user_id" TEXT,
    "motivo" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_revogacoes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mcp_revogacoes_issuer_check" CHECK (length("issuer") > 0 AND length("motivo") > 0),
    -- Alvos mutuamente exclusivos por escopo; SUBJECT/JTI têm admin, CLIENT (global) é só do operador.
    CONSTRAINT "mcp_revogacoes_escopo_alvo_check" CHECK (
        ("escopo" = 'SUBJECT' AND "subject" IS NOT NULL AND length("subject") > 0 AND "jti" IS NULL AND "client_id" IS NULL AND "admin_user_id" IS NOT NULL)
        OR ("escopo" = 'JTI' AND "jti" IS NOT NULL AND length("jti") > 0 AND "subject" IS NULL AND "client_id" IS NULL AND "admin_user_id" IS NOT NULL)
        OR ("escopo" = 'CLIENT' AND "client_id" IS NOT NULL AND length("client_id") > 0 AND "subject" IS NULL AND "jti" IS NULL AND "admin_user_id" IS NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "mcp_vinculos_identidade_issuer_subject_key" ON "mcp_vinculos_identidade"("issuer", "subject");

-- CreateIndex
CREATE INDEX "mcp_vinculos_identidade_admin_user_id_idx" ON "mcp_vinculos_identidade"("admin_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_revogacoes_issuer_subject_key" ON "mcp_revogacoes"("issuer", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_revogacoes_issuer_jti_key" ON "mcp_revogacoes"("issuer", "jti");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_revogacoes_issuer_client_id_key" ON "mcp_revogacoes"("issuer", "client_id");

-- AddForeignKey
ALTER TABLE "mcp_vinculos_identidade" ADD CONSTRAINT "mcp_vinculos_identidade_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_vinculos_identidade" ADD CONSTRAINT "mcp_vinculos_identidade_aprovado_por_admin_user_id_fkey" FOREIGN KEY ("aprovado_por_admin_user_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_revogacoes" ADD CONSTRAINT "mcp_revogacoes_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
