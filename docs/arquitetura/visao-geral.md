# Visão geral da arquitetura

## Objetivo e escopo

Mapa dos processos e fronteiras técnicas do UserPulse pelo código do snapshot `origin/main` `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb`. Não descreve topologia produtiva confirmada.

## Comportamento implementado

O repositório contém API Express/Prisma em `server/`, painel React/Vite em `web/` e widget JavaScript sem dependências em `web/public/`. O servidor serve API, assets do painel e widget no mesmo processo conforme `server/src/index.ts`. PostgreSQL é o armazenamento operacional.

Fluxo administrativo: navegador → sessão cookie httpOnly → middleware de autenticação/autorização → controller → Prisma/PostgreSQL. Fluxo público: host → loader/widget → `/api/widget/*` com `public_key` e contexto fornecido pelo integrador. Billing e e-mail dependem de provedores/configuração externa.

## Regras relevantes

- `server/` e `web/` são pacotes npm separados; tipos de resposta são mantidos manualmente no frontend.
- Isolamento por tenant é obrigatório em consultas administrativas; tabelas filhas dependem do escopo do pai.
- Widget público e APIs administrativas têm políticas CORS diferentes.
- Arquivos do widget são copiados sem passar pelo TypeScript/bundler.

## Referências

`server/src/index.ts`, `server/src/routes/`, `server/src/controllers/`, `server/prisma/schema.prisma`, `web/src/App.tsx`, `web/src/services/api.ts`, `web/src/types.ts`, `web/public/widget.js`, `web/public/widget-loader.js`, manifests npm.

## Dependências e contratos

Node.js, npm, PostgreSQL e Prisma. Deploy precisa servir `web/dist` e widget. Integrações encontradas no código: Asaas e Resend. Contratos no índice `docs/README.md`.

## Pontos de atenção

Sem pacote compartilhado de tipos, mudança no backend pode divergir de `web/src/types.ts`. O widget reúne campanhas, tours e jornadas. Pipeline GitLab é importada externamente.

## Limitações / não confirmado

Diagrama lógico não confirma número de serviços/réplicas, URLs, banco, migrations aplicadas ou uso efetivo de Render, GitLab Quark ou sistemas clientes.
