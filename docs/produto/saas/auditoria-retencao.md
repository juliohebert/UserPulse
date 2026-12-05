# Auditoria de retenção e expansão

## Objetivo e escopo

Identificar mecanismos de uso recorrente e expansão técnica no `origin/main` `f00247a`, separando feature de produto de operação comercial externa.

## Achados

### RET-01 — Ferramentas para criar comunicação recorrente

- **Etapa:** uso recorrente do produto pelo tenant.
- **Evidência:** campanhas com vigência/reexibição/segmentação, tours, jornadas, NPS, feedback e eventos; widget entrega conteúdo no sistema cliente. Controllers `campanhas`, `widget`, `tours`, `jornadas` e dashboards.
- **Impacto cliente:** há recursos para comunicar releases, ensinar fluxos e coletar feedback no contexto do cliente.
- **Impacto negócio:** pode apoiar valor contínuo; adoção/resultado real não está medido neste repo.
- **Prioridade proposta:** P2 para instrumentar ativação e uso recorrente, sujeito ao PO.
- **Recomendação:** definir eventos SaaS de ativação e retenção sem misturá-los com eventos dos usuários finais do cliente.
- **Dependências/limitações:** não há dados analíticos de uso SaaS consultados.
- **Status:** recursos do produto confirmados; efeito de retenção não validado.

### RET-02 — Indicadores demonstram uso de campanhas, não saúde comercial do tenant

- **Etapa:** acompanhar valor e resultados.
- **Evidência:** dashboards de campanha/tour e CSV (`controllers/dashboard.ts`, `tours.ts`, UI dashboards).
- **Impacto cliente:** relata desempenho de conteúdos; não necessariamente resume uso, adoção ou risco de churn do tenant pagante.
- **Impacto negócio:** ausência de uma vista de saúde pode dificultar priorizar suporte, mas não prova necessidade/impacto comercial.
- **Prioridade proposta:** P2, decisão de produto.
- **Recomendação:** PO define métricas SaaS (ativação, tenants ativos, conversão, utilização de limites) antes de criar dashboard adicional.
- **Dependências/limitações:** nenhuma métrica/telemetria real de uso foi avaliada.
- **Status:** escopo de dashboards comprovado; health scoring SaaS não localizado na árvore consultada.

### RET-03 — Expansão de plano existe como fluxo técnico, com limites operacionais

- **Etapa:** aumentar ou reduzir plano.
- **Evidência:** seleção de planos, preview/POST de upgrade, pedido/cancelamento de downgrade e efetivação agendada (`routes/billing.ts`, `controllers/billing.ts`, `downgradeScheduler.ts`).
- **Impacto cliente:** há caminho implementado para escolha de plano e alteração de assinatura; momento de efetivação varia por ação.
- **Impacto negócio:** pode suportar expansão de receita, mas não prova conversão, utilização ou operação financeira real.
- **Prioridade proposta:** P1 validar antes de oferta comercial que dependa do fluxo.
- **Recomendação:** homologar sandbox por estados e confirmar política comercial/tabela de limites com PO.
- **Dependências/limitações:** Asaas está bloqueado para production no cliente; estado de contas/planos externos desconhecido.
- **Status:** implementação presente; operação real dependente de validação.

### RET-04 — Sem módulo de customer success/churn identificado

- **Etapa:** renovação, risco de churn e expansão assistida.
- **Evidência:** no inventário de rotas/páginas aparecem dashboards de conteúdo, Gestão SaaS e billing; não foi encontrado módulo explícito de health score, tarefas de sucesso do cliente ou churn workflow.
- **Impacto cliente/negócio:** potencial dependência de processo externo para acompanhar risco/renovação.
- **Severidade/prioridade:** não é bug confirmado; oportunidade P2 para PO avaliar.
- **Recomendação:** validar se processo comercial é externo ou se falta capability no produto antes de criar requisito.
- **Dependências/limitações:** ausência no repositório não prova ausência em CRM/processo operacional externo.
- **Status:** não localizado no código auditado; confirmação organizacional pendente.

### RET-05 — Vencimento/suspensão e recuperação exigem suporte/manualidade

- **Etapa:** tenant vencido, suspenso ou cancelado.
- **Evidência:** self-service financeiro bloqueado para SUSPENDED/CANCELED; não há rota `/reativar`; tenant e licença podem ser administrados por SUPER_ADMIN.
- **Impacto cliente:** usuário pode precisar contatar suporte para retomar após suspensão/cancelamento.
- **Impacto negócio:** possível custo operacional e risco de churn; não medido.
- **Prioridade proposta:** P1 para esclarecer comunicação/processo; decisão sobre automação é do PO.
- **Recomendação:** documentar o caminho de suporte e critérios operacionais; não reativar automaticamente sem origem confiável de suspensão.
- **Dependências/limitações:** processo de suporte/CRM e SLA não estão no repositório.
- **Status:** restrição do código confirmada; operação de atendimento não confirmada.

## Referências

`server/src/routes/billing.ts`, `controllers/billing.ts`, `services/downgradeScheduler.ts`, dashboards de campanhas/tours, `web/src/pages/MinhaAssinatura.tsx`, `web/src/pages/admin/Tenants.tsx`.

## Limitações

Sem dados de churn, MRR, renovações, suporte, pesquisas ou CRM; sem acesso a billing real.
