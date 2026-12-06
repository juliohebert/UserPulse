# Plano de testes e homologação MCP

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Escopo

Plano futuro; nenhum teste/serviço/banco foi executado neste discovery. Cobrir MCP transport, OAuth, autorização por usuário, RBAC granular, isolamento tenant, schema/output sem PII e abuso. Todo teste usa fixture/database descartável e tenants fictícios A/B; não usar produção/cliente.

## Princípios de fixture

- Dois tenants separados, cada um com campanhas, feedback NPS, eventos e ao menos uma conta interna `SUPER_USUARIO` identificável por contexto.
- Roles ADMIN/EDITOR/VIEWER/SUPER_ADMIN por tenant; casos com `permissoes_personalizadas=false` e `true` (CAMPANHAS NENHUM, VISUALIZAR, GERENCIAR e sem linha).
- OAuth issuer de teste com JWKS e tokens curtos para `sub` válido, audience MCP correta/incorreta, scope completo/parcial, exp/nbf vencidos, assinatura inválida, issuer errado, jti revogado.
- Dados-isca PII únicos em `usuario_email`, `telefone_contato`, observação/contexto e conteúdo; asserts de ausência em todo `structuredContent`, `content`, log, tracing e erro.
- Fixtures de campanha: NPS, campanha sem feedback, campaign sem view, período sem eventos e valores variados para testar fórmula e filtro de interno.

## Suíte por camada

### 1. Contrato/schema MCP

- `initialize`, list tools e `tools/call` com nomes exatos `consultar_conexao`, `listar_campanhas`, `consultar_indicadores_campanha`.
- Schemas strict: falta campo obrigatório, tipo errado, extra field, arrays/strings excessivos, enum inválido, JSON malformado, cursor maior que o limite e formato data inválido.
- Paginação `page_size` 1, default, 50, 0, negativo, decimal, 51; cursor válido na próxima página, expirado, alterado, duplicado, trocado entre tenant/filtro/resource.
- Contrato response estável: `consultar_conexao` não contém email/tenant_id; campaign list sem texto livre/PII e limite máximo; indicadores têm período, unidade, disponibilidade e sem arrays de linhas.
- Tool annotations todas `readOnlyHint: true`, mas testes de integração verificam que nenhum handler toca qualquer método mutável ou dispara evento/analytics com payload pessoal.

### 2. OAuth/autenticação

| Caso | Resultado esperado |
|---|---|
| Sem Authorization | HTTP 401 + `WWW-Authenticate`/Protected Resource Metadata; não executa query. |
| Token inválido, assinatura errada, issuer errado, `aud` errado, `resource` não MCP | 401, evento auditado sem token; sem informação sobre recursos. |
| Expirado (`exp`) ou ainda não válido (`nbf`) | 401; sem tolerância além de clock skew aprovado. |
| Access scope inexistente/parcial | `consultar_conexao` apenas se scope de conexão; listar/metrics 403 insuficiente scope conforme ferramenta. |
| Revogado (`jti`/grant) ou vínculo OAuth removido | Próxima chamada 401/403; refresh não recria vínculo por email. |
| `sub` sem AdminUser ativo ou mapping externo removido/ambíguo | Deny fail closed; nunca fallback por email ou tenant hardcoded. |
| Backend/OAuth introspection indisponível | Fail closed; 503 seguro, não usar claims antigos/cookie local como fallback. |

Testar PKCE S256, OAuth `state`, redirect URI exact match, callback/CSRF, consentimento, refresh/rotation e revogação com IdP homologado. Testar troca de senha/reset e regra de revogar MCP grant, que hoje precisa ser definida.

### 3. RBAC granular e gap de dashboard

- Executar combinação indicada em [`matriz-autorizacao.md`](matriz-autorizacao.md): role × permissões customizadas × OAuth scopes × estado ativo × acesso operacional.
- Verificar ADMIN/EDITOR com GERENCIAR e VIEWER com VISUALIZAR conseguem reads quando a política permite; nenhuma ferramenta requer GERENCIAR.
- Com `permissoes_personalizadas=true`, ausente/NENHUM bloqueia mesmo role ADMIN/EDITOR; VISUALIZAR passa; configuração mudou entre token e call é reavaliada.
- SUPER_ADMIN só enxerga seu tenant; não listar tenants nem aceitar override.
- Cobrir consulta atual ao dashboard: confirmar que `GET /api/dashboard/campanhas/:id` não tem `requireAcessoModulo`; teste de regressão deve falhar até guard/fachada restrita ser introduzida. Verificar que MCP não usa rota sem guard.
- `requireAcessoOperacional` trial/licença vencido é testado e resultado segue decisão vigente; não inferir que OAuth scope ignora esse bloqueio.

### 4. Isolamento cross-tenant

