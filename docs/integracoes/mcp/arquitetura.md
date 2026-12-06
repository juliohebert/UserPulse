# Arquitetura proposta para o MCP UserPulse

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Estado

Proposta original (MCP-001) para revisão; no momento da proposta nenhuma peça estava implementada (hoje existem a fachada e a base remota descritas no panorama abaixo, ainda fora da `main`). Base de código histórica `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585`. Meta inicial: conectar custom MCP por plugin ChatGPT e uso pelo Dots, com consultas privadas somente leitura.

## Fluxo lógico

```text
ADMIN/usuário ── OAuth 2.1 + consentimento ──> Authorization Server
     │                                              │ token aud=mcp
     └──── ChatGPT Plugin / Dot ── HTTPS ──> MCP Resource Server (/mcp)
                                             │ valida token + scopes
                                             │ resolve AdminUser/tenant
                                             │ verifica RBAC e acesso operacional
                                             v
                                      Camada de consultas read-only
                                             │ tenant_id vem do principal
                                             v
                                  Postgres (credencial/role somente SELECT)
```

Cada `tools/call` autentica e autoriza de novo; uma sessão MCP ou `MCP-Session-Id` não substitui o token. A resposta é um subconjunto mínimo tipado; modelo nunca recebe conexão direta ao banco, cookie administrativo ou credencial interna.

## Componentes propostos

1. **MCP Resource Server**: expõe endpoint único HTTPS `/mcp` com Streamable HTTP, lista fixa de tools e schemas versionados. Verifica issuer, assinatura, expiração, audience/recurso e scopes.
2. **Authorization Server**: OAuth 2.1 authorization code + PKCE S256, login UserPulse ou IdP aprovado, tela de consentimento identificando ChatGPT/Dots e acesso solicitado. Publicar Protected Resource Metadata e metadata OAuth/OIDC, refletir `resource` na audiência do token e suportar registro client exigido pela configuração escolhida (CIMD ou DCR). A documentação OpenAI consultada não suporta client-credentials/service-account OAuth nem API keys customizadas do cliente MCP; o grant precisa representar um usuário autorizado. Não reutilizar `ADMIN_JWT_SECRET`, cookie de painel nem token do widget.
3. **Resolução de principal**: traduz `sub` OAuth imutável para `AdminUser`; confirma ativo, tenant atual, senha/sessão/revogação aplicável e permissões do módulo. Não confia em role, tenant, scopes ou user_id vindos dos argumentos MCP.
4. **Camada de leitura**: queries específicas com seleção de campos, filtros allowlisted e paginação; utiliza serviços de domínio compartilháveis com Express. Hoje os controllers são Express `Request/Response`; chamadas diretas a handlers não são uma API de serviço limpa. Extrair funções de leitura reutilizáveis ou manter adapter MCP explícito, em vez de simular `Request`.
5. **Persistência/isolamento**: consultas sempre tenant-scoped; role de banco somente leitura para MVP. Avaliar Row-Level Security como defesa em profundidade, com contexto transacional seguro em pool Prisma; não assumir RLS atual.
6. **Auditoria/observabilidade**: logs de chamada com `request_id`, identidade interna pseudonimizada, ferramenta, tenant pseudonimizado, escopo, duração, paginação e resultado/erro sem conteúdo pessoal ou tokens.

## Integração com Express e isolamento de execução

As rotas atuais são em geral Express + Prisma e acopladas aos controllers. A rota `GET /api/dashboard/campanhas/:id` está globalmente atrás de `requireAdminAuth` e `requireAcessoOperacional`, mas não declara `requireAcessoModulo`; outros roteadores aplicam permissões próprias. A superfície MCP não deve simplesmente proxyar rotas e herdar permissões inconsistentes.

**Revisão de segurança MCP-002:** para o primeiro protótipo, preferir o endpoint MCP co-hospedado no backend/API que valida OAuth e entrega um principal autorizado a uma fachada interna de leitura. O adapter MCP não importa Prisma nem abre conexão DB; a camada de leitura UserPulse acessa os dados e devolve DTO permitido. Isso evita encaminhar bearer token de audience MCP a outro serviço e evita inventar uma credencial/cookie de painel.

Um processo remoto MCP separado só é aceitável com fronteira explícita de token exchange/assertion interna (issuer/audience/scopes/expiração), canal mTLS, autorização/tenant revalidada pelo backend de dados e sem encaminhar o token externo. Essa alternativa aumenta dependências e não é a direção inicial. Nenhuma dessas camadas existe hoje: controllers Express consultam Prisma diretamente e auth atual é cookie de sessão. A spec identifica as mudanças de backend necessárias sem criá-las. Ver [`especificacao-mvp.md`](especificacao-mvp.md) e [`matriz-autorizacao.md`](matriz-autorizacao.md).

