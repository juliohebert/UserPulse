-- MOTOR-01D2: passo de navegação. Aditiva e anulável; tours existentes permanecem com NULL.
ALTER TABLE "tour_passos" ADD COLUMN "navegacao" JSONB;
