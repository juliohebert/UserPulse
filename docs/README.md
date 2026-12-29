# Documentação do UserPulse

## Base e escopo

Índice para humanos e agentes. DOC-02 atualizou os guias funcionais; DOC-03 organiza o núcleo de instruções e redistribui detalhes nos guias existentes. **DOC-04 (26/12/2026)** registra auditoria independente de arquitetura geral, por leitura dirigida, na base de runtime `a983280` cujo Git foi verificado pelo mentor. A worktree `docs/revisao-funcional-arquitetura` veio de `origin/main` nessa revisão e estava limpa **antes da análise**, segundo o mentor; isso não declara estado limpo após as edições documentais. Sem nova consulta Git nestas missões; branch/SHA/status/worktrees não foram reconferidos em DOC-04 por proibição expressa.

**Estado operacional informado pelo mentor em 26/12/2026:** Render `a983280` Live às 10h09 (Natal), 78 migrations sem pendência; Central interna habilitada, jornada real **Primeiros passos** ativa no tenant dedicado; Central externa desligada; régua in-app desligada e e-mail/WhatsApp sem ativação; sino implementado, flags de notificações desligadas; piloto MCP local concluído, remoto desligado. PRs #299/#300 otimizam funil e usuários distintos sem mudar regras. São confirmações recebidas, não verificações de infraestrutura realizadas nesta revisão; não se estendem a outros ambientes/hosts.

