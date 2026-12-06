# Matriz de autorização do MCP

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Regras vinculantes

- O access token OAuth identifica o chamador; o backend mapeia `iss + sub` para `AdminUser.id` estável. Email não é chave de vínculo. Com issuer UserPulse, `sub` pode ser o ID imutável; com IdP externo, uma associação explícita é dependência.
- Resolver `tenant_id`, role, permissões personalizadas e estado do tenant a partir de `AdminUser` no backend em toda chamada. Não aceitar esses dados em input, cursor sem assinatura ou claims usados sem reconsulta.
- A autorização é interseção de: token válido para audiência MCP, OAuth scope do tool, `AdminUser.ativo`, RBAC atual do módulo, vínculo tenant e `requireAcessoOperacional` quando a mesma superfície o exige.
- Nenhuma chamada cross-tenant permitida. `SUPER_ADMIN` é tratado conforme `nivelAcessoEfetivo` no seu tenant, sem endpoint ou bypass global.
- Módulo com permissão customizada ativa e ausência de linha = `NENHUM` (deny). Nunca fallback para role padrão quando `permissoes_personalizadas=true`.
- Para ids de campanha, consulta pai `campaign.id AND campaign.tenant_id`; estatísticas e linhas filhas filtradas pelo relacionamento com o pai autorizado. Id estrangeiro e inexistente indistinguíveis.
- `consultar_conexao` reporta vínculo/capacidades; não autoriza por si nem promove role.

## Matriz por ferramenta

| Tool | OAuth scope mínimo | Permissão de módulo | Regra de recurso | Dados liberados |
|---|---|---|---|---|
| `consultar_conexao` | `userpulse:connection:read` | Nenhuma permissão de CAMPANHAS exigida para consulta de conexão; só usuário ativo/consentido | Principal resolvido pelo token; sem seletor user/tenant | Status da conexão e nomes das ferramentas autorizadas; sem email, nome/ID de tenant, role ou grants secretos. |
| `listar_campanhas` | `userpulse:campaigns:read` | `CAMPANHAS:VISUALIZAR` atual | List query tenant-scoped pelo principal; cursor amarrado à mesma conexão/filtros | DTO mínimo IDs, status enum, datas e flags; sem título/conteúdo/PII. |
| `consultar_indicadores_campanha` | `userpulse:campaign_metrics:read` | `CAMPANHAS:VISUALIZAR` atual | Antes dos agregados, resolver campanha no tenant; todas as queries carregam campanha_id já autorizada e tenant scope | Contagens de view/click/confirmation e agregado NPS, sem linhas individuais, PII ou texto livre. |

Scope presente não sobrepõe RBAC. Usuário `EDITOR` com scope OAuth `userpulse:campaigns:metrics:read` mas módulo NENHUM continua negado. Inversamente, usuário `ADMIN` sem scope consentido também recebe deny até reautorização.

## Resultado do RBAC por role

O helper `nivelAcessoEfetivo` é a fonte atual; tabela padrão aplica somente quando `permissoes_personalizadas=false`.

| Papel | Permissões personalizadas desativadas | Permissões personalizadas ativadas |
|---|---|---|
| `ADMIN` | `CAMPANHAS:GERENCIAR` (implica VISUALIZAR) | Só nível definido para CAMPANHAS; ausente = NENHUM. |
| `EDITOR` | `CAMPANHAS:GERENCIAR` (implica VISUALIZAR) | Só nível definido para CAMPANHAS; ausente = NENHUM. |
| `VIEWER` | `CAMPANHAS:VISUALIZAR` | Só nível definido para CAMPANHAS; ausente = NENHUM. |
| `SUPER_ADMIN` | `GERENCIAR` em todos módulos, porém só no tenant associado ao próprio AdminUser | Mesmo comportamento; não há bypass cross-tenant. |

Para `listar_campanhas` e indicadores, basta `VISUALIZAR` no módulo. Não exigir `GERENCIAR`, pois ferramentas não alteram conteúdo.

## Auditoria granular das rotas existentes

### Listagem de campanhas

`GET /api/campanhas` em `server/src/routes/campanhas.ts` aplica `requireAcessoModulo('CAMPANHAS','VISUALIZAR')`. `controllers/campanhas.ts:listar` escopa `tenant_id` pelo `req.adminUser.tenant_id`. Porém devolve records completos incluindo conteúdos/regras e não pagina. **Conclusão:** autorização de rota/tenant é alinhada; não reutilizar a resposta bruta. A fachada de leitura precisa aplicar projection e paginação.

