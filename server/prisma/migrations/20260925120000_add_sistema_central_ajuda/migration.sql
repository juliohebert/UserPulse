-- HELP-06: opt-in da Central de Ajuda passa a ser responsabilidade do SISTEMA (aditivo; sem DROP).
-- AlterTable
ALTER TABLE "sistemas" ADD COLUMN "central_ajuda" BOOLEAN NOT NULL DEFAULT false;

-- Backfill SOMENTE de opt-in explícito por sistema_id com tenant coerente. Aparência default (sistema_id nulo) e a
-- aparência legada por texto NÃO propagam (evita ligar a Central em sistemas inesperados).
UPDATE "sistemas" AS s
SET "central_ajuda" = true
FROM "aparencias_widget" AS a
WHERE a."sistema_id" = s."id" AND a."tenant_id" = s."tenant_id" AND a."central_ajuda" = true;

-- A coluna aparencias_widget.central_ajuda (migration 20260923120000) fica preservada e DEPRECADA: não é lida em runtime.
-- Limpeza (DROP COLUMN) só numa migration futura, depois de checar produção.
