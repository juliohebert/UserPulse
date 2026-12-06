# Riscos da integração MCP remota

> **Estado atual (consolidação MCP-012):** tabela referente à versão anterior à MCP-010. R3 (claims) e R6 (pseudônimo) foram corrigidos; R5 foi mitigado (limite de concorrência, sem cancelamento real da query) e R1 teve a fonte JWKS preparada. R2, R4, R7–R10 permanecem. Detalhes em [`base-oauth-mcp-remoto.md`](base-oauth-mcp-remoto.md). Os critérios go/no-go continuam valendo.

## Estado

Avaliação da base MCP-008 em `6af8c70f8fffb0146e2c2ecef8847294e0472585`, com alterações locais não commitadas na worktree local da implementação MCP-008 (não publicada). O endpoint não está montado no `index.ts`; não há exposição pública demonstrada. As classificações distinguem defeitos confirmados, riscos de ativação e decisões externas.

| ID | Risco / classificação | Nível | Evidência e impacto | Controle/critério de saída |
|---|---|---|---|---|
| R1 | JWKS remoto não conectado — risco de ativação confirmado | Alto/bloqueador | Config lê `MCP_OAUTH_JWKS_URI`, mas o validador recebe fonte de chave injetada; não há fetch/cache/rotação. | Factory JWKS real com HTTPS, host confiável, cache/rotação, falhas fechadas e testes de `kid`/indisponibilidade. |
| R2 | AS, vínculo e revogação reais ausentes — decisão pendente | Alto/bloqueador | `identidade.ts:1-17` explicita ausência; fixtures são mapas em memória. | Aprovar AS, fluxo sem vínculo por e-mail, persistência e revogação; provar revogação em chamada seguinte e consistência multi-instância. |
| R3 | Claims temporais/client incompletas — defeito confirmado | Médio | Validador não exige `client_id` nem rejeita `iat` futuro explicitamente. | Definir perfil com AS, validar claims e limites temporais, adicionar testes negativos. |
| R4 | Rate limit local — risco conhecido | Médio | `rateLimiter.ts` guarda estado em `Map` por processo; proxy pode ocultar IP de cliente. | Gateway/store compartilhado, quotas por principal/client/tool e configuração de proxy confiável. |
| R5 | Timeout não cancela DB — risco potencial | Médio | `tools.ts:69-77` resolve resposta por `Promise.race`, sem abortar query. | Deadline na camada DB, cancelamento disponível e teste de lentidão/carga. |
| R6 | Pseudônimo de log enumerável — defeito de garantia | Baixo-médio | `httpHandler.ts:47-52` usa hash DJB2 de 32 bits e o descreve como não reversível. | HMAC com segredo, retenção mínima e classificação explícita como pseudônimo. |
| R7 | Host/Origin não substituem segurança de proxy — risco operacional | Médio | Handler testa `Host`, `Origin` e socket address; regras de proxy/TLS não foram validadas. Origin ausente é aceito. | Validar TLS no edge, Host preservado/normalizado, trust proxy e DNS no deployment; Origin não é prova de identidade. |
| R8 | Cliente/conta Dots não homologada — dependência externa | Alto para go-live | Testes são contra cliente MCP SDK e HTTP local sintético. | Homologar plugin/app e OAuth no workspace permitido, com dados sintéticos e revogação. |
| R9 | Integração com banco não executada — lacuna de verificação | Médio | Testes MCP usam repository fake; integração Prisma exige Postgres. | Rodar com banco descartável e confirmar tenant filters/agregações reais do Prisma. |
| R10 | Notificações intermediárias em JSON são descartadas — limitação observada | Baixo/decisão | `responseMode: 'json'`; aviso do SDK informa descarte de notificações intermediárias. | Confirmar que tools não dependem de notificações e validar modo de resposta com o cliente homologado. |

## Controles já demonstrados

- **Token:** assinatura assimétrica allowlisted, audience/issuer/exp/typ; bearer não é repassado à fachada.
- **Cross-tenant:** tenant deriva do AdminUser atual, queries incluem tenant da campanha, IDs externos retornam not-found genérico.
- **RBAC:** AdminUser e permissões são recarregados; scope OAuth e RBAC são camadas independentes.
- **PII:** DTOs retornam metadados/agregados; testes procuram canários de PII/tenant.
- **Abuso:** body limit, schemas strict, limites de page size/período e rate limit por principal.
- **Exposição:** endpoint não está montado e a configuração desabilita por padrão; manter isso até resolver os bloqueadores.

## Critérios go/no-go

**No-go** enquanto faltar issuer e perfil token aprovados, JWKS real e rotação testada, vínculo/revogação persistentes, TLS/proxy/domínio validados, integração Prisma sintética, rate limiting adequado à topologia, regra de timeout/cancelamento e homologação do cliente alvo com revogação end-to-end.

**Go restrito** pode ser reavaliado após evidência reproduzível de todos os itens, tenant de fixture, scopes mínimos e rollback operacional. Os testes locais (66 na época desta avaliação; 83 após a MCP-010) são evidência da base, mas não substituem esses critérios.

Detalhamento em [`auditoria-mcp-008.md`](auditoria-mcp-008.md); decisões de identidade em [`decisoes-oauth.md`](decisoes-oauth.md).
