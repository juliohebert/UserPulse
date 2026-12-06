# Especificação de segurança do MVP MCP

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Status e princípio de arquitetura

Especificação para revisão do Mentor Técnico e do PO; não implementada. Base `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585`. Foco em três ferramentas somente leitura: `consultar_conexao`, `listar_campanhas` e `consultar_indicadores_campanha`.

### Princípio de dados

O **adapter MCP não terá conexão, Prisma client, URL de banco ou credencial PostgreSQL**. O provedor de dados é a API/backend UserPulse, responsável por consultas, RBAC, tenant scope e projeção dos DTOs. Não existe hoje uma camada de serviços de domínio de leitura claramente separada dos controllers: as rotas Express são os provedores existentes, mas usam cookie admin, algumas entregam objetos amplos e há uma lacuna RBAC em indicadores. Portanto, nenhuma rota atual está pronta para ser chamada por um adapter externo sem adaptação.

### Provedores existentes e limites de reutilização

| Provedor atual | Utilidade potencial | Por que não conectar diretamente hoje |
|---|---|---|
| `GET /api/auth/me` (`routes/auth.ts`, `controllers/auth.ts`) | Perfil administrativo, role e tenant da sessão atual. | Exige cookie `up_admin_session`; não é endpoint de ligação OAuth, nem deve receber cookie de browser coletado pelo MCP. Reutilizar a lógica de resolução de perfil no backend após validar OAuth, não o cookie. |
| `GET /api/campanhas` (`routes/campanhas.ts`, `controllers/campanhas:listar`) | Lista tenant-scoped com contagem de feedbacks; guard granular `CAMPANHAS:VISUALIZAR` já existe. | Retorna records com conteúdo/regras e não tem paginação. Fachada deve projetar apenas campos MCP e aplicar limites/cursor. |
| `GET /api/dashboard/campanhas/:id` (`routes/dashboard.ts`, `controllers/dashboard.ts:buscarDashboard`) | Já calcula views/clicks, NPS, confirmações e agregados. Controller primeiro valida `campaign.id + tenant_id`. | Rota não aplica `CAMPANHAS:VISUALIZAR`; inclui `feedbacks_recentes`, `eventos_recentes`, quotes e outros dados de usuário; aceita re-incluir contas internas por query. É fonte de lógica/agregação, não contrato seguro pronto. |

Não foi localizado `CampaignMetricsService` ou repositório de consultas reutilizável separado de controllers. Proposta é extrair/encapsular um DTO/query service seguro no backend e fazer o adapter MCP chamá-lo dentro da fronteira autorizada. Se um serviço HTTP interno separado for escolhido, sua identidade delegada e audience são dependência nova, não uma capability atual.

Direção recomendada para o primeiro protótipo:

1. ChatGPT obtém access token OAuth de usuário, com `aud` específico do recurso MCP e scopes aprovados.
2. A fronteira de backend valida `iss`, assinatura, `exp`/`nbf`, `aud`/`resource`, scopes e revogação, vincula `sub` a um `AdminUser` e reavalia estado/permissões atuais.
3. A camada MCP chama uma **fachada interna de leitura do backend** (idealmente processo/API co-localizado em `server/`) que recebe o principal autenticado e retorna DTO restrito. Só essa camada de API/domain services possui acesso às consultas/Prisma.
4. Se adapter e API forem serviços separados, é necessário um mecanismo de delegação service-to-service com audience própria, mTLS e assertion curta; nunca encaminhar o access token OAuth de audience MCP como token bearer para uma API diferente (token passthrough).

O MVP deve usar a mesma regra de leitura do `requireAcessoModulo` para campanha: `CAMPANHAS:VISUALIZAR`. Preserve o bloqueio `requireAcessoOperacional` aplicado hoje ao router/dashboard, inclusive para tenants cujo trial/licença não tem acesso operacional, até decisão explícita de produto.

## Vinculação de identidade e tenant

