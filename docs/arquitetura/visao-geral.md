# Visão geral da arquitetura

## Objetivo e escopo

**Situação atual DOC-04, 26/12/2026:** mapa lógico e parecer independente por leitura dirigida, após revisão local DOC-02/03. Base de runtime `a983280` verificada em Git pelo mentor, sem nova consulta de SHA/branch/status/worktrees nesta missão (Git/comandos proibidos). Estado Live/flags é informação datada do mentor no [índice](../README.md#base-e-escopo), não topologia inspecionada aqui. O mapa anterior usava `origin/main` `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb`; essa referência fica como histórico, não base atual.

## Comportamento implementado

O repositório contém API Express/Prisma em `server/`, painel React/Vite em `web/` e widget JavaScript sem dependências em `web/public/`. O servidor serve API, assets do painel e widget no mesmo processo conforme `server/src/index.ts`. PostgreSQL é o armazenamento operacional.

Fluxo administrativo: navegador → sessão cookie httpOnly → middleware de autenticação/autorização → controller → Prisma/PostgreSQL. Fluxo público: host → loader/widget → `/api/widget/*` com `public_key` e contexto fornecido pelo integrador. Billing e e-mail dependem de provedores/configuração externa.

### Fronteiras de execução e identidade

| Caminho | Fronteira implementada / evidência |
|---|---|
| Painel administrativo | `index.ts:146–175` monta autenticação e guards; `requireAdminAuth.ts:55–110` verifica JWT, usuário ativo e invalidação por senha e carrega tenant/planos/permissões atuais. Gestão SaaS cross-tenant tem `requireSuperAdmin`; essa exceção não migra para recursos operacionais. |
| Conteúdo e filhas | `jornadas.ts:buscarPorId` filtra tenant/pai; `widget.ts:registrarEvento` valida campanha/tenant e pertencimento dos itens antes de gravar. Filhas sem tenant dependem desse padrão. `jornadaResultados.ts:107–158` valida pai e reaplica tenant nos joins SQL. Não é certificação de todas as rotas. |
| RBAC e acesso comercial | NENHUM/VISUALIZAR/GERENCIAR e overrides em `permissoesModulo.ts:nivelAcessoEfetivo`; teto de hard delete/importação em `requireEscritaTenant.ts:60–77`. SUPER_ADMIN ignora overrides de módulo, não isolamento. Billing/usuários têm guard administrativo próprio. Acesso operacional pode bloquear leitura e escrita por situação comercial; detalhes/exceções em [multi-tenant](multi-tenant.md). |
| Widget externo | Rotas públicas abertas a embed (`routes/widget.ts`); chave resolve tenant no servidor, contexto do host não autentica usuário final. Separação de handlers campanhas/tours/jornadas/Ajuda/régua existe no backend; runtime do cliente é um IIFE compartilhado. |
| Onboarding interno / preview | `/api/onboarding/widget` é same-origin por sessão/acesso operacional, flag e contexto próprios; não é fallback de chave pública. Preview usa token/capacidade específica e não grava progresso. Ver [contratos](../integracoes/contratos-widget.md), sem generalizar exceções. |
| Integrações e tarefas | Asaas por serviço/webhook com token próprio; e-mail via interface/provider; schedulers no mesmo processo Node. MCP não montado no app. `index.ts` inicia trial/downgrade e produtor de notificações condicionado a flags; quantidade real de réplicas não verificada. |

**Estado operacional recebido, não deduzido de defaults:** Central interna habilitada com Primeiros passos no tenant dedicado; Central externa, régua e flags de notificações desligadas; e-mail/WhatsApp da régua sem ativação; MCP remoto desligado. Código desses recursos não caracteriza incidente atual. Trial/downgrade não herdam o estado off de notificações. Snapshot completo e data no índice.

### Modularidade, UI e contratos

Backend separa routes, middleware, controllers, lib e services; controllers ainda concentram orquestração/consulta/mapeamento. Painel separa rotas/guards, services, tipos e componentes reutilizáveis (`web/src/pages/jornadas/Index.tsx:6–14`); layout compõe Sidebar/Topbar e menu móvel (`components/layout/Layout.tsx:28–47`). Não há prova nova de responsividade de todas as tabelas, formulários, modais ou foco/teclado.

`widget.js` concentra apresentação, lifecycle, campanhas/tours/jornadas e módulos condicionados; funções como `presentationNovoContexto`, `reguaReiniciar` e `centralReiniciar` delimitam partes, mas compartilham runtime. Evolução deve caracterizar comportamento e extrair apenas a fronteira necessária. Pacotes server/web independentes e tipos manuais requerem revisão de consumidores/espelho RBAC a cada mudança; não há evidência para reescrita ou mudança de implantação.

### Persistência, concorrência e múltiplas réplicas

- Cadastro usa transação; reset usa lock consultivo por usuário e consumo condicional atômico (`controllers/auth.ts:541,645–649,731–754`). Tracking e conclusão de etapa compartilham transação (`controllers/widget.ts:159–179`). Não generalizar atomicidade para qualquer fluxo externo.
- Alertas de trial têm claim atômico no banco e chave idempotente do provider (`trialAlertasScheduler.ts:54–84,112–125`); downgrade usa compare-and-set dos snapshots (`downgradeScheduler.ts:montarEfetivacaoDowngrade,efetivarDowngrade`). Notificações usam unique `(tenant_id,chave_dedup)` e `createMany(skipDuplicates)`, com scans em lotes (`notificacoesProdutorScheduler.ts`). Mutex em memória evita só sobreposição local; essas proteções persistentes não eliminam varreduras repetidas por réplica nem provam exactly-once do e-mail externo.
- **Correção documental comprovada:** aparência default tem unicidade por tenant garantida pelo índice parcial SQL em `20260811123000_aparencia_widget_default_tenant/migration.sql:7–12`, não representável nas uniques nullable de Prisma. `salvarDefault` mantém leitura/criação separadas e, só em `P2002` target `tenant_id` na criação, relê o default do tenant e o atualiza. Prova do mentor em PG descartável (ARQ-01): antes, 3/6 cenários falharam com 500; depois, 7/7 passaram. Correção localizada, ainda não publicada. O guia multi-tenant omite esse índice; pendência registrada em [lacunas](../auditoria/lacunas-documentacao.md), fora do escopo de edição atual.

### Consultas, índices e observabilidade

Resultados de jornada e usuários distintos já agregam no PG, sem transferir usuários brutos (`jornadaResultados.ts:buscarResultadosJornada`, `dashboard.ts:contarUsuariosUnicos`). Schema declara índices por campanha/tipo/data, feedback por campanha/tipo/data e eventos por jornada; existência não prova uso ou suficiência em todos os filtros. Tabelas do dashboard paginam com `skip/take`; lista de jornadas retorna coleção inteira e pagina no React (`jornadas.ts:listar`, `pages/jornadas/Index.tsx:168,230`). Relação Prisma/include não é prova de query SQL única; plano, cardinalidade, bytes e concorrência devem orientar otimização.

**Baseline recebido PERF-01:** Brotli ativo; Render frio 23 s; widget aquecido 0,36 s; PG local aparência 6,7 ms/10 queries e jornadas 15 ms/17 queries. **#299/#300 já publicados:** funil 112→12,6 ms; distintos 33,3→11,7 ms, 32.500→3 linhas, em benchmark sintético. Esses resultados não medem tempo de API autenticada; TTFB real autenticado permanece pendente. Não atribuir frio a SQL nem propor upgrade pago antes de isolar o custo.

`/health` informa processo, não prontidão do DB/provider (`index.ts:103–105`). Métricas widget são agregadas, opt-in e por processo, sem IDs/PII (`lib/metricasWidget.ts`), com janela preguiçosa que pode não emitir ao encerrar; não são telemetria de toda API nem prova de ativação atual. CORS administrativo aceita origem ampla sem configuração e limitação de login depende de IP confiável; configuração produtiva/abuso não verificados. Logs antigos de trial incluem e-mail/erro (`trialAlertasScheduler.ts:127–130`), portanto não tratar todos os logs como sanitizados só porque métricas/notificações agregam dados; ao validar, coletar apenas agregados e revisar o caminho usado.

### Estratégia de prova

Há regras puras, wiring RBAC, VM widget e integrações PG/HTTP dirigidas; `campanhasAtivacaoConcorrencia.pgitest.ts` prova o desenho de teste de último slot e tem limpeza destrutiva, não entra na suíte curta. `server/package.json` lista testes explicitamente; `web/package.json` não declara runner próprio. Existência de arquivo/build não significa execução, cobertura integral, sintaxe válida do IIFE ou homologação browser.

Próxima mudança deve selecionar prova de regra/contrato e negativas de dois tenants/RBAC, PG para rollback/concorrência, sintaxe/VM para widget e viewport estreito/amplo com foco/loading/erro/vazio quando afetar UX. Consultar [testes](../operacao/testes.md) antes de autorizar efeitos; nenhuma dessas verificações foi executada em DOC-04.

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

Seis achados atuais, evidências e critérios em [riscos técnicos DOC-04](../auditoria/riscos-tecnicos.md); manutenção em [dívidas](../auditoria/dividas-tecnicas.md). Ordem proposta ao PO: confirmar controles públicos e medir API autenticada (P1); reproduzir corrida localizada da aparência (P2); medir paginação conforme volume e validar jobs antes de escala/ativação (P2), com prova por fluxo. Nenhum P0 demonstrado na amostra; isso não é atestado de segurança global. Pipeline GitLab importada externamente não foi inspecionada.

## Limitações / não confirmado

Leitura estática e edição de cinco documentos apenas; sem comandos, Git, testes, browser, banco, rede, `.env`/segredos, configuração, Render ou ESIG. Confirmação de Render/migrations veio do mentor; não confirma réplicas, conexões, planos SQL, providers ou hosts clientes. Não houve homologação nova de integração, desempenho, concorrência ou responsividade. Recomendações são propostas para decisão do PO e exigem missão autorizada antes de qualquer execução.
