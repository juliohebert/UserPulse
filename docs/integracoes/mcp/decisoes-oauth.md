# MCP remoto — decisões de OAuth (MCP-P02)

Status: contrato proposto. Nada está ativo, contratado ou exposto. Piloto SOMENTE leitura, tenant fictício, ChatGPT como primeiro cliente alvo. Reaproveita `server/src/mcp/` (`config.ts`, `tokenValidator.ts`, `identidade.ts`, `httpHandler.ts`, `mcpReadFacade`). Este documento não altera código, testes nem dependências.

## 1. Contrato provider-neutral

- Fluxo: OAuth 2.1 authorization code + PKCE (S256). Sem API key, sem client credentials, sem repasse do token (token passthrough) a outras APIs.
- Recurso/audience: exatamente `https://<host>/mcp` (= `MCP_OAUTH_AUDIENCE`; metadata RFC 9728 em `/.well-known/oauth-protected-resource/mcp`).
- Issuer: valor exato (= `MCP_OAUTH_ISSUER`), sem normalização. JWKS em `MCP_OAUTH_JWKS_URI`.
- Access token: JWT RFC 9068, header `typ: at+jwt`; claims `iss`, `aud` (string ou array contendo só o recurso), `sub`, `client_id`, `exp`, `iat`, `scope` (string separada por espaço), `jti` se o provedor suportar (hoje opcional no validador).
- `scp`/arrays de scope são rejeitados (403 `insufficient_scope`).
- Scopes (somente leitura, já existentes em `config.ts`): `userpulse:connection:read`, `userpulse:campaigns:read`, `userpulse:campaigns:metrics:read`. Nenhum scope de escrita; nenhuma PII nas respostas.
- Autorização de negócio nunca vem do token: tenant, RBAC (`CAMPANHAS:VISUALIZAR`) e acesso operacional são resolvidos no banco pela facade.

## 2. Registro do cliente (ChatGPT)

- Segundo a documentação da OpenAI consultada pelo mentor (`developers.openai.com/plugins/build/auth` e `/api/docs/guides/custom-mcp-server`), o ChatGPT aceita cliente estático, CIMD ou DCR; CIMD é preferido quando suportado.
- Segundo a especificação MCP (`modelcontextprotocol.io/specification/2026-07-28/basic/authorization`), o servidor de autorização define o mecanismo aceito.
- NÃO assumimos disponibilidade de nenhum desses modos no plano/ambiente (Dot). Nenhuma compatibilidade real é prometida sem teste ponta a ponta.
- O `client_id` do token é registrado em log pseudonimizado e entra na chave de revogação; allowlist de `client_id` é decisão do IdP escolhido.

## 3. IdP: candidato, não escolhido

- Auth0 é apenas CANDIDATO: segundo o blog oficial (`auth0.com/blog/jwt-access-tokens-profiles-now-in-ga/`) há profile RFC 9068; `auth0.com/ai/docs/mcp/overview` trata MCP. Não está escolhido, contratado nem testado com ChatGPT.
- Qualquer IdP serve se cumprir a seção 1. Escolha do IdP = decisão do PO, fora desta tarefa. Nenhuma conta externa é criada.

## 4. Piloto sem IdP real

- IdP sintético local, só nos testes existentes (`mcpRemoto.test.ts`): chaves e tokens gerados em memória.
- Sem endpoint exposto, sem servidor OAuth de produção inventado, sem montar o handler em `index.ts`, `MCP_REMOTE_ENABLED` ausente (fail-closed).
- Dados: tenant e admin fictícios provisionados de forma controlada (seed/fixture local descartável), nunca dados reais.

## 5. Vínculo (iss, sub) → AdminUser

Porta existente: `VinculoIdentidadeStore.resolver(issuer, subject) → AdminUser.id | null`.

