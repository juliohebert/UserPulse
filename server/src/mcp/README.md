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
| `validacaoLimites.ts` | Limites numéricos: inteiros seguros e positivos (recusa `NaN`, `Infinity`, 0, negativos, frações) | — |
| `metadataRecurso.ts` | OAuth Protected Resource Metadata (RFC 9728): caminhos e documento | — |
| `httpHandler.ts` | Borda HTTP: Host/Origin, Bearer, scope, revogação, vínculo, limites; compõe tudo | demais módulos + fachada |

Dados e regras de negócio ficam na fachada `services/mcpReadFacade.ts` (tenant, RBAC, `CAMPANHAS:VISUALIZAR`, acesso operacional, agregação sem PII). Nada neste diretório importa Prisma.

## Para ativar no futuro (depende do PO)
1. Escolher o provedor OAuth e o perfil do token (ver `docs/integracoes/mcp/decisoes-oauth.md`, se publicado).
2. Implementar as portas de vínculo e revogação (exige migration) e injetá-las em `criarHandlerMcpHttp`; sem elas o handler **não é criado**.
3. Montar o handler atrás de HTTPS e rate limit compartilhado, com revisão de segurança.

## Testes
`npm run test:mcp` — usa só tokens/JWKS gerados em memória, repositório fake e cliente MCP independente (`@modelcontextprotocol/client`) em `127.0.0.1`.

## Decisões que afetam a integração com ChatGPT/Dots (MCP-020)
- **Issuer e audience são comparados por igualdade exata** com o texto configurado (`https://idp.exemplo` ≠ `https://idp.exemplo/`). Configure exatamente o valor que o provedor coloca em `iss`/`aud`; nada é normalizado.
- **Metadata do recurso:** servido em `/.well-known/oauth-protected-resource/mcp` (canônico, anunciado no `WWW-Authenticate`) e também em `/.well-known/oauth-protected-resource` (raiz, compatibilidade). O `resource` é a audience configurada.
- **Esquema `Bearer` sem diferenciar maiúsculas** (RFC 7235); o token continua validado com o mesmo rigor. Só header `Authorization`.
- **`aud` em array** é aceito apenas se contiver exatamente o recurso configurado. **`nbf`** futuro é recusado. **`jti` é opcional** (sem ele só dá para revogar por subject/cliente/vínculo; exigir `jti` é decisão do provedor).
- **`scope` só como string separada por espaço** (RFC 9068). `scp`/arrays **não** são aceitos até haver contrato de provedor aprovado; token assim recebe 403 `insufficient_scope`.
- **Limitador de concorrência é obrigatório** (sem modo ilimitado); a vaga só é devolvida quando a consulta termina, mesmo após timeout.
- **Erros:** falha esperada de autenticação = 401/403; indisponibilidade de JWKS/stores = 503; erro inesperado = 500 genérico (`internal_error`), registrado só com o nome da classe. Cada requisição gera um único evento de log com o status efetivo.

## Robustez (MCP-022)
- **Classificação de erros do validador:** só erro da biblioteca JOSE significa "token inválido" (401). Falha do provedor de chaves (timeout, rede, DNS, HTTP != 200, JSON/JWKS/JWK malformado) vira `ChavesIndisponiveisError` (503) com categoria `timeout|rede|resposta_invalida`; fonte de chaves inválida falha **na criação**; erro não-JOSE inesperado com JWKS propaga e o handler responde 500 genérico.
- **Limites numéricos** (rate limit, concorrência, `timeoutToolMs`, `maxBodyBytes`): inteiros positivos e finitos ou o objeto não é criado.
- **Recurso × rota:** `MCP_OAUTH_AUDIENCE`/`recursoUrl` deve ser exatamente `<origem>/mcp` (sem query nem fragmento), o único caminho atendido; configuração incompatível falha na criação.
- **Observabilidade:** `onErroInterno` recebe `etapa` (`validacao_token|chaves|revogacao|vinculo|transporte`), o NOME da classe do erro e, para JWKS, a categoria da causa; nunca mensagem, token, subject ou dados pessoais. Correlação por `x-correlation-id`, igual no evento da requisição e no interno.
