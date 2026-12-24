-- CreateIndex
CREATE UNIQUE INDEX "sistemas_id_tenant_key" ON "sistemas"("id", "tenant_id");

-- CreateTable
CREATE TABLE "conteudos_ajuda" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "resumo" TEXT NOT NULL,
    "categoria" TEXT,
    "url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,
    "publicado_em" TIMESTAMP(3),

    CONSTRAINT "conteudos_ajuda_pkey" PRIMARY KEY ("id"),
    -- CHECKs à mão (Prisma não os modela; mesmo padrão da régua). A sintaxe da URL fica no helper da aplicação (HELP-02).
    CONSTRAINT "conteudos_ajuda_tipo_check" CHECK ("tipo" IN ('DOCUMENTACAO', 'NOVIDADE')),
    CONSTRAINT "conteudos_ajuda_status_check" CHECK ("status" IN ('RASCUNHO', 'PUBLICADO', 'ARQUIVADO')),
    CONSTRAINT "conteudos_ajuda_publicado_check" CHECK ("status" <> 'PUBLICADO' OR "publicado_em" IS NOT NULL),
    CONSTRAINT "conteudos_ajuda_url_check" CHECK ("tipo" <> 'DOCUMENTACAO' OR ("url" IS NOT NULL AND char_length(btrim("url")) > 0))
);

-- CreateIndex
CREATE INDEX "conteudos_ajuda_catalogo_idx" ON "conteudos_ajuda"("tenant_id", "sistema_id", "tipo", "status", "publicado_em" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "conteudos_ajuda_admin_idx" ON "conteudos_ajuda"("tenant_id", "sistema_id", "criado_em" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "conteudos_ajuda" ADD CONSTRAINT "conteudos_ajuda_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conteudos_ajuda" ADD CONSTRAINT "conteudos_ajuda_sistema_id_tenant_id_fkey" FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
