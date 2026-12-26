# MCP remoto (somente leitura) — base INATIVA

> **Estado DOC-02, base `a983280`:** remoto desligado, sem montagem em `server/src/index.ts`, **não pronto para produção**. Persistência de vínculo/revogação e provider OAuth próprio local já existem; não há Authorization Server publicado nem homologação remota/Dots. Piloto local concluído segundo o mentor em 26/12/2026; origem da worktree e estado operacional em [docs/README.md](../../../docs/README.md#base-e-escopo). Sem execução de testes ou acesso a ambiente nesta revisão.

> **REMOTO-01A:** existe composição remota opt-in em `../mcpRemotoMontagem.ts` (flag desligada, não publicada). Onde este README diz que não há montagem, vale a [nota REMOTO-01A](../../../docs/integracoes/mcp/decisoes-oauth.md). A tela remota de consentimento e o painel de conexões estão na nota REMOTO-01C do mesmo arquivo.

## Módulos e responsabilidades
| Arquivo | Responsabilidade | Depende de |
|---|---|---|
| `config.ts` | Configuração fail-closed (desligado sem `MCP_REMOTE_ENABLED=true`; https obrigatório; segredos ≥32 bytes) | — |
| `tokenValidator.ts` | JWT: assinatura assimétrica, `iss`, `aud`, `exp`, `iat`, `typ=at+jwt`, `client_id`, vida máxima | `jose` |
| `chavesRemotas.ts` | Fonte JWKS remota (só a URL configurada, timeout/cooldown) | `config`, `tokenValidator` |
| `identidade.ts` | **Portas** `VinculoIdentidadeStore` e `RevogacaoStore`; adapters Prisma em `../services/` | — |
| `rateLimiter.ts`, `limitadorConcorrencia.ts` | Limites por processo (taxa e concorrência) | — |
| `tools.ts` | As 3 tools read-only, schemas estritos, timeout | SDK MCP, `zod`, fachada |
| `validacaoLimites.ts` | Limites numéricos: inteiros seguros e positivos (recusa `NaN`, `Infinity`, 0, negativos, frações) | — |
| `metadataRecurso.ts` | OAuth Protected Resource Metadata (RFC 9728): caminhos e documento | — |
| `httpHandler.ts` | Borda HTTP: Host/Origin, Bearer, scope, revogação, vínculo, limites; compõe tudo | demais módulos + fachada |

Dados e regras de negócio ficam na fachada `services/mcpReadFacade.ts` (tenant, RBAC, `CAMPANHAS:VISUALIZAR`, acesso operacional, agregação sem PII). Nada neste diretório importa Prisma.

## Persistência e OAuth local implementados

- `../services/mcpIdentidadePrismaStores.ts`, `mcpVinculoService.ts`, `mcpVinculoPrismaRepository.ts`, `mcpEstadoVinculoPrismaStore.ts`: caminho de vínculo externo, revogação e state de uso único persistentes; sem fluxo externo montado no app.
- `../services/mcpOidcPrismaAdapter.ts`, `mcpOidcProviderLocal.ts`, `mcpOidcGrantService.ts` e `../routes/mcpOidcInteracao.ts`: provider próprio restrito a loopback, consentimento/PKCE e Grant vivo consultado a cada chamada; modo próprio usa identidade da sessão, sem vínculo externo redundante.
- O teste de isolamento em `mcpRemoto.test.ts` preserva o módulo sem imports de montagem externos. Serviços/adapters separados não significam endpoint ativo. Detalhes e evolução histórica, sem duplicar contrato: [decisões OAuth](../../../docs/integracoes/mcp/decisoes-oauth.md).

## Para ativar no futuro (depende do PO)
1. Decidir a composição remota e o cliente alvo; o provider próprio atual recusa issuer/redirect fora de loopback. O piloto não autoriza adaptar essa fronteira ou publicar rotas.
2. Injetar as portas já implementadas correspondentes ao modo escolhido em `criarHandlerMcpHttp`; sem dependências obrigatórias o handler **não é criado**. Resolver operação/rotação de chaves, limpeza e fluxo de consentimento/revogação.
3. Só com autorização, montar atrás de HTTPS e limites compartilhados, revisar segurança e validar o cliente real. `MCP_REMOTE_ENABLED=true` isolado não publica nada. Regras comuns e pendências por modo estão no guia OAuth.

## Testes
`npm run test:mcp` — usa só tokens/JWKS gerados em memória, repositório fake e cliente MCP independente (`@modelcontextprotocol/client`) em `127.0.0.1`.

Testes PG dirigidos de vínculo e OIDC usam banco descartável e servidores loopback, fora dessa suíte curta; inspecionar efeitos antes de execução autorizada. P06/P07e têm caso opcional `MCP_PILOTO_CLAUDE=1`, com subprocesso Claude e configuração temporária: o harness conduz OAuth no P07e e entrega token de 300 s; Claude consome a tool, não faz login OAuth interativo. O caso está em `mcpOidcP07d.pgitest.test.ts` e testa revogação posterior por HTTP. Confirmação de conclusão local não prova compatibilidade remota/ChatGPT.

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
