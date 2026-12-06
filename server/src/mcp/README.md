# MCP remoto (somente leitura) — base INATIVA

> **Estado:** código desligado e **não pronto para produção**. Nenhum arquivo fora de `src/mcp/` o importa, `index.ts` não o monta e não há rota pública. Não existe Authorization Server, vínculo/revogação persistentes nem conexão com Dots. Um teste automatizado falha se algum arquivo fora desta pasta importar o módulo.

## Módulos e responsabilidades
| Arquivo | Responsabilidade | Depende de |
|---|---|---|
| `config.ts` | Configuração fail-closed (desligado sem `MCP_REMOTE_ENABLED=true`; https obrigatório; segredos ≥32 bytes) | — |
| `tokenValidator.ts` | JWT: assinatura assimétrica, `iss`, `aud`, `exp`, `iat`, `typ=at+jwt`, `client_id`, vida máxima | `jose` |
| `chavesRemotas.ts` | Fonte JWKS remota (só a URL configurada, timeout/cooldown) | `config`, `tokenValidator` |
| `identidade.ts` | **Portas** `VinculoIdentidadeStore` e `RevogacaoStore` (sem implementação real) | — |
| `rateLimiter.ts`, `limitadorConcorrencia.ts` | Limites por processo (taxa e concorrência) | — |
| `tools.ts` | As 3 tools read-only, schemas estritos, timeout | SDK MCP, `zod`, fachada |
| `httpHandler.ts` | Borda HTTP: Host/Origin, Bearer, scope, revogação, vínculo, limites; compõe tudo | demais módulos + fachada |

Dados e regras de negócio ficam na fachada `services/mcpReadFacade.ts` (tenant, RBAC, `CAMPANHAS:VISUALIZAR`, acesso operacional, agregação sem PII). Nada neste diretório importa Prisma.

## Para ativar no futuro (depende do PO)
1. Escolher o provedor OAuth e o perfil do token (ver `docs/integracoes/mcp/decisoes-oauth.md`, se publicado).
2. Implementar as portas de vínculo e revogação (exige migration) e injetá-las em `criarHandlerMcpHttp`; sem elas o handler **não é criado**.
3. Montar o handler atrás de HTTPS e rate limit compartilhado, com revisão de segurança.

## Testes
`npm run test:mcp` — usa só tokens/JWKS gerados em memória, repositório fake e cliente MCP independente (`@modelcontextprotocol/client`) em `127.0.0.1`.
