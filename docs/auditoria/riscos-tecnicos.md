# Riscos técnicos

## Escopo e classificação

Leitura estática do `origin/main` SHA `9dcc9f8`. “Confirmado” descreve condição/capacidade no código, não ocorrência de incidente. Nenhuma exploração, consulta ou execução foi feita.

## Achados

### R1 — Isolamento das tabelas filhas depende do pai

- **Evidência:** schema `server/prisma/schema.prisma` define filhas sem `tenant_id`; AGENTS requer validar o pai antes de consultar por ID.
- **Impacto:** potencial leitura/alteração cross-tenant.
- **Condição:** query/controller futuro omite filtro/validação. Nenhuma rota vulnerável foi confirmada nesta missão.
- **Prioridade proposta:** P0 para qualquer alteração de controllers/rotas.
- **Recomendação:** revisão por endpoint e teste de autorização apropriado.
- **Status:** risco potencial arquitetural.

### R2 — Escritas públicas do widget

- **Evidência:** CORS aberto em `/api/widget/*` (`server/src/index.ts`); há POST/PATCH em `server/src/routes/widget.ts`.
- **Impacto:** spam/ruído de eventos e carga; aberto por necessidade de embed.
- **Condição:** qualquer origem pode tentar chamadas; proteção de CDN/proxy não foi examinada.
- **Prioridade proposta:** P1.
- **Recomendação:** responsável infra confirma rate limits, quotas e monitoramento sem quebrar integrações.
- **Status:** superfície pública confirmada; abuso não confirmado.

### R3 — CORS administrativo com configuração ausente

- **Evidência:** `server/src/index.ts` usa `origin: true` se `CORS_ORIGINS` não está definida e habilita credenciais.
- **Impacto:** origens cross-site podem iniciar requests com cookies, sujeito às demais proteções do browser/cookie/auth.
- **Condição:** variável ausente em deployment cross-origin; configuração real desconhecida.
- **Prioridade proposta:** P1 para validação de release.
- **Recomendação:** confirmar env e considerar fail-fast em produção via processo aprovado.
- **Status:** comportamento confirmado; exposição operacional depende de configuração.

### R4 — Cache immutable requer versão consistente

- **Evidência:** `widget.js` immutable por ano, loader injeta `?v=`, version resolver tem fallback timestamp. Dockerfile e build script geram hash.
- **Impacto:** cliente pode reter código antigo ou URL/version divergente durante rollout.
- **Condição:** pipeline não usa artefato determinístico em todas as réplicas. Pipeline Quark externa não foi examinada.
- **Prioridade proposta:** P1 em release.
- **Recomendação:** validar URL do loader e conteúdo em cada deployment.
- **Status:** risco potencial; código de versionamento presente, publicação preventiva Missão 015 não confirmada.

### R5 — Contratos documentais legados

- **Evidência:** `campaigns-only-contracts.md` descreve Bearer, enquanto API usa cookie; documentos antigos também tiveram afirmações incorretas sobre AparenciaWidget e fallback Quark.
- **Impacto:** agente pode implementar com base em contrato obsoleto.
- **Condição:** usar guia histórico sem consultar índice/código.
- **Prioridade proposta:** P1 documental.
- **Recomendação:** manter status dos guias e atualizar após confirmar finalidade/PO.
- **Status:** divergências históricas confirmadas; algumas instruções já corrigidas em AGENTS/CLAUDE.

### R6 — Cobertura sem DB/HTTP/infra

- **Evidência:** testes server usam funções puras, estáticos e VM; lista em `server/package.json`; sem DB/HTTP vivo pela convenção.
- **Impacto:** falha de integração real pode escapar.
- **Condição:** mudança que depende de query Prisma, cookie/CORS, provider ou rollout.
- **Prioridade proposta:** P2.
- **Recomendação:** mapear smoke/integration test seguro por área antes de liberar.
- **Status:** limite de cobertura confirmado; bug escapado não confirmado.

## Atualização GitHub DOC-005

PR #203 integrou aliases `perfil`/`estado` e correção de digitação ao `origin/main` `9dcc9f8`. Corrige a base DOC-001, mas não comprova deploy. Ver [`historico-problemas.md`](historico-problemas.md).

## Limitações

Riscos são condicionais; não houve teste dinâmico, inspeção de secrets/config, DB ou serviços externos.
