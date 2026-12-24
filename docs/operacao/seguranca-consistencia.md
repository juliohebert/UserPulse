# Segurança e consistência — checklist operacional (SEC-01 / OBS-02 / DATA-01)

Escopo: checklist de operação. Nada aqui foi executado, ativado ou implantado. Sem contratação, sem deploy, sem banco real.
Qualquer mudança de variável de ambiente no Render pode disparar deploy
([docs](https://render.com/docs/configure-environment-variables)); a `main` tem migrations MCP ainda não implantadas, então
**nenhuma env deve ser alterada sem autorização específica do PO** (ela pode levar essas migrations junto).

## SEC-01 — `AUTH_RL_IP_MODO` (freio por IP em `/api/auth`)

- Estado atual: sem a variável, login NÃO tem limite por IP. Valores: `socket` (sem proxy), `xff:N` (exatamente N proxies
  confiáveis; IP real = N-ésima entrada do fim de `X-Forwarded-For`) e `desligado` (ver `server/.env.example`).
- O que a Render documenta: tráfego passa por Cloudflare e balanceador e chega com `X-Forwarded-For`
  ([DDoS](https://render.com/articles/how-render-handles-ddos-attacks)). Isso **não prova o valor de N** nem o que ocorre
  com tráfego da rede privada ([PocketBase](https://render.com/articles/host-pocketbase-on-render)). Não adivinhar N: `socket`
  seria errado (todos viram o IP do proxy) e N maior que o real aceita IP forjado pelo cliente.
- **Nunca ativar em produção para descobrir N.** O candidato só pode ser validado em ambiente ISOLADO e autorizado
  (cópia/serviço de teste com a mesma topologia, sem dados de clientes). Pré-requisitos antes de qualquer conclusão:
  1. Observação confiável da cadeia: ver o `X-Forwarded-For` e o IP do socket recebidos pelo servidor de teste por um meio que não
     grave IP/PII em log persistente (ex.: instrumentação descartável no ambiente isolado, só contagem de entradas). 429 sozinho
     NÃO prova a cadeia; é só um efeito observado.
  2. Rede privada bloqueada ou confirmada: se o serviço aceita conexões pela rede privada ou por outro caminho sem o mesmo número
     de proxies, o valor de N não vale para elas; confirmar que o serviço só é alcançável pelo caminho público (ou tratar os
     demais caminhos separadamente).
- Validação no ambiente isolado (e-mail sintético, só contagens de status, sem IP): errar a senha até o teto
  (`AUTH_RL_LOGIN_CONTA_IP`, padrão 10) e comparar (a) com `X-Forwarded-For` extra forjado e (b) vindo de outra rede. Os dois
  resultados são indícios que só contam junto com a observação direta do item 1; N grande demais deixa o valor forjável, N pequeno
  demais compartilha o bucket do proxy.
- Login saudável após uma eventual ativação futura (com autorização): login válido do operador e de usuário de teste de 2 redes;
  taxa de 429 em logins legítimos = 0 (contagem agregada de 200/401/429 por hora, sem IP).
- Rollback: remover `AUTH_RL_IP_MODO` ou usar `desligado`; emergência `AUTH_RL_DESLIGADO=true`. Rollback também é mudança de env
  (pode redeployar): exige autorização prévia e janela combinada.
- Limite conhecido: contadores em memória por processo (com N réplicas o teto efetivo é até N× o valor; reinício zera).

## OBS-02 — métricas do widget (reuso de `docs/operacao/metricas-widget.md`)

- Fonte: linhas `widget_metricas` por janela (padrão 60 s, `WIDGET_METRICAS_JANELA_S`); formato e buckets no doc acima.
  Não mexer em env para medir sem autorização (ver aviso de deploy).
- Retenção: logs do plano Hobby ficam 7 dias ([logging](https://render.com/docs/logging)). Coletar snapshots **a cada 5 dias no máximo**,
  antes de expirar, e guardar só números agregados (nunca linhas brutas com IP, e-mail ou usuário).
- Snapshot mínimo por rota e por dia: soma de `total`; p95 de latência (menor limite de bucket cujo acumulado ≥ 95%); pico de
  `total/60` por janela da réplica mais carregada; soma de `status_413` e `5xx`; p95 de `tamanho_declarado_bytes` e contagem de `ausente`.
- Critérios (leitura, não limites novos): volume pico e p95 estáveis por 1 semana útil com horário de pico; 413 próximo de zero
  (se houver, olhar o p95 de tamanho antes de qualquer ajuste); 5xx e latência acima do maior bucket (> 5000 ms) tratados como alerta.
  Nenhum limite novo é criado por este checklist; ajustar limite fica para análise posterior com os snapshots.
- Limites do dado: janelas preguiçosas (a última janela ociosa pode não sair), estado em memória (reinício zera), réplicas não alinhadas.

## DATA-01 — duplicatas históricas de confirmação/conclusão (somente leitura)

- Arquivo: `docs/operacao/duplicatas-campanhas-leitura.sql` (`BEGIN READ ONLY` … `ROLLBACK`, `statement_timeout` 5 s,
  `lock_timeout`, janela obrigatória de no máximo 3 dias com guarda fechada contra datas nulas/inválidas/infinitas; saída apenas
  agregada: sem IDs individuais nem PII). Atenção: `*.sql` é ignorado pelo git; o arquivo precisa ser incluído explicitamente (`git add -f`).
- Cobre apenas: confirmações em campanhas hoje diferentes de `reexibir_apos_dias` e eventos `conclusao`; `usuario_id` nulo ou vazio fica
  fora. A política lida é a ATUAL e pode ter mudado desde o evento: é só um proxy. Os resultados são CANDIDATOS e **não provam
  duplicação indevida** nem causa (o "intervalo curto" é só a distância entre linhas). Não excluir nem alterar histórico a partir deles.
  Feedback, clique, exibição e ciclos de reexibição pós REX-01 não são classificados.
- Período: o da regra antiga (antes das correções A4/REX-01), com datas de deploy definidas pelo PO. Janelas de 1 dia em sequência.
- Risco/índices: `confirmacoes_leitura` usa o índice `(campanha_id, criado_em)`; `eventos_campanha` não tem índice com `criado_em`
  à esquerda para este filtro, então a consulta pode varrer a tabela (o timeout de 5 s pode abortar: reduzir a janela, rodar fora do pico).
- Privilégio: papel só com `SELECT` em `campanhas`, `confirmacoes_leitura` e `eventos_campanha`; nunca o usuário da aplicação.
- Limitação: pares com uma das linhas fora da janela não aparecem. Não há consulta única segura que cubra todo o histórico.
- Validação de sintaxe (mentor, banco local descartável): `psql "$URL_DESCARTAVEL" -v inicio=2026-01-01 -v fim=2026-01-02 -f docs/operacao/duplicatas-campanhas-leitura.sql`
  (esperado: 4 resultados com a guarda, sem erro; sem as variáveis, ou com `fim` anterior a `inicio`, janela > 3 dias ou datas nulas, o script deve falhar).