- Preferência se Authorization Server for UserPulse: token `sub` igual ao ID imutável de `AdminUser`. OAuth login reutiliza a autenticação/validação atual no backend, mas cria grants, consentimento, PKCE, metadados e tokens próprios; cookie `up_admin_session` não é enviado ao cliente MCP.
- Se usar IdP externo, vincular identidade pela dupla estável `(issuer, subject)` a um `AdminUser` via associação aprovada. Não mapear automaticamente por email, nome ou domínio.
- O token não precisa conter `tenant_id`, `role` ou permissões mutáveis. Em cada tool call, resolver novamente `AdminUser` ativo e tenant atual no backend. Tenant é `AdminUser.tenant_id`, nunca argumento ou header escolhido pelo modelo.
- Token expirado/inválido/revogado: negar; `AdminUser` inativo ou grant revogado deve perder acesso no SLA definido. Role, permissões personalizadas e situação do tenant reavaliados no momento da chamada.
- `SUPER_ADMIN` é tratado como membro de seu próprio tenant; ferramentas MCP não implementam troca nem listagem cross-tenant.
- A ligação de conta/conexão não constitui autorização funcional: scopes OAuth e RBAC são uma interseção. Scope não pode ampliar `nivelAcessoEfetivo`.

### Scopes OAuth propostos

Scopes finos e sem escrita: `userpulse:connection:read`, `userpulse:campaigns:read`, `userpulse:campaigns:metrics:read`. O Authorization Server só concede scopes em consentimento e após confirmar elegibilidade do usuário. Para qualquer `consultar_indicadores_campanha`, exigir `userpulse:campaigns:metrics:read` **e** `CAMPANHAS:VISUALIZAR` atual. Scopes exatos, UX de consentimento e IdP exigem decisão de segurança/PO.

## Dados e semântica

- Proibir nome/email/telefone de usuário final, `usuario_id`, contexto JSON, comentários/observações, user-agent, linhas de evento, CSV, respostas individuais, conteúdo livre da campanha e mensagens de erro com valores enviados pelo cliente.
- Para respeitar “sem PII nem texto livre”, `listar_campanhas` não retorna `nome_interno`, `titulo`, `slug`, descrição, sistema textual nem conteúdo; só ID opaco do recurso, status enumerado, datas e flags booleanas. O PO pode propor futuramente labels, sujeitas a uma política explícita de dados.
- Métricas são agregadas por campanha e período, sem breakdown livre por usuário, perfil, unidade ou domínio. O `SUPER_USUARIO` interno é sempre excluído; o modelo não pode pedir sua inclusão.
- Período padrão: últimos 30 dias; janela máxima: 366 dias; timezone retornado fixo `America/Sao_Paulo`. Não solicitar série diária no contrato mínimo, para evitar custo e volume desnecessários.
- `visualizacoes_registradas` conta eventos `EventoCampanha.visualizacao` gravados no caminho de renderização. Não afirma entrega/readability; request de widget/candidatas não é visualização.
- O dashboard existente calcula NPS e estatísticas de campanha. CSAT/utilidade_destaque não devem ser misturados com NPS; a primeira versão retorna só NPS quando `tipo_avaliacao_feedback=nps` e marca não aplicável para demais tipos. Não retornar `0` como sinônimo de métrica indisponível.
- Contagens gerais da campanha podem ser exatas e agregadas. Breakdown adicional/segmento só após revisão de reidentificação; threshold inicial recomendado ≥5, não substitui avaliação de combinação de filtros.

## Contratos MCP

Schemas abaixo são normativos para proposta: strict object, propriedades inesperadas inválidas (`additionalProperties:false`), JSON dates RFC3339 UTC e outputs fechados. Todos os handlers aplicam as mesmas regras no servidor; validação de schema feita pelo SDK não é autorização.

### `consultar_conexao`

**Input:** `{}`. Nenhum tenant, usuário, email ou seletor de conta.

**Scope e policy:** usuário OAuth autenticado, ativo e vinculado a exatamente um `AdminUser`; não precisa de `CAMPANHAS:VISUALIZAR` para reportar conexão. Calcular capacidades efetivas por interseção de scopes OAuth e módulos atuais. Não listar recursos/tenant se conta está bloqueada ou vínculo ausente.

