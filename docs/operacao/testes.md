# Testes e verificações

## Objetivo e escopo

Documentar estratégia e limites de teste; DOC-03 recebe instruções antes em AGENTS/CLAUDE e corrige a generalização “todos sem DB/HTTP”. Base `a983280` informada pelo mentor; sem execução nesta missão.

## Comportamento implementado

Server usa `node:test`, `node:assert/strict`, `tsx --test`, sem Jest/Vitest/Mocha/supertest como padrão. `server/package.json` tem lista explícita de `npm test`, não glob. Há lógica pura, introspecção estática de RBAC, widget em VM e integrações dirigidas com PG/HTTP loopback; existência de teste não prova execução/cobertura.

## Regras relevantes

- Novo unitário da suíte padrão deve entrar na lista explícita de `npm test`, senão não roda por esse comando; integração dirigida com efeitos próprios deve ter execução/escopo documentados, não ser adicionada cegamente à suíte curta.
- Teste isolado: `npx tsx --test caminho/arquivo.test.ts` no diretório server.
- Widget: `node --check web/public/widget.js` e loader quando aplicável.
- Antes de executar teste, inspecionar possíveis efeitos externos; não usar DB/serviços reais sem autorização.
- Type-check/build podem gerar artefatos e não são comandos de leitura.

## Escolha da prova e comandos

