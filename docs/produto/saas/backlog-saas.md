# Backlog SaaS — proposta inicial

## Objetivo e escopo

Consolidar oportunidades da jornada cliente para decisão do PO. Prioridades são propostas. Não são autorização para implementar.

## Prioridades propostas

| ID | Categoria | Item | Evidência/impacto | Prioridade | Status/decisão |
|---|---|---|---|---|---|
| SAAS-01 | Risco conhecido — billing/Asaas | Manter registrada a limitação do Asaas sandbox e decidir produção apenas se houver decisão comercial de oferecer billing integrado | Código auditado bloqueia `ASAAS_ENV=production`; cobrança/webhook real não demonstrados | Fora da prioridade atual de implementação; reavaliar por gatilho comercial | Risco documentado em `auditoria-billing.md`; sem implementação nesta rodada |
| SAAS-02 | Operação | Definir deploy, migration owner, backup, monitoramento, alertas e rollback | Dockerfile, Render guide e include GitLab não comprovam arquitetura ativa | P1 | Depende de PO/infra; não verificado em serviços |
| SAAS-03 | Onboarding | Validar se o estado vazio do dashboard conduz até primeira campanha em funcionamento | Há CTAs iniciais; integração não é confirmada e o estado vazio some após criar conteúdo | P1 | Oportunidade; detalhada nas propostas abaixo; validar com novos clientes |
| SAAS-04 | Integração | Homologar loader, public_key, contexto e CSP num cliente SaaS genérico | Widget é API pública; Quark é exemplo e host não foi auditado | P1 | Dependente de sistema integrador autorizado |
| SAAS-05 | Risco conhecido — billing/UX | Preservar análise de mensagens/estados financeiros para eventual retomada da iniciativa | Regras financeiras existem, provider é sandbox-only e operação real não foi homologada | Fora da prioridade atual de implementação; reavaliar junto com SAAS-01 | Somente documentação do risco; não iniciar homologação/implementação nesta rodada |
| SAAS-06 | Segurança | Rever CORS_ADMIN, rate limit widget e cobertura de tenant/ownership em ambiente seguro | Código mostra surface pública e fallback amplo de CORS se env faltar | P1 | Revisão do Mentor/infra; sem pen-test nesta missão |
| SAAS-07 | Produto/relatórios | Definir métricas SaaS de ativação, utilização de limites e retenção | Dashboards atuais focam conteúdos; telemetria SaaS não foi examinada | P2 | PO define métricas e consentimento/privacidade |
| SAAS-08 | Suporte | Documentar recuperação de acesso e escalonamento após SUSPENDED/CANCELED | Não há reativação self-service; canal/SLA não está no repo | P1 operacional | PO/atendimento define processo; não automatizar reativação sem origem confiável |
| SAAS-09 | Engenharia | Definir níveis de teste de API/DB/browser e fluxo de release | Testes atuais são majoritariamente puros/estáticos/VM | P2 | Mentor propõe estratégia com ambientes descartáveis seguros |
| SAAS-10 | Produto | Avaliar health score/customer success/risco de churn | Módulo não localizado no repo; pode haver processo externo | P2 | Validar ausência/necessidade com PO e comercial |

## Propostas de ativação para decisão

Complexidade é estimativa relativa preliminar (XS/S/M/L), não sizing técnico aprovado. Prioridade P1/P2/P3 também é sugestão; validar impacto e dependências com PO/Mentor antes de entrar em sprint.

