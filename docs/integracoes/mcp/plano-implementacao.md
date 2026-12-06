# Plano proposto — protótipo MCP UserPulse

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Status e limites

Planejamento futuro para decisão; discovery na base `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585`. Nenhuma implementação, deploy, cliente MCP conectado, dado/credencial consultado ou migração neste trabalho. Billing/Asaas está explicitamente fora do escopo.

**Atualização MCP-002:** antes do vertical slice, resolver o gap `CAMPANHAS:VISUALIZAR` na leitura de dashboard e criar/finalizar uma fachada de leitura no backend/API que projete dados sem PII. O adapter MCP não deve ter conexão PostgreSQL própria nem simplesmente reutilizar o cookie admin. A arquitetura recomendada co-hospeda MCP com o resource server/API; deployment MCP separado requer delegation/token-exchange interna aprovada. Ver [`especificacao-mvp.md`](especificacao-mvp.md), [`matriz-autorizacao.md`](matriz-autorizacao.md) e [`plano-testes.md`](plano-testes.md).

## Protótipo futuro proposto

Um release interno/piloto, somente leitura e limitado a usuários convidados e tenants de teste, conectado como custom MCP plugin ao ChatGPT/Dots:

- servidor MCP no backend TypeScript, entrypoint/serviço isolado e HTTPS Streamable HTTP;
- OAuth 2.1 auth code + PKCE S256, grant por usuário, scope limitado a leitura de campanhas/tours/jornadas e audience MCP;
- cada request resolve `AdminUser` ativo e o tenant de pertença, verifica scopes e `VISUALIZAR` por módulo;
- consultas selecionadas/aggregates bounded; PostgreSQL role read-only; nenhuma tool que lê comentário/telefone/PII individual;
- catálogo inicial conforme `catalogo-ferramentas.md`; relatório de campanha distingue “visualizações registradas”;
- OpenAI custom plugin conectado a Dots apenas após workspace/plan/admin permitir; primeiro teste em dados sintéticos/test tenant.

## Fases e gates

| Fase | Resultado esperado | Gate para avançar |
|---|---|---|
| 0. Aprovação/discovery complementar | PO define caso de uso, usuários, valor, tenants piloto e permissões. Mentor aprova threat model/arquitetura; privacy/legal avaliam transferência/retention de dados para OpenAI. | Aprovação documentada; sem este gate não iniciar implementação. |
| 1. Prova de conexão técnica | MCP “hello + profile” sem dados de cliente; custom plugin ChatGPT e uso do plugin pelo Dots em workspace de teste; confirmar OAuth/transport/plan. | Login, consentimento, revogação e disponibilidade comprovados em workspace alvo; nenhum segredo ou dado real no teste. |
| 2. Vertical slice read-only | `consultar_conexao`, `listar_campanhas` e `consultar_indicadores_campanha` com tenant sintético, OAuth user binding, scope/RBAC e provider API sem acesso DB pelo adapter MCP. | Casos de tenant crossing/ID tampering, usuário desativado/revogado e RBAC negado passam; zero payload de PII em logs. |
| 3. Catálogo de conteúdo adicional | Feedback agregado, lista/metrics tours; jornadas configuração; decidir progresso `EventoJornada`. | Data dictionary e semântica aprovados; limites/thresholds e performance testada em staging. |
| 4. Piloto convidado | Uso limitado, observabilidade, suporte, playbook de incident/revoke e revisão de telemetria. | Métricas de valor/erro e feedback do PO; avaliação de segurança/privacy aprovada. |
| 5. Disponibilidade ampla (opcional) | Publicação/rollout ChatGPT workspace, documentação de cliente e suporte. | Go/no-go PO/infra/security e elegibilidade/política OpenAI confirmadas. |

Fases 1–5 são plano de trabalho futuro; esta missão termina no discovery/documentação.

## Testes e critérios de aceitação futuros

### Segurança/RBAC/tenant

- Cada tool requer token válido, issuer/audience/time/scope corretos; token de painel, widget, outro audience ou OAuth vencido falha.
- `AdminUser` inativo, senha/grant revogado, tenant bloqueado conforme policy, role sem `VISUALIZAR` negam no request seguinte dentro do SLA aprovado.
- ID cross-tenant em pai e filho retorna não encontrado genérico e nunca dados; manipular cursor/filter não muda tenant.
- `SUPER_ADMIN` do tenant X não lê tenant Y pelo MCP; nenhum argumento de tenant habilita switch.
- Resultados não incluem `tenant_id`, `usuario_email`, `telefone`, comentário, JSON `contexto`, tokens ou eventos detalhados no MVP.
- DB credential falha em INSERT/UPDATE/DELETE; cada query tem filtros allowlisted, limites, timeout e paginação bounded.

### MCP e Dots