O repositório não tem pacote compartilhado entre `server/` e `web/`. Se as consultas forem extraídas para serviços puros/repos, versionar no mesmo backend na primeira fase; não construir camada genérica prematura.

## Autenticação e autorização

- OAuth para recursos privados; login deve autenticar usuário existente e consentir scopes explicitamente. A sessão de painel em cookie HTTP-only é de navegador, não mecanismo externo.
- Token com audience específica `https://<host>/mcp`, issuer validado, TTL curto e revogação/rotação. Validar em cada chamada e aplicar policy atual do DB; scopes não ampliam papel RBAC.
- Scopes mínimos por módulo (ex.: `campaigns:read`, `feedback:summary`, `tours:read`, `journeys:read`), combinados com `CAMPANHAS/TOURS/JORNADAS:VISUALIZAR` atuais. Falta permissão personalizada = negar; SUPER_ADMIN continua limitado ao tenant da própria sessão, sem bypass cross-tenant.
- Preservar guard de acesso operacional do tenant quando aplicável, inclusive trial/licença, salvo decisão explícita de produto.
- Sem `tenant_id` selecionável na ferramenta. Conta conectada identifica o tenant; “trocar de empresa” requer outra conexão OAuth ou mecanismo de seleção autorizado, não parâmetro livre.
- Cada tool busca o pai com `id AND tenant_id`; buscas de filhos filtram relação com o pai e o mesmo tenant dentro da consulta.

## Transporte e Dots

OpenAI documenta custom MCP via plugin ChatGPT e suporta Server-Sent Events e Streamable HTTP; a especificação MCP atual define Streamable HTTP como transporte remoto padrão. Adotar Streamable HTTP em HTTPS, endpoint `/mcp`, corpo/streams JSON-RPC, controle de `Origin` e proteção contra DNS rebinding. SSE legado apenas se testes de compatibilidade com cliente escolhido exigirem.

OpenAI também documenta Secure MCP Tunnel para custom MCP privado, com `tunnel-client` outbound e plugin ChatGPT ligado ao túnel. É alternativa de avaliação/piloto quando se evitar ingresso público; introduz organização/workspace, permissões de tunnel, processo `tunnel-client`, limites/observabilidade de OpenAI e não substitui OAuth de usuário.

## Hospedagem, disponibilidade e observabilidade

- URL estável HTTPS e domínio controlado pelo UserPulse; avaliar host separado do API admin e rede com acesso somente ao banco necessário.
- Autenticação mTLS gerenciada pela OpenAI pode verificar o cliente ChatGPT na camada de transporte quando a integração/configuração permitir; não substitui OAuth do usuário. IP allowlist também não substitui token/audience/RBAC.
- Health/readiness separados do endpoint autenticado; readiness verifica dependências sem expor dados. Timeout total de consulta, pool limitado, concorrência por tenant, rate limit por usuário/tenant/client e proteção contra fan-out caro.
- Métricas: inicializações, tool calls por nome e resultado, latência p50/p95, timeout, 401/403/429/5xx, tokens inválidos/revogados, rows agregadas/página, saturação de pool e disponibilidade. Labels sem email, IDs de usuários finais ou parâmetros livres.
- Tracing correlaciona request MCP → autorização → query por ID opaco; redigir authorization headers, resultados e comentários. Retenção de logs aprovada por privacidade/segurança.
- Alertas de indisponibilidade, aumento de 401/403/429/5xx, latência e erro auth; runbook com suspensão rápida do plugin/client e revogação de grants.

## Versionamento e compatibilidade

- Nome de servidor estável (`userpulse-readonly`), `serverInfo.version` semver e schemas de input/output explícitos.
- Ferramentas `userpulse_*` com contrato aditivo; não renomear/remover fields/tools sem depreciação e janela. Versão de API/toolset separada do deploy do dashboard.
- A cada release: changelog, schemas snapshot, teste de contrato MCP, avaliação contra prompts/inputs adversariais e atualização/refresh do plugin ChatGPT. OpenAI documenta refresh da lista de tools no plugin.
- Não apresentar conteúdo gerado como instrução do sistema; tool descriptions objetivas e server instructions pequenas (512 caracteres iniciais autossuficientes recomendados por OpenAI).

## Fontes técnicas

Fontes OpenAI/MCP consultadas em 2026-12-05: [custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server), [OAuth authentication](https://developers.openai.com/plugins/build/auth), [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Suporte real deve ser validado no workspace Dots escolhido.