| ID | Prioridade | Proposta | Evidência | Impacto esperado | Complexidade estimada / dependências |
|---|---|---|---|---|---|
| SAAS-11 | P1 | Reaproveitar “Vamos começar” com estado persistente e contextual até primeira `visualizacao` registrada, sem bloquear navegação | `Dashboard.tsx`: `isEmpty` exige zero campanhas e tours; `visualizacao` já é persistida por campanha; nenhum estado confirma integração | Evitar perder orientação após criação de conteúdo e aproximar ADMIN do primeiro marco observável | M; UX, permissão e definição PO sobre ativação |
| SAAS-12 | P1 | Separar rótulos e explicações de configuração, integração, elegibilidade e exibição no painel/preview | Preview e teste manual existem, snippet existe, mas instalação não é verificada; request de candidatas não prova render | Reduzir falsa confiança e troubleshooting incorreto; usar “visualizações registradas”, sem prometer entrega | S; copy/UX e revisão de Mentor |
| SAAS-13 | P1 | Fazer checklist opcional, não bloqueante, baseado em evidências existentes | Configuração/publicação e `EventoCampanha.visualizacao` podem ser consultados; sinal persistido de init ainda não existe | Tornar próximos passos explícitos mantendo autonomia e sem wizard obrigatório | M; regra de conclusão e acessibilidade por role |
| SAAS-14 | P2 | Melhorar diagnóstico local do integrador aproveitando debug opt-in atual | `UserPulse.debug()`/`?userpulse_debug=1` mostra init e decisões localmente; não é telemetria SaaS | Acelerar depuração de sistema, contexto, critérios e erros do host sem enviar dados por padrão | M; UX técnica, segurança e revisão de dados expostos |
| SAAS-15 | P2 | Avaliar telemetria agregada de init e decisão de elegibilidade remotos, com semântica explícita | Não há evento persistido identificado para script/init/request/elegibilidade; somente eventos de campanha/interação existentes | Medir etapa de integração e diferenciar falhas de ausência de tráfego, permitindo funil com denominadores mais úteis | L; schema/API, privacidade, retenção, rate limit, tenant attribution, deduplicação |
| SAAS-16 | P2 | Definir métrica/coorte de ativação e relatório SaaS com tempo entre cadastro, login, publicação, `visualizacao` e interação | `visualizacao`, feedback e confirmação existem; eventos de signup/login/integrador não compõem um funil consistente | Quantificar conversão/tempo e priorizar abandono real em vez de opinião | M/L; dicionário de eventos, dados históricos incompletos e decisão de janela/privacidade |
| SAAS-17 | P3 / futuro | Planejar integração MCP oficial com Dots como iniciativa independente | Necessidade futura registrada no planejamento pelo PO; escopo técnico, casos de uso e contrato ainda não definidos nesta auditoria | Explorar integração/automação com Dots sem misturar seu discovery, riscos ou métricas ao onboarding | TBD; provável L+ após discovery separado sobre casos de uso, auth, permissões, isolamento tenant, leitura/escrita e operação |

## Proposta registrada (PGT-03A): pedido de cobrança sem confirmação

| ID | Prioridade sugerida | Proposta | Situação atual | Condição e dependências |
|---|---|---|---|---|
| SAAS-18 | P2, reavaliar junto com SAAS-01 | Ação SUPER_ADMIN auditada para encerrar pedido de contratação/upgrade sem confirmação | Não implementada; o cliente verifica a situação e é orientado ao suporte; a Gestão SaaS só lista o pedido | Consulta obrigatória ao Asaas no ato, motivo e autor registrados; **nunca liberar nova cobrança sem prova do provedor**. Evolução: primeiro roteiro de conferência para o suporte, depois a ação, após a PGT-04 confirmar o comportamento das listagens. PO decide |

## Regras

- P0/P1 são recomendações técnicas, não prioridade comercial aprovada.
- Billing/Asaas permanece como risco conhecido documentado, mas está fora da prioridade atual de implementação; reabrir apenas mediante decisão comercial explícita do PO.
- Bugs, riscos, oportunidades e dependências externas devem permanecer categorizados separadamente.
- Commit em GitHub main não significa deployment; integração host não significa homologação.
- QuarkClinic é um integrador, não um requisito geral do UserPulse.

## Referências

[`jornada-cliente.md`](jornada-cliente.md), [`auditoria-onboarding.md`](auditoria-onboarding.md), [`auditoria-ativacao.md`](auditoria-ativacao.md), [`auditoria-primeira-campanha.md`](auditoria-primeira-campanha.md), [`proposta-onboarding.md`](proposta-onboarding.md), [`auditoria-trial-conversao.md`](auditoria-trial-conversao.md), [`auditoria-billing.md`](auditoria-billing.md), [`auditoria-retencao.md`](auditoria-retencao.md), `../../auditoria/riscos-tecnicos.md`, `../../auditoria/historico-problemas.md`.

## Limitações

Sem entrevistas, dados de uso, pagamentos reais, SLA de suporte, MRR/churn ou decisão de produto.
