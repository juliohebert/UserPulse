-- REG-06A: aditiva, só tabelas novas.
CREATE TABLE "regua_credenciais" (
    "sistema_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "chave_id" TEXT NOT NULL,
    "segredo_hash" TEXT NOT NULL,
    "criado_por" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regua_credenciais_pkey" PRIMARY KEY ("sistema_id")
);

CREATE TABLE "regua_contatos" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "usuario_id" TEXT NOT NULL,
    "email" TEXT,
    "consentimento_versao" TEXT,
    "consentido_em" TIMESTAMP(3),
    "revogado_em" TIMESTAMP(3),
    "chave_id" TEXT,
    "versao" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "regua_contatos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "regua_comprovacoes" (
    "token_hash" TEXT NOT NULL,
    "contato_id" TEXT NOT NULL,
    "chave_id" TEXT NOT NULL,
    "versao" INTEGER NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "feedback_id" TEXT,

    CONSTRAINT "regua_comprovacoes_pkey" PRIMARY KEY ("token_hash")
);

CREATE TABLE "regua_supressoes" (
    "tenant_id" TEXT NOT NULL,
    "email_hash" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regua_supressoes_pkey" PRIMARY KEY ("tenant_id","email_hash")
);

CREATE UNIQUE INDEX "regua_credenciais_segredo_hash_key" ON "regua_credenciais"("segredo_hash");
CREATE UNIQUE INDEX "regua_credenciais_sistema_tenant_key" ON "regua_credenciais"("sistema_id", "tenant_id");
CREATE UNIQUE INDEX "regua_contatos_identidade_key" ON "regua_contatos"("tenant_id", "sistema_id", "usuario_id");
CREATE UNIQUE INDEX "regua_comprovacoes_feedback_id_key" ON "regua_comprovacoes"("feedback_id");
CREATE INDEX "regua_comprovacoes_contato_id_idx" ON "regua_comprovacoes"("contato_id");

ALTER TABLE "regua_credenciais" ADD CONSTRAINT "regua_credenciais_sistema_id_tenant_id_fkey" FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "regua_contatos" ADD CONSTRAINT "regua_contatos_sistema_id_tenant_id_fkey" FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "regua_comprovacoes" ADD CONSTRAINT "regua_comprovacoes_contato_id_fkey" FOREIGN KEY ("contato_id") REFERENCES "regua_contatos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "regua_comprovacoes" ADD CONSTRAINT "regua_comprovacoes_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "feedbacks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
