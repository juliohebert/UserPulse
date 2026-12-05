# Widget público

## Objetivo e escopo

Descrever distribuição e runtime do widget incorporável.

## Comportamento implementado

Loader enfileira `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug`; injeta IIFE versionado. Runtime serve campanhas/destaques/SCROLL/SLIDES, avaliações, tours e jornadas por `/api/widget/*`.

## Regras relevantes

- `web/public/widget.js` e loader são JavaScript cru, fora de TypeScript/bundler.
- API pública usa CORS aberto. `public_key` é obrigatória; não há fallback Quark para chave ausente/inválida.
- Tenant suspenso/cancelado não resolve pelo widget; status `EXPIRED` por si só não bloqueia leitura pública.
- Host fornece `usuario_id`; widget não autentica o usuário no sistema externo.
- `init` lê chaves contextuais conhecidas; `contextProvider`/`updateContext` mesclam superficialmente, não recursivamente.

## Referências

`web/public/widget.js`, `widget-loader.js`, `server/src/routes/widget.ts`, `controllers/widget.ts`, `server/src/index.ts`, `lib/widgetVersion.ts`.

## Dependências e contratos

Ver [`../integracoes/contratos-widget.md`](../integracoes/contratos-widget.md); exige `public_key` e payload do host compatível.

## Pontos de atenção

Não transmitir credenciais do host. Alterações requerem cache-busting e sintaxe válida. Falhas de rede são silenciosas em alguns fluxos; observabilidade real não confirmada.

## Limitações / não confirmado

Sem teste de browser, CSP, CORS produtivo ou telemetria nesta consolidação.
