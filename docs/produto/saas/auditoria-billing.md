# Auditoria de billing e ciclo de vida financeiro

## Objetivo e escopo

Revisar contratos self-service/SUPER_ADMIN, confirmação e efeitos no tenant. Evidências em `origin/main` `f00247a`; sem conectar a Asaas ou DB.

**Prioridade desta consolidação:** manter Asaas sandbox-only e os limites do código registrados como risco conhecido. Billing/Asaas está fora da prioridade atual de implementação; as recomendações condicionais abaixo só devem ser reabertas se o PO decidir oferecer cobrança integrada.

## Achados

### BIL-01 — Minha Assinatura é ADMIN-only e tenant vem da sessão

- **Etapa:** contratação e gestão financeira.
- **Evidência:** `routes/billing.ts` aplica `requireEscritaConfiguracao` a GET/PUT/POST/DELETE; controller usa `req.adminUser.tenant`, sem ID de tenant em rota.
- **Impacto cliente:** só ADMIN configura pagamento; proteção reduz operação cross-tenant.
- **Impacto negócio:** separa gestão comercial de roles de conteúdo.
- **Prioridade:** invariável de segurança a preservar.
- **Recomendação:** manter testes RBAC ao criar endpoints financeiros.
- **Dependências/limitações:** testes de rota são estáticos/puramente funcionais, sem tráfego real.
- **Status:** confirmado no router/testes RBAC.

### BIL-02 — Dados de cobrança e plano não são confiados ao frontend

- **Etapa:** seleção e cadastro de assinatura.
- **Evidência:** `listarPlanosDisponiveis` filtra planos comerciais; controller recarrega plano/preço; `plano_pendente_id` só é promovido por webhook válido. Preview de upgrade/downgrade é calculado no backend.
- **Impacto cliente/negócio:** evita manipular preço no browser; cria estados de pendência que precisam ser comunicados.
- **Prioridade:** preservar cobertura existente; nova homologação está fora da prioridade atual.
- **Recomendação:** se a iniciativa for reaberta, testar estados de falha/timeout e mensagem de pendência em staging, sem cobrança real.
- **Dependências/limitações:** lógica mockada/testes não demonstram contrato atual do merchant.
- **Status:** implementação e testes unitários existentes; produção não validada.

### BIL-03 — Pagamento ocorre em página hospedada e webhook confirma

- **Etapa:** checkout/pagamento.
- **Evidência:** comentários/controllers `billing.ts` e UI usam invoice URL Asaas; webhooks em `/api/webhooks/asaas` protegidos por token; confirmação financeira é feita no webhook, não no retorno do browser.
- **Impacto cliente:** exige sair para página do Asaas e aguardar sincronização/webhook.
- **Impacto negócio:** dados de cartão não passam pelo UserPulse; webhook torna-se dependência crítica.
- **Prioridade:** risco operacional conhecido; sem implementação/homologação priorizada agora.
- **Recomendação:** se o PO priorizar billing produtivo, validar webhook, dedupe/idempotência, estados de erro e mensagem de “pagamento pendente” no ambiente oficial.
- **Dependências/limitações:** código `obterConfigAsaas` bloqueia `ASAAS_ENV` != `sandbox`.
- **Status:** código sandbox e mocks; nenhuma cobrança/webhook real foi exercitada.

### BIL-04 — Renovação, overdue e suspensão têm regras distintas

- **Etapa:** renovação, inadimplência e encerramento.
- **Evidência:** `calcularAtualizacaoTenant`/`tratarWebhookAsaas` diferencia pagamento confirmado, overdue, subscription deleted/inactivated e protege `SUSPENDED`/`CANCELED`; guards interpretam trial/licença datas.
- **Impacto cliente:** overdue não suspende necessariamente na hora; suspensão/cancelamento bloqueiam financeiro self-service e não há auto-reativação segura.
- **Impacto negócio:** demanda suporte/manualidade para casos suspensos.
- **Prioridade sugerida:** risco documentado, fora da prioridade atual de implementação.
- **Recomendação:** se o trabalho for retomado, PO aprova estados/mensagens e processo de exceção; não improvisar reativação automática.
- **Dependências/limitações:** estado Asaas e webhooks efetivos não confirmados.
- **Status:** regras implementadas/testadas como funções; operação real não confirmada.

### BIL-05 — Asaas produtivo está ausente no código auditado

- **Etapa:** billing pago real.
- **Evidência:** `services/asaasClient.ts:22-36` restringe ambiente a sandbox; erros se configurado `production`.
- **Impacto cliente/negócio:** código não habilita cobrança real nesta base, ainda que UI possua jornada de assinatura.
- **Prioridade:** blocker comercial se a proposta exigir billing real com Asaas.
- **Recomendação:** PO/financeiro/infra decide integração produtiva, compliance/fluxos e homologação antes de oferecer como capability.
- **Dependências/limitações:** sem acesso a painel/conta/credenciais (não consultadas).
- **Status:** ausência produtiva confirmada no código; qualquer configuração externa fora do repo não confirmada.

## Referências

`server/src/routes/billing.ts`, `controllers/billing.ts`, `controllers/webhooksAsaas.ts`, `services/asaasClient.ts`, `middleware/requireAsaasWebhookToken.ts`, `lib/tenantGuards.ts`, `web/src/pages/MinhaAssinatura.tsx`, `controllers/billing.test.ts`, `services/asaasClient.test.ts`.

## Limitações / não confirmado

Não foi emitida cobrança, processado webhook, consultado banco ou painel Asaas; tests não foram executados.
