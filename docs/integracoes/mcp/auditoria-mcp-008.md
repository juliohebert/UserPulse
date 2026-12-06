# Auditoria técnica independente — MCP-008

> **Estado atual (consolidação MCP-012):** auditoria da versão **anterior** à MCP-010 (66 testes MCP). Os achados A-03 (claims `client_id`/`iat`), A-05 (contenção de timeout, parcial) e A-06 (pseudônimo HMAC) foram tratados na MCP-010, e a fonte JWKS remota (A-01) foi preparada tecnicamente; ver a seção MCP-010 de [`base-oauth-mcp-remoto.md`](base-oauth-mcp-remoto.md). A-02, A-04 e A-07 seguem pendentes. O texto abaixo é preservado como evidência histórica. Caminhos `server/src/mcp/*` citados existem apenas na branch da implementação, ainda não integrada.

## Escopo e base

Auditoria somente leitura da worktree local da implementação MCP-008 (não publicada), branch `feat/mcp-remote-oauth-base`, HEAD `6af8c70f8fffb0146e2c2ecef8847294e0472585`. A implementação auditada está em alterações não commitadas sobre essa base. Não houve acesso a banco, segredos, IdP, workspace Dots ou endpoint público.

Os testes MCP foram executados localmente com `npm run test:mcp`: **66 passaram, 0 falharam**. A execução usa HTTP local efêmero, chaves/tokens sintéticos e repositórios em memória. A integração Prisma não foi executada. Isso demonstra comportamento da fixture/handler, não implantação ou interoperabilidade externa.

## Conclusão executiva

A base de transporte e fachada tem boas propriedades demonstradas: validação criptográfica de JWT com allowlist de algoritmos, audience/issuer, scopes separados de RBAC, identidade ligada explicitamente a AdminUser, isolamento tenant nas consultas MCP, respostas agregadas, rota stateless, limites de payload e respostas genéricas. O MCP remoto não está montado em `index.ts` e, portanto, não é endpoint servido pelo aplicativo nesta revisão.

**Não está pronto para produção nem para conexão Dots.** A configuração exige `MCP_OAUTH_JWKS_URI`, mas nenhum componente resolve ou consulta esse JWKS; o validador recebe chaves já providas. As portas de vínculo e revogação não têm implementações reais, não há Authorization Server/IdP, e o deployment HTTPS não foi verificado. São dependências bloqueantes, não defeitos exploráveis de um endpoint ativo.

## Achados

### A-01 — Sem implementação de JWKS remoto

- **Classificação:** risco potencial / bloqueador de integração
- **Severidade:** alta para ativação em produção; sem exposição atual (handler não montado)
- **Evidência:** `server/src/mcp/config.ts:13,35-60` lê `jwksUri`; `server/src/mcp/tokenValidator.ts:24-30,38-53` recebe `chaves` como dependência e valida com `jwtVerify`; não há `createRemoteJWKSet` nem factory que ligue `jwksUri` às chaves.
- **Impacto:** a configuração aparenta selecionar JWKS, mas não entrega obtenção/rotação de chaves. Só funciona se um chamador externo montar manualmente fonte de chave confiável.
- **Recomendação:** escolher AS, criar fonte JWKS remota com URL confiável/HTTPS, cache/rotação e limites de fetch; ligar configuração ao validador e testar `kid`, rotação, indisponibilidade e chave desconhecida antes de montar a rota.

### A-02 — Vínculo de identidade e revogação são apenas interfaces

- **Classificação:** decisão pendente com risco de ativação
- **Severidade:** alta/bloqueante
- **Evidência:** `server/src/mcp/identidade.ts:1-17` declara explicitamente que stores reais não existem; `httpHandler.ts:20-23,137-148` depende delas; `mcpRemoto.test.ts:76-83,136-149` fornece mapas/conjuntos em memória.
- **Impacto:** os testes provam o contrato do handler, não vínculo persistente, unicidade/consentimento, remoção de grant nem consistência em múltiplas instâncias.
- **Recomendação:** decidir AS e fluxo de aprovação de vínculo externo `(issuer, subject) → AdminUser.id`, persistência/constraints, sem vincular por e-mail; definir revogação de token/grant/client e testar chamadas subsequentes.

### A-03 — Token não exige `client_id` e aceita `iat` futuro

- **Classificação:** defeito confirmado de validação contratual / risco potencial
- **Severidade:** média
- **Evidência:** `tokenValidator.ts:51-60,67-69` exige `sub/exp/iat/iss/aud`, mas não exige `client_id`; `iat` é validado como número e apenas `exp - iat > vidaMax` é rejeitado. Não há rejeição explícita de `iat` posterior ao relógio atual. Os testes em `mcpRemoto.test.ts:93-105` não verificam essas condições.
- **Impacto:** tokens assinados pelo issuer que não atendam ao perfil acordado ainda podem ser aceitos; `clientId` vira `desconhecido`, enfraquecendo revogação/auditoria por cliente. `iat` futuro pode ser aceito se `exp` também estiver no futuro e a vida não exceder o teto.
- **Recomendação:** fixar o perfil com o AS; exigir/validar `client_id` e regras temporais (incluindo tolerância para `iat` futuro), com testes. Confirmar claims obrigatórias do perfil OAuth escolhido.