**Output proposto:**

```json
{
  "conectada": true,
  "modo": "somente_leitura",
  "ferramentas_disponiveis": [
    "listar_campanhas",
    "consultar_indicadores_campanha"
  ]
}
```

Não retornar nome/email de usuário, nome/ID do tenant, role ou token. Lista de tools é calculada server-side a partir da interseção OAuth/RBAC e não concede acesso.

### `listar_campanhas`

**Input proposto:**

```json
{
  "status": "ATIVA",
  "page_size": 20
}
```

- `status`: opcional enum `RASCUNHO|ATIVA|INATIVA`.
- `page_size`: inteiro 1..50, default 20; valor fora do intervalo é inválido, não clamped.
- `cursor`: string opaque emitida pelo servidor, tamanho máximo 1024; null/ausente para primeira página.
- Sem `tenant_id`, título, sistema, busca livre, datas arbitrárias, sort field ou status calculado pelo cliente. Ordenação fixa `criado_em DESC, id DESC`.

**Output proposto:**

```json
{
  "items": [
    {
      "campaign_id": "uuid",
      "status": "ATIVA",
      "data_inicio": null,
      "data_fim": null,
      "feedback_habilitado": true,
      "criado_em": "2026-12-01T10:00:00.000Z"
    }
  ],
  "page_size": 20,
  "has_more": false,
  "next_cursor": null
}
```

Nenhum `nome_interno`, `titulo`, texto/cópia, domínio, regra JSON ou contexto. Projeção deve incluir só campos enumerados; `campaign_id` é uma referência, nunca prova de autorização posterior.

**Autorização:** OAuth scope `userpulse:campaigns:read` + `CAMPANHAS:VISUALIZAR` atual + política de acesso operacional tenant. A query recebe tenant apenas do principal. Atualmente `GET /api/campanhas` tem guard granular e scope tenant, mas retorna conteudos/regras; backend deve produzir o DTO restrito e cursor bounded antes de expor a MCP.

### `consultar_indicadores_campanha`

**Input proposto:**

```json
{
  "campaign_id": "uuid",
  "inicio": "2026-11-05T00:00:00.000Z",
  "fim": "2026-12-05T00:00:00.000Z"
}
```

- `campaign_id`: obrigatório, UUID/string no formato confirmado pelo schema.
- `inicio`, `fim`: RFC3339 UTC opcionais; default 30 dias anteriores até o instante atual; inicio ≤ fim; máximo 366 dias; fim futuro é inválido. Interpretar e devolver timezone da série/relatório como `America/Sao_Paulo` quando aplicável.
- No MVP não há filtros de usuário, sistema, perfil, unidade, domínio, contexto, `incluir_super_usuario`, busca, eventos ou página.

**Output proposto:**

```json
{
  "campaign_id": "uuid",
  "periodo": {
    "inicio": "2026-11-05T00:00:00.000Z",
    "fim": "2026-12-05T00:00:00.000Z",
    "timezone_relatorio": "America/Sao_Paulo"
  },
  "visualizacoes_registradas": 125,
  "cliques_cta": 18,
  "taxa_clique_pct": 14.4,
  "confirmacoes_leitura": 7,
  "feedback_nps": {
    "disponibilidade": "disponivel",
    "respostas": 12,
    "media": 8.1,
    "nps": 25.0,
    "distribuicao": {
      "0": 0, "1": 0, "2": 0, "3": 0, "4": 0,
      "5": 1, "6": 1, "7": 2, "8": 3, "9": 2, "10": 3
    }
  }
}
```

- `taxa_clique_pct = cliques_cta / visualizacoes_registradas × 100`, 1 decimal; null quando denominador 0.
- `media` é média de notas NPS; `nps = (promotores 9–10 − detratores 0–6) / respostas × 100`, 1 decimal, null com zero resposta.
- `distribuicao` sempre enumera scores 0..10 e conta NPS; com zero respostas, `disponibilidade="disponivel"`, `respostas=0`, `media=null`, `nps=null` e distribuição zerada. Se feedback geral está desabilitado ou o tipo não é NPS, retornar somente `feedback_nps: {"disponibilidade":"nao_aplicavel"}`; não sintetizar CSAT/utilidade nem falsos zeros.
- Se não há views/cliques/confirmações, contagens zero; taxa é null se sem denominação.
- Saída nunca inclui feedbacks recentes, quotes NPS, usuário, evento por linha, nome/título, `tenant_id`, texto livre ou PII.