- MCP Inspector testa initialize/list/call, schemas/output, `readOnlyHint`, erros, timeout, carga, 401/403/429 e revogação.
- Connect ChatGPT custom MCP plugin com OAuth via UI suportada, sem tunnel/local workaround como única arquitetura de produção; testar app instalado e ferramenta selecionável pelo Dot do workspace alvo.
- Prompt injection em feedback/campanha sintético não altera sistema instructions nem causa outra ferramenta/tenant; raw text não aparece no output.
- Dots disponíveis de forma dependente de plano/mercado/workspace; realizar teste de compatibilidade somente com aprovação e conta corporativa autorizada, sem inserir dado real.

## Dependências

1. **Produto/PO:** casos de uso prioritários, público, planos/tenant piloto, dados aceitáveis, métricas de sucesso, política para trials/licença, disponibilidade e suporte.
2. **Identidade:** IdP OAuth 2.1 compatível com MCP: discovery, PKCE, audience/resource, CIMD/DCR conforme cliente, claims estáveis `sub`, grant/revogação e user-to-tenant mapping. O custom MCP ChatGPT não aceita client-credentials/service account nem API key customizada como autenticação do servidor. Atual auth do painel é cookie interno, não OAuth.
3. **Segurança/Mentor:** threat model, scopes, RBAC mapping, tenant queries, revisão de `dashboard` sem module guard, role DB somente leitura, pen-test/abuse controls.
4. **Infra:** serviço/entrypoint, domínio TLS, egress/rede ao DB, secret manager, ambientes dev/staging/prod, observabilidade, deploy/rollback/HA e runbook.
5. **Privacy/legal:** bases e finalidades, termos/consentimento, categorias de dados, retenção, residência/transferência, contrato e política OpenAI para workspace/Dots.
6. **OpenAI/Dots admin:** elegibilidade da conta, custom MCP plugin liberado, permissões workspace/Lockdown e OAuth connector; Dots compartilha permissões de plugins mas o caminho deve ser verificado na configuração real.
7. **Engenharia:** adapter/query DTOs, schema JSON e limites, testes contra tenant fixtures e contrato MCP, SDK/Node version suportados e controle de mudanças.

## Decisões pendentes para PO

1. O produto quer integração oficial self-service, integração gerenciada pela equipe, ou ambas?
2. Quais personas do tenant podem consentir: ADMIN apenas, ou qualquer usuário com `VISUALIZAR` em módulo? Como agir com permissões personalizadas?
3. Quais são 2–3 tarefas Dots com valor concreto? Há necessidade de campanha **write** (explicitamente fora do protótipo)?
4. Confirmar que agregados bastam no MVP e se feedback individual/free-text fica proibido inicialmente.
5. Escolher marco de analytics e thresholds anti-reidentificação; quem vê dados agregados e por quanto tempo?
6. Trial vencido, SUSPENDED/CANCELED ou recurso bloqueado: manter acesso negado como API operacional, ou definir exceção de leitura separadamente?
7. OAuth provider: usar IdP existente ou integrar Authorization Server ao login UserPulse? Quem opera clients/grants/revogação?
8. Hosting: endpoint HTTPS público com OAuth ou Secure MCP Tunnel para piloto privado? OpenAI tunnel requer associação Platform org/workspace, permissões e runtime próprio; não é sem custo operacional.
9. Qual workspace/plano/mercado Dots é alvo e quem autoriza teste de conexão? O support oficial de custom MCP plugin + plugin access por Dot foi confirmado documentalmente, não no tenant específico.
10. Critério go/no-go, incident owner, SLA e canal de suporte antes de piloto externo.

## Dependências/limitações conhecidas

- Controllers atuais são ligados a Express e resultados de dashboard incluem dados individuais; serviço de leitura restrito precisará ser definido.
- Dashboard de jornada para admin não foi localizado; progresso exige query nova sobre `EventoJornada` e semântica de execução.
- `GET /api/campanhas`, `/api/jornadas` sem paginação limitam uso direto externo. Tours têm paginação; campanha/tour dashboards retornam também registros detalhados.
- `GET /api/dashboard/campanhas/:id` é tenant-scoped, porém não declara guard granular `CAMPANHAS:VISUALIZAR`; não consumir para indicators até corrigir/aplicar autorização na fachada e retornar somente agregado.
- Auth atual não fornece API OAuth. Implementar OAuth é parte maior do trabalho do que declarar ferramentas MCP.
- Não acessamos produção, banco, OpenAI workspace, conta Dots nem CRM; valores/carga e compliance permanecem não verificados.
- Riscos/controles completos em [`seguranca.md`](seguranca.md), contratos em [`catalogo-ferramentas.md`](catalogo-ferramentas.md), arquitetura em [`arquitetura.md`](arquitetura.md).
