-- Etapa 2: copia a concessão de CAMPANHAS (inclusive NENHUM) para REGUA_FEEDBACK. Sem linha de CAMPANHAS nada é
-- criado (ausência = NENHUM). Nunca sobrescreve concessão existente. Executar uma única vez (migrate deploy): repetir
-- depois do Live daria a Régua a quem ficou sem ela por ausência de linha.
BEGIN;

-- Matrizes salvas, com personalização ativa ou não.
INSERT INTO "admin_user_permissoes" ("id", "admin_user_id", "modulo", "nivel", "criado_em", "atualizado_em")
SELECT gen_random_uuid()::text, "admin_user_id", 'REGUA_FEEDBACK', "nivel", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "admin_user_permissoes"
WHERE "modulo" = 'CAMPANHAS'
ON CONFLICT ("admin_user_id", "modulo") DO NOTHING;

-- Convites não aceitos nem cancelados (expirados inclusive: podem ser reenviados).
UPDATE "convites_usuario"
SET "permissoes_pendentes" = "permissoes_pendentes" || jsonb_build_array(jsonb_build_object(
  'modulo', 'REGUA_FEEDBACK',
  'nivel', (SELECT item->>'nivel' FROM jsonb_array_elements("permissoes_pendentes") AS item WHERE item->>'modulo' = 'CAMPANHAS' LIMIT 1)
))
WHERE "aceito_em" IS NULL
  AND "cancelado_em" IS NULL
  AND jsonb_typeof("permissoes_pendentes") = 'array'
  AND "permissoes_pendentes" @> '[{"modulo": "CAMPANHAS"}]'::jsonb
  AND NOT "permissoes_pendentes" @> '[{"modulo": "REGUA_FEEDBACK"}]'::jsonb;

COMMIT;
