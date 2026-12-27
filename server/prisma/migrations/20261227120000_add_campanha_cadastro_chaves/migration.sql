-- CONS-04A: idempotência de criar/duplicar campanha. Somente aditiva: sem backfill e sem alterar tabelas existentes
-- (a chave estrangeira apenas referencia "campanhas").

-- CreateTable
CREATE TABLE "campanha_cadastro_chaves" (
    "tenant_id" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "hash_pedido" TEXT NOT NULL,
    "campanha_id" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campanha_cadastro_chaves_pkey" PRIMARY KEY ("tenant_id","chave")
);

-- CreateIndex
CREATE UNIQUE INDEX "campanha_cadastro_chaves_campanha_id_key" ON "campanha_cadastro_chaves"("campanha_id");

-- AddForeignKey
ALTER TABLE "campanha_cadastro_chaves" ADD CONSTRAINT "campanha_cadastro_chaves_campanha_id_fkey" FOREIGN KEY ("campanha_id") REFERENCES "campanhas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