- **Unitários somente para regras de negócio:** validação, permissões, transições, cálculo/agregação. Extrair lógica pura/exportada de controller/middleware quando necessário; não criar testes que apenas espelham implementação ou marcação de UI. Mudança reversível de texto/estilo não exige teste novo artificial.
- RBAC: `middleware/rbac.test.ts` inspeciona `Router.stack` sem disparar requests. Isso prova wiring, não toda a autorização em runtime. Testes puros/VM preservam contratos do widget sem browser real; não substituem integração quando SQL, concorrência, sessão ou CORS forem o objeto.
- PG dirigido: arquivos `*.pgitest*` de Ajuda/régua/MCP exercitam SQL, constraints, locks e isolamento em banco descartável; suites MCP também podem abrir loopback e executar cliente/subprocesso opcional. Nunca presumir que nome `test` significa sem rede/DB, nem usar banco real sem autorização explícita. Inspecionar fixtures/limpeza e conexão sem expor segredos.
- API/tipo/SQL/concorrência alterados: selecionar prova de integração pertinente. Escalabilidade deve ser evidenciada por consultas, índices, paginação/cardinalidade/limites, planos ou medições autorizadas; não prometer SaaS escalável por intuição. Prova de performance quando custo/volume mudar, sem load test em produção por iniciativa própria.
- Quando só validação manual estiver disponível, registrar cenário/dados sintéticos/resultado e lacuna; não escrever “testado” a partir de comentário antigo. UX responsiva requer [critérios de frontend](../arquitetura/frontend.md#componentes-e-responsividade).

| Contexto | Comando |
|---|---|
| Raiz | `npm test --prefix server` (inspecionar lista/efeitos antes) |
| Diretório server | `npx tsx --test path/to/file.test.ts` (não há runner dedicado por arquivo) |
| Diretórios server e web, separadamente | `npx tsc --noEmit` (sem instalar dependências implicitamente) |
| Raiz, widget cru | `node --check web/public/widget.js` e `node --check web/public/widget-loader.js` |

Widget é IIFE copiado pelo Vite, não passa pelo tsc/bundler: build verde não valida sua sintaxe. Build web/total gera artefatos (ver [ambiente](ambiente-local.md)). `--noEmit` não equivale a build; inspecionar tsconfig/ferramenta e autorização antes de executar ou permitir download por `npx`.

**Webhook Asaas (PGT-02):** `src/services/asaasWebhook.integration.test.ts` (fora do `npm test`; PostgreSQL local já migrado, banco `userpulse_pgt02`, variável `PGT02_DATABASE_URL`; `fetch` do Asaas simulado; apaga eventos do banco e tenants/planos `pgt02-`/`PGT02 `). Na entrega (28/12/2026): antes da correção 8 falhas/3 aprovados, depois 11/11; com limites de retentativa e colunas próprias, 18/18 (espera progressiva, esgotamento, lote, concorrência, legado; sessão do PostgreSQL em `America/Sao_Paulo`); depois 21/21 com dois processos Node e reenvio durante a reserva. `src/services/asaasWebhook.e2e.test.ts` (servidor real por HTTP, login, Gestão SaaS e tick real do scheduler; mesma variável; apaga só dados `e2e`) passou 1/1. `prisma migrate diff --from-migrations ... --to-schema-datamodel` (sombra local `userpulse_pgt02_shadow`) respondeu `No difference detected`. A tela da Gestão SaaS não foi aberta em navegador; `npm test` 2851/2851 e `tsc --noEmit` do server aprovados. Nenhum Asaas, sandbox ou ambiente publicado foi exercitado.

**Contratação sem duplicidade (PGT-03A):** `src/services/billingContratacao.e2e.test.ts` (fora do `npm test`; dois processos do servidor real, HTTP e Asaas simulado por HTTP com resposta perdida, timeout, 5xx, 4xx certo e ambíguo, criação tardia e reinício de instância). `src/services/operacaoCobranca.migration.test.ts` prova o upgrade 86→87 e o diff de schema (cria e apaga os bancos `userpulse_pgt03_mig`/`_shadow`). Ambos rodam de dentro de `server/`. Na entrega (28/12/2026): E2E 16/16 cenários, migration 1/1, `npm test` 2854/2854, PGT-02 integração 21/21 e E2E 1/1 (fake ajustado para responder a listagem de assinaturas); opt-in do `mcpReadFacade` não executado. Minha Assinatura conferida em Chrome headless a 375/768/1440 com API fictícia e ícones externos bloqueados (sem overflow; não substitui homologação). Guias HTML regenerados com o artigo 14 e `--check` aprovado. Usa só PostgreSQL descartável em 127.0.0.1, banco `userpulse_pgt03` (padrão porta 55903, ou `PGT03_DATABASE_URL`); **o próprio teste roda `prisma migrate deploy` nele** e apaga dados `pgt03`. `PGT03_LOG=1` mostra o stderr das instâncias. Regras puras em `src/services/contratacao.test.ts` (no `npm test`).

**Modo produção (PGT-06):** último cenário do mesmo `billingContratacao.e2e.test.ts`: terceira instância com `ASAAS_ENV=production`, chave e token fictícios; o processo auxiliar desvia `api.asaas.com` para o simulador local. Cobre piloto, recusa dos demais, webhook e chave/token inválidos. Não prova a API de produção.

**Primeiro cliente pagante (PGT-04):** cenário no mesmo `billingContratacao.e2e.test.ts` (mesmo banco e comando): cadastro público, trial vencido (produto bloqueado, billing disponível), assinatura PIX única no Asaas simulado, liberação só após o webhook com token, reentrega sem efeito e `auth/me` atualizado. O vencimento do trial é forçado direto no banco. Validado em 29/12/2026: 18/18 testes no PostgreSQL descartável, sem envio de e-mail. Não prova Asaas sandbox, ambiente publicado nem tela.

**Cancelamento de assinatura (PGT-03B):** `src/services/cancelamento.test.ts` (regras puras, no `npm test`); `src/services/billingCancelamento.e2e.test.ts` (dois processos do servidor real, Asaas simulado) e `src/services/cancelamento.migration.test.ts` (cria e apaga `userpulse_pgt03b_mig`/`_shadow`), ambos fora do `npm test`, só em 127.0.0.1 banco `userpulse_pgt03b` (porta 55904 ou `PGT03B_DATABASE_URL`); o E2E roda `prisma migrate deploy` e apaga dados `pgt03b`. Os IDs do Asaas simulado levam `pgt03b` porque o webhook acha o tenant por eles e outras suítes deixam dados no banco. Na entrega (28/12/2026): E2E + migration 43/43, `npm test` 2869/2869, web 522/522, build de server e web aprovados; tela conferida em Chrome headless a 375/768/1440 com Asaas simulado (teclado, confirmar/desistir, envio, incerto, débito, indefinido, inelegível). Prova final da mentoria sobre o código entregue: PGT-03A 18/18, PGT-02 22/22 e PGT-03B 43/43 em sequência, e Gestão SaaS conferida a 375/768/1440 sem exceções nem sobra horizontal. Nenhum Asaas real ou sandbox.

### Homologação Asaas sandbox (PGT-04)

Executada e confirmada pelo mentor em 28/12/2026, direto na API do **sandbox**, com dados fictícios; o executor só registrou. Não é teste automatizado nem prova do fluxo pelo UserPulse.

| Cenário | Resultado informado |
|---|---|
| Assinatura para cliente sem CPF | Cliente aceito; assinatura recusada (400 `invalid_object`); zero assinaturas e cobranças; cliente removido |
| Assinatura semanal boleto, R$ 10 (CPF sintético, sem contatos, notificações desligadas) | Criada, com 5 cobranças |
| Cobranças por `externalReference` e por cliente | Incluem as 5; referência inexistente devolve 0 |
| Assinatura e cliente por `externalReference` | 1 assinatura `ACTIVE`; 1 cliente |
| Chave inválida | 401 `invalid_access_token_format` |
| Dois `POST` inválidos | 400 `invalid_value`; IDs inalterados |
| `PUT` de mesmo valor, `updatePendingPayments=true`, 2x | 5 cobranças preservadas |
| Vencimento forçado no sandbox (28/12 para 25/12) | `OVERDUE`; outras 4 intactas |
| `PUT status=INACTIVE` 2x | 5 intactas; dívida anterior preservada |
| `DELETE` de uma cobrança futura | `GET` 200 `deleted: true`; fora da listagem; outras 4 intactas |
| Pagamento simulado da vencida | `RECEIVED`, datas de pagamento e confirmação em 28/12; assinatura segue `INACTIVE`; outras 3 intactas |
| Limpeza: `DELETE` da assinatura e do cliente | Assinatura com `includeDeleted=true`: 1, `INACTIVE`, `deleted: true`. Listagem por cliente: 1 `RECEIVED`; 3 `PENDING` e 1 já apagada ausentes. Cliente removido |

O webhook do sandbox foi isolado (`enabled: false`, sem interrupção da fila), os logs do dia não mostraram cobrança ou assinatura, e a configuração foi restaurada e conferida por fingerprint.

**Limites:** nenhum pagamento real; entrega de webhook não testada; sem observação após D+1 nem de ciclos futuros; só boleto semanal; sem timeout ou 5xx do provedor; produção Asaas fora do escopo.

**Suporte (UX-SUP-01A):** `src/lib/suporte.test.ts` (no `npm test`, sem DB) e `src/controllers/suporte.pgitest.ts` (HTTP em loopback + PostgreSQL local já migrado, nome com `descartavel`, variável `SUPORTE_PG_URL`; apaga só linhas `sup-`). Na entrega, nenhum dos dois foi executado.

**Suporte, telas (UX-SUP-01B):** `web/src/utils/suporte.test.ts` (puro; no diretório web, `../server/node_modules/.bin/tsx --test src/utils/suporte.test.ts`). Cobre envio idempotente, serialização/releitura (`criarSincronia`), preservação do carimbo ao paginar e a decisão de clique no menu; não cobre componentes. O checkpoint `6c4089e5` teve testes e build aprovados (3264, informado pelo mentor). Os ajustes da revisão UX-SUP-01B não tiveram testes, type-check, build nem navegador (320, 820 e 1366 px) executados na entrega do executor.

**Dashboard de tour (PERF-03):** funil, origem e feedback são agregados em `server/src/lib/tourDashboardAgregacao.ts`, cujo SQL espelha o `whereComum` de `buscarDashboard`; ao mudar filtros, rodar `server/src/controllers/tourDashboard.pgitest.ts` (PostgreSQL local já migrado, nome com `descartavel`, variável `PERF03_PG_URL`; `PERF03_BENCH=1` compara 175k eventos; apaga só fixtures `perf03`). Verificado pelo mentor (informado ao executor): build, 80/80 testes dirigidos e diferencial PG 4/4 sem `PERF03_BENCH=1`. Benchmark HTTP independente, mesma massa de 175k antes/depois, 5 hashes de métricas iguais: misto 617,65→521,9 ms; legado 586,2→174,7 ms; origem 210,25→168,2 ms; filtro combinado 66,05→92,55 ms (residual de +26,5 ms, que precisa de avaliação antes da publicação). Sem promessa de desempenho em cloud; candidato não publicado.

## Referências

`server/package.json`, tsconfigs, `server/src/**/*.test.ts`, `web/src/**/*.test.ts`, `AGENTS.md`.

## Pontos de atenção

Lista explícita pode omitir arquivos. Testes puros/VM não exercitam Prisma/HTTP real, CORS em browser, configuração Asaas/Resend ou pipeline. `web/package.json` não declara runner próprio, apesar de arquivos de teste.

## Limitações / não confirmado

DOC-006 e DOC-03 não executaram testes, type-check ou syntax checks. Não há resultado de passagem novo nem validação automática do carregamento do perfil Claude nesta missão.

### SEC-PRISMA-01 — dependências transitivas da CLI

Em 29/12/2026, `npm audit --omit=dev` registrou quatro alertas altos na cadeia `@prisma/config` ([deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx), [effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw)). Mantivemos Prisma e Client 6.19.3; override temporário e restrito a essa cadeia (`deepmerge-ts` 8.0.0, `effect` 3.22.1). Não é uma combinação formalmente suportada pela versão 6; remover assim que uma versão compatível da CLI resolver nativamente ambas as dependências. Não usar `npm audit fix --force`.

Validação isolada: lockfile altera somente as duas dependências; auditoria npm (inclusive produção) sem alertas reportados; 3.094 testes e builds aprovados; `prisma validate`, `generate`, configuração temporária, 90 migrations em PostgreSQL descartável e reaplicação sem pendências; Dockerfile integral e `migrate status` na imagem final aprovados. Sem alterar dados, schema, regra de negócio ou ambiente publicado.
