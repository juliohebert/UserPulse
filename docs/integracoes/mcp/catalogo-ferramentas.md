# Catálogo inicial de ferramentas MCP

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

> **Revisão MCP-002:** este catálogo permanece como inventário de candidatos futuros. Para o MVP executável, os três nomes/contratos normativos são `consultar_conexao`, `listar_campanhas` e `consultar_indicadores_campanha` em [`especificacao-mvp.md`](especificacao-mvp.md); não implementar os candidatos adicionais deste arquivo sem nova decisão.

## Premissas do contrato

Catálogo proposto; os candidatos adicionais não estão implementados (apenas as 3 tools do MVP existem fora da `main`). Todas as tools abaixo são somente leitura (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`) e revalidam OAuth + autorização por chamada. Annotations MCP apenas informam comportamento ao cliente; não dão autorização.

### Regras comuns

- Prefixo `userpulse_`; nomes/descrições explícitos sobre uso e limites.
- Nenhum input aceita `tenant_id`, `admin_user_id`, `role`, `scope`, query Prisma/SQL, `where`, campo sort livre, URL arbitrária ou token.
- Tenant e principal vêm do token validado + mapeamento servidor-side. Se ferramenta aceita ID de recurso, primeiro resolve o pai dentro do tenant e impõe o mesmo escopo nas queries filhas.
- Datas ISO-8601 com timezone obrigatório; exigir início ≤ fim e intervalo máximo proposto 366 dias. Default proposto: últimos 30 dias para analytics; lista ordenada por `criado_em DESC, id DESC`.
- Paginação uniforme: `page_size` opcional 20, inteiro 1–50; `cursor` opaque e assinado, preso a usuário/tenant/filtros/sort/recurso. Não usar offsets ilimitados. `has_more` e próximo cursor, sem total global se ele for caro.
- Busca livre pequena e limitada (proposta ≤120 caracteres); status/tipo/sort são enums; máximo de IDs em filtro 20. Limites/valores finais dependem de query plan e decisão de produto.
- Resultado estruturado com arrays e `next_cursor`; conteúdo textual curto, sem serialização de models completos. Erros de ID alheio e inexistente indistinguíveis.

## Fase 1 — catálogo proposto

### `userpulse_get_profile`

**Uso:** identificar qual conexão UserPulse foi vinculada ao plugin, principalmente quando o usuário tem mais de uma conta. Sem argumentos. Resolve pelo token atual.

**Saída mínima:** `profile_id` opaco estável; label do tenant (não ID interno), papel e lista de módulos autorizados somente se necessário para diferenciar conexão. Evitar email por padrão. Pode mapear para `_meta["openai/profile"]` no formato de perfil recomendado pela plataforma, após validar schema de OpenAI; essa metadata não é controle de acesso.

**Evidência/limite:** MCP/OpenAI recomenda profile tool autenticada para conexões múltiplas; o UserPulse não tem ainda identidade OAuth externa nem profile id separado.

### `userpulse_list_campaigns`

**Uso:** descobrir campanhas do tenant conectado.

**Inputs:** `status` enum opcional (`RASCUNHO|ATIVA|INATIVA`), `sistema` exato opcional, `search` opcional limitado a título/nome interno e `page_size`, `cursor` comuns. Sem IDs de tenant/usuário.

**Saída:** `id`, nome de referência, `status`, tipo/modo, sistema, início/fim, `criado_em`, `atualizado_em` e contagem agregada de feedbacks se útil; omitir texto de conteúdo, regras livres completas, `tenant_id` e contexto.

**Base existente:** `GET /api/campanhas` lista todas do tenant sem paginação e inclui conteúdo/regras e contagem. Adaptador MCP deve selecionar campos e limitar/pagear; não repassar JSON bruto.

### `userpulse_get_campaign_metrics`

**Uso:** consultar desempenho agregado de uma campanha do tenant.

**Inputs:** `campaign_id` obrigatório, `start_at`/`end_at` opcionais, `include_internal_users` false e fixo não configurável pelo agente no MVP. Janela máxima comum.

**Saída:** período utilizado; visualizações **registradas**; usuários únicos identificáveis somente quando `usuario_id` existe, separados de eventos totais; cliques CTA; feedback total por tipo de avaliação; média/distribuição de nota conforme NPS 0–10 ou CSAT 1–5; confirmações quando exigidas; timestamps/agregados por dia opcionalmente. Não devolver respostas recentes, comentários, IDs, nomes, email, telefone, navegador ou JSON contexto.

**Base existente:** `GET /api/dashboard/campanhas/:id` valida campanha com `id + tenant_id`, agrega Feedback/EventoCampanha/ConfirmacaoLeitura, mas também retorna feedbacks/eventos recentes potencialmente pessoais. MCP deve chamar serviço/query agregado próprio ou filtrar DTO restritivo, com `CAMPANHAS:VISUALIZAR` obrigatório ainda que o router de dashboard não aplique esse guard.

**Semântica:** `visualizacoes` é contagem de evento client-side registrado no caminho de renderização; não é recibo de entrega, atenção, nem necessariamente usuário único. Nunca usar requests `/widget/candidatas` como impressões.

### `userpulse_get_feedback_summary`

**Uso:** resumir feedback do tenant ou de uma campanha sem expor registros individuais.

**Inputs:** `campaign_id` opcional (se informado, precisa pertencer ao tenant), `evaluation_type` enum (`nps|csat|utilidade_destaque`), período, `sistema` exato opcional e paginação não aplicável (apenas agregados).

**Saída:** contagem por tipo, faixa/distribuição, média ou proporções adequadas ao tipo, período e supressão de grupos pequenos (threshold inicial proposto ≥5). Para utilidade_destaque, contagem sim/não sem texto. Não devolver comentário, contato, identidade ou free text.

**Base existente:** feedback geral e utilidade são tipos distintos em `Feedback`; query `dashboard` tem funções para NPS e utilidade. Criar consultas que não misturem universos. Ferramenta agregada futura pode ser colapsada em `get_campaign_metrics` se PO preferir catálogo menor.

### `userpulse_list_tours`

**Uso:** localizar tours guiados do tenant.

**Inputs:** `status` enum (`ativos|inativos|somente_jornada`), `sistema`, `origem` (`autonomo|jornada|ambos`), `search` e paginação comum.

**Saída:** id, título, slug dentro do tenant, sistema, ativo, flags de origem, contagem de passos e timestamps. Não retornar passo/seletor/dados de evento nessa listagem.

**Base existente:** `GET /api/tours` já escopa por tenant e aceita paginação até 100; para MCP impor teto ≤50 e selecionar campos. Sem paginação a API retorna array integral.

### `userpulse_get_tour_metrics`

**Uso:** resumo de execuções e funil de um tour.

**Inputs:** `tour_id` obrigatório, intervalo, `origem` (`autonomo|jornada|desconhecida|todas`) e filtro de passo/ordem validado contra o tour. Evitar `busca` em usuário/email/contexto.

**Saída:** contagens agregadas de inícios, conclusão, pulados, elementos não encontrados, taxa e funil por passo; sem `eventos_recentes`, usuário, contexto ou execução individual. Aplicar threshold a resultados segmentados.

**Base existente:** `GET /api/tours/:id/dashboard` tenant-scoped e tem aggregates, mas também pagina eventos individuais (até 100) com identidade/contexto. Não serializar esse conjunto.

### `userpulse_list_journeys`

**Uso:** listar jornadas de onboarding configuradas no tenant.

**Inputs:** `active` boolean opcional, `search` limitada a título/slug e paginação comum.

**Saída:** id, título, descrição curta limitada, ativo, contagem de pacotes/etapas, datas; sem etapas, URL de links, contexto de segmentação ou texto completo no MVP.

**Base existente:** `GET /api/jornadas` já filtra tenant, mas não pagina; `GET /api/jornadas/:id` inclui blocos e etapas. MCP precisa pagear e minimizar.

## Fase posterior / fora do MVP

### `userpulse_get_journey_progress`

Proposta após validar semântica e privacidade: por `journey_id` tenant-scoped, data range, saída agregada por execução/etapa/pacote com abertos/iniciados/concluídos/pulados e funil, ocultando grupos pequenos. `EventoJornada` existe com `execucao_jornada_id`/idempotência, porém não foi localizada rota de dashboard admin; exige query própria, validação de estados e cuidado com etapas/rótulos livres. Não inventar progresso com base só em configuração.

### Feedback individual, CSV e eventos detalhados

Fora do MVP: lista de respostas com comentários, CSV (`/campanhas/:id/respostas.csv`), eventos de usuário final, telefone e contexto detalhado. Apesar de existir API admin, conteúdo é PII e prompt-injection surface; exige decisão explícita de finalidade, permissões, retention, limiar/mascaramento e avaliação de OpenAI/Dots.

## Contratos e versionamento

- JSON Schema input/output fechado (`additionalProperties: false`), enum, limites e descrições; validar no server mesmo se MCP SDK valida schema.
- IDs são referências opacas de recurso, não prova de direito de acesso. Saída não inclui `tenant_id`.
- Tool result sempre estruturado; resultados resumidos e bounded. Erro `not found` genérico para cruzamento de tenant.
- Mudanças aditivas compatíveis; mudanças incompatíveis exigem novo nome/versão de toolset, depreciação e refresh/revisão do plugin.
- `readOnlyHint: true` somente enquanto handler e chamadas auxiliares não fizerem write side effects. Não incluir preview token de jornada (gera credencial de preview) como read-only.

## Referências internas

`server/src/routes/{campanhas,dashboard,tours,jornadas,widget}.ts`; `server/src/controllers/{campanhas,dashboard,tours,jornadas,widget}.ts`; `server/src/middleware/{requireAdminAuth,requireAcessoModulo}.ts`; `server/src/lib/permissoesModulo.ts`; modelos `Feedback`, `EventoCampanha`, `ConfirmacaoLeitura`, `EventoTour`, `EventoJornada` em `server/prisma/schema.prisma`.
