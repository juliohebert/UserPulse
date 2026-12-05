# Auditoria de trial e conversão

## Objetivo e escopo

Examinar período grátis, bloqueios, limites e passagem ao primeiro plano comercial, pelo código `origin/main` `f00247a`.

## Achados

### TRL-01 — Plano/duração do trial são resolvidos no servidor

- **Etapa:** cadastro e início do trial.
- **Evidência:** `resolverPlanoTrial` exige exatamente um `Plano.eh_plano_trial`; `resolverDuracaoTrialDias` usa `trial_dias` e default declarado; `montarDadosCadastroPublico` fixa `status: TRIAL`, plano e datas. Testes `tenantGuards.test.ts`, `auth.test.ts`.
- **Impacto cliente/negócio:** evita confiar no período/limites submetidos pelo navegador; configuração ambígua desativa signup.
- **Prioridade sugerida:** P1 operacional para manter um plano trial válido; regra já implementada.
- **Recomendação:** incluir verificação do plano trial no checklist operacional; não escolher plano arbitrário quando configuração inválida.
- **Dependências/limitações:** estado dos planos no DB real não verificado.
- **Status:** comportamento e testes de lógica confirmados; seed/config em produção não confirmados.

### TRL-02 — Limites do plano afetam recursos operacionais

- **Etapa:** uso durante o trial.
- **Evidência:** `Plano` contém limites de campanhas/tours/jornadas/admins; checagens em `server/src/lib/tenantGuards.ts`; UI de cadastro exibe limites retornados por `/auth/cadastro/config` (`Cadastro.tsx`).
- **Impacto cliente:** atingir limite pode bloquear criação/ativação; UX depende de mensagem e caminho para plano.
- **Impacto negócio:** controle de custo/feature e potencial conversão.
- **Prioridade proposta:** P1 clareza dos limites.
- **Recomendação:** verificar consistência entre limites exibidos e decisões backend em homologação.
- **Dependências/limitações:** uso real e plano vinculado dependem de DB/config.
- **Status:** enforcement presente e funções têm testes; experiência integral não validada.

### TRL-03 — Trial vencido e acesso operacional

- **Etapa:** vencimento do período grátis.
- **Evidência:** `requireAcessoOperacional` é montado para campanhas, sistemas, telas, tours, jornadas, aparência, dashboard e usuários (`server/src/index.ts`); auth, billing e Gestão SaaS ficam fora desse bloqueio.
- **Impacto cliente:** conteúdo operacional pode ficar indisponível, enquanto login e Minha Assinatura seguem necessários para regularizar.
- **Impacto negócio:** caminho técnico para conversão permanece acessível.
- **Prioridade sugerida:** P1 para testar mensagens/CTAs e evitar dead end.
- **Recomendação:** homologar como ADMIN, EDITOR e VIEWER nos estados trial ativo/vencido e licença expirada.
- **Dependências/limitações:** datas reais/estado do tenant não consultados.
- **Status:** middleware e testes de regra/RBAC existem; fluxo visual completo não validado.

### TRL-04 — Alertas de trial são scheduler/email, não canal garantido

- **Etapa:** pré-vencimento e vencido.
- **Evidência:** `trialAlertasScheduler.ts` usa `setInterval`, registros/idempotência no banco e provider configurado; testes `trialAlertas.test.ts`, scheduler helpers/templates.
- **Impacto cliente:** lembrete pode falhar se scheduler/provider/APP_URL não estiver correto.
- **Impacto negócio:** conversão depende de entrega e ação do cliente.
- **Prioridade sugerida:** P1 operacional.
- **Recomendação:** verificar provider, logs, retries, URL e marcação de ENVIADO/FALHOU em ambiente controlado.
- **Dependências/limitações:** sem e-mail real/cron externo; operação de múltiplas instâncias depende de DB claim atomics.
- **Status:** código testado por lógica, entrega operacional não confirmada.

### TRL-05 — Contratação grava plano pendente e depende de confirmação

- **Etapa:** conversão trial → plano pago.
- **Evidência:** `GET /api/billing/planos-disponiveis`, `POST /api/billing/assinatura`; backend relê plano/preço e grava `plano_pendente_id`; webhook aplica plano após evento elegível. `MinhaAssinatura.tsx` não calcula preço e comunica escolha.
- **Impacto cliente:** cadastro de cobrança/assinatura e webhook são etapas distintas; plano atual não muda só por clicar “assinar”.
- **Impacto negócio:** evita ativação antes da confirmação financeira.
- **Prioridade sugerida:** P1 para homologar o caminho inteiro.
- **Recomendação:** acompanhar estados pendente/confirmado e erros do provedor em ambiente autorizado.
- **Dependências/limitações:** Asaas sandbox only no código auditado; sem cobrança real confirmada.
- **Status:** fluxo implementado/testes mock; integração externa não homologada.

## Referências

`server/src/lib/tenantGuards.ts`, `controllers/auth.ts`, `controllers/billing.ts`, `routes/billing.ts`, `middleware/requireAcessoOperacional.ts`, `services/trialAlertasScheduler.ts`, `web/src/pages/Cadastro.tsx`, `MinhaAssinatura.tsx`.

## Limitações / não confirmado

Não consultado plano/trial de produção, provider, entrega de email, banco ou cobrança; testes não executados nesta auditoria.
