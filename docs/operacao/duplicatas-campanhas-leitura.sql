-- DATA-01 — candidatos a duplicatas históricas de confirmação/conclusão (SOMENTE LEITURA).
-- Não exclui, não altera, não prova duplicação: só conta CANDIDATOS por faixa, sem IDs individuais nem PII.
--
-- Uso (conta com privilégio apenas SELECT em campanhas, confirmacoes_leitura, eventos_campanha; ver docs/operacao/seguranca-consistencia.md):
--   psql "$URL_SOMENTE_LEITURA" -v inicio=2026-01-01 -v fim=2026-01-02 -f docs/operacao/duplicatas-campanhas-leitura.sql
-- (sem aspas embutidas: o psql já aplica o escape em :'inicio' / :'fim').
-- Delimitação temporal OBRIGATÓRIA e fechada: sem -v inicio/-v fim o psql falha; datas nulas, inválidas, infinitas, invertidas
-- ou com janela > 3 dias abortam o script (falha fechada). Prefira 1 dia por execução.
-- Horários em UTC (colunas timestamp(3) gravadas pelo Prisma). O período deve ser o da REGRA ANTIGA (antes das correções
-- A4/REX-01), definido pelo PO a partir das datas de deploy; não use períodos posteriores como evidência.
--
-- Escopo deliberado:
--   * confirmacoes_leitura: só campanhas com politica_reexibicao <> 'reexibir_apos_dias'. A política lida é a ATUAL da campanha,
--     que pode ter mudado desde o evento: é apenas um proxy, não prova que a repetição foi indevida.
--   * eventos_campanha com tipo_evento = 'conclusao' (o widget hoje grava uma por campanha+usuário, com lock).
--   * usuario_id nulo ou vazio (só espaços) não é identificável e fica fora.
--   * feedback, clique e exibição NÃO são analisados (repetição pode ser legítima).
-- Limitações: só enxerga pares com 2+ linhas DENTRO da janela; eventos_campanha não tem índice com criado_em à esquerda para
-- este filtro e pode ser varrida (janela pequena, fora do pico, statement_timeout curto). confirmacoes_leitura usa o índice
-- (campanha_id, criado_em). "Intervalo curto" é só a distância entre a primeira e a última linha do par; não infere causa.
-- Nomes de tabela/coluna conferidos em server/prisma/schema.prisma (models Campanha, ConfirmacaoLeitura, EventoCampanha).

\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '2s';
SET LOCAL idle_in_transaction_session_timeout = '30s';

-- Guarda (falha fechada): qualquer condição falsa ou NULL cai no ELSE 0 -> divisão por zero aborta o script.
SELECT 1 / CASE
  WHEN :'inicio'::timestamp IS NOT NULL AND :'fim'::timestamp IS NOT NULL
   AND :'fim'::timestamp > :'inicio'::timestamp
   AND :'fim'::timestamp - :'inicio'::timestamp <= interval '3 days'
  THEN 1 ELSE 0 END AS janela_valida;

-- 1) Confirmações: pares (campanha, usuário) com 2+ linhas em campanhas que hoje têm política de confirmação única.
WITH par AS (
  SELECT cl.campanha_id, c.tenant_id, c.politica_reexibicao,
         count(*) AS n, max(cl.criado_em) - min(cl.criado_em) AS intervalo
  FROM confirmacoes_leitura cl
  JOIN campanhas c ON c.id = cl.campanha_id
  WHERE cl.criado_em >= :'inicio'::timestamp AND cl.criado_em < :'fim'::timestamp
    AND cl.usuario_id IS NOT NULL AND btrim(cl.usuario_id) <> ''
    AND c.politica_reexibicao <> 'reexibir_apos_dias'
  GROUP BY cl.campanha_id, cl.usuario_id, c.tenant_id, c.politica_reexibicao
  HAVING count(*) > 1
)
SELECT 'confirmacao' AS origem, politica_reexibicao AS politica_atual,
       count(*) AS pares_candidatos,
       sum(n - 1) AS linhas_adicionais,
       count(DISTINCT campanha_id) AS campanhas,
       count(DISTINCT tenant_id) AS tenants,
       count(*) FILTER (WHERE n = 2) AS pares_com_2,
       count(*) FILTER (WHERE n = 3) AS pares_com_3,
       count(*) FILTER (WHERE n >= 4) AS pares_com_4_ou_mais,
       count(*) FILTER (WHERE intervalo <= interval '5 seconds') AS intervalo_ate_5s,
       count(*) FILTER (WHERE intervalo > interval '5 seconds') AS intervalo_maior_5s
FROM par GROUP BY politica_reexibicao ORDER BY politica_reexibicao;

-- 2) Conclusões: pares (campanha, usuário) com 2+ eventos 'conclusao'.
WITH par AS (
  SELECT e.campanha_id, c.tenant_id,
         count(*) AS n, max(e.criado_em) - min(e.criado_em) AS intervalo
  FROM eventos_campanha e
  JOIN campanhas c ON c.id = e.campanha_id
  WHERE e.criado_em >= :'inicio'::timestamp AND e.criado_em < :'fim'::timestamp
    AND e.tipo_evento = 'conclusao' AND e.usuario_id IS NOT NULL AND btrim(e.usuario_id) <> ''
  GROUP BY e.campanha_id, e.usuario_id, c.tenant_id
  HAVING count(*) > 1
)
SELECT 'conclusao' AS origem,
       count(*) AS pares_candidatos,
       coalesce(sum(n - 1), 0) AS linhas_adicionais,
       count(DISTINCT campanha_id) AS campanhas,
       count(DISTINCT tenant_id) AS tenants,
       count(*) FILTER (WHERE n = 2) AS pares_com_2,
       count(*) FILTER (WHERE n >= 3) AS pares_com_3_ou_mais,
       count(*) FILTER (WHERE intervalo <= interval '5 seconds') AS intervalo_ate_5s,
       count(*) FILTER (WHERE intervalo > interval '5 seconds') AS intervalo_maior_5s
FROM par;

-- 3) Contexto (não é candidato): confirmações no período em campanhas hoje configuradas como reexibição por dias, fora da análise.
SELECT 'confirmacao_reexibir_apos_dias_ignoradas' AS origem, count(*) AS linhas
FROM confirmacoes_leitura cl
JOIN campanhas c ON c.id = cl.campanha_id
WHERE cl.criado_em >= :'inicio'::timestamp AND cl.criado_em < :'fim'::timestamp
  AND c.politica_reexibicao = 'reexibir_apos_dias';

ROLLBACK;