- Campanhas A/B e registros filhos A/B: `listar_campanhas` token A retorna apenas campanhas A; query adversarial `tenant_id=B` rejeitada pelo schema/handler.
- `consultar_indicadores_campanha` com campaign ID de B usando token A e com UUID aleatório: outputs/erro/status iguais; zero query de feedback/eventos sem filtro de campanha validada.
- Modificar ID em path/args, usar ID filho de outro tenant, usar `cursor` de B com token A, trocar perfil de conta após criação de cursor; nenhum dado atravessa tenant.
- Verificar isolamento em todas as queries de agregação (feedback, evento, confirmação), inclusive SQL raw ou filtros por relação. Assertar query sempre recebe parent campaign já validada.
- Avaliar corrida entre autorização e consulta: relação pai e tenant no mesmo transaction/query/facade; nada confiado a valor fornecido por agente.

### 5. Métricas e minimização

- Contagens sintéticas conferem: 0 views retorna taxa clique null; NPS vazio retorna null, não NaN/0; NPS formula detratores 0–6, neutros 7–8, promotores 9–10; arredondamento 1 decimal.
- Datas: início inclusive, fim/end semantics documentados, intervalo máximo 366 dias, fuso `America/Sao_Paulo`; input fora da faixa é erro e não amplia query silenciosamente.
- Exclusão de `usuario_tipo=SUPER_USUARIO` é obrigatória e não há arg para reintroduzir; contexto ausente permanece no denominador conforme helper atual null-safe.
- `visualizacoes_registradas` nunca é substituída por número de `/widget/candidatas`; documentar que evento client-side pode não ser recebido e não prova atenção.
- Varredura de saída procura email, telefone, comentários, usuário final, URL/contexto/headers, content do campaign, lines raw do dashboard, `tenant_id`, SQL, tokens e secret canary.
- Threshold ≥5, se aprovado, aplicado antes de breakdown/segmentação; test threshold boundary 4/5 e combinação de filtros.

### 6. Abuso, rede, carga e observabilidade

- Rate limit por usuário/tenant/tool, chamadas paralelas, enumerar UUID, páginas repetidas, cursores fabricados, range máximo, search floods, slow query timeout, payload enorme e custo/fanout.
- `Origin` ausente vs válido vs inválido; host header, DNS rebinding, CORS preflight, HTTPS; mTLS se exigido pelo host. MCP `MCP-Session-Id` nunca serve como auth e call sem token é rejeitada.
- Backend timeout/connection pool saturado produz 503 genérico, sem retry storm; 429 inclui Retry-After; correlation ID não inclui PII.
- Inspecionar log, APM, traces e erro para garantir access/refresh token, email, context e query/result não vazam; alarmar 401/403 anômalo, 429/timeout e falha auth.
- DB/API provider identity não autoriza write: credencial read-only falha em INSERT/UPDATE/DELETE; consultas MCP não acionam `POST /api/widget/evento` nem outros endpoints de escrita.

## Critérios go/no-go

**No-go** se qualquer teste cross-tenant ou RBAC granular falhar; se API/MCP aceitar cookie/API key/shared service identity; se dashboards retornarem PII; se OAuth audience não estiver validada; se não houver fluxo de revogação; se data-layer design exigir credencial DB no adapter; ou se workspace/Dots não tiver custom MCP autorizado.

**Go para piloto restrito** somente após: threat model aprovado, gap de dashboard corrigido/evitado por provider seguro, ferramenta de métricas agregadas, audience/token revocation, review privacy/legal, logs redacted, fixtures passing, volume/rate limits e test de conexão autenticada num workspace autorizado sem dados reais.

## Homologação com cliente MCP compatível

1. Escolher uma conta de teste controlada pelo PO e workspace/plano/região Dots elegíveis; obter autorização do admin ChatGPT para adicionar custom MCP.
2. Publicar endpoint staging HTTPS e OAuth issuer discovery/PKCE/métadados; ou tunnel aprovado para piloto privado. Não abrir túnel sem dono/TTL/permissões e não usar computador pessoal/CLI como dependência de produção.
3. Conectar app pelo fluxo oficial ChatGPT “Add custom MCP server”; revisar auth, tools e risk warning; conceder apenas scopes mínimos. Só depois confirmar que Dot enxerga a conexão/plugin e as três ferramentas.
4. Usar tenant fixture sintético com lista curta; testar consulta de conexão, listagem, métrica de campanha fixture e erros RBAC/token. Inspecionar tool payloads/outputs no app.
5. Testar usuário com VIEWER, role sem campanhas, permissão customizada NENHUM e `campaign_id` de tenant de teste B: resposta negativa genérica sem dados.
6. Revogar grant, desinstalar plugin, validar que a próxima chamada falha e registrar impacto residual: Dot pode ter retido conteúdo acessado anteriormente, então não usar conteúdo real no piloto inicial.
7. Confirmar logs/metrics, latência, limites, suporte e rollback; apresentar evidência ao Mentor/PO para go/no-go.

Sem conta real ou workspace não elegível, o teste Dots fica pendente. A documentação oficial confirma o caminho geral de plugin MCP + compartilhamento de plugins com Dots; homologação dessa conta continua uma dependência externa.
