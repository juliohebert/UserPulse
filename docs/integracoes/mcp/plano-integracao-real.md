# Plano futuro de integração MCP real

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Estado e princípio

Planejamento futuro; esta revisão não implementa integração remota/OAuth, não adiciona endpoint e não acessa clientes ou dados reais. O protótipo MCP-003 continua local, stdio e sintético. A integração real exige revisão do Mentor Técnico e autorização explícita do PO.

**Princípio:** cliente MCP autentica como usuário administrativo; backend UserPulse resolve `AdminUser` e tenant e aplica RBAC em todas as tools. Adapter MCP não recebe conexão PostgreSQL, credencial DB, cookie admin nem acesso cross-tenant. Resultados vêm de uma fachada de leitura no backend e são DTOs minimizados.

## Arquitetura-alvo proposta

```text
ChatGPT / Dots / outro cliente MCP
  └─ MCP Streamable HTTP sobre HTTPS + OAuth user access token
      └─ resource server/backend UserPulse: valida token e resolve principal
          └─ facade de leitura com RBAC + tenant scope + projection
              └─ camada de dados UserPulse → PostgreSQL (nunca adapter MCP)
```

Preferência: co-hospedar handler MCP com o resource server/API do backend, compartilhar uma política de autorização única e chamar fachada interna de leitura. Evita forwarding de tokens entre audiences e duplicação da autenticação. Se um processo MCP separado for necessário, usar internal delegation/token exchange (audience interna, issuer/service identity, expiração curta, mTLS e revalidação do principal pelo API); não encaminhar bearer externo sem validar a audience apropriada.

Hoje não há OAuth/API token nas rotas admin; `requireAdminAuth` exige cookie `up_admin_session`, valida JWT da sessão e carrega `AdminUser` + tenant + permissões. Também não há camada de read services isolada dos controllers. As rotas existentes são fonte de dados potencial, mas não uma fronteira pronta para MCP.

## OAuth e vinculação de identidade

### Modelo preferido

- Authorization Server (UserPulse ou IdP aprovado) implementa OAuth 2.1 Authorization Code + PKCE S256, consentimento, redirect URI exata, state/CSRF e refresh/revogação de grant.
- Access token curto com `iss`, `sub` imutável, `aud` que corresponda ao recurso MCP/backend, `iat`, `exp`, `jti` e scopes mínimos.
- Primeiro-party issuer pode usar `AdminUser.id` como `sub` após autenticar a conta. IdP externo requer vínculo persistente `(issuer, subject) → AdminUser.id` com aprovação/ownership; nunca autoassociar por email ou domínio.
- Não incluir tenant ou role mutáveis como fonte autoritativa do token. API resolve `AdminUser` ativo e `tenant_id` a partir de `sub` em cada chamada; role, permissões customizadas e situação operacional atuais são reavaliadas.
- Token de sessão `up_admin_session`, `ADMIN_JWT_SECRET`, public key do widget e tokens de outro serviço não são credenciais MCP.
- `consultar_conexao` oferece capabilities sem expor ID interno/email/tenant. Revogação remove grant e access token não passa da camada MCP; tempo máximo para efeito da revogação precisa de decisão.

### Scopes e RBAC

Scopes de leitura propostos: `userpulse:connection:read`, `userpulse:campaigns:read` e `userpulse:campaigns:metrics:read`. Para dados de campanha, `scope ∩ AdminUser ativo ∩ CAMPANHAS:VISUALIZAR ∩ requireAcessoOperacional` devem aprovar.

Com `permissoes_personalizadas=false`, ADMIN/EDITOR têm GERENCIAR e VIEWER VISUALIZAR em CAMPANHAS. Com customização true, somente linha específica autoriza; ausência/NENHUM nega mesmo ADMIN/EDITOR. SUPER_ADMIN continua limitado ao próprio tenant. A camada real deve reutilizar `nivelAcessoEfetivo`/guard compartilhado, não a cópia fixture.

## Provedores de dados e correção de autorização

### Leitura atual que pode informar a fachada