### A-04 — Limiter por processo não cobre instalação distribuída

- **Classificação:** risco potencial conhecido
- **Severidade:** média
- **Evidência:** `server/src/mcp/rateLimiter.ts:1-23` mantém `Map` em memória; `httpHandler.ts:117-120,145-146` limita origem observada pelo socket e principal. Não há quota compartilhada por tenant/client/tool.
- **Impacto:** em múltiplas réplicas, limites são independentes e reinício zera contadores. Atrás de proxy, `remoteAddress` pode representar o proxy e agrupar clientes.
- **Recomendação:** definir topologia de proxy/trust boundary e usar limiter compartilhado/gateway para quotas por principal/client e limites de rede confiáveis.

### A-05 — Timeout de ferramenta não cancela a operação subjacente

- **Classificação:** risco potencial
- **Severidade:** média
- **Evidência:** `server/src/mcp/tools.ts:69-77,91-100` usa `Promise.race` com timer, sem `AbortSignal` ou cancelamento da consulta.
- **Impacto:** a resposta pode expirar após 10 s enquanto a query continua consumindo conexão/CPU; chamadas lentas concorrentes podem permanecer ativas.
- **Recomendação:** propagar deadline/cancelamento ao repositório/driver quando suportado e impor timeout no banco/pool; medir carga com consulta lenta e concorrência.

### A-06 — Pseudônimo de log é hash curto e previsível

- **Classificação:** defeito confirmado de descrição/garantia de privacidade
- **Severidade:** baixa a média
- **Evidência:** `server/src/mcp/httpHandler.ts:47-52` usa DJB2 de 32 bits e o comentário o chama de “não reversível”.
- **Impacto:** hash determinístico de espaço pequeno não é anonimização forte; sujeitos candidatos podem ser testados e colisões são possíveis.
- **Recomendação:** tratar como identificador pseudônimo; preferir HMAC com segredo rotacionável, limitar retenção e não chamar de irreversível. Não registrar issuer/subject bruto.

### A-07 — Testes locais não homologam Dots

- **Classificação:** validação externa pendente
- **Severidade:** bloqueador de go-live, não falha interna
- **Evidência:** `docs/integracoes/mcp/base-oauth-mcp-remoto.md:3,24-35`; testes usam cliente SDK e HTTP local sintético. O handler usa `responseMode: 'json'` (`httpHandler.ts:65-70`) e o SDK avisa que notificações intermediárias são descartadas.
- **Impacto:** testes confirmam compatibilidade com o cliente SDK usado, mas não fluxo OAuth, transporte/configuração real do cliente-alvo ou elegibilidade do workspace.
- **Recomendação:** após resolver bloqueadores de OAuth, homologar em conta/workspace autorizado e registrar protocolo, auth, conexão/revogação e limitações de notificações.

## Controles verificados

- `tokenValidator.ts:43-53`: `jwtVerify`, algoritmos assimétricos allowlisted, `iss`, `aud`, `exp`, `iat`, `sub`, `typ=at+jwt`.
- `httpHandler.ts:94-115`: allowlists de Host/Origin, metadata Protected Resource e apenas POST em `/mcp`.
- `httpHandler.ts:121-160`: Bearer apenas no header; token redigido no `AuthInfo`; principal externo não é usado como tenant.
- `mcpReadFacade.ts:244-249` e `mcpReadPrismaRepository.ts:22-50`: recarga do AdminUser e permissões/tenant atuais; acesso operacional avaliado.
- `mcpReadPrismaRepository.ts:59-89,98-130`: queries de campanha e agregados incluem tenant da campanha/pai.
- `tools.ts:9-10,105-132`: tools read-only, schemas strict e timeout.
- `mcpRemoto.test.ts`: cobertura sintética de assinatura, expiração, scope, RBAC, isolamento, PII, rate limit, Host/Origin, payload e falha fechada.

## Lacunas de verificação

1. Sem integração Prisma executada; faltam testes com Postgres descartável e fixtures multi-tenant.
2. Sem `npm test` completo ou build/TypeScript nesta auditoria; apenas `npm run test:mcp` foi executado.
3. Sem JWKS/AS real, rotação de chaves, consentimento, PKCE, grants ou revogação operacional.
4. Sem validação de proxy, TLS, deployment, múltiplas réplicas, logging/APM e limites de carga.
5. Sem conexão real a ChatGPT/Dots.

## Parecer

**Aprovável como protótipo local e base para integração; não aprovável para exposição/ativação remota.** Condições mínimas para reavaliação: A-01 e A-02 implementados e testados; perfil de tokens definido e A-03 coberto; rate limiting/timeout adequados à infraestrutura; integração Prisma sintética e homologação real do cliente aprovadas.