### Dashboard de campanha — gap confirmado

`server/src/index.ts` monta `/api/dashboard` com `requireAdminAuth` e `requireAcessoOperacional`; `server/src/routes/dashboard.ts` declara apenas `GET /campanhas/:id`, sem `requireAcessoModulo('CAMPANHAS','VISUALIZAR')`. Controller `buscarDashboard` confere campanha por `{id, tenant_id}` antes de consultar filhos — defesa tenant existente — mas qualquer sessão operacional pode atingir essa rota sem verificar permissão granular CAMPANHAS, incluindo usuário com permissões personalizadas sem acesso ao módulo.

Além do gap RBAC, dashboard devolve `feedbacks_recentes` (nome/email/observação/contexto em schema) e `eventos_recentes`, `quotes_nps` e outros campos não aprovados para MCP; filtros aceitam `incluir_super_usuario=true`, que não deve ser exposto.

**Gate:** não chamar nem espelhar esse endpoint para `consultar_indicadores_campanha` antes de (a) aplicar/validar guard granular `CAMPANHAS:VISUALIZAR` na camada API de leitura; (b) produzir DTO restrito a agregados e fixar exclusão de SUPER_USUARIO; (c) executar os testes na matriz abaixo. MCP deve ainda aplicar policy independente em cada chamada, não confiar apenas no guard de uma rota que pode mudar.

## Acesso operacional e revogação

- `/api/dashboard` e `/api/campanhas` estão atrás de `requireAcessoOperacional`; essa regra pode bloquear tenant por trial/licença mesmo em leitura. Mantê-la no protótipo até PO decidir diferente.
- A cada tool call, se `AdminUser.ativo=false`, tenant não estiver elegível pela policy, grant revogado/token expirado, negar antes de consultar campanha.
- Alteração de senha invalida cookie de sessão atual via `senha_alterada_em`; OAuth grant/token não está hoje ligado a esse mecanismo. Especificar regra de revogação equivalente: invalidar grant após reset/troca conforme PO/security, ou documentar TTL e endpoint de revogação. Não presumir que password-reset já invalida tokens OAuth futuros.
- Se o token continuar válido mas role/permissões mudaram, reconsulta DB deve refletir o novo RBAC imediatamente; cache desse contexto não pode ultrapassar SLA aprovado.

## Erros e não enumeração

- Sem/invalid/expired token: 401; challenge para Protected Resource Metadata e scope conforme OAuth/MCP.
- Scope ausente: 403 `INSUFFICIENT_SCOPE`.
- Module permission/operational access negado: 403 `FORBIDDEN` sem revelar configuração privada.
- `campaign_id` ausente de tenant e ID inexistente: resposta idêntica `RESOURCE_NOT_FOUND`, sem confirmar tenant proprietário.
- Inputs inválidos são rejeitados antes de queries; extra args como `tenant_id`, `role`, `usuario_id`, `incluir_super_usuario` não são ignorados silenciosamente.
- DB/backend indisponível: 503 genérico + correlation ID; sem stack/query/value em response.

## Critérios mínimos de teste da matriz

Cruzar todas as tools com `ADMIN`, `EDITOR`, `VIEWER`, `SUPER_ADMIN` (em seu tenant), permissões customizadas false/true com níveis NENHUM/VISUALIZAR/GERENCIAR/ausente; token scopes completos/parciais/nenhum; AdminUser ativo/inativo; tenant operational eligible/blocked. Para campanha metrics, usar campanha de tenant A e token de A, depois B, inexistente, ID filho cruzado, e campanha de A com eventos/feedback de tenants sintéticos diferentes. Resultado esperado: só principal autorizado, nenhum dado PII, 404 indistinguível para foreign/missing e nenhuma query filha global.

## Evidências internas

`server/src/index.ts`; `server/src/routes/{campanhas,dashboard}.ts`; `server/src/controllers/{campanhas,dashboard}.ts`; `server/src/middleware/{requireAdminAuth,requireAcessoModulo,requireAcessoOperacional}.ts`; `server/src/lib/permissoesModulo.ts`; `server/prisma/schema.prisma`.