**Autorização:** OAuth scope `userpulse:campaign_metrics:read` + `CAMPANHAS:VISUALIZAR` atual + acesso operacional. Backend busca a campanha por `campaign_id AND tenant_id` no mesmo caminho de autorização; parent ausente e de outro tenant retornam o mesmo not-found. Todos os agregados devem aplicar o filtro default que exclui `contexto.usuario_tipo='SUPER_USUARIO'`, sem opção MCP para reativar.

### Erros e limites comuns

| Caso | Transporte/Tool | Código público |
|---|---|---|
| Sem token, assinatura/issuer/audience inválidos, expirado/revogado | HTTP 401 + `WWW-Authenticate`/metadata MCP OAuth; não executar tool | `UNAUTHENTICATED` |
| Scope OAuth insuficiente | HTTP 403 ou erro MCP `isError`; challenge de scope quando suportado | `INSUFFICIENT_SCOPE` |
| RBAC module NENHUM ou tenant sem acesso operacional | HTTP 403 / `isError`, sem detalhe sobre override privado | `FORBIDDEN` |
| Campanha inexistente ou de outro tenant | Tool `isError`, mensagem genérica | `RESOURCE_NOT_FOUND` |
| Campo extra, enum inválido, page_size/range fora de limites | JSON-RPC `-32602`/tool invalid params | `INVALID_ARGUMENT` |
| Rate limit/custo/concorrência excedidos | HTTP 429 com `Retry-After` se possível | `RATE_LIMITED` |
| Backend indisponível/timeout | HTTP 503 ou erro de tool genérico; correlation ID | `TEMPORARY_UNAVAILABLE` |
| Defeito inesperado | HTTP 500/tool `isError` sem stack/SQL/PII | `INTERNAL_ERROR` |

Não refletir argumentos (como IDs) ou mensagens Prisma no erro. Erros de leitura cross-tenant têm mesmo corpo e comportamento observável que ID inexistente.

## OAuth → API interna, sem acesso DB pelo MCP

As APIs atuais de leitura usam cookie `up_admin_session`; MCP externo recebe OAuth bearer, e token passthrough para endpoint com outra audience não é permitido. O MCP adapter não deve montar cookie admin sintético nem manter `ADMIN_JWT_SECRET`.

**Opção preferida para protótipo:** API UserPulse valida OAuth como resource server e resolve o `AdminUser` por `sub`, sem devolver permissão mutável ao adapter. Handler de transporte MCP, co-hospedado como camada de protocolo, invoca uma fachada interna de leitura que aplica guard/tenant e acessa os services/controllers; adapter não importa Prisma. Se transporte/deployment separado for obrigatório, arquitetura de token exchange/delegação (issuer, audience interna, mTLS, exp curto, scopes mínimos, `sub` AdminUser e recheck no API) precisa de aprovação de segurança; nunca forwarding bruto do token de ChatGPT.

Não há hoje OAuth middleware, API token, delegation endpoint ou serviço de domínio de leitura isolado. Logo o fluxo é uma dependência de implementação, não uma capacidade existente. Existing REST endpoints/controllers são fontes de dados potenciais, mas exigem projeção/guard corrigidos antes de serem consumidos.

## Fontes no repositório

`server/src/index.ts` (middlewares globais); `server/src/routes/campanhas.ts` e `dashboard.ts`; `server/src/controllers/campanhas.ts`, `dashboard.ts`; `server/src/middleware/requireAdminAuth.ts`, `requireAcessoModulo.ts`; `server/src/lib/permissoesModulo.ts`; `server/prisma/schema.prisma` (`AdminUser`, `Tenant`, `Feedback`, `EventoCampanha`).