- `GET /api/campanhas`: guard `requireAcessoModulo('CAMPANHAS','VISUALIZAR')` e query `tenant_id`-scoped, mas retorna contents/rules e não pagina.
- `GET /api/dashboard/campanhas/:id`: controller valida campanha `id + tenant_id` e calcula indicadores, mas o router não aplica guard granular `CAMPANHAS:VISUALIZAR`. Resposta inclui feedbacks/eventos recentes, quotes e contexto potencialmente pessoal. Não consumir diretamente.
- `GET /api/auth/me`: identidade da sessão admin de navegador; exige cookie e não é API OAuth.

### Gate obrigatório de dashboard

Antes de expor `consultar_indicadores_campanha`, corrigir/evitar a rota sem guard na camada API de leitura e aplicar `CAMPANHAS:VISUALIZAR` após autenticação. A fachada só deve responder o conjunto agregado do contrato MCP-002: visualizações registradas, cliques, taxa, confirmações e NPS agregado. Forçar exclusão de `SUPER_USUARIO`; não aceitar `incluir_super_usuario=true`; erro idempotente 404 para campanha estrangeira/inexistente.

As queries de filhos/eventos devem usar campaign pai tenant-scoped e manter o filtro no predicado/consulta; não depender de consulta global seguida de filtragem JS. Não trazer os objetos dashboard completos para depois “tentar remover” PII.

## DTOs e ferramentas

Manter nomes de tools da MCP-002:

- `consultar_conexao`: sem argumentos; estado conectado + nomes das tools liberadas pelo principal/scope. Sem PII.
- `listar_campanhas`: status enum opcional; `page_size` 1..50; cursor opaco assinado e vinculado ao tenant/principal/filtros. Saída IDs, status, datas e flags. Não incluir nome/título/conteúdo/contexto no MVP.
- `consultar_indicadores_campanha`: `campaign_id` + início/fim RFC3339 opcional, default 30 dias, max 366, fim não futuro. Saída apenas métricas agregadas, NPS apenas para campanha NPS; CSAT/utilidade indisponíveis no MVP são `nao_aplicavel`, não zero.

Outputs não incluem usuário final, email, telefone, comentários/observação, `contexto`, eventos individuais, títulos/texto livre, campaign content ou `tenant_id`. `visualizacao` significa evento registrado no caminho client-side de render; nunca interpretar request de candidatas como impressão ou alegar leitura/atenção.

As annotations MCP `readOnlyHint` devem refletir handlers sem write side effects, mas não substituem validação/authorization no backend. Sem ferramentas de escrita, raw SQL, fetch URL, export CSV ou leitura de feedback individual.

## Transporte, hospedagem e observabilidade

- Streamable HTTP remoto em HTTPS, endpoint estável `/mcp`; usar SDK MCP oficial, não expandir o parser manual de MCP-003 para produção.
- Validar `Origin`/host quando aplicável, DNS rebinding, timeouts e payload size; TLS, rate limits por usuário/tenant/client/tool e limites de período/page; DB pool e query deadlines ficam na API.
- Logs de tool name, correlation ID, pseudônimo interno de usuário/tenant, duração/resultado/categoria de erro; remover Authorization, dados de tool result e PII. Métricas 401/403/429/5xx, latência, timeout, volume e revogações.
- HTTPS público ou Secure MCP Tunnel para piloto privado só após aprovação de infra/segurança. Tunnel não elimina OAuth, autorização por usuário, associação workspace/platform, suporte e limites do serviço.
- Versionar server/tools/schemas semver; adicionar campos de forma compatível; atualizar/refresh plugin e rodar testes de contrato em cada release. Não declarar disponibilidade oficial de Dots sem confirmar workspace alvo.

## Etapas, gates e testes

