# Decisões OAuth para MCP remoto

> **Estado atual (consolidação MCP-012):** a seção "Estado atual observado" descreve a MCP-008 antes da MCP-010. Depois dela existe uma fonte JWKS remota preparada e testada com JWKS sintético (`chavesRemotas.ts`), mas **não** há IdP real configurado, e o perfil de token passou a exigir `client_id` e rejeitar `iat` futuro. Todas as decisões abaixo continuam pendentes do PO. Os arquivos `server/src/mcp/*` citados existem apenas na branch de implementação, ainda não integrada.

## Estado atual observado

MCP-008 implementa validação de access token JWT e interface HTTP MCP, mas não Authorization Server, consentimento, PKCE, callback, gestão de grants, armazenamento de vínculo, revogação persistente ou obtenção de JWKS. O handler não está montado no servidor. A escolha entre AS próprio e IdP externo permanece pendente.

Evidências: `server/src/mcp/tokenValidator.ts`, `config.ts`, `identidade.ts`, `httpHandler.ts`; contexto em `base-oauth-mcp-remoto.md`. Testes usam chaves/tokens sintéticos locais.

## Matriz de decisão

| Decisão | Estado | Critério / pergunta ao responsável |
|---|---|---|
| Quem emite tokens? | **Pendente — bloqueador** | Selecionar AS próprio ou IdP externo. Deve suportar autorização de usuário, OAuth para o cliente, metadata/discovery e revogação. |
| Como o usuário autoriza? | **Pendente** | Aprovar Authorization Code + PKCE S256, `state`, redirect URI exata, consentimento, refresh/rotação se necessário e revogação. Não usar cookie do painel como bearer MCP. |
| Qual resource/audience? | **Parcialmente implementado** | `MCP_OAUTH_AUDIENCE` é validada como `aud` e usada como resource URL; confirmar URL canônica, metadata e identificador aceito pelo AS/cliente. |
| Onde buscar chaves? | **Pendente — bloqueador** | `MCP_OAUTH_JWKS_URI` é carregada, mas não ligada a `createRemoteJWKSet` nem factory equivalente. Definir issuer/JWKS confiável, cache, rotação, `kid`, timeout e falha. |
| Quais claims são obrigatórias? | **Parcial; alinhar com AS** | Implementado: `iss`, `aud`, `exp`, `iat`, `sub`, `typ=at+jwt`, allowlist RS256/PS256/ES256/EdDSA e vida ≤ 1 h. Decidir/exigir `client_id`, semântica de `jti`, regra para `iat` futuro e `nbf`. |
| Como mapear usuário OAuth ao UserPulse? | **Pendente — bloqueador** | Criar vínculo explícito `(issuer, subject) → AdminUser.id`; aprovar/retirar vínculo; sem busca/fallback por e-mail/domínio. Definir unicidade e ambiguidade. |
| Como revogar? | **Pendente — bloqueador** | Definir revogação por token (`jti`), grant/subject e client; comportamento ao desconectar app, desativar usuário, remover vínculo, trocar/resetar senha ou em incidente. |
| Quais scopes? | **Parcialmente implementado** | A base anuncia `userpulse:connection:read`, `userpulse:campaigns:read`, `userpulse:campaigns:metrics:read`; backend cruza com RBAC. Confirmar naming, concessão mínima e consentimento. |
| Qual vida/renovação? | **Pendente** | Validador limita `exp - iat` a 3600 s por padrão, mas AS, TTL efetivo, refresh, rotação e sessão ainda não existem. |
| Qual persistência de grants? | **Pendente** | Definir schema, retenção, auditoria, isolamento, migração e transações. Sem store em memória em produção. |
| Dots/cliente alvo suporta o fluxo? | **Não homologado** | Há caminho público documentado para custom MCP/plugin, mas conta/plano/workspace e fluxo real não foram testados. Homologar com conta autorizada e dados sintéticos. |

## Perfil de access token proposto para aprovação

Proposta, não decisão já tomada:

1. AS emite JWT access token assimétrico específico ao resource MCP.
2. `iss` corresponde exatamente ao issuer configurado e `aud` ao identificador canônico do resource.
3. `typ=at+jwt`; `sub` é opaco e estável no domínio do issuer, nunca inferido por e-mail.
4. `client_id`, `iat`, `exp` e identificador de revogação (`jti` ou grant id) têm semântica explícita; TTL curto, tolerância de relógio pequena e regra para tempo futuro.
5. `scope` contém apenas leitura mínima; backend revalida permissões UserPulse e estado do usuário em cada chamada.
6. Rotação de chave publicada via JWKS; verificação falha fechada para chave/issuer/audience não confiáveis.
7. Revogar vínculo/grant invalida chamadas seguintes, sem fallback para identidade local do painel.

## Fluxo de aprovação sugerido

1. **PO/produto:** escolher usuários/dados permitidos, necessidade de múltiplas conexões, consentimento e cliente (Dots/ChatGPT).
2. **Identidade/infra:** selecionar AS/IdP, domínio, TLS, callback e dono operacional de chaves, JWKS, rotação e incidentes.
3. **Engenharia/segurança:** desenhar vínculo/grants, claims, scopes, revogação, proteção a troca de senha e logs; revisar threat model e privacidade.
4. **Implementação:** integrar JWKS e stores reais; testar perfil/OAuth, revogação, falha do issuer, rotação, Prisma sintético e multi-instância.
5. **Homologação:** conectar cliente real a staging/tenant sintético, confirmar fluxo e revogar grant; registrar limitações observadas.

## Não considerar decidido

- Os scopes implementados não significam que foram aprovados pelo PO ou concedidos por AS.
- `MCP_OAUTH_ISSUER` e `MCP_OAUTH_JWKS_URI` configuráveis não provam que issuer/JWKS real exista ou seja confiável.
- Testes com chaves em memória não validam PKCE, consentimento, refresh, grants ou rotação real.
- Verificação criptográfica JWT não equivale à implementação completa de OAuth.
- Compatibilidade geral documentada para custom MCP/Dots não prova disponibilidade ou funcionamento no workspace UserPulse.

## Referências internas

- [`auditoria-mcp-008.md`](auditoria-mcp-008.md): achados e classificação.
- [`riscos-integracao-remota.md`](riscos-integracao-remota.md): bloqueadores e go/no-go.
- Discovery MCP anterior: `visao-geral.md`, `seguranca.md` e `plano-implementacao.md` na worktree documental MCP-001. Esses arquivos não foram copiados nem alterados nesta worktree.
