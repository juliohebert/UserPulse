-- PGT-03A — operações de contratação/upgrade. Estritamente aditiva: nenhuma
-- coluna existente é alterada, sem backfill. Estado anterior (plano pendente,
-- ids do Asaas) continua valendo como está.
CREATE TYPE "EscopoOperacaoCobranca" AS ENUM ('ASSINATURA', 'UPGRADE');
CREATE TYPE "EstadoOperacaoCobranca" AS ENUM ('PROCESSANDO', 'INCERTA', 'CONFERENCIA', 'CONCLUIDA', 'REJEITADA', 'LIBERADA');

CREATE TABLE "operacoes_cobranca" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "escopo" "EscopoOperacaoCobranca" NOT NULL,
    "estado" "EstadoOperacaoCobranca" NOT NULL DEFAULT 'PROCESSANDO',
    "ativa" BOOLEAN DEFAULT true,
    "origem_saas" BOOLEAN NOT NULL DEFAULT false,
    "plano_id" TEXT NOT NULL,
    "cliente_enviado" BOOLEAN NOT NULL DEFAULT false,
    "cobranca_enviada" BOOLEAN NOT NULL DEFAULT false,
    "provedor_id" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,
    "verificado_em" TIMESTAMP(3),
    "encerrado_em" TIMESTAMP(3),

    CONSTRAINT "operacoes_cobranca_pkey" PRIMARY KEY ("id"),
    -- false burlaria o índice único: ativa é true ou NULL.
    CONSTRAINT "operacoes_cobranca_ativa_check" CHECK ("ativa" IS NULL OR "ativa")
);

CREATE UNIQUE INDEX "operacoes_cobranca_ativa_key" ON "operacoes_cobranca"("tenant_id", "escopo", "ativa");
CREATE INDEX "operacoes_cobranca_tenant_id_criado_em_idx" ON "operacoes_cobranca"("tenant_id", "criado_em");

ALTER TABLE "operacoes_cobranca" ADD CONSTRAINT "operacoes_cobranca_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
