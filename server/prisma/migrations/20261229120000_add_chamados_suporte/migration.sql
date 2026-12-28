-- UX-SUP-01A: chamados de suporte do painel. Somente aditiva: tipos e tabelas novos, sem backfill e sem alterar
-- tabelas existentes (as chaves estrangeiras apenas referenciam "admin_users").

-- CreateEnum
CREATE TYPE "CategoriaChamado" AS ENUM ('ERRO', 'DUVIDA', 'SUGESTAO');
CREATE TYPE "StatusChamado" AS ENUM ('ABERTO', 'EM_ATENDIMENTO', 'AGUARDANDO_CLIENTE', 'RESOLVIDO');
CREATE TYPE "PrioridadeChamado" AS ENUM ('BAIXA', 'NORMAL', 'ALTA');
CREATE TYPE "LadoChamado" AS ENUM ('CLIENTE', 'SAAS');
CREATE TYPE "TipoEventoChamado" AS ENUM ('MENSAGEM', 'STATUS', 'PRIORIDADE');

-- CreateTable
CREATE TABLE "chamados_suporte" (
    "id" TEXT NOT NULL,
    "protocolo" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "autor_id" TEXT NOT NULL,
    "assunto" TEXT NOT NULL,
    "categoria" "CategoriaChamado" NOT NULL,
    "status" "StatusChamado" NOT NULL DEFAULT 'ABERTO',
    "prioridade" "PrioridadeChamado" NOT NULL DEFAULT 'NORMAL',
    "chave" TEXT NOT NULL,
    "hash_pedido" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chamados_suporte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chamado_suporte_eventos" (
    "id" TEXT NOT NULL,
    "chamado_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "autor_id" TEXT NOT NULL,
    "lado" "LadoChamado" NOT NULL,
    "tipo" "TipoEventoChamado" NOT NULL,
    "texto" TEXT,
    "de" TEXT,
    "para" TEXT,
    "chave" TEXT,
    "hash_pedido" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chamado_suporte_eventos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "chamados_suporte_protocolo_key" ON "chamados_suporte"("protocolo");
CREATE UNIQUE INDEX "chamados_suporte_tenant_id_autor_id_chave_key" ON "chamados_suporte"("tenant_id", "autor_id", "chave");
CREATE UNIQUE INDEX "chamados_suporte_id_tenant_key" ON "chamados_suporte"("id", "tenant_id");
CREATE INDEX "chamados_suporte_tenant_id_autor_id_criado_em_id_idx" ON "chamados_suporte"("tenant_id", "autor_id", "criado_em", "id");
CREATE INDEX "chamados_suporte_criado_em_id_idx" ON "chamados_suporte"("criado_em", "id");
CREATE INDEX "chamados_suporte_status_criado_em_id_idx" ON "chamados_suporte"("status", "criado_em", "id");
CREATE INDEX "chamados_suporte_prioridade_criado_em_id_idx" ON "chamados_suporte"("prioridade", "criado_em", "id");
CREATE UNIQUE INDEX "chamado_suporte_eventos_chamado_id_autor_id_chave_key" ON "chamado_suporte_eventos"("chamado_id", "autor_id", "chave");
CREATE INDEX "chamado_suporte_eventos_chamado_id_criado_em_id_idx" ON "chamado_suporte_eventos"("chamado_id", "criado_em", "id");
CREATE INDEX "chamado_suporte_eventos_autor_id_idx" ON "chamado_suporte_eventos"("autor_id");

-- AddForeignKey
ALTER TABLE "chamados_suporte" ADD CONSTRAINT "chamados_suporte_autor_id_tenant_id_fkey" FOREIGN KEY ("autor_id", "tenant_id") REFERENCES "admin_users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chamado_suporte_eventos" ADD CONSTRAINT "chamado_suporte_eventos_chamado_id_tenant_id_fkey" FOREIGN KEY ("chamado_id", "tenant_id") REFERENCES "chamados_suporte"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chamado_suporte_eventos" ADD CONSTRAINT "chamado_suporte_eventos_autor_id_fkey" FOREIGN KEY ("autor_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
