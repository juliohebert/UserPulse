-- AlterTable
ALTER TABLE "admin_users" ADD COLUMN "notificacoes_lidas_ate" TIMESTAMP(3),
ADD COLUMN "notificacoes_preferencias" JSONB;

-- CreateTable
CREATE TABLE "notificacoes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "chave_dedup" TEXT NOT NULL,
    "assunto" TEXT NOT NULL,
    "resumo" TEXT NOT NULL,
    "ref_id" TEXT,
    "contagem" INTEGER NOT NULL DEFAULT 1,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificacoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificacao_leituras" (
    "notificacao_id" TEXT NOT NULL,
    "usuario_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "lida_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificacao_leituras_pkey" PRIMARY KEY ("notificacao_id","usuario_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_id_tenant_key" ON "admin_users"("id", "tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "notificacoes_tenant_id_chave_dedup_key" ON "notificacoes"("tenant_id", "chave_dedup");

-- CreateIndex
CREATE UNIQUE INDEX "notificacoes_id_tenant_key" ON "notificacoes"("id", "tenant_id");

-- CreateIndex
CREATE INDEX "notificacoes_tenant_id_criado_em_id_idx" ON "notificacoes"("tenant_id", "criado_em", "id");

-- CreateIndex
CREATE INDEX "notificacao_leituras_usuario_id_tenant_id_idx" ON "notificacao_leituras"("usuario_id", "tenant_id");

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (composta: leitura só liga notificação e usuário do MESMO tenant)
ALTER TABLE "notificacao_leituras" ADD CONSTRAINT "notificacao_leituras_notificacao_id_tenant_id_fkey" FOREIGN KEY ("notificacao_id", "tenant_id") REFERENCES "notificacoes"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificacao_leituras" ADD CONSTRAINT "notificacao_leituras_usuario_id_tenant_id_fkey" FOREIGN KEY ("usuario_id", "tenant_id") REFERENCES "admin_users"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
