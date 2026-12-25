-- AlterTable
-- JORNADA-F04: Jornada opcionalmente escopada a UM Sistema. NULL = todos os sistemas (jornadas legadas ficam intactas,
-- sem backfill). A FK composta (sistema_id, tenant_id) -> sistemas(id, tenant_id) garante o mesmo tenant; com sistema_id
-- NULL a FK não é verificada (MATCH SIMPLE). Soft-delete de Sistema (ativo=false) não toca a linha, então o vínculo permanece.
ALTER TABLE "jornadas" ADD COLUMN "sistema_id" TEXT;

-- AddForeignKey
ALTER TABLE "jornadas" ADD CONSTRAINT "jornadas_sistema_id_tenant_id_fkey" FOREIGN KEY ("sistema_id", "tenant_id") REFERENCES "sistemas"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
