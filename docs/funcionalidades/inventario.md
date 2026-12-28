# Inventário funcional

## Objetivo e escopo

Resumo funcional atualizado na DOC-02, base `a983280` confirmada pelo mentor. Implementação e condições abaixo vêm do código; estado operacional datado, origem da worktree e bases históricas estão em [`../README.md`](../README.md#base-e-escopo). Não representa aprovação de propostas ou homologação adicional.

## Comportamento implementado

| Área | Estado no código | Referências |
|---|---|---|
| Campanhas | CRUD, status/vigência, targeting, conteúdo, eventos, feedback, dashboard e CSV | `server/src/controllers/campanhas.ts`, `widget.ts`, `dashboard.ts`; `web/src/pages/campanhas/` |
| Widget | Loader, campanhas, tracking, avaliações, tours, jornadas, Central e régua condicionadas | `web/public/widget.js`, `widget-loader.js`; `server/src/routes/widget.ts` |
| Tours | CRUD/editor/gravador, passos, segmentação, eventos, export/import e dashboard | `server/src/controllers/tours.ts`; `web/src/pages/tours/` |
| Jornadas | Blocos/etapas, segmentação, sistema opcional, progresso, duplicação inativa, preview com token, resultados e avaliação opcional | `server/src/controllers/jornadas.ts`, `controllers/widget/jornadas.ts`, `lib/jornadaResultados.ts`; `web/src/pages/jornadas/` |
| Administração | Auth, usuários, convites, permissões, tenants e planos | controllers `auth`, `usuarios`, `adminTenants`, `adminPlanos` |
| Trial/billing | Cadastro trial, limites, bloqueio operacional, billing self-service e webhook Asaas; ambiente do provedor depende de configuração | `controllers/billing.ts`, `middleware/requireAcessoOperacional.ts`, `services/` em `server/src/` |
| Configuração | Sistemas, catálogo de telas, aparência e snippets de integração | controllers `sistemas`, `catalogoTelas`, `aparenciaWidget` |
| Central de Ajuda | Catálogo DOCUMENTACAO/NOVIDADE, publicação/arquivo, abas lazy no widget e opt-in por sistema | `server/src/controllers/conteudosAjuda.ts`, `lib/centralAjuda.ts`; [guia](../produto/central-ajuda-mvp.md) |
| Onboarding interno | Ajuda do painel sob clique, tenant dedicado e contexto autenticado derivado no servidor | `server/src/routes/onboardingWidget.ts`, `middleware/onboardingContexto.ts`; `web/src/services/onboardingRuntime.ts` |
| Régua pós-feedback | Configuração, enqueue transacional, claim/ack/resposta in-app e resultados; canais externos indisponíveis | `server/src/controllers/reguaFeedback.ts`, `controllers/widget/regua.ts`; [guia](../produto/regua-pos-feedback.md) |
| Notificações | Caixa, contagem, preferências, leitura individual/em massa, sino e produtores internos | `server/src/routes/notificacoes.ts`, `lib/notificacoes.ts`, `services/notificacoesProdutorScheduler.ts`; `web/src/components/layout/NotificacoesMenu.tsx` |
| Suporte do painel (só backend) | Chamados do próprio usuário e fila SUPER_ADMIN; tela ainda não implementada | `server/src/routes/suporte.ts`, `controllers/suporte.ts`, `lib/suporte.ts`; [contrato](../arquitetura/backend.md#suporte-do-painel-ux-sup-01a) |
| MCP | Ferramentas de leitura, persistência de vínculo/revogação e OAuth próprio local; não montado no app | [README do módulo](../../server/src/mcp/README.md), [decisões](../integracoes/mcp/decisoes-oauth.md) |

## Regras relevantes

Campanha persiste `RASCUNHO`/`ATIVA`/`INATIVA`; agendamento/encerramento decorrem de datas. Roles, acesso modular, tenant e planos limitam ações. O widget recebe contexto do hospedeiro.

- Admin usa tenant da sessão; consultas filhas exigem validar o pai. Widget externo exige chave válida, que não autentica o usuário final. Onboarding interno usa outra fronteira autenticada (ver [widget](widget.md)).
- Permissões personalizadas exigem nível efetivo por módulo; hard delete/importação mantêm teto ADMIN/SUPER_ADMIN. Billing não herda a personalização de CONFIGURACOES.
- `requireAcessoOperacional` pode bloquear também leituras por trial vencido ou inadimplência além da tolerância nos routers onde está montado. SUPER_ADMIN tem exceção nesse guard, não um bypass geral de tenant/RBAC. Conferir `server/src/index.ts` e `middleware/requireEscritaTenant.ts`.

## Condições de disponibilidade (código, não leitura de ambiente)

| Recurso | Condição |
|---|---|
| Central externa | `CENTRAL_AJUDA_ENABLED === 'true'` + `Sistema` ativo e `central_ajuda === true`; não herda aparência default |
| Onboarding interno | `ONBOARDING_INTERNO_HABILITADO === 'true'`, sistema configurado no servidor, exatamente um tenant interno válido e sessão/contexto válidos; a Central interna dispensa a flag externa, não o opt-in |
| Régua in-app | `REGUA_FEEDBACK_ENABLED === 'true'` + opt-in do tenant e elegibilidade; widget só habilita pela resposta real da aparência |
| Caixa/sino | `NOTIFICACOES_ENABLED === 'true'` + capacidade/RBAC do usuário; flag off deixa o componente inerte |
| Produtores de notificações | Flag da caixa e `NOTIFICACOES_PRODUTORES_ENABLED === 'true'`; sem ambas, scheduler é no-op |
| MCP remoto | Flag default off e composição autorizada do transporte; não há mount em `server/src/index.ts`, logo flag isolada não publica o serviço |

As flags acima são default off. O estado conhecido de cada recurso, inclusive a Central interna já habilitada, está no registro operacional do índice; não inferir ambiente a partir do default.

## Notificações do painel

Tipos atuais: `CAMPANHA_A_VENCER` (até 72h) e `FEEDBACK_DETRATOR_RESUMO` (NPS 0–6 por campanha/dia UTC fechado). Produtores processam lotes e deduplicam por tenant/chave; recuperam no máximo os dois dias UTC fechados de detratores, sem backfill histórico irrestrito. São avisos internos agregados, não envios da régua nem mensagens ao usuário do host.

A caixa filtra por tenant, módulo do tipo e preferências próprias. Destino é rota interna derivada do tipo. Sino sem polling: contagem na montagem/retorno de foco ou visibilidade; lista/preferências sob demanda, com invalidação ao trocar conta/tenant. Rotas desabilitadas retornam 404 após os guards de sessão/operação, sem consultar a caixa.

## Dependências e contratos

Ver `campanhas.md`, `segmentacao.md`, `widget.md`, `reexibicao.md`, `tours-jornadas.md` e `../integracoes/contratos-widget.md`.

## Pontos de atenção

Schema/campo não garante fluxo de UI. `SLIDES` tem runtime e testes no repositório; alteração de payload pode requerer sincronizar servidor, widget, preview e tipos web. O layout implementa menu móvel/overlay e breakpoints (`web/src/components/layout/`), sem comprovar todos os editores e viewports. Propostas SaaS e PRDs continuam separados dos contratos acima.

## Limitações / não confirmado

Inventário estático; nenhuma medição de uso, adoção ou volume foi feita. Confirmações operacionais do mentor não equivalem a testes executados nesta missão nem atestam outros ambientes.
