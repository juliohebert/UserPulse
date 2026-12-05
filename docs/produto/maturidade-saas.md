# Maturidade SaaS — inventário técnico

## Objetivo e base

Avaliação das dez dimensões no `origin/main` DOC-006 SHA `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb` (PR #203). Esta worktree foi criada a partir desse commit. Categorias descrevem código e testes, não prontidão comercial nem deploy. Testes existentes são em geral puros/VM/estáticos; nenhum foi executado nesta missão.

UserPulse é o SaaS multi-tenant independente. QuarkClinic é um sistema cliente/integrador; o formato informado pelo PO não prova payload ou release implantados.

## Categorias

- **Implementado e coberto por testes:** lógica e testes dirigidos existem; limitações anotadas.
- **Implementado, sem validação suficiente:** código existe, mas cobertura ou homologação é insuficiente.
- **Parcialmente implementado:** parte da jornada existe; parte necessária está limitada.
- **Ausente no código auditado:** fluxo específico não encontrado no escopo pesquisado, não ausência universal.
- **Dependente de confirmação operacional:** serviço/configuração/release real precisa confirmação externa.

## Matriz

| Dimensão | Categoria | Evidências | Limitações / pendências |
|---|---|---|---|
| 1. Aquisição e cadastro | **Implementado, sem validação suficiente** | `GET /api/auth/cadastro/config`, `POST /api/auth/cadastro`; cria tenant+ADMIN em transação, resolve plano trial no servidor e abre sessão. `server/src/routes/auth.ts`, `controllers/auth.ts`, `auth.test.ts`, `web/src/pages/Cadastro.tsx`. | Sem signup E2E contra DB/e-mail. Não verificados marketing, conversão de visitantes, funnel ou domínio produtivo. |
| 2. Onboarding | **Parcialmente implementado** | Boas-vindas, convites, apresentação, tours, jornadas. `server/src/lib/email/templates/`, controllers auth/usuarios, páginas correspondentes. | E-mail best-effort; provider ausente não entrega. Sem teste E2E/medição de ativação. PO define onboarding esperado. |
| 3. Trial e conversão | **Implementado e coberto por testes de lógica** | Único plano trial, duração, datas, guards, alertas e plano pendente até webhook. `tenantGuards.ts`, `controllers/auth.ts`, trial scheduler, `controllers/billing.ts`; testes tenantGuards/trialAlertas/billing. | Scheduler, e-mail e webhook reais não executados; nenhum dado de tenant consultado. |
| 4. Planos e cobrança | **Parcialmente implementado** | CRUD/limites, assinatura, pagamentos, upgrade/downgrade, webhooks e schedulers. `routes/adminPlanos.ts`, `routes/billing.ts`, billing controllers, `asaasClient.ts` e testes de mock/lógica. | Asaas explicitamente sandbox-only (`obterConfigAsaas` rejeita ambiente não sandbox). Sem cobrança real, conciliação ou webhook em produção confirmados. Reativação self-service está ausente no router. |
| 5. Gestão de clientes e usuários | **Implementado e coberto por testes de lógica/RBAC** | SUPER_ADMIN gerencia tenants/planos; ADMIN gerencia usuários, convites, desativação, resets e permissões. Rotas/controllers admin/users; testes adminTenants, usuarios, permissões e RBAC. | Testes são majoritariamente puros/estáticos; e-mail/DB/browser não homologados end-to-end. |
| 6. Segurança e multi-tenant | **Implementado, sem validação suficiente** | JWT cookie httpOnly, validação por request, guards tenant/SUPER_ADMIN/módulo, reset atômico e `public_key`. `lib/auth.ts`, middleware, `tenantGuards.ts`, schema; testes auth/passwordReset/RBAC/tenantGuards. | Sem pen-test ou teste sistemático de queries contra DB. `CORS_ORIGINS` ausente amplia CORS admin no código; produção não verificada. Escritas widget públicas por design; limites externos desconhecidos. |
| 7. Funcionalidades do produto | **Implementado e coberto por testes direcionados** | Campanhas, segmentação, reexibição, NPS/CSAT/utilidade, tours, jornadas e widget. Testes server e VM; PR #203 adiciona testes de contexto/campo perfis. | Não cobre todas as combinações reais de browser/host/DB. `web/package.json` não declara runner próprio, apesar de arquivos de teste. `SLIDES` existe; view analytics por item requer semântica separada. |
| 8. Integrações e APIs | **Parcialmente implementado** | APIs admin/widget, `init/updateContext/track`, providers e Asaas sandbox/webhook. `server/src/routes/`, `lib/email/`, `services/asaasClient.ts`, contratos em `docs/integracoes/`. | OpenAPI não localizado; QuarkClinic não inspecionado. Asaas produção bloqueada; rate limit, SLA, CSP e payload produtivo desconhecidos. |
| 9. Relatórios e métricas | **Implementado, sem validação suficiente** | Dashboard geral/campanhas, eventos, NPS/evolução/perfil, funil tours e CSV; controllers e testes de agregadores puros. | Queries Prisma e números reais sem validação em DB. PO define glossário/semântica entre dashboard e CSV. |
| 10. Operação, suporte e escalabilidade | **Dependente de confirmação operacional** | `/health`, logs console, Dockerfile/Compose, schedulers setInterval com idempotência/claims, include CI externo e guia Render. | Pipeline GitLab resolvida, Render/Quark ativos, backup, observabilidade, SLO, suporte/plantão, réplicas e artefato widget não confirmados. `/health` não verifica DB/Asaas/e-mail. |

## Ausências delimitadas ao código pesquisado

- Rota para reativação financeira self-service de tenant suspenso: ausente em `server/src/routes/billing.ts`, com justificativa de segurança nos comentários.
- Asaas produção: bloqueado explicitamente pelo código; não há suporte produtivo habilitado nessa revisão.
- OpenAPI versionado: não encontrado nesta árvore; documentação externa pode existir.

## Aprofundamentos propostos

1. PO/infra confirma plataforma/pipeline ativa, sandbox/produção Asaas, backup e monitoramento.
2. Mentor Técnico revisa autorização e testes de isolamento/fluxos transacionais em ambiente seguro.
3. PO define onboarding, ativação e semântica dos indicadores.
4. Responsável do QuarkClinic confirma snippet, public key, telas/domínios e release do host.

## Limitações

Fetch/inspeção de commits não comprova deployment. Nenhum teste, banco, serviço, GitLab, Render ou sistema cliente foi acessado nesta consolidação.
