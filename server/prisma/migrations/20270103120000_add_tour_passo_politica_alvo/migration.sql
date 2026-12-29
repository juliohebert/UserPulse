-- MOTOR-01C2: aditiva e anulável, sem backfill. NULL mantém o comportamento legado; 1 = alvo único.
ALTER TABLE "tour_passos" ADD COLUMN "politica_alvo" INTEGER;
