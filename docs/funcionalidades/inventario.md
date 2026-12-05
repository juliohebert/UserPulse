# Inventário funcional

## Objetivo e escopo

Resumo funcional pelo código do `origin/main` SHA `9dcc9f8`; não representa aprovação de produto ou uso ao vivo.

## Comportamento implementado

| Área | Estado no código | Referências |
|---|---|---|
| Campanhas | CRUD, status/vigência, targeting, conteúdo, eventos, feedback, dashboard e CSV | `server/src/controllers/campanhas.ts`, `widget.ts`, `dashboard.ts`; `web/src/pages/campanhas/` |
| Widget | Loader, campanhas, tracking, avaliações, tours, jornadas e aparência | `web/public/widget.js`, `widget-loader.js`; `server/src/routes/widget.ts` |
| Tours | CRUD/editor/gravador, passos, segmentação, eventos, export/import e dashboard | `server/src/controllers/tours.ts`; `web/src/pages/tours/` |
| Jornadas | Central por blocos/etapas, segmentação e progresso | `server/src/controllers/jornadas.ts`; `web/src/pages/jornadas/` |
| Administração | Auth, usuários, convites, permissões, tenants e planos | controllers `auth`, `usuarios`, `adminTenants`, `adminPlanos` |
| Trial/billing | Cadastro trial, limites, billing self-service e webhook Asaas sandbox | `controllers/billing.ts`, `webhooksAsaas.ts`, `services/` |
| Configuração | Sistemas, catálogo de telas, aparência e snippets de integração | controllers `sistemas`, `catalogoTelas`, `aparenciaWidget` |

## Regras relevantes

Campanha persiste `RASCUNHO`/`ATIVA`/`INATIVA`; agendamento/encerramento decorrem de datas. Roles, acesso modular, tenant e planos limitam ações. O widget recebe contexto do hospedeiro.

## Dependências e contratos

Ver `campanhas.md`, `segmentacao.md`, `widget.md`, `reexibicao.md`, `tours-jornadas.md` e `../integracoes/contratos-widget.md`.

## Pontos de atenção

Schema/campo não garante fluxo de UI. `SLIDES` está implementado e testado no snapshot; alteração de payload pode requerer sincronizar servidor, widget, preview e tipos web.

## Limitações / não confirmado

Inventário estático. Uso, adoção, volume, produção e implantação não foram verificados.
