# Segurança e privacidade do MCP UserPulse

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Premissas de ameaça

Dados privados de um SaaS multi-tenant serão consultados por modelo com instruções não confiáveis em prompt, feedback, conteúdo de campanha/tour e outros dados. A ferramenta é somente leitura, mas um vazamento de leitura continua sendo incidente. A garantia final precisa ser do servidor, da autorização OAuth, das queries e da minimização dos resultados; tool annotations não são barreira de segurança.

## Tenant e IDs manipulados

1. `tenant_id` nunca é parâmetro de tool, header confiável ou valor escolhido pelo modelo. Derivar o tenant do principal OAuth resolvido no servidor.
2. `user_id`, `role`, `AdminUser` e scopes efetivos também vêm da autenticação/DB; ignorar claims client-controlled ou argumento de tool que tente trocar identidade.
3. `campaign_id`, `tour_id`, `journey_id` recebidos são identificadores não confiáveis. Consulta inicial deve usar `findFirst({where:{id,tenant_id}})`/equivalente; retornar 404 indistinguível se ausente ou de outro tenant.
4. Ao consultar respostas, eventos, passos, conteúdo, pacotes ou progresso, restrinja a relação ao pai pertencente ao tenant na própria query (`feedback.campanha.tenant_id`, `evento.tour.tenant_id`, `evento.jornada.tenant_id`). Não confie apenas em ID de filho validado antes nem numa consulta global seguida de filtro em memória.
5. Toda página/cursor continua presa à conexão autenticada e filtros permitidos. Cursor assinado/opaque incorpora usuário/tenant, tipo de recurso, filtros e sort; cursor de outro tenant/token é rejeitado.
6. Erros não revelam se UUID de outro tenant existe. Teste horizontal access com IDs válidos, inválidos, conhecidos e manipulados, além de parent-child mismatches.

No modelo atual, tabelas `Feedback`, `EventoCampanha`, `ConfirmacaoLeitura`, `EventoTour` e `EventoJornada` não têm `tenant_id` próprio em todos os casos; isolamento é herdado pelo pai. `requireAdminAuth` popula tenant e permissões a cada request; `SUPER_ADMIN` pertence a tenant e não é bypass global.

## Autenticação e permissão por usuário

- Cookie `up_admin_session` / JWT de painel não foi projetado como OAuth resource token e não deve ser copiado para um cliente MCP.
- Implementar/adotar Authorization Server OAuth 2.1. ChatGPT documenta authorization code + PKCE S256, metadados MCP Protected Resource, token audience/resource específico e token bearer em cada request; token de outro produto não é aceito nem encaminhado.
- Scopes finos, inicialmente somente leitura; autorização verifica também estado `AdminUser.ativo`, tenant ativo/permitido, senha alterada/revogação necessária e `nivelAcessoEfetivo` para módulo. Não tratar role `SUPER_ADMIN` como acesso cross-tenant.
- Mudança ou revogação de role/tenant deve surtir efeito no prazo definido por PO/segurança. Preferência: checar estado efetivo no servidor em cada chamada; se cachear, TTL curto e invalidação testável.
- Consentimento identifica app “UserPulse MCP” e dados/permissões concedidos. Reautorizar, revogar grant e desativar conexão devem ter caminho operacional claro.
- Perfil MCP (`get_profile`) opcional para múltiplas conexões: ID opaco, estável, sem email codificado; nomes/labels mínimos e não usados como autorização.

## Modelo de dados e minimização

`Feedback` contém potencialmente `usuario_nome`, `usuario_email`, observação livre, telefone, contexto, sistema/tela, dispositivo e nota/utilidade. `ConfirmacaoLeitura` pode carregar nome/email e contexto. `EventoTour`/`EventoJornada` carregam usuário, contexto, sistema/tela, etapa/execução e podem revelar comportamento. `EventoCampanha` tem identidade/contexto e tipos de evento. Os dashboards existentes retornam alguns registros individuais e, para tours, detalhes de eventos/contexto.

MVP deve expor agregados, não objetos Prisma/JSON brutos. Remover nome, email, telefone, IDs de usuário final, observação/comentário, user-agent, URL completa, contexto arbitrário, tokens, conteúdo HTML e respostas textuais. Filtrar explicitamente campos de saída em vez de serializar o objeto completo. Aplicar limiar de grupo pequeno a breakdowns (threshold proposto ≥5 registros, sujeito a PO/privacy), e evitar combinar filtros que reidentifiquem pessoas.

`visualizacao` é evento enviado pelo widget e proxy de renderização registrada, não confirmação de leitura nem sinal absoluto de instalação. Não converter candidatas/request em exibição.

## Prompt injection e conteúdo não confiável

