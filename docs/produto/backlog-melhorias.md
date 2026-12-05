# Backlog de melhorias — propostas para o PO

## Objetivo e escopo

Separar defeitos históricos, riscos técnicos, melhorias de engenharia e oportunidades funcionais. Prioridades são recomendações, não decisões aprovadas. Evidências detalhadas em `../auditoria/historico-problemas.md` e `riscos-tecnicos.md`.

## Defeitos históricos corrigidos no origin/main

| ID | Base/sintoma | Correção e estado | Prioridade proposta / próximo passo |
|---|---|---|---|
| D1 — casing perfil/estado | Base 3b70a18 não canonicalizava `perfil`/`estado`. | Fix `7aa650d` publicado em branch segundo PO e integrado por PR #203 em `9dcc9f8`; deploy não confirmado. | P1 para homologar com integração Quark e demais clientes. |
| D2 — vírgula no campo perfis | Campo controlado removia vírgula terminal ao digitar na base 3b70a18. | Corrigido por `7aa650d`, integrado em PR #203; navegador/deploy não validado. | P2 para homologar typing, colar e editar. |

## Riscos técnicos potenciais

| ID | Evidência / condição | Prioridade proposta | Próximo passo |
|---|---|---|---|
| R1 — cache/rollout | Widget immutable; risco se build não gerar versão correspondente em todas as instâncias. | P1 em release | Confirmar correção preventiva M015 e versionamento em cada ambiente. |
| R2 — isolamento de filhos | Child tables sem tenant próprio dependem de validar pai. | P0 em mudanças multi-tenant | Checklist e testes por controller; nenhuma rota vulnerável confirmada nesta missão. |
| R3 — API pública widget | Endpoints de escrita e CORS aberto por desenho. | P1 | Infra confirma rate limit/observabilidade sem quebrar embed. |
| R4 — deploy | Render/Docker/include CI descrevem caminhos diferentes. | P1 operacional | PO/infra identifica pipeline e documentação vigente. |
| R5 — CORS admin | Código usa origin ampla quando `CORS_ORIGINS` falta. | P1 em release | Validar valor/config real; exposição produtiva não verificada. |

## Melhorias de engenharia

| ID | Oportunidade | Evidência | Prioridade proposta |
|---|---|---|---|
| E1 | Contrato API tipado/versionado | `web/src/types.ts` é espelhado manualmente; OpenAPI não identificado | P2 |
| E2 | Mapa de cobertura por integração | Testes puros/VM existem; DB/HTTP/browser/deploy não são E2E | P2 |
| E3 | Runbook oficial por ambiente | Existe include CI externo e guia Render sem confirmação de serviço ativo | P1 |

## Oportunidades de produto

| ID | Oportunidade | Decisão necessária | Prioridade proposta |
|---|---|---|---|
| P1 | Definir métricas de analytics por conteúdo | PO valida view vs clique e significado comercial | P2 |
| P2 | Explicar segmentação/elegibilidade | Validar utilidade com usuários/atendimento | P2 |
| P3 | Diagnóstico UX do widget | Definir escopo sem expor dados/segredos | P2 |

## Correções implementadas com publicação incerta

| ID | Código GitHub | Status operacional |
|---|---|---|
| H1 — política 24h | Presente desde d769207 no snapshot base | Deploy/homologação não confirmados. |
| H2 — prevenção de cache M015 | PO informa publicação preventiva ainda não confirmada | Não inferir publicação pelos arquivos de build. |
| H3 — versionamento determinístico | `60d7d51`, `bfe43fc` e Dockerfile no snapshot | Pipeline/artefato por ambiente não confirmados. |
| H4/H5 — perfil/estado e vírgula | `7aa650d` integrado por PR #203 | GitHub main confirmado; deploy/homologação não. |

## Regras

Produto/prioridade pertencem ao PO; Mentor Técnico revisa riscos. Correção em GitHub main não comprova publicação. Não implementar com base apenas neste backlog.