Bases históricas: DOC-001–005 em `3b70a18541bdc4e83f9bc140de77708425f8a774`; DOC-006 em `9dcc9f8` (PR #203); consolidação/SAAS-001 em `f00247afdd5862fa4a3fb08726476ed4911da3f1`, com branch isolada na auditoria SaaS. PR #203/`7aa650d` corrigiu segmentação e PR #204 integrou documentos. DOC-03 conferiu apenas contratos necessários à migração das instruções. DOC-04 atualiza visão geral e três auditorias, preservando suas bases antigas sob rótulo histórico, além deste índice. Commit inspecionado por `git show`, conteúdo da worktree e versão publicada são evidências distintas; revalidar na missão pertinente.

### Parecer atual e decisão do PO — DOC-04

Arquitetura permite evolução incremental; nenhum P0/incidente atual demonstrado na amostra. [Seis achados verificáveis](auditoria/riscos-tecnicos.md#situação-atual--doc-04-26122026), com confirmado/hipótese, impacto, menor validação e o que preservar: **A1/P1** controles da superfície pública dependentes de configuração; **A5/P1** medição autenticada pendente; **A2/P2** corrida no primeiro save da aparência; **A3/P2** paginação local de jornadas; **A4/P2** custo dos jobs em réplicas; **A6/P2** prova por fluxo de integração/contrato/UX. Ordem proposta: A1/A5 → reproduzir A2 com A6 → A3 conforme volume → A4 antes de escala/ativação. Não é autorização de implementação/infra; sem evidência para microserviços, reescrita, upgrade pago ou quebra de contrato.

**PERF-01 e resultados recebidos:** Brotli ativo, Render frio 23 s, widget aquecido 0,36 s; PG local aparência 6,7 ms/10 queries e jornadas 15 ms/17 queries. #299/#300 já publicados: funil 112→12,6 ms; distintos 33,3→11,7 ms/32.500→3 linhas em benchmark sintético. **Os ganhos sintéticos não são tempos de API**; TTFB real autenticado ainda pendente. Código das agregações foi lido, medições não foram reproduzidas aqui.

**Prova do mentor DOC-03:** Claude reconheceu `userpulse-dev` e consultou inventário via índice, rotas/controller/teste de notificação, sem edição. Volume informado: 4.074 palavras antes AGENTS+CLAUDE versus 1.037 depois incluindo agente; **não mede tokens por tarefa**. Escopo/limites em [lacunas documentais](auditoria/lacunas-documentacao.md#prova-do-mentor-sobre-doc-03).

**Correção verificada:** aparência default já tem índice único parcial por tenant na migration `20260811123000_aparencia_widget_default_tenant`; a omissão no guia multi-tenant está registrada em lacunas para correção autorizada do guia dono. Não inferir duplicação nem remover proteção por ela não aparecer no schema Prisma. Generalizações antigas de “sem testes DB/HTTP” ficam históricas: existem integrações dirigidas, sem execução nova nesta missão.

## Comece por aqui

- [`../AGENTS.md`](../AGENTS.md): único núcleo autoritativo de instruções, segurança e workflow.
- [`../CLAUDE.md`](../CLAUDE.md): entrada Claude; importa automaticamente apenas AGENTS. Nenhum guia é importado automaticamente.
- [`../.claude/agents/userpulse-dev.md`](../.claude/agents/userpulse-dev.md): perfil fino de executor sênior, escolhido quando a missão pedir desenvolvimento; não altera permissões ou regras do núcleo.
- [`arquitetura/visao-geral.md`](arquitetura/visao-geral.md): componentes e fronteiras.
- [`funcionalidades/inventario.md`](funcionalidades/inventario.md): módulos implementados.
- [`produto/maturidade-saas.md`](produto/maturidade-saas.md): maturidade por dez dimensões SaaS.
- [`produto/saas/jornada-cliente.md`](produto/saas/jornada-cliente.md): mapa da jornada cliente do cadastro à retenção.
- Auditorias SaaS: [`onboarding`](produto/saas/auditoria-onboarding.md), [`ativação`](produto/saas/auditoria-ativacao.md), [`primeira campanha`](produto/saas/auditoria-primeira-campanha.md), [`proposta de onboarding`](produto/saas/proposta-onboarding.md), [`trial/conversão`](produto/saas/auditoria-trial-conversao.md), [`billing`](produto/saas/auditoria-billing.md), [`retenção`](produto/saas/auditoria-retencao.md) e [`backlog`](produto/saas/backlog-saas.md).
- [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md): estado dos documentos antigos.

## Consulta por demanda: tarefa → guia → fontes

Leia o guia do assunto e só então os trechos de código necessários. **Implementado** descreve código; **condicionado** exige flag/opt-in; **operação informada** é o registro datado acima; **proposta** e **histórico** não são contratos atuais.

| Tarefa | Guia | Fontes principais |
|---|---|---|
| Localizar módulos/flags/notificações | [Inventário](funcionalidades/inventario.md) | `server/src/index.ts`, `routes/notificacoes.ts`, `lib/notificacoes.ts`, `web/src/components/layout/NotificacoesMenu.tsx` |
| Campanhas, eventos e métricas | [Campanhas](funcionalidades/campanhas.md), [reexibição](funcionalidades/reexibicao.md) | `controllers/campanhas.ts`, `controllers/widget.ts`, `lib/reexibicaoHistorico.ts` em `server/src/` |
| Contexto e elegibilidade | [Segmentação](funcionalidades/segmentacao.md), [contratos](integracoes/contratos-widget.md) | `server/src/lib/segmentacao.ts`, `regrasExibicao.ts`, `web/public/widget.js` |
| Tours, progresso, preview e resultados | [Tours/jornadas](funcionalidades/tours-jornadas.md) | `server/src/controllers/widget/{tours,jornadas}.ts`, `lib/jornada{Conclusao,Resultados,Feedback}.ts` |
| Central pública e conteúdo de ajuda | [Central de Ajuda](produto/central-ajuda-mvp.md), estado atual e HELP-06 | `server/src/lib/centralAjuda.ts`, `controllers/widget/ajuda.ts`, `web/src/pages/jornadas/CentralAjuda.tsx` |
| Ajuda/onboarding do próprio painel | [Widget](funcionalidades/widget.md), [contratos internos](integracoes/contratos-widget.md#onboarding-interno-autenticado) | `server/src/middleware/onboardingContexto.ts`, `lib/onboardingInterno.ts`, `web/src/services/onboardingRuntime.ts` |
| Régua pós-feedback | [Régua](produto/regua-pos-feedback.md), resumo e REG-03..08 | `server/src/lib/reguaFeedback*.ts`, `controllers/widget/regua.ts`, `web/src/pages/regua/` |
| MCP local/remoto | [Módulo MCP](../server/src/mcp/README.md), [decisões OAuth](integracoes/mcp/decisoes-oauth.md) | `server/src/mcp/`, `services/mcp*.ts`, `routes/mcpOidcInteracao.ts` |
| Auth, cadastro, senha e e-mail | [Backend](arquitetura/backend.md#auth-cadastro-trial-e-senha) | `server/src/controllers/auth.ts`, `middleware/requireAdminAuth.ts`, `lib/{auth,passwordReset}.ts`, `lib/email/` |
| Tenant, RBAC e bloqueios comerciais | [Multi-tenant](arquitetura/multi-tenant.md) | `server/src/lib/{permissoesModulo,tenantGuards}.ts`, `middleware/require*.ts`, routers |
| Billing e confirmação de licença/plano | [Backend](arquitetura/backend.md#billing-e-licenciamento-asaas) | `server/src/{controllers/billing,services/asaasClient,services/downgradeScheduler}.ts` |
| Schema, planos e migrations | [Banco](arquitetura/banco-de-dados.md) | `server/prisma/schema.prisma`, migrations, `controllers/adminPlanos.ts`, `web/src/pages/admin/Planos.tsx` |
| Layout/responsividade e tipos | [Frontend](arquitetura/frontend.md) | `web/src/{App.tsx,types.ts,components/}`, páginas afetadas; menu móvel não comprova todos os viewports |
| Comandos/setup e efeitos | [Ambiente local](operacao/ambiente-local.md), [testes](operacao/testes.md), [deploy](operacao/deploy.md) | Manifests raiz/server/web, Compose, tsconfig e scripts da ação |
| Segurança, testes e publicação | [Multi-tenant](arquitetura/multi-tenant.md), [testes](operacao/testes.md), [segurança](operacao/seguranca-consistencia.md), [métricas](operacao/metricas-widget.md) | `server/src/middleware/`, `lib/tenantGuards.ts`, manifests e testes do fluxo |

Os caminhos abreviados de backend na tabela são relativos a `server/src/`. Carregar apenas o guia da tarefa e, havendo contrato transversal afetado, sua seção pertinente. Localizar símbolos por grep antes de ampliar leitura. Claude executa; mentor aprova e integra; OpenCode audita/documenta. Produto/prioridades pertencem ao PO. MCP com Dots permanece integração independente do onboarding; não transformar propostas SaaS em decisão aprovada.

## Destino das seções antigas de AGENTS e CLAUDE

Mapa de preservação DOC-03: detalhes foram incorporados/corrigidos nestes guias, não copiados como um segundo núcleo. Os títulos antigos abaixo são ponteiros de migração, não instruções para carregar todos os destinos.

| Origem anterior | Destino atual |
|---|---|
| AGENTS: Mapa da documentação | Este índice, bases e router acima |
| AGENTS: Projeto; CLAUDE: What this is / Monorepo layout, no shared package | [Núcleo](../AGENTS.md), [frontend](arquitetura/frontend.md) e [visão geral DOC-04](arquitetura/visao-geral.md) |
| AGENTS: Comandos Verificados; CLAUDE: Commands | [Ambiente — comandos](operacao/ambiente-local.md#comandos-por-contexto-referência-não-autorização), [testes](operacao/testes.md#escolha-da-prova-e-comandos) |
| AGENTS: Banco E Ambiente; CLAUDE: Database / seeding | [Ambiente](operacao/ambiente-local.md), [banco — seeds](arquitetura/banco-de-dados.md#seeds-geração-e-migrations) |
| AGENTS: Testes; CLAUDE: Tests | [Testes](operacao/testes.md), categorias/efeitos e provas pertinentes |
| AGENTS: Arquitetura Que Afeta Mudanças; CLAUDE: Architecture | [Multi-tenant](arquitetura/multi-tenant.md), [backend](arquitetura/backend.md), [banco](arquitetura/banco-de-dados.md) |
| CLAUDE: Multi-tenancy is foundational, not bolted on | [Fronteiras de identidade](arquitetura/multi-tenant.md#fronteiras-de-identidade), [aparência](arquitetura/multi-tenant.md#aparência-por-tenant-e-sistema) |
| CLAUDE: Tenant lifecycle and plan limits gate writes, not reads | [Estado comercial e limites](arquitetura/multi-tenant.md#estado-comercial-e-limites) (corrige o título antigo); [billing](arquitetura/backend.md#billing-e-licenciamento-asaas) |
| AGENTS: Cadastro Público, Trial E Senha; CLAUDE: Auth | [Auth, cadastro, trial e senha](arquitetura/backend.md#auth-cadastro-trial-e-senha) |
| CLAUDE: Transactional email; parte de Cadastro Público | [E-mail transacional](arquitetura/backend.md#e-mail-transacional) |
| AGENTS: Permissões; CLAUDE: Two independent permission layers — don't conflate them | [RBAC efetivo e exceções](arquitetura/multi-tenant.md#rbac-efetivo-e-exceções) |
| AGENTS: Widget / Contratos críticos do widget; CLAUDE: Widget | [Widget](funcionalidades/widget.md), [contratos](integracoes/contratos-widget.md), [deploy/artefato](operacao/deploy.md#autorização-produção-e-artefato) |
| AGENTS: Frontend; CLAUDE: Frontend routing/guards nest in a specific order | [Rotas/espelho](arquitetura/frontend.md#rotas-e-espelho-de-autorização), [componentes/responsividade](arquitetura/frontend.md#componentes-e-responsividade) |
| AGENTS: Planos E Migrations; CLAUDE: Plans: official vs internal vs custom / Prisma migrations are sometimes hand-written | [Planos](arquitetura/banco-de-dados.md#planos-oficiais-interno-e-personalizados), [migrations/seeds](arquitetura/banco-de-dados.md#seeds-geração-e-migrations) e regras relevantes do mesmo guia |
| CLAUDE: Backend request flow | [Fluxo da requisição e projeções públicas](arquitetura/backend.md#fluxo-da-requisição-e-projeções-públicas) |
| AGENTS: Sequência obrigatória antes de alterações relevantes; CLAUDE: Agent workflow and documentation | [Sequência do núcleo](../AGENTS.md#sequência-obrigatória), [publicação](operacao/deploy.md#autorização-produção-e-artefato), manutenção abaixo |

## Manutenção após PR

1. Executor atualiza o guia existente afetado junto da mudança: comportamento, contratos/consumidores, fonte do código, testes/provas e lacunas; não cria manual paralelo nem replica payload completo em vários lugares.
2. Mudança de regra transversal exige revisar o núcleo e o guia dono; atualizar tipos web/espelho RBAC quando aplicável. Manter AGENTS breve (meta ≤900 palavras), CLAUDE ≤180 palavras com uma única importação de AGENTS; guias só sob demanda. Perfil permanece fino, sem catálogo copiado.
3. Mentor revisa evidências e aprova integração/publicação. Após PR integrada, registrar revisão/PR efetivas e atualizar o router só se o destino mudou; aprovação, merge e Live são estados distintos. Confirmação operacional recebe fonte/data/ambiente; não inferir flags ou migrations do código.
4. Preservar decisões e referências antigas sob rótulo histórico, marcar incerteza/dívida e corrigir contradição comprovada no guia dono quando autorizado. DOC-04 registra a auditoria geral; prioridades propostas dependem do PO e a execução requer missão própria. DOC-03 não equivalia a essa auditoria.

## Arquitetura

- [`arquitetura/frontend.md`](arquitetura/frontend.md)
- [`arquitetura/backend.md`](arquitetura/backend.md)
- [`arquitetura/banco-de-dados.md`](arquitetura/banco-de-dados.md)
- [`arquitetura/multi-tenant.md`](arquitetura/multi-tenant.md)

## Funcionalidades

- [`funcionalidades/campanhas.md`](funcionalidades/campanhas.md)
- [`funcionalidades/segmentacao.md`](funcionalidades/segmentacao.md)
- [`funcionalidades/widget.md`](funcionalidades/widget.md)
- [`funcionalidades/reexibicao.md`](funcionalidades/reexibicao.md)
- [`funcionalidades/tours-jornadas.md`](funcionalidades/tours-jornadas.md)
- [`produto/central-ajuda-mvp.md`](produto/central-ajuda-mvp.md): contrato atual + evolução histórica; Central interna distinta da externa.
- [`produto/regua-pos-feedback.md`](produto/regua-pos-feedback.md): in-app implementado sob condições; canais externos indisponíveis.

## Integrações

- [`integracoes/contratos-widget.md`](integracoes/contratos-widget.md): API, init/contexto, aliases, frequência e cache.
- [`integracoes/quarkclinic.md`](integracoes/quarkclinic.md): QuarkClinic como integrador; separa dados do PO do que foi verificado no código UserPulse.
- [`integracoes/mcp/decisoes-oauth.md`](integracoes/mcp/decisoes-oauth.md): persistência, OAuth local e limites do piloto; remoto desligado.
- [`integracao-embed.md`](integracao-embed.md) e [`integracao-quarkclinic.md`](integracao-quarkclinic.md): guias preexistentes, preservados como exemplos/histórico.

## Operação

- [`operacao/ambiente-local.md`](operacao/ambiente-local.md)
- [`operacao/testes.md`](operacao/testes.md)
- [`operacao/deploy.md`](operacao/deploy.md): efeitos/restrições e confirmação Render datada, distinta dos caminhos históricos de publicação.
- [`operacao/seguranca-consistencia.md`](operacao/seguranca-consistencia.md) e [`operacao/metricas-widget.md`](operacao/metricas-widget.md): guias especializados; observações antigas de implantação devem ser lidas com sua data e o registro operacional acima.

## Auditoria e produto

- [`auditoria/riscos-tecnicos.md`](auditoria/riscos-tecnicos.md)
- [`auditoria/dividas-tecnicas.md`](auditoria/dividas-tecnicas.md)
- [`auditoria/historico-problemas.md`](auditoria/historico-problemas.md)
- [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md)
- [`produto/oportunidades.md`](produto/oportunidades.md): propostas não aprovadas.
- [`produto/backlog-melhorias.md`](produto/backlog-melhorias.md): triagem proposta ao PO.
- [`produto/proposta-motor-01d2-navegacao.md`](produto/proposta-motor-01d2-navegacao.md): passo de navegação no tour; proposta histórica (implementada em branch, com gate desligado; não publicada).

## Documentos históricos preservados

`README.md` descreve RC1; `campaigns-only-contracts.md` é escopo de extração e mantém auth Bearer antiga; `deploy-producao.md`/`render-deploy.md` descrevem caminhos não confirmados; PRDs/redesigns são específicos de produto. Consultar [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md) antes de tratá-los como contrato atual.

## Regras de leitura

1. Conferir a revisão do código antes de implementar.
2. Fatos de repositório, informação fornecida pelo PO e hipótese devem permanecer distinguíveis.
3. GitHub main não prova publicação; confirmar plataforma com PO/infra.
4. Produto/prioridades pertencem ao PO; revisão técnica cabe ao Mentor.

## Limitações

DOC-02/03: leitura estática e edição apenas da documentação/instruções autorizadas; DOC-03 criou somente o perfil de agente. Sem Bash, Git, rede, banco, segredos, testes ou deploy. A consulta GitHub da consolidação anterior pertence ao histórico, não a estas missões. ESIG intocado. Frontmatter, referências e limites de tamanho foram conferidos por leitura, sem iniciar Claude ou validar carregamento real do perfil. Não há homologação nova de browser, clientes MCP interativos, integrações externas ou hosts clientes.

DOC-04: leitura dirigida de guias/código e edição **somente** de `auditoria/riscos-tecnicos.md`, `auditoria/dividas-tecnicas.md`, `auditoria/lacunas-documentacao.md`, `arquitetura/visao-geral.md` e deste índice. Sem comandos/rede/Git, código/aplicativo, banco, `.env`/segredos, configuração, Render/ESIG ou execução de testes/browser. O reconhecimento/consulta do agente foi relatado pelo mentor, não executado pelo auditor; isso atualiza a lacuna daquele exercício, sem medir tokens por tarefa ou provar todas as tarefas futuras. Implementação, integração e publicação das recomendações continuam não realizadas.
