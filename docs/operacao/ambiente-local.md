# Ambiente local

## Objetivo e escopo

Descrever scripts de desenvolvimento e seus efeitos. DOC-03 redistribui os comandos de AGENTS/CLAUDE, conferidos nos manifests; não executados nesta missão. Base `a983280` informada pelo mentor; registro operacional em [índice](../README.md).

## Comportamento implementado

Raiz declara `install:all`, `db:up`, `db:migrate`, `db:generate`, seeds, `dev` e `build`. Compose sobe PostgreSQL 16 na porta 5433 por padrão (`POSTGRES_PORT` sobrescreve); não fixa `container_name`, evitando conflito entre checkouts. `db:up` usa `docker compose up -d --wait`: não recria container já saudável, mas continua sendo ação de infraestrutura, não leitura.

## Regras relevantes e efeitos colaterais

- `npm start` executa `node server/dist/index.js`, não dev servers.
- Raiz `npm run db:migrate` usa `migrate deploy`; `--prefix server` usa `migrate dev`.
- `npm run dev` pode iniciar Docker, migrar e inserir demo; não executar em ambiente incerto sem autorização.
- Seed demo não se aplica a bancos reais de clientes. Seed admin é separado.
- `ADMIN_JWT_SECRET` é obrigatório no boot; `/test-embed.html` não é servido em produção.

## Comandos por contexto (referência, não autorização)

| Local | Comando | Efeito relevante |
|---|---|---|
| Raiz | `npm run install:all` | Instala server, gera Prisma Client e instala web; rede/artefatos, não mera preparação inofensiva |
| Raiz | `npm run db:up` | Inicia/aguarda Compose; volume persistente não é banco descartável por definição |
| Raiz | `npm run db:migrate` | Deploy de migrations no destino configurado |
| Raiz | `npm run db:generate` | Gera client Prisma |
| Raiz | `npm run db:seed`, `npm run db:seed:planos` | Demo e planos respectivamente; não usar demo em cliente real |
| Raiz | `npm run dev` | `db:up → db:migrate → db:seed → db:seed:planos`, depois server 3333 e web 5173; não iniciar só para “ver a UI” sem autorização desses efeitos |
| Raiz | `npm run build` | Build server e web; gera artefatos, não migra por este script |
| Server | `npm run dev --prefix server` | `tsx watch src/index.ts`; boot também inicia schedulers, com possíveis DB/e-mail conforme configuração |
| Server | `npm run db:migrate --prefix server` | `prisma migrate dev`, interativo/cria migrations; não é deploy |
| Server | `npm run db:migrate:deploy --prefix server` | `prisma migrate deploy` |
| Server | `npm run db:seed:admin --prefix server` | Bootstrap de admin; [regras dos seeds](../arquitetura/banco-de-dados.md#seeds-geração-e-migrations) |
| Web | `npm run dev --prefix web` | Vite; proxy `/api` para `http://localhost:3333` |
| Web | `npm run build --prefix web` | TypeScript + Vite + geração de versão do widget |

Setup histórico: instalar pacotes, copiar exemplo de configuração local, definir segredo de sessão forte (referência: `openssl rand -hex 32`), subir DB, migrar e gerar client. **Não executar essa sequência automaticamente**: primeiro confirmar escopo/destino descartável e inspecionar scripts; não copiar/ler configuração real ou registrar segredo sem autorização. O exemplo com `NODE_ENV=production` é observação anterior, não foi relido nesta missão. `/test-embed.html` retorna 404 em produção por código; só usar fora desse modo, nunca expor o arquivo por outro caminho como conveniência.

`npm start` da raiz serve o build `server/dist/index.js`; o README RC1 não é referência para iniciar desenvolvimento. `server/` e `web/` são pacotes independentes, sem workspace compartilhado. Comandos de testes/type-check/sintaxe: [testes](testes.md).

## Limites de execução

Leitura/busca e `git status/diff/log/show/worktree list` não iniciam aplicação nem alteram banco; `git fetch` acessa rede/atualiza refs e precisa de autorização. Preservar worktrees, stashes e alterações alheias; não corrigir o estado Git automaticamente. Instalação, build, testes, Docker, servidores, migrations, seeds e chamadas externas exigem inspeção e autorização compatíveis com seus efeitos. Efeito incerto: parar e consultar mentor. Em missão sem shell/rede, registrar a limitação, sem simular confirmação Git.

## Referências

`package.json`, `server/package.json`, `web/package.json`, `docker-compose.yml`, `server/.env.example`, `server/src/index.ts`, `test-embed.html`.

## Limitações / não confirmado

Não foi lido `.env` real nem iniciado container/processo. Scripts descrevem intenção, não validam a máquina do usuário.
