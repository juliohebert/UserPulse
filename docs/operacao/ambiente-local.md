# Ambiente local

## Objetivo e escopo

Descrever os scripts de desenvolvimento no repositório; não executados nesta DOC-006.

## Comportamento implementado

Raiz declara `install:all`, `db:up`, `db:migrate`, `db:generate`, seeds, `dev` e `build`. Docker Compose sobe PostgreSQL 16 na porta 5433 por padrão. `npm run dev` prepara DB, migrations/seeds e inicia servidor/painel.

## Regras relevantes e efeitos colaterais

- `npm start` executa `node server/dist/index.js`, não dev servers.
- Raiz `npm run db:migrate` usa `migrate deploy`; `--prefix server` usa `migrate dev`.
- `npm run dev` pode iniciar Docker, migrar e inserir demo; não executar em ambiente incerto sem autorização.
- Seed demo não se aplica a bancos reais de clientes. Seed admin é separado.
- `ADMIN_JWT_SECRET` é obrigatório no boot. Exemplo server define `NODE_ENV=production`, o que desliga test embed.

## Referências

`package.json`, `server/package.json`, `web/package.json`, `docker-compose.yml`, `server/.env.example`, `server/src/index.ts`, `test-embed.html`.

## Limitações / não confirmado

Não foi lido `.env` real nem iniciado container/processo. Scripts descrevem intenção, não validam a máquina do usuário.
