-- UX-HELP-02: visibilidade por sistema na Central de Ajuda. Aditiva, sem backfill: tudo continua visível.
ALTER TABLE "conteudos_ajuda" ADD COLUMN "oculto_na_central" BOOLEAN NOT NULL DEFAULT false;

-- Alvo da FK composta (jornada_id, tenant_id).
CREATE UNIQUE INDEX "jornadas_id_tenant_key" ON "jornadas"("id", "tenant_id");

CREATE TABLE "central_jornadas_ocultas" (
    "tenant_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "jornada_id" TEXT NOT NULL,

    CONSTRAINT "central_jornadas_ocultas_pkey" PRIMARY KEY ("sistema_id", "jornada_id")
);

CREATE INDEX "central_jornadas_ocultas_jornada_id_tenant_id_idx" ON "central_jornadas_ocultas"("jornada_id", "tenant_id");

ALTER TABLE "central_jornadas_ocultas" ADD CONSTRAINT "central_jornadas_ocultas_sistema_id_tenant_id_fkey"
  FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "central_jornadas_ocultas" ADD CONSTRAINT "central_jornadas_ocultas_jornada_id_tenant_id_fkey"
  FOREIGN KEY ("jornada_id", "tenant_id") REFERENCES "jornadas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