- O vínculo só nasce por aprovação de um admin autenticado do tenant (sessão `requireAdminAuth`, papel ADMIN), numa tela/rota própria futura.
- O `sub` nunca é digitado pelo admin. Ele vem de um fluxo de prova das duas identidades: (a) o admin está logado no UserPulse; (b) no mesmo fluxo completa o login no IdP e consente; o `sub` e o `iss` são extraídos do ID/access token validado pelo servidor, associados a um `state`/nonce de uso único ligado à sessão do admin.
- Proibido mapear por e-mail ou por qualquer claim que não seja `(iss, sub)`. Proibido auto-vínculo no primeiro uso.
- `AdminUser` e tenant são lidos sempre do banco a cada requisição (usuário inativo, tenant suspenso ou perda de RBAC derrubam o acesso imediatamente). Sem vínculo ativo → 403 fail-closed.
- No piloto: vínculos fictícios por provisionamento controlado. O fluxo real de aprovação só entra após a prova das duas identidades, com consentimento registrado.
- Piloto: o admin vincula apenas a SI MESMO, provando as duas sessões (UserPulse e IdP) no mesmo fluxo; não existe escolher outro `AdminUser`. Convite a outro usuário é futuro: o alvo comprova as duas identidades e um admin do tenant autoriza.
- Vínculo revogado nunca é reativado por token antigo nem por novo login; reautorização fica fora do piloto (novo vínculo exige novo fluxo futuro).

## 6. Modelo mínimo de dados proposto (sem migration nesta tarefa)

- Opção minimalista: não duplicar `tenant_id` se a FK `admin_user_id` já resolve o tenant (join no banco, evita divergência); duplicar só se auditoria/índice exigir, com FK composta. Abaixo, `tenant_id` é opcional por essa razão.
- `mcp_vinculos_identidade`: `id`, `tenant_id` (opcional, ver acima), `admin_user_id` (FK), `issuer`, `subject`, `status` (PENDENTE/ATIVO/REVOGADO), `aprovado_por_admin_user_id`, `consentimento_em`, `criado_em`, `revogado_em`, `revogado_motivo`. Único `(issuer, subject)` entre vínculos não revogados; índice `(tenant_id, admin_user_id)`. `tenant_id` é derivado do `AdminUser` no banco, nunca do token.
- `mcp_revogacoes`: `id`, `escopo` (SUBJECT | JTI | CLIENT), `issuer`, `subject?`, `jti?`, `client_id?`, `admin_user_id` (FK, quem revogou; define o tenant), `criado_em`, `expira_em?`, `motivo`. Escopos mutuamente exclusivos: SUBJECT exige só `subject`; JTI só `jti`; CLIENT só `client_id`; CHECK no banco rejeita linha sem alvo ou com mais de um. Unicidade por `(escopo, issuer, alvo)`. Consulta por `{issuer, subject, jti, clientId}` (porta `RevogacaoStore.estaRevogado`). Revogar o vínculo implica revogação SUBJECT de `(issuer, subject)`.
- Isolamento: admin de um tenant só revoga subject/client/jti vinculado a `AdminUser` do próprio tenant; nunca client/subject de outro tenant.
- Piloto: persistência em PostgreSQL (fonte única entre réplicas), sem cache nem TTL; revogação vale imediatamente em todas as réplicas.
- Falha do store (erro/timeout) → negar (fail-closed, 503), nunca permitir.
- Sem token, refresh token ou segredo armazenado.

### Nota P03 (implementado: persistência + adapters somente leitura, sem endpoints)

- Divergências do modelo acima, por simplicidade no piloto: `(issuer, subject)` é único em TODOS os status (sem índice parcial); não há `PENDENTE` nem `expira_em`/TTL; `tenant_id` não é duplicado (vem do `AdminUser`); CHECK de aprovação própria (`aprovado_por = admin_user_id`).
- `mcp_revogacoes`: escopo SUBJECT/JTI/CLIENT com alvo exclusivo e `IS NOT NULL` explícito no CHECK. `issuer` sempre obrigatório. CLIENT é global e exclusivo do operador (`admin_user_id` NULL); SUBJECT/JTI exigem `admin_user_id`.
- FKs para `admin_users` são `ON DELETE RESTRICT`: não é possível apagar um `AdminUser` com vínculo/revogação (auditoria preservada); o produto só inativa usuários.
- Revogação de vínculo é futura: exigirá API de escrita própria (status `REVOGADO` + `revogado_em`, transacional, sem regravar `ATIVO`). Os adapters só leem; o banco hoje NÃO impede um UPDATE direto de `REVOGADO` → `ATIVO`, então a garantia de não reativação depende dessa API futura (ou de trigger, não incluído).
- Limitação: o isolamento entre tenants na escrita de revogação SUBJECT/JTI também fica para essa API.