| Etapa | Trabalho | Gate |
|---|---|---|
| A. Decisão de produto/privacidade | Aprovar caso de uso, personas, tenant piloto, dados, retention, metrics e elegibilidade Dots/workspace. | PO + privacy/legal aprovam finalidade/fluxo de dados; Mentor aprova threat model. |
| B. OAuth/identidade | Escolher IdP/issuer, identidade `sub`/linking, consent, scopes, grants, refresh/rotation/revoke e audience. | Threat modeling auth concluído; issuer discovery/PKCE/audience/revocation testados em ambiente de dev. |
| C. API read facade | DTO para list e aggregate, `CAMPANHAS:VISUALIZAR` no dashboard provider, tenant filter em todas queries, PII allowlist, pagination e acesso operacional. | RBAC/tenant tests passam; adapter não tem Prisma/DB; queries/retorno revistos pelo Mentor. |
| D. MCP remoto | SDK oficial, Streamable HTTP, OAuth challenge, tool metadata e respostas compatíveis. | MCP Inspector + cliente MCP independente; contrato e erro/auth behavior validado. |
| E. Staging sintético | Dois tenants fixtures, todos papéis, revogação, logs e carga/abuso. | Suite MCP-004 inteira passa; nenhum dado/segredo em output/log; runbook e rate limits ativos. |
| F. Homologação Dots/cliente | Plugin custom MCP em workspace autorizado, scopes mínimos, Dot lista e executa as três tools sobre tenant sintético. | PO autoriza conexão e review do Mentor/segurança; só então considerar piloto com cliente/tenant de teste. |
| G. Piloto restrito | Usuários convidados, limite de tenants e monitoramento/feedback. | Go/no-go PO, security, privacy, infra e suporte; rollback/revogação exercitados. |

Testes abrangentes em MCP-003 cobrem inputs, RBAC fixture, IDs, pagination, datas, output e stdio. Para real acrescentar OAuth signature/issuer/audience/expired/revoked, identity link, RBAC dynamic change, endpoint-level guard, tenant crossing em cada filho/aggregate, cursor cross-user, rate/carga/timeout, mTLS/HTTPS/Origin e MCP Inspector/cliente SDK. Incluir teste de que OAuth/user token nunca passa em logs/URL/args nem é encaminhado como bearer com audience errada.

## Lacunas para OAuth real

- Sem Authorization Server, discovery metadata, OAuth route, token introspection/revocation/grant store ou identity-link model na base atual.
- Atual cookie JWT de admin foi projetado para browser e não tem OAuth audience, client consent ou scopes MCP.
- Não há `AdminUser` integration external subject mapping; não mapear email sem revisão.
- `password_changed_at` invalida sessão de painel, mas não revoga token OAuth que ainda não existe; regra tem que ser desenhada.
- A rota de dashboard atual não tem guard granular e expõe registros; API/fachada precisa corrigir o acesso antes do MCP.
- Não confirmado IdP, plataforma/hosting, workload mTLS, contrato de Dots, availability/compliance/retention, OAuth client-registration compatível, custo, rate ou limites.

## Decisões pendentes do PO

1. Autorizar caso de uso e personas: ADMIN apenas ou outros usuários com VISUALIZAR?
2. Qual IdP/issuer é fonte de identidade; conta UserPulse primeiro-party ou IdP externo com linking explícito?
3. O app deve ser self-service ou ligação administrada? Quem aprova/revoga acesso e atende incidentes?
4. Aprovar conteúdo da conexão e nomes/labels: MVP omite nome de campanha e tenant; isso é aceitável para o valor de consulta?
5. Confirmar trial vencido/licença/tenant bloqueado com a mesma política `requireAcessoOperacional` ou exceção de leitura deliberada?
6. Aprovar períodos/limites, limiar de pequenos grupos, timezone e denominadores das métricas.
7. Aprovar base legal, retention, transferência/uso pelo ChatGPT/Dots e aviso ao administrador/cliente.
8. Escolher domínio/hosting, público vs tunnel, SLO, data residency, rate limits e owner operacional.
9. Autorizar teste real em workspace ChatGPT/Dots e indicar plano/região/admin; documentação MCP-001 confirma caminho geral, não acesso desta conta.
10. Critérios go/no-go e eventual próxima missão após revisão do Mentor Técnico.

## Dependências externas

OAuth/IdP e revisão de segurança; API facade + correção granular de dashboard; infra/TLS/observabilidade; privacy/legal; cliente MCP de referência; acesso aprovado ao workspace Dots; ambiente de staging sintético; suporte/incident owner. As cinco fontes MCP-001/002 não estão incluídas nesta worktree: permaneceram na worktree MCP-001 e não foram copiadas.
