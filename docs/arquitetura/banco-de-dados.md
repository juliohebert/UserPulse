# Banco de dados e migrations

## Objetivo e escopo

Registrar schema relacional, migrations e cuidados com persistência.

## Comportamento implementado

Prisma/PostgreSQL em `server/prisma/schema.prisma`. Modelos abrangem tenants, planos, admins, campanhas, feedbacks, eventos, sistemas, aparência, tours, jornadas, billing, convites, tokens de senha e eventos de webhook. `server/prisma/migrations/` contém dezenas de migrations.

## Regras relevantes

- Script raiz usa `prisma migrate deploy`; script `server` também tem `prisma migrate dev`, que pode criar migrations.
- Migrations manuais aparecem no histórico; conferir SQL, índices, constraints e backfill contra schema.
- Seed de demonstração não deve ser executado em banco de cliente real. Seed admin e planos são comandos separados.
- Mudança de payload derivada de schema pode exigir ajuste em `web/src/types.ts`.

## Referências

`server/prisma/schema.prisma`, `server/prisma/migrations/`, `server/prisma/seed.ts`, `seedAdmin.ts`, `seedPlanos.ts`, manifests npm e `docker-compose.yml`.

## Dependências e contratos

Prisma Client/CLI `^5.22.0`; PostgreSQL 16 Alpine no Compose local; `DATABASE_URL` obrigatória. `DIRECT_URL` aparece em exemplos Neon, mas schema não configura `directUrl` atualmente.

## Pontos de atenção

Prisma não oferece rollback automático de migration. Tabelas filhas sem `tenant_id` dependem de validar o pai. Campos legados/fallback requerem plano de dados antes de remoção.

## Limitações / não confirmado

Nenhum banco ou estado de migrations foi consultado. Inventário do repositório não representa produção.
