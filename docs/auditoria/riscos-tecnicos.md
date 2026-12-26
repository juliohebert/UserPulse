# Riscos técnicos

## Situação atual — DOC-04 (26/12/2026)

Auditoria independente por leitura dirigida dos guias DOC-02/03 e trechos essenciais da worktree. Base de runtime `a983280`, Git verificado pelo mentor; não houve conferência independente de SHA, branch, status ou worktrees porque esta missão proíbe ações Git/comandos. Estado operacional recebido: [índice](../README.md#base-e-escopo). Nenhum incidente atual foi demonstrado nesta leitura; isso não certifica ausência de falhas em endpoints não examinados.

**Parecer:** a organização em API modular por domínio, painel e widget é compatível com a evolução incremental do produto. As prioridades são comprovar controles operacionais, fechar uma corrida localizada e medir os caminhos completos antes de ampliar otimizações. Não há evidência para microserviços, reescrita, upgrade pago ou quebra de contrato.

“Confirmado” abaixo significa condição observada em código/migration, não incidente reproduzido nem configuração produtiva verificada. “Hipótese a medir” identifica o efeito ainda sem prova dinâmica. P0 = incidente crítico demonstrado (nenhum nesta amostra); P1 = próximo ciclo de validação/correção; P2 = melhoria condicionada a volume, ativação ou mudança do módulo. Prioridades são propostas ao PO.

### DOC04-A1 — Controles da superfície pública dependem de configuração/topologia — P1

- **Evidência:** `server/src/index.ts:86–98,156` aceita qualquer origem administrativa com credenciais se `CORS_ORIGINS` faltar; abre CORS do widget e monta observação opt-in, não um limitador. `server/src/routes/widget.ts:12–31` monta escritas públicas sem limitador nesse router. `server/src/middleware/limitarAuth.ts:50–60` deixa login passar sem limitação quando não resolve IP confiável; `routes/auth.ts:14–26` aplica limitadores às quatro rotas de auth, não a toda API. A coleta também exige cuidado: `services/trialAlertasScheduler.ts:127–130` inclui e-mail/erro em caminho de falha, diferentemente das métricas agregadas; retenção/acesso aos logs não foram verificados.
- **Classificação/impacto:** condições confirmadas; configuração atual e abuso **não confirmados**. Hipótese: tentativas de login/carga e poluição de eventos superarem controles existentes. CORS amplo não demonstra sozinho CSRF, leitura autenticada ou vazamento: cookie, SameSite e topologia importam; chave pública não autentica usuário final.
- **Menor passo/critério:** responsável operacional, em missão autorizada, confirma allowlist, cadeia de proxies e proteções já existentes; valida login legítimo e tentativas sintéticas em ambiente isolado com a mesma topologia. Aceite: origem indevida sem autorização de leitura CORS; limites não contornados por header forjado, sem bloquear login legítimo; perfil agregado de carga/erros do widget antes de definir qualquer quota. Inspecionar sanitização do caminho de falha com dados sintéticos e não copiar logs brutos/PII para a evidência.
- **Não mudar:** não fechar CORS externo do embed, tratar `public_key` como segredo, confiar em `usuario_id` do host, adivinhar número de proxies ou ativar flags nesta auditoria. Reutilizar SEC-01/OBS-02, sem impor infraestrutura nova.

### DOC04-A2 — Criação concorrente da aparência default pode terminar em 500 — P2

- **Situação (ARQ-01, 2026-12-26):** hipótese **reproduzida** pelo mentor em PG real antes da correção: 3 de 6 cenários falharam com `P2002` target `["tenant_id"]`, respostas 200/500; controle, vazio e misto passaram. **Correção localizada e validada pelo mentor em PG descartável:** 7/7 cenários passaram depois (os 6 anteriores mais o de `P2003`, sem retry); **publicação não feita**. `salvarDefault` trata só esse erro no `create`, relê o default do tenant e o atualiza com o payload validado (a última gravação prevalece); demais erros seguem em 500. Prova opt-in: `server/src/controllers/aparenciaDefaultConcorrencia.pgitest.ts`. A evidência e a classificação abaixo descrevem o código anterior.
- **Evidência:** `server/src/controllers/aparenciaWidget.ts:salvarDefault` fazia `findFirst` seguido de `create`, com catch genérico. A migration `server/prisma/migrations/20260811123000_aparencia_widget_default_tenant/migration.sql:7–12` cria o índice único parcial `aparencias_widget_tenant_default_key` por tenant onde `sistema_id IS NULL`; ele não é representado em `schema.prisma:1067–1085`.
- **Classificação/impacto:** sequência e constraint confirmadas; hipótese de reprodução: duas primeiras gravações simultâneas leem ausência, uma criação vence e outra recebe erro único/500. **Não é falta de unicidade nem duplicação demonstrada**; impacto localizado em UX/retry, sem evidência de cross-tenant. A frequência operacional é desconhecida.
- **Menor passo/critério:** duas chamadas concorrentes ao salvar default em PG descartável migrado, incluindo tenants distintos. Aceite futuro: uma linha por tenant, resposta definida para ambas e política explícita para valores diferentes; se reproduzido, tratar somente a disputa dessa constraint e reler/atualizar conforme a semântica aprovada.
- **Não mudar:** não remover índice parcial, criar unicidade global por sistema, apagar defaults ou substituir automaticamente por upsert de chave nullable Prisma. Migration nova só se a prova exigir e com autorização separada.

### DOC04-A3 — Lista de jornadas pagina apenas depois de transferir o conjunto inteiro — P2

- **Evidência:** `server/src/controllers/jornadas.ts:listar` (`320–353`) consulta todas as jornadas do tenant e contagens por bloco, sem `take`/cursor; `web/src/pages/jornadas/Index.tsx:168,220–230` busca `Jornada[]`, filtra/ordena e usa `slice` local de 10 itens. Em contraste, `controllers/dashboard.ts:601–617` já usa `skip/take` em suas tabelas.
- **Classificação/impacto:** ausência de paginação de servidor **confirmada nesse fluxo**, não em toda API; degradação é hipótese dependente de cardinalidade/plano. Paginação visual não limita payload, memória ou trabalho do banco. Relações incluídas não provam uma única query SQL nem latência constante.
- **Menor passo/critério:** medir lista completa com cardinalidades representativas e máximo permitido por plano, registrando bytes, consultas, plano SQL e p50/p95. Se exceder orçamento acordado pelo PO, propor paginação compatível com filtros/ordem estáveis e contadores globais; validar sem omissões/duplicações e com tenant preservado.
- **Não mudar:** não truncar silenciosamente o array, transformar métricas globais em métricas da página, impor cache de autorização ou criar índices sem plano/medida. Revisar serviço/tipos/UI antes de qualquer evolução de contrato.
- **Medição ARQ-02 (dezembro/2026):** execução do mentor em PostgreSQL descartável, com dados fictícios (3 pacotes e 12 etapas por jornada), chamando o controller sem HTTP; não reproduzida pelo executor. Igualdade da primeira página, contagens e isolamento entre tenants passaram. Script temporário, fora do repositório.

  | Jornadas | Real: p50 / JSON | Limitada: p50 / JSON |
  |---|---|---|
  | 10 | 1,3 ms / 7.994 B | 3,4 ms / 5.555 B |
  | 100 | 9,5 ms / 80.111 B | 4,1 ms / 7.903 B |
  | 1.000 | 37,9 ms / 803.081 B | 8,8 ms / 7.925 B |

  Com 1.000 jornadas, p95 de 45,6 ms (real) contra 10 ms (limitada). Payload da listagem atual cresce quase linearmente; com 10, a referência limitada foi mais lenta. A limitada cobre só Ativas, mais recentes, 10 itens e contadores: não prova busca, filtro de etapas nem outras ordenações. Não são tempos de API (sem rede, autenticação ou compressão); orçamento aceitável não definido.
- **Recomendação (proposta, não implementada):** em evolução futura, paginação de servidor **opt-in**, mantendo o array atual para quem não pedir. Preservar filtros de status e etapas; contadores globais (total, ativas, inativas, usados também no limite do trial) e total filtrado; busca combinada sobre título+slug como na tela; ordenação por título (collation pt-BR, numérica), etapas, status e atualização, com desempate estável; padrão atual quando não houver ordenação escolhida. Adaptar ou manter explicitamente os outros consumidores da lista completa: busca global (`Topbar.tsx`) e formulário/limite (`jornadas/Form.tsx`). Contrato atual inalterado.

### DOC04-A4 — Réplicas repetem varreduras dos schedulers; deduplicação não elimina custo — P2

- **Situação (ARQ-03, 2026-12-26):** prova **executada pelo mentor** em PG descartável, não reproduzida pelo executor: quatro rodadas, dois processos independentes por rodada, relógio fixo e barreiras para forçar a disputa; **OK**. 410 alertas de vencimento + 20 resumos de detratores; 4 tentativas de downgrade, 2 efetivações. E-mail por **stub local**: 5 tentativas, 2 chaves aceitas, nenhum envio sobreposto, cobrindo falha antes e depois do aceite, `ENVIANDO` stale e restart. Sem cruzamento entre tenants; tenant inicial da migration preservado; nenhum trabalho novo nos restarts após o retry. Script temporário, removido da branch.
- **Risco remanescente (scans):** mesmo ocioso, cada worker releu 410 campanhas no vencimento (15 queries) e 412 nos detratores (24 queries): a deduplicação evita efeito repetido, não o custo por réplica. Tempos da primeira rodada, incluindo barreiras: 45–48 ms (vencimento) e 30–37 ms (detratores); **p95 não medido**, sem prova para muitos tenants ou volume produtivo. **Entrega externa exatamente uma vez não provada:** a deduplicação por chave foi simulada no stub, nenhum envio real.
- **Recomendação:** manter a arquitetura atual e medir duração, consultas e atraso com volume representativo antes de usar múltiplas réplicas. Flags inalteradas em ambientes (ligadas só na memória dos workers da prova). A evidência e o critério abaixo são o registro da auditoria anterior à prova.
- **Evidência:** `server/src/index.ts:192–199` inicia jobs no processo. `services/trialAlertasScheduler.ts:24–31,140–150` lista TRIAL sem lote e busca destinatários por tenant; `reivindicarRegistro` (`54–84`) usa criação única/update condicional e envio tem chave idempotente (`112–125`). `services/downgradeScheduler.ts:30–42,119–151` lista todos os agendamentos completos e aplica update condicional aos snapshots. `services/notificacoesProdutorScheduler.ts:24–85,114–118` usa keyset/lotes e `createMany(skipDuplicates)`, mas cada réplica percorre o conjunto; flags desligadas impedem timer/I/O desse produtor.
- **Classificação/impacto:** execução por processo e scans confirmados; sobrecarga com múltiplas réplicas/muitos tenants é hipótese, número real de réplicas não verificado. Não foi demonstrado envio duplicado ou downgrade incorreto. A recuperação stale do envio depende também da garantia/janela do provider; não declarar exactly-once externo a partir de mutex local.
- **Menor passo/critério:** em ambiente descartável, executar dois workers com relógio fixo; simular retry, falha após envio e reinício. Registrar tentativas/efeitos, duração, consultas, tenants processados e atraso. Aceite: no máximo uma efetivação por snapshot, dedup de notificações e envio conforme garantia do provider, sem starvation e com ciclo menor que intervalo. Só então avaliar lotes nos jobs antigos ou claim/coordenação mínima no banco existente.
- **Não mudar:** não introduzir serviço distribuído/cron externo por princípio, confiar só em `executando`, remover claims/uniques/update condicional ou trocar dia civil de downgrade por instante UTC. Notificações estão desligadas por informação do mentor: risco de ativação/escala, não incidente atual; não generalizar esse estado para trial/downgrade.

### DOC04-A5 — Evidência de SQL melhorou; latência autenticada ponta a ponta continua pendente — P1 (medição)

- **Evidência:** `server/src/lib/jornadaResultados.ts:107–158` valida tenant e agrega no PG, reaplicando tenant por join; `controllers/dashboard.ts:316–344` retorna três contagens agregadas de usuários, após validação da campanha pelo chamador (`520–523`). Índices declarados: `schema.prisma:843–844,914–915,1130–1132,1385`. `requireAdminAuth.ts:67–79` carrega usuário/tenant/planos/permissões a cada request; um `include` Prisma não prova um único SELECT. `lib/metricasWidget.ts:108–110,158–179` observa apenas `/api/widget`, por processo/opt-in, e pode perder a última janela ociosa; não mede o painel autenticado.
- **Classificação/impacto:** lacuna de medição confirmada pelo baseline fornecido; gargalo dominante é hipótese. PERF-01: Brotli ativo; Render frio **23 s**, widget aquecido **0,36 s**; PG local aparência **6,7 ms/10 queries**, jornadas **15 ms/17 queries**. #299/#300 já publicados: funil **112→12,6 ms**; usuários distintos **33,3→11,7 ms**, **32.500→3 linhas**, em benchmark sintético. Nenhum desses números é tempo de API autenticada nem prova p95 produtivo.
- **Menor passo/critério:** completar TTFB real autenticado em missão autorizada, com cenário/dados/ambiente identificados, separando frio/quente, rede, auth, SQL, serialização e renderização. Registrar amostra, p50/p95, bytes, quantidade de queries e concorrência; estabelecer orçamento com PO. Obter plano de execução antes de novos índices ou refatoração de agregados. Medição não pode registrar cookie/token/PII.
- **Não mudar:** não reabrir #299/#300 como pendências, vender ganhos sintéticos como API, atribuir 23 s a SQL, propor desativar releitura de permissões ou contratar upgrade para resolver gargalo não isolado. Não ativar `WIDGET_METRICAS` por iniciativa documental.

### DOC04-A6 — Prova de integração, contratos e UX é por caminho, não pelo build — P2

- **Evidência:** `server/package.json:scripts.test` tem lista explícita; `controllers/campanhasAtivacaoConcorrencia.pgitest.ts:4–15,42–59` exige PG descartável, tem limpeza destrutiva e não entra no `npm test`. `web/package.json:scripts` não define runner de testes; build roda tsc/Vite/versionamento, não valida sintaxe do IIFE. `web/public/widget.js:presentationNovoContexto,reguaReiniciar,centralReiniciar` compartilha runtime/estado; `web/src/components/layout/Layout.tsx:28–47` compõe Sidebar/Topbar com overlay e breakpoints. `web/src/pages/jornadas/Index.tsx:6–14` reutiliza componentes; `web/src/types.ts` espelha contratos manualmente (guia frontend).
- **Classificação/impacto:** mecanismos/limites confirmados; não se conclui que testes existentes falham ou que não há integração. Drift de payload/RBAC, lifecycle e falha de foco/overflow são hipóteses sem browser/execução nesta missão. Modularidade de diretórios é útil, mas widget/controller ainda concentram responsabilidades; tamanho por si não justifica reescrita.
- **Menor passo/critério:** selecionar provas pelo próximo fluxo alterado: duas identidades/tenants e concessões RBAC via sessão HTTP; PG para rollback/último slot/retry; teste de contrato de regra/payload; sintaxe e VM do widget; browser em viewport estreito/amplo, teclado/foco, loading/erro/vazio e troca de identidade/contexto. Registrar quais suítes realmente rodaram e ambiente autorizado. Aceite: negativas cross-tenant e tetos de exclusão/importação preservados, sem regressão de contrato ou overflow no fluxo escolhido.
- **Não mudar:** não adicionar PG destrutivo à suíte curta, inventar cobertura percentual, criar unitários de markup, fundir tipos/pacotes ou modularizar todo widget antes de caracterizar comportamento. Preservar IIFE sem dependências, init, preview, cache/versionamento e componentes existentes.
- **ARQ-04, resultado informado pelo mentor:** 26 provas em PG real passaram: 13 da régua (`reguaFeedbackEntrega.pgitest`), 9 da Ajuda (`conteudoAjuda.pgitest`) e 4 da leitura MCP (`mcpReadFacade.integration`). Lacunas: Jornada sem prova PG; transporte/OAuth MCP, identidade final no widget, browser/UX e contratos dos demais fluxos fora desta seleção. A revisão foi dirigida e **não certifica segurança** nem encerra A6. A sanitização posterior dos logs de alerta de trial não é coberta por essas 26 provas. Para ela, o mentor informou que repetiu 4 rodadas ARQ-03 em PG descartável, OK (2 downgrades, 430 notificações, 5 tentativas/2 chaves no stub), com `ultimo_erro` fixo e logs sem o e-mail/token fictícios; 2472/2472 testes gerais e tsc passaram. Não houve envio real nem alteração de provider; registros antigos de `ultimo_erro` não foram reescritos. Script temporário retirado.

## Ordem proposta ao PO e limites

1. Autorizar a confirmação operacional **A1** e a medição **A5**; são decisões de coleta/validação, sem mudanças automáticas em produção.
2. **A2** corrigido e validado em PG descartável, publicação pendente; aproveitar **A6** para prova do fluxo, sem abrir programa de reescrita.
3. Medir **A3** contra volume/plano realista; só priorizar paginação/índice se orçamento ou projeção demonstrada justificar.
4. Validar **A4** antes de aumentar réplicas ou ativar produtores; aplicar **A6** como critério de entrega de cada mudança, incluindo UX quando tocada.

Leitura/edição documental apenas. Sem comandos, Git, testes, browser, banco, rede, `.env`/segredos, configuração, Render ou ESIG. Sugestões acima não autorizam execução. Evidências operacionais e benchmarks foram recebidos, não reproduzidos. Histórico abaixo não é uma segunda lista de prioridades atuais.

## Histórico — DOC-005 (base 9dcc9f8)

### Escopo e classificação históricos

Leitura estática do `origin/main` SHA `9dcc9f8`. “Confirmado” descreve condição/capacidade no código, não ocorrência de incidente. Nenhuma exploração, consulta ou execução foi feita.

## Achados históricos — não são prioridades atuais

A classificação antiga de R1 como P0 preventivo não indica incidente atual; DOC-04 preserva a obrigação de validar pai/tenant e a prova negativa em A6. A generalização de R6 sobre ausência de DB/HTTP foi superada pela integração dirigida descrita acima.

### R1 — Isolamento das tabelas filhas depende do pai

- **Evidência:** schema `server/prisma/schema.prisma` define filhas sem `tenant_id`; AGENTS requer validar o pai antes de consultar por ID.
- **Impacto:** potencial leitura/alteração cross-tenant.
- **Condição:** query/controller futuro omite filtro/validação. Nenhuma rota vulnerável foi confirmada nesta missão.
- **Prioridade proposta:** P0 para qualquer alteração de controllers/rotas.
- **Recomendação:** revisão por endpoint e teste de autorização apropriado.
- **Status:** risco potencial arquitetural.

### R2 — Escritas públicas do widget

- **Evidência:** CORS aberto em `/api/widget/*` (`server/src/index.ts`); há POST/PATCH em `server/src/routes/widget.ts`.
- **Impacto:** spam/ruído de eventos e carga; aberto por necessidade de embed.
- **Condição:** qualquer origem pode tentar chamadas; proteção de CDN/proxy não foi examinada.
- **Prioridade proposta:** P1.
- **Recomendação:** responsável infra confirma rate limits, quotas e monitoramento sem quebrar integrações.
- **Status:** superfície pública confirmada; abuso não confirmado.

### R3 — CORS administrativo com configuração ausente

- **Evidência:** `server/src/index.ts` usa `origin: true` se `CORS_ORIGINS` não está definida e habilita credenciais.
- **Impacto:** origens cross-site podem iniciar requests com cookies, sujeito às demais proteções do browser/cookie/auth.
- **Condição:** variável ausente em deployment cross-origin; configuração real desconhecida.
- **Prioridade proposta:** P1 para validação de release.
- **Recomendação:** confirmar env e considerar fail-fast em produção via processo aprovado.
- **Status:** comportamento confirmado; exposição operacional depende de configuração.

### R4 — Cache immutable requer versão consistente

- **Evidência:** `widget.js` immutable por ano, loader injeta `?v=`, version resolver tem fallback timestamp. Dockerfile e build script geram hash.
- **Impacto:** cliente pode reter código antigo ou URL/version divergente durante rollout.
- **Condição:** pipeline não usa artefato determinístico em todas as réplicas. Pipeline Quark externa não foi examinada.
- **Prioridade proposta:** P1 em release.
- **Recomendação:** validar URL do loader e conteúdo em cada deployment.
- **Status:** risco potencial; código de versionamento presente, publicação preventiva Missão 015 não confirmada.

### R5 — Contratos documentais legados

- **Evidência:** `campaigns-only-contracts.md` descreve Bearer, enquanto API usa cookie; documentos antigos também tiveram afirmações incorretas sobre AparenciaWidget e fallback Quark.
- **Impacto:** agente pode implementar com base em contrato obsoleto.
- **Condição:** usar guia histórico sem consultar índice/código.
- **Prioridade proposta:** P1 documental.
- **Recomendação:** manter status dos guias e atualizar após confirmar finalidade/PO.
- **Status:** divergências históricas confirmadas; algumas instruções já corrigidas em AGENTS/CLAUDE.

### R6 — Cobertura sem DB/HTTP/infra

- **Evidência:** testes server usam funções puras, estáticos e VM; lista em `server/package.json`; sem DB/HTTP vivo pela convenção.
- **Impacto:** falha de integração real pode escapar.
- **Condição:** mudança que depende de query Prisma, cookie/CORS, provider ou rollout.
- **Prioridade proposta:** P2.
- **Recomendação:** mapear smoke/integration test seguro por área antes de liberar.
- **Status:** limite de cobertura confirmado; bug escapado não confirmado.

## Atualização GitHub DOC-005 — histórica

PR #203 integrou aliases `perfil`/`estado` e correção de digitação ao `origin/main` `9dcc9f8`. Corrige a base DOC-001, mas não comprova deploy. Ver [`historico-problemas.md`](historico-problemas.md).

## Limitações históricas

Riscos são condicionais; não houve teste dinâmico, inspeção de secrets/config, DB ou serviços externos.
