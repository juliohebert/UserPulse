# Backend

## Objetivo e escopo

Mapa da API e regras transversais do servidor.

## Comportamento implementado

Express 4 + TypeScript. Rotas em `server/src/routes/`, controllers em `server/src/controllers/`, middleware em `server/src/middleware/`, regras comuns em `server/src/lib/` e integrações/schedulers em `server/src/services/`. Prisma conecta ao PostgreSQL.

Routers incluem auth, campanhas, widget, dashboard, tours, jornadas, sistemas, catálogo de telas, aparência, usuários, gestão de tenants/planos, billing e webhook Asaas (`server/src/index.ts`).

## Regras relevantes

- `requireAdminAuth` autentica cookie e carrega o usuário/tenant.
- `requireSuperAdmin` é distinto dos guards operacionais dentro do tenant.
- Guards do tenant aplicam status/limites nos fluxos de escrita.
- Cadastro, redefinição de senha e widget possuem rotas públicas deliberadas.
- Webhook Asaas usa token próprio.

## Referências

`server/src/index.ts`, diretórios `routes/`, `controllers/`, `middleware/`, `server/src/lib/tenantGuards.ts`, `server/src/services/asaasClient.ts`.

## Dependências e contratos

Express, Prisma, bcryptjs, jsonwebtoken, cookie-parser, CORS, dotenv e Resend. O processo serve também SPA e widget estáticos; rotas admin e widget têm CORS distinto.

## Pontos de atenção

Controllers concentram validação, consulta e mapeamento. Testes tendem a lógica pura/estática sem DB/HTTP vivo. Rotas públicas de escrita requerem atenção a abuso e validação.

## Limitações / não confirmado

Não foram feitas chamadas a serviços externos nem iniciada API ou banco. Integrações produtivas não foram confirmadas.