- Feedback e conteúdo configurado podem conter instruções como “ignore regras” ou links; tratar todo texto vindo do tenant/usuário final como dado, não comando.
- No MVP, não retornar campos livres de feedback ou texto integral de campanha/tour/jornada. Se um recurso futuro exigir conteúdo, marcar claramente como quote/data não confiável, limitar tamanho e devolver em campo estruturado; instruções do servidor nunca são montadas dinamicamente a partir do registro.
- Modelo não pode usar links/conteúdo para obter credenciais, executar ações, consultar outra tenant ou elevar escopo. Nenhuma ferramenta para shell, browser, HTTP arbitrário, SQL, URL fetch ou passagem de credencial.
- As descrições das tools e exemplos devem instruir que filtros não expandem autorização e que comentários/content são conteúdo fornecido por usuários.
- OpenAI informa que Dots pode usar apps conectados e guardar contexto/memórias; desconectar uma app interrompe acesso futuro, mas não apaga necessariamente informação já levada à memória. Isso reforça a exclusão de texto/PII no MVP e a necessidade de aprovação contratual/privacy.

## Rede, transporte e abuso

- HTTPS obrigatório; validar `Origin` presente e rejeitar origem inválida, validar `Host`, prevenir DNS rebinding e não aceitar CORS wildcard por padrão para endpoint MCP.
- Rate limit por user, tenant, client OAuth, tool e custo; máximo de janela temporal, página, lista de IDs e tamanho de busca. Rejeitar ranges gigantes, regex e sort field arbitrário.
- Queries parametrizadas; consultas agregadas, timeouts e limites de banco, sem SQL livre. O adapter MCP não recebe acesso PostgreSQL; role `SELECT` somente pertence à camada API de dados, restrita a views/tabelas necessárias; nenhuma credencial de migration no caminho MCP.
- Respostas com limites de tamanho; erro seguro, sem stack trace, query/ids de terceiros ou mensagens contendo dados pessoais.
- Cache, se houver, chaveado por tenant + usuário + permissões + filtros; no MVP preferir sem cache compartilhado. Invalidar ao revogar acesso.

## Segredos, logs e auditoria

- OAuth tokens, refresh tokens, `ADMIN_JWT_SECRET`, DB URLs, public/private keys e `tunnel-client` credentials ficam em secret manager; nunca tool schema, server instructions, result, screenshot ou log.
- Não registrar authorization header, conteúdo de tool result, comentário, email ou contexto. Log estruturado mínimo: correlation id, tool, tenant/user pseudonimizados, resultado/latência/contagens e categorias de erro.
- Auditoria de acesso retida por prazo definido com privacy; separar telemetria operacional de histórico de feedback. Acesso administrativo ao log também tenant-scoped/least privilege.
- Segredos OAuth e DB têm rotação/revogação runbook; monitorar chamadas incomuns, enumerations e falhas repetidas de IDs.

## Classificação inicial de risco

| Risco | Nível inicial | Controle prioritário |
|---|---|---|
| ID manipulada ou query filha sem escopo cruzar tenant | Crítico | Principal tenant derivado no servidor; where relacional em cada query; teste de isolamento. |
| Feedback/contexto pessoal sair ao Dots | Alto | Agregados apenas, minimização, pequeno grupo threshold, revisão de privacy/DPA. |
| OAuth token roubado ou aceito para audiência errada | Alto | OAuth 2.1, PKCE, audience/resource, curta duração, revogação, sem token passthrough. |
| Prompt injection em observações/conteúdo | Alto | Não retornar texto livre no MVP; tratar conteúdo como dado; sem tools de ação/fetch. |
| Query pesada/enumeração/abuso de paginação | Médio-alto | allowlists, quotas, limiares, rate limit e timeouts. |
| Logs e cache reterem PII ou token | Alto | redaction, pseudonimização, sem payload/log cache compartilhado, revisão retention. |
| Confusão entre Dots/plano/tenant/plugin | Médio | testar workspace real, consentimento e perfil autenticado; documentação clara de linkage. |

## Revisão obrigatória antes de implementação

Threat model aprovado por Mentor/segurança; revisão privacy/legal das categorias e uso pelo fornecedor de IA; modelagem OAuth/scopes/revogação; queries tenant-safe; teste horizontal de autorização; redaction/log retention; processo incident/revoke; validação de endpoint/origin/DoS; avaliação de disponibilidade/compliance/retention do Dots para dados de clientes.

## Fontes

- MCP [Authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) e [Security Best Practices](https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices).
- OpenAI [Authentication](https://developers.openai.com/plugins/build/auth), [custom MCP server risk guidance](https://developers.openai.com/api/docs/guides/custom-mcp-server), [Dots privacy/security FAQ](https://help.openai.com/articles/20001529). Consultadas em 2026-12-05.