### Nota P04 (serviço de vínculo próprio/revogação, sem rota montada)

- `services/mcpVinculoService.ts` (regras), `services/mcpVinculoPrismaRepository.ts` (persistência, transação com `updateMany` condicional + SUBJECT idempotente). Não há rota, UI nem IdP; o principal (admin + id da sessão) deve vir do middleware de sessão, nunca do corpo.
- `state`/nonce: aleatório, só o hash é guardado, uso único, preso a admin + sessão, expira (5 min). A prova externa entra por porta `VerificadorProvaIdentidade` SEM implementação de produção (depende do IdP, ainda não escolhido).
- O store de `state` também é só porta: a implementação em memória existe apenas nos testes (single-process). Produção multi-réplica exige store persistente (schema novo, decisão pendente).
- Vincular exige `AdminUser` ativo com role ADMIN (EDITOR/VIEWER/SUPER_ADMIN negados no piloto). A sessão virá de middleware futuro, ainda não montado.
- Revogação: ADMIN ativo do mesmo tenant ou o próprio dono (que ainda revoga após perder o papel, desde que ativo); outro tenant responde `nao_encontrado`. Re-vínculo do mesmo `(iss, sub)` sempre negado.
- Testado só com identidades/tokens sintéticos e PG descartável (`src/mcp/mcpVinculoE2e.pgitest.test.ts`); nada valida OAuth real nem ChatGPT.

## 7. Critérios de aceite

- Token com `typ`, `iss`, `aud`, `exp`/`nbf`/`iat`, `client_id` ou `scope` inválidos → 401/403 (já coberto; manter).
- `(iss, sub)` sem vínculo ativo, vínculo revogado, `jti`/`client_id` revogado → negado.
- Dois `sub` com o mesmo e-mail não compartilham vínculo; `sub` não pode ser informado manualmente.
- Revogação feita numa réplica vale na outra imediatamente (teste PG real, 2 instâncias do store).
- Falha do store de vínculo/revogação → negado.
- Tools retornam só dados do tenant do vínculo, sem PII, e só com scope de leitura.
- Nenhum import de `src/mcp/` fora do módulo até a montagem autorizada (teste existente).

## 8. Ameaças principais

- Confused deputy / token de outro recurso: mitigado por `aud` exato e proibição de passthrough.
- Vínculo forjado (sub digitado, e-mail igual): mitigado por prova das duas identidades e `(iss, sub)` apenas.
- Token vazado: expiração curta, revogação por `jti`/`sub`/`client_id`, rate e concorrência limitados.
- Escalada de escopo: só scopes de leitura; RBAC e tenant sempre do banco.
- Issuer trocado/token de IdP não configurado: `iss` exato e JWKS fixo por configuração. IdP confiável comprometido NÃO é mitigado por `iss`/JWKS (ele assina tokens válidos): resposta por incidente = desativar `MCP_REMOTE_ENABLED`, revogar vínculos e rotacionar JWKS/config/`MCP_CURSOR_SECRET` conforme o caso.
- Réplicas divergentes: estado de vínculo e revogação só no PostgreSQL.
- Vazamento em log/erro: pseudonimização e mensagens genéricas já existentes.

## 9. Próximas 2 tarefas

1. MCP-P03: migration + implementação Prisma das portas (`VinculoIdentidadeStore`, `RevogacaoStore`) com teste PG real em banco descartável (réplicas, fail-closed, unicidade). Sem montar handler.
2. MCP-P04: rota admin autenticada de aprovação/revogação do vínculo (prova das duas identidades, consentimento, auditoria) e piloto controlado atrás da flag com IdP sintético; só depois, decisão do PO sobre IdP real e teste de compatibilidade com ChatGPT.
