-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "regua_feedback_optin" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "regua_feedback_entregas" ADD COLUMN     "claim_acks" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "claim_expira_em" TIMESTAMP(3),
ADD COLUMN     "claim_hash" TEXT;

-- CreateIndex
CREATE INDEX "regua_feedback_entregas_claim_hash_idx" ON "regua_feedback_entregas"("claim_hash");
