# Revisão do protótipo MCP local — MCP-004

> **Estado atual (consolidação MCP-012):** o protótipo `server/src/mcp-local/` permanece **experimental e não será publicado na `main`**; foi substituído pela fachada (MCP-006/007) e pela base remota (MCP-008/010). A contagem 18/18 refere-se ao momento da revisão: em 2026-12-06 o teste do cliente SDK passa a falhar (17/18) porque as fixtures têm datas fixas e o período padrão de 30 dias é relativo ao relógio.

## Escopo e parecer

Revisão estática da implementação MCP-003 na base `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585`, worktree local da MCP-003 (não publicada), branch `feat/mcp-local-prototype`. Os testes direcionados da própria branch passaram: 18/18 em `npm run test:mcp-local --prefix server`; `node --check` passou nos arquivos `.mjs`. Nenhuma conexão a cliente independente, banco, API externa, ChatGPT ou Dots foi realizada.

**Parecer:** protótipo adequado para provar localmente os três contratos de ferramenta, as regras fixture tenant/RBAC e uma fatia do ciclo JSON-RPC/MCP sobre stdio. **Não é um servidor MCP plenamente conforme nem serve como base autenticada para acesso a dados reais sem nova arquitetura e validação independente.**

O módulo é isolado em `server/src/mcp-local/`; não é importado por `server/src/index.ts`, não usa Prisma/Express, não cria listener TCP/HTTP e não modifica auth/dashboard. Fixtures/identidades são codificadas localmente e toda saída de campanha é sintética.

## Auditoria do protocolo

| Área | Implementação observada | Parecer |
|---|---|---|
| Transporte | JSON-RPC por linha em stdin/stdout (`node:readline`); respostas MCP em stdout e mensagem do gate em stderr. | Adequado ao transporte stdio para fixture local; não implementa Streamable HTTP/SSE ou cliente/servidor remoto. |
| Envelope JSON-RPC | Valida `jsonrpc: "2.0"`, método e id string/número finito; usa `-32700`, `-32600`, `-32601`, `-32602`, `-32002` e `-32603` em caminhos correspondentes. Tool failures retornam `CallToolResult.isError=true`, que é o formato MCP adequado para erro de ferramenta. | Parcial. Há confusão entre JSON literal `null` e parse failure (`parseJsonRpcLine` devolve null nos dois casos); não há validação completa do schema JSON-RPC nem batches. |
| Lifecycle | `initialize` retorna protocol version `2025-11-25`, `serverInfo`, `instructions` e `capabilities.tools.listChanged=false`; `notifications/initialized` habilita tools; requests prematuros recebem `-32002`; `ping` tem resposta vazia. | Caminho básico implementado. `initialize.params` só é checado como objeto; versão/capabilities/clientInfo não são validados nem há negociação completa de versões. |
| Tools | `tools/list` publica as três tools, schemas de input/output e annotations read-only; `tools/call` despacha por nome e coloca output estruturado em `structuredContent`. Os handlers fazem validação manual dos campos usados. | Adequado aos contratos locais expostos; não há JSON Schema validator/SDK, validação completa do `outputSchema` nem cenários de compatibilidade de hosts/clientes. |
| Notifications | `notifications/initialized` é reconhecida sem resposta; outras notifications são ignoradas. | Parcial. Não implementa/prova suporte a cancelamento, progresso, logging, roots, sampling, prompts, resources, elicitation ou outros métodos opcionais. |
| Sessão/isolamento | Uma identidade fixture é resolvida no startup e usada pelo processo inteiro; chamadas são processadas serialmente; EOF no stdin encerra o loop. | Processo por identidade oferece separação simples entre fixtures; não há sessão MCP avançada, concorrência, timeout, shutdown handler, max line size ou política de resource limits. |
| Erros | Tool errors expõem códigos/messages fixture genéricos; falha inesperada vira `-32603` sem stack; falha do gate encerra com exit code 1 sem resposta MCP em stdout. | Seguro para o protótipo. Falta envelope testado em MCP Inspector ou SDK cliente independente. |

### Conformidade e compatibilidade

O código implementa um subconjunto **MCP stdio**, não todos os métodos/capacidades da especificação. O `serverInfo.name` termina em `local-synthetic-fixture`, versão é `0.0.1`, as tools têm `readOnlyHint: true` e o processo não é anunciado pelo API principal.

