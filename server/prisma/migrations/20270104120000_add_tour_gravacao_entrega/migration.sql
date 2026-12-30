-- TOUR-RET01: aditiva, só tabela temporária nova.
CREATE TABLE "tour_gravacao_entregas" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "passos" JSONB,
    "passos_hash" TEXT NOT NULL,
    "consumida_em" TIMESTAMP(3),
    "expira_em" TIMESTAMP(3) NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tour_gravacao_entregas_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tour_gravacao_entregas_admin_user_id_expira_em_idx" ON "tour_gravacao_entregas"("admin_user_id", "expira_em");
CREATE INDEX "tour_gravacao_entregas_expira_em_idx" ON "tour_gravacao_entregas"("expira_em");
