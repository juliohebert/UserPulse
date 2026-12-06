# MCP-008 — Base OAuth e MCP remoto (somente leitura)

> **Estado atual (consolidação MCP-012):** este documento descreve a implementação em branch própria (PR de integração ainda não autorizada); os arquivos `server/src/mcp/*` e `server/src/services/mcpRead*` **não existem na `main`**. Base histórica: `6af8c70f8fffb0146e2c2ecef8847294e0472585`.

Estado: base implementada e testada localmente com identidades/tokens sintéticos. **Não montada em `index.ts`, sem endpoint público, sem IdP real.**

## Arquitetura implementada

```text
cliente MCP ── Bearer JWT ──> criarHandlerMcpHttp (server/src/mcp/httpHandler.ts)
  1 Host/Origin allowlist (DNS rebinding)      7 vínculo (issuer,sub) → AdminUser.id   [porta VinculoIdentidadeStore]
  2 só POST /mcp (+ metadata RFC 9728)         8 rate limit por principal (429)
  3 limite pré-auth por origem de rede         9 contexto validado (contextoMcpDeClaimsOAuthValidadas)
  4 Authorization: Bearer (nunca cookie/query)10 SDK oficial createMcpHandler (stateless, JSON)
  5 jose: assinatura assimétrica, iss, aud,    11 criarServidorMcp por requisição, preso ao contexto
    exp, iat, typ=at+jwt, vida ≤ 1h            12 fachada mcpReadFacade: scope ∩ AdminUser ativo ∩
  6 scope mínimo + revogação [RevogacaoStore]     CAMPANHAS:VISUALIZAR ∩ acesso operacional → repositório
```

- Tenant vem **só** do `AdminUser` recarregado do banco a cada chamada; nunca de token, header ou argumento.
- O bearer nunca é repassado (`authInfo.token = 'redacted'`); logs só têm tool, correlation id, pseudônimo, categoria.
- Erros de tool: `McpReadError` → código/mensagem fixos; qualquer outro → `INTERNAL_ERROR` genérico.
- Adapter (`server/src/mcp/*`) não importa Prisma; só `mcpReadPrismaRepository.ts` fala com o banco (teste estático garante).
- Config fail-closed (`config.ts`): sem `MCP_REMOTE_ENABLED=true` fica desligado; habilitado incompleto lança erro. Variáveis: `MCP_OAUTH_ISSUER`, `MCP_OAUTH_AUDIENCE`, `MCP_OAUTH_JWKS_URI`, `MCP_CURSOR_SECRET` (≥32 bytes hex), `MCP_ALLOWED_HOSTS`, `MCP_ALLOWED_ORIGINS`. HTTPS obrigatório (http só em loopback fora de produção).

## O que NÃO foi feito (depende de decisão do PO)

| Item | Por quê | Alternativas |
|---|---|---|
| Authorization Server / IdP | escolha de provedor | (a) AS próprio first-party (Authorization Code + PKCE, `sub = AdminUser.id`) via biblioteca certificada, não código caseiro; (b) IdP externo (Auth0/Keycloak/Entra/Cognito) com vínculo explícito |
| Tabela de vínculo `(issuer, subject) → AdminUser.id` + grants/revogação | exige schema/migration | proposta: `McpIdentidadeVinculo(issuer, subject, admin_user_id, criado_em, revogado_em)` único em `(issuer, subject)`; `RevogacaoStore` consultando-a |
| Invalidação por troca de senha (`senha_alterada_em` vs `iat`) | `AdminMcpAtual` não expõe o campo; decidir regra | rejeitar token com `iat` < `senha_alterada_em` |
| Montagem em `index.ts`, HTTPS, domínio, túnel | exposição pública proibida nesta fase | Secure MCP Tunnel para piloto privado |
| Rate limit compartilhado | limiter atual é em memória (por processo) | Redis/gateway na infra |
| JWKS remoto (`createRemoteJWKSet`) | sem IdP; validador aceita qualquer fonte de chaves | ligar quando o IdP existir |
| Teste de integração Prisma (`mcpReadFacade.integration.test.ts`) | exige Postgres sintético; não executado nesta missão | gate próprio mantido (`MCP_READ_TEST_CONFIRM`) |
| Gate de dashboard sem guard granular (rota admin existente) | evitado: o MCP não usa o dashboard; a rota atual continua sem `CAMPANHAS:VISUALIZAR` | corrigir em missão própria |

## Componentes reaproveitados

De MCP-006/007 (copiados e revisados, worktree original intocada): `mcpReadFacade.ts`, `mcpReadPrismaRepository.ts`, seus testes. De MCP-003/005: contrato das 3 tools (nomes, schemas zod, annotations read-only); o servidor stdio/fixtures **não** foi usado em produção.

## Testes

`npm run test:mcp` (facade + remoto) e `npm test` (suíte completa, inclui os novos arquivos). Cliente independente: `@modelcontextprotocol/client` contra servidor HTTP em `127.0.0.1` com JWKS gerado em memória.

## MCP-010 — Correções após a auditoria MCP-009

| Achado | Classificação | Tratamento |
|---|---|---|
| A-01 / R1 JWKS remoto | Dependência de infra (IdP) + **ligação técnica faltante** | `chavesRemotas.ts`: `criarFonteChavesRemota` (somente a URL configurada, timeout 3s, cooldown, cache) e `criarValidadorTokenDeConfig`. JWKS indisponível → 503 (`ChavesIndisponiveisError`); `kid` desconhecido → 401. Testado com JWKS local sintético (rotação, kid, queda, lentidão). Falta o IdP real. |
| A-02 / R2 vínculo e revogação | Decisão do PO + schema | Sem alteração (sem migration). Portas mantidas. |
| A-03 / R3 claims | **Defeito confirmado** | `client_id` obrigatório (string não vazia ≤256), `iat` futuro rejeitado (tolerância 5s), `exp <= iat` rejeitado; `clientId` deixa de ser `'desconhecido'`. `nbf` já é tratado pelo `jose`. Perfil final depende do AS. |
| A-04 / R4 rate limit distribuído | Dependência de infra | Documentado; nenhuma mudança. Chave de rede usa `remoteAddress` (proxy confiável é decisão de infra). |
| A-05 / R5 timeout | **Risco confirmado, mitigado localmente** | Timeout vira `TIMEOUT`; novo `limitadorConcorrencia.ts` (global e por principal) cujo slot só é liberado quando a consulta termina, evitando acúmulo de consultas lentas. Cancelamento real da query exige deadline no driver/pool (Prisma 5 não aborta) — pendente de infra/DB. |
| A-06 / R6 pseudônimo | **Defeito confirmado** | DJB2 32 bits → HMAC-SHA256 truncado (24 hex) com segredo derivado de `MCP_CURSOR_SECRET`; `segredoPseudonimo` obrigatório (≥32 bytes). Documentado como pseudônimo, não anonimização. |
| (achado na revisão) ordem dos limites | Risco técnico | Limite por principal agora vem antes de consultar revogação/vínculo (stores/DB). |
| A-07, R8 Dots | Dependência externa | Sem alteração. |
| R7 Host/Origin/proxy | Risco operacional | `Origin` ausente continua aceito (clientes não-navegador); Host/TLS/trust proxy a validar no deploy. |
| R9 integração Prisma | Lacuna de verificação | Não executada (exige Postgres sintético descartável). |
| R10 `responseMode: 'json'` | Decisão/validação com cliente real | Tools não usam notificações; revalidar no cliente homologado. |

Testes: `npm run test:mcp` (83) e `npm test` (1882), `tsc --noEmit` e `npm run build` limpos.