No ambiente de MCP-003 não há MCP Inspector nem `@modelcontextprotocol/sdk` instalado; apenas o harness Node e testes do próprio protótipo foram usados. Não instalei dependências nem fiz conexão a um cliente externo. Assim, compatibilidade independente com MCP Inspector, Codex ou cliente equivalente permanece **não verificada**. A suíte confirma handshake/call contra o handler local, não interoperabilidade geral.

Para implementação real, substituir o JSON-RPC manual por SDK MCP oficial/maintained e validar lifecycle, schema, framing, cancellation/errors e transporte remoto com Inspector + pelo menos um cliente independente.

## Auditoria de segurança

### Controles confirmados no código

- Tenant é resolvido pelo principal fixo selecionado por `USERPULSE_MCP_TEST_IDENTITY`; não há ferramenta que aceite `tenant_id`.
- Fixtures são filtradas pelo tenant do principal; `consultar_indicadores_campanha` encontra por `id AND tenant_id`; ID inexistente e de outro tenant geram `RESOURCE_NOT_FOUND` idêntico.
- RBAC fixture espelha os defaults documentados: ADMIN/EDITOR gerenciam; VIEWER visualiza; permissão customizada ausente nega; scope e permissão de módulo são verificados por ferramenta.
- Cursor é HMAC com chave aleatória efêmera de processo e incorpora tenant/status/page size/offset; cursor adulterado ou reutilizado por outro tenant/filtro é rejeitado.
- Args rejeitam propriedades extras, `page_size` fora 1..50, status inválido, UUID inválido, datas que não sejam RFC3339 com timezone, datas impossíveis, inversão, futuro e período acima de 366 dias.
- Resposta contém campos allowlisted e contagens sintéticas; testes verificam ausência de `tenant_id`, user IDs, email, telefone, comentários, contexto e campos de texto de campanha.
- Fixtures/transport não chamam rede ou DB; operações são só leitura em arrays constantes; ferramentas anotadas como read-only.
- Entrypoint exige `NODE_ENV=test`, `USERPULSE_MCP_LOCAL_FIXTURES=1`, `USERPULSE_MCP_TRANSPORT=stdio` e identidade de lista fixa. Gate falha em `NODE_ENV=production`; servidor não importa auth principal nem cookie admin.

### Riscos/limitações residuais, mesmo neste protótipo

- O gate usa variáveis de ambiente e identidades fixture, não autenticação criptográfica; qualquer processo local que receba as flags de teste e conheça uma identidade fixa pode atuar como essa fixture. Isolamento é somente para teste local sintético, nunca uma fronteira de segurança produtiva.
- RBAC é uma cópia deliberada da regra `CAMPANHAS` e pode divergir; integração real deve chamar `nivelAcessoEfetivo` ou política backend compartilhada, não confiar no clone.
- Cursor é teste de integridade, sem expiração de domínio; sua chave aleatória invalida cursores após reinício. Isso não especifica o desenho de cursor de produção.
- JSON-RPC manual não limita o tamanho de uma linha stdin, volume/frequência de calls ou tempo de execução; processo local reduz exposição de rede, mas ainda pode ser abusado pelo MCP client local.
- Não há gestão de grant/revogação, issuer/subject/audience/scope real, logs de auditoria, consentimento, rate limiting de usuário, DB RO, isolamento de operador, TLS ou threat-model de produção.
- `readOnlyHint` não é autorização. A segurança vem só dos handlers/fixtures no protótipo; em produção cada tool precisa RBAC no backend.

## Dots e cliente MCP

MCP-003 não se conectou ao Dots nem a outro cliente externo. O protocolo stdio local não equivale ao futuro endpoint remoto Streamable HTTP da MCP-002 e não valida custom MCP plugin, OAuth, disponibilidade Dots, configuração de workspace, plan/region ou política OpenAI. Verificação real depende do plano de homologação em [`plano-integracao-real.md`](plano-integracao-real.md).

## Fontes internas revisadas

`server/src/mcp-local/{server.mjs,fixtures.mjs,server.test.mjs,README.md}`, scripts em `server/package.json`, `server/src/lib/permissoesModulo.ts` (RBAC copiado para fixture), e documentação MCP-001/002 que, na época da revisão, estava em outra worktree; esses documentos hoje estão consolidados nesta mesma pasta.
