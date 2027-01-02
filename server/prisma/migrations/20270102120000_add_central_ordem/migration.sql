-- Ordem de exibição na Central de Ajuda, por tenant + sistema. Aditiva, sem backfill: sem linha/valor = ordem anterior.
ALTER TABLE "conteudos_ajuda" ADD COLUMN "ordem_central" INTEGER;

-- ASC no PostgreSQL já é NULLS LAST: posicionados primeiro, depois a ordem anterior.
CREATE INDEX "conteudos_ajuda_ordem_idx" ON "conteudos_ajuda"("tenant_id", "sistema_id", "tipo", "status", "ordem_central", "publicado_em" DESC, "id" DESC);

CREATE TABLE "central_jornadas_ordem" (
    "tenant_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "jornada_id" TEXT NOT NULL,
    "posicao" INTEGER NOT NULL,

    CONSTRAINT "central_jornadas_ordem_pkey" PRIMARY KEY ("sistema_id", "jornada_id")
);

CREATE INDEX "central_jornadas_ordem_jornada_id_tenant_id_idx" ON "central_jornadas_ordem"("jornada_id", "tenant_id");

ALTER TABLE "central_jornadas_ordem" ADD CONSTRAINT "central_jornadas_ordem_sistema_id_tenant_id_fkey"
  FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "central_jornadas_ordem" ADD CONSTRAINT "central_jornadas_ordem_jornada_id_tenant_id_fkey"
  FOREIGN KEY ("jornada_id", "tenant_id") REFERENCES "jornadas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- categoria '' = "Sem categoria".
CREATE TABLE "central_pastas_ordem" (
    "tenant_id" TEXT NOT NULL,
    "sistema_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "posicao" INTEGER NOT NULL,

    CONSTRAINT "central_pastas_ordem_pkey" PRIMARY KEY ("sistema_id", "tipo", "categoria")
);

ALTER TABLE "central_pastas_ordem" ADD CONSTRAINT "central_pastas_ordem_sistema_id_tenant_id_fkey"
  FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
