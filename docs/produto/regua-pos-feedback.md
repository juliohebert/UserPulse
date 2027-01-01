# Régua pós-feedback — in-app e evolução multicanal

Status DOC-02, base `a983280`: configuração API/UI, enqueue transacional, entrega in-app e resultados implementados (REG-03/04/05/08). **In-app desligado**, e-mail/WhatsApp sem ativação, conforme mentor em 26/12/2026; ver [registro operacional](../README.md#base-e-escopo). Não houve leitura de ambiente, envio ou teste nesta revisão.
Código: `server/src/lib/reguaFeedback*.ts`, `controllers/reguaFeedback.ts`, `controllers/widget/regua.ts`, `routes/reguaFeedback.ts`; `web/src/pages/regua/` e `web/public/widget.js`. Modelos `ReguaFeedbackRegra`/`ReguaFeedbackEntrega`; migrations de fundação e claim preservadas.

## Estado atual e leitura rápida

- Ativação IN_APP exige `REGUA_FEEDBACK_ENABLED === 'true'`; primeira regra ativada grava opt-in do tenant. Entrega ainda depende de identidade/elegibilidade; o widget só habilita pela resposta real da aparência, não pelo cache. Default off não prova o valor de outro ambiente.
- Configuração e resultados: REG-03/08 abaixo. Runtime: REG-04/05a/05b. Claim não é exibição; ack conta tentativa; resposta complementar não modifica Feedback/NPS original.
- EMAIL (REG-06B, seção 10): implementado e **desligado por padrão**; exige flag, provider, segredo, `APP_URL` e, por usuário, comprovação e consentimento. WHATSAPP indisponível. Frases abaixo que tratam e-mail como futuro são históricas.
- As seções numeradas preservam a evolução REG-02 em diante. Onde o desenho inicial foi superado, a nota histórica indica a implementação posterior. Testes citados são fontes de evidência, não resultados executados na DOC-02.

## 1. Sequência histórica de sprints

Plano original: REG-03 config (API+UI) → REG-04 enqueue transacional no gravar-feedback → REG-05 in-app → REG-06 e-mail → REG-07 WhatsApp → REG-08 indicadores. Estado atual: 03/04/05/08 implementados; 06/07 não ativáveis. A ordem original não significa liberação de todos os canais.
Cada canal é independente: nenhuma entrega chama provider de outro canal, e a campanha não conhece a entrega.

## 2. Regra (por campanha NPS)

- Notas inteiras 0–10, faixa `nota_min..nota_max`; público `SEM_OBSERVACAO` (padrão) ou `TODOS_DA_FAIXA`; mensagem em texto simples (1–500, sem HTML/controle).
- Atraso 0–7 dias (padrão 60 min); validade 1–720 h (padrão 168 h); tentativas 1–3 (**padrão 1; máximo conservador 3**); retentativa só após 60 min e nunca além da validade.
- `prioridade` 0–1000 (padrão 100). Sobreposição: UMA abordagem por feedback, escolha determinística: maior prioridade → regra mais antiga → menor id. `unique(feedback_id)` na entrega garante uma só, mesmo com enqueue concorrente (`INSERT … ON CONFLICT DO NOTHING`).
- Status padrão `RASCUNHO` (`ATIVA`, `PAUSADA`). Um canal por regra na v1 (`IN_APP`, `EMAIL`, `WHATSAPP`); fallback/sequência entre canais é futuro e, quando existir, será "próximo canal só se o anterior expirou sem resposta" (nunca envio triplo).
- Canais externos: o banco valida só o enum (sem CHECK status⇒canal, para não exigir DDL a cada canal). A **capacidade do canal** é regra de serviço, fail-closed (`canalAtivavel`, atualmente só `IN_APP`). EMAIL/WHATSAPP não ativam; o desenho futuro exige provider configurado **e** consentimento confirmado e contato **verificado no servidor**. E-mail/telefone vindo do browser (widget) nunca é autoridade. Nenhum nome/e-mail/telefone é guardado nestas tabelas.

## 3. Entrega (registro por feedback)

- Criada na MESMA transação do `feedback.create` (REG-04), só se `selecionarRegra` escolher uma regra; sem varredura de usuários/campanhas.
- Identidade in-app = tenant + `sistema` + `usuario_id` (ambos não vazios; `sistema` copiado de `Feedback.sistema`, NOT NULL). O A5 não prova identidade externamente.
- Snapshot na criação: canal, `publico`, mensagem, `max_tentativas`, `regra_versao`, `sistema`. A decisão (`situacaoEntrega`) lê o `publico` da entrega, nunca o filtro editado da regra.
- Retentativa: `ENTREGUE` sem resposta pode ser reentregue enquanto houver tentativas e validade (`ENTREGAVEL` após `disponivel_em` reprogramado). `ESGOTADA` = não entregar de novo, mas a resposta continua aceita até `expira_em` (`aceitaResposta`); só a validade expira a entrega.
- **Entrega real ≠ consulta.** Ser "entregável" é só elegibilidade. Exibição só conta (`tentativas`, `primeira_entrega_em`, `ENTREGUE`) após CONFIRMAÇÃO real. O desenho inicial de reserva com lease foi implementado em REG-05a/b abaixo (claim atômico, ack e resposta); confirmação por provider externo permanece futura. Editar a regra não muda o snapshot já enfileirado (a edição de conteúdo incrementa `versao`).
- **Pausar** impede entrega por LEITURA do status da regra (`situacaoEntrega` → `PAUSADA`); sem UPDATE em massa. Reativar retoma as pendentes ainda dentro da validade.
- Tempo: `disponivel_em` = resposta + atraso (agendada); `primeira_entrega_em` = quando o usuário de fato viu (voltou ao sistema) — campos distintos. `expira_em` = disponível + validade; expiração é idempotente (marcar `EXPIRADO` quando lida vencida), sem cron.
- `SEM_OBSERVACAO`: se o usuário comentar depois (observação posterior na campanha), a entrega é cancelada na leitura (`CANCELAR_COM_OBSERVACAO`).
- Resposta complementar em `resposta_texto` (≤2000) da própria entrega: **separada do Feedback original**, não altera NPS/métricas; o usuário nunca vê notas anteriores.
- Sem PII de contato copiada. Só `usuario_id` (identificados). Anônimo (sem `usuario_id`) nunca gera entrega, nem in-app.
- Estados: `PENDENTE → ENTREGUE → RESPONDIDO`, ou `EXPIRADO`/`CANCELADO`.

## 4. Integridade e índices

- Entrega → regra por chave composta `(regra_id, tenant_id)` (unique `(id, tenant_id)` só na tabela NOVA): a entrega não pode ter tenant diferente da regra. Entrega → `feedbacks` FK com `ON DELETE CASCADE` (apagar o feedback apaga o follow-up; histórico segue a FK). Regra → campanha `CASCADE`.
- Invariantes validadas na aplicação (não dá para impor sem indexar tabela antiga, decisão deliberada): regra.tenant == campanha.tenant (REG-03) e `usuario_id`/campanha da entrega == do feedback (REG-04, mesma transação). Nenhum índice novo em `campanhas`/`feedbacks`.
- Índices: regra `(campanha_id, status)` (busca no enqueue, 1 consulta por feedback) e `(tenant_id, campanha_id)` (listagem admin); entrega `(canal, estado, disponivel_em)` (fila "devida" para worker multitenant, REG-06/07; tenant só como filtro quando preciso), `(tenant_id, sistema, usuario_id, estado, disponivel_em)` (in-app por identidade, REG-05) e `(regra_id)` (cascata/relatórios).
- CHECKs: faixa, limites, enums (regra e entrega), `publico`, mensagem, usuário e sistema não vazios, tentativas ≤ máximo, janela `expira > disponível`, e resposta: `RESPONDIDO` exige horário e texto não vazio (trim, ≤2000); qualquer outro estado não tem texto nem horário. Nada disso toca NPS.

## 5. In-app (REG-05) e limites

- Só identidade já existente (tenant + sistema + `usuario_id` identificado). **A5**: o limite de exibição simultânea/ordem do widget continua valendo; a régua entra como candidata e não muda regras atuais. Histórico REG-02: considerou reaproveitar candidatas; REG-05b adotou endpoint próprio somente em oportunidade ociosa do coordenador, com throttle e sem polling.
- Com a flag ligada e feedback elegível, enqueue lê regras indexadas e insere no máximo uma entrega (REG-04); claim/ack/resposta têm custo próprio (REG-05). REG-08 implementa indicadores, não limpeza: retenção continua proposta pendente, sem cron de remoção.

## 6. Decisões em aberto (recomendação)

Pendentes de aprovação do PO (nada é apagado até decidir):
1. Política de retenção das entregas finalizadas (sugestão: 90 dias; hoje não há limpeza).
2. Texto ao usuário "por que estou vendo isto" (sugestão: copy fixa neutra, sem citar a nota).
3. Fallback/sequência entre canais (sugestão: adiar até REG-06/07 estarem estáveis).

## 6b. REG-03 — configuração API e UI

- `/api/regua-feedback` (`routes/reguaFeedback.ts`, `controllers/reguaFeedback.ts`), montada atrás de `requireAdminAuth` + `requireAcessoOperacional`. RBAC próprio, independente de Campanhas ([rollout](../arquitetura/multi-tenant.md#permissão-própria-da-régua--rollout-em-duas-etapas)): `GET` = REGUA_FEEDBACK/VISUALIZAR, incluindo o seletor mínimo `GET /campanhas` deste router (elegíveis ou já com regra; sem paginação); `POST`/`PUT` = `requireEscritaConteudo('REGUA_FEEDBACK')`; escrita também respeita `motivoBloqueioEscrita` do tenant. Sem `DELETE` (pausar; histórico preservado).
- Endpoints: `GET /` (paginado, filtro `campanha_id`, devolve `capacidades`), `GET /:id`, `POST /` (campanha NPS com feedback habilitado do tenant; **sempre RASCUNHO**), `PUT /:id` (exige `versao`; campanha imutável; `UPDATE … WHERE versao` → 409 em conflito; cada edição incrementa `versao`). Tenant vem da sessão, nunca do body; tudo é escopado por `tenant_id`; regra de outro tenant = 404.
- Pausa explícita: `PUT` com SÓ `{status:'PAUSADA', versao}` pausa sem depender da campanha (que pode ter virado CSAT/sem feedback) nem da flag, sem mexer em outros campos (mesmos guards de tenant/escrita/versão). Qualquer outro conteúdo no corpo segue o caminho validado. `pagina` (1–100000), `limite` (1–100) e `versao` (1–2147483646) fora da faixa dão 400. O UPDATE condicional devolve a linha salva atomicamente (`updateManyAndReturn`).
- Validação única em `lib/reguaFeedback` (`aplicarCorpoRegra` + `validarRegraFeedback`). Capacidade: in-app só ativa com `REGUA_FEEDBACK_ENABLED=true` (padrão desligado); EMAIL/WHATSAPP **nunca** ativam (podem ser salvos como RASCUNHO/PAUSADA). Configuração é distinta do enqueue/entrega descritos adiante.
- UI implementada em `/regua-feedback`, módulo REGUA_FEEDBACK (`web/src/pages/regua/ReguaFeedback.tsx`, rota lazy em `web/src/App.tsx`), com configuração/capacidades e resultados. A proposta original de UI em PR separado foi superada; presença da tela não significa envio ou flag ligada.
- Concorrência (CONS-02G): os 409 das duas formas de `PUT` trazem `codigo: 'EDICAO_CONCORRENTE'` e o mesmo texto de antes em `erro`. Na edição, versão já velha responde 409 logo após o 404, antes das validações de conteúdo/estado; o `UPDATE … WHERE versao` continua sendo a garantia. `versao` inválida segue 400. A UI também reconhece o 409 sem código com o texto legado exato (janela de deploy).
- UI na escrita (`utils/reguaFeedback.ts`): o editor guarda a regra como foi aberta; com formulário aberto, operação em andamento ou lista não lida, Nova regra/Editar/Pausar ficam bloqueados; Resultados (que sai da tela) só fica bloqueado com formulário aberto, operação em andamento, pausa incerta ou lista a revisar. Conflito preserva o rascunho e só recarrega após confirmação. Pausa pede confirmação. Envio sem resposta nunca é repetido automaticamente: edição e pausa conferem a regra por id; criação não volta a enviar pelo mesmo formulário e exige revisar a lista antes de outra. `POST` não tem chave de idempotência, então a duplicata por resposta perdida depende dessa revisão humana. Validação do mentor: 2.647 testes na suíte do servidor, 3.072 na suíte completa, 12 provas PG de configuração e 25 de regressão de enqueue/entrega/resultados em bancos descartáveis, build e tipos aprovados. Chrome real em 390/820/1366 px: conflito, rascunho protegido, confirmação, GET falho, edição e pausa incertas, criação sem reenvio (um único rascunho) e acesso de leitura. No celular também foram testados falha na conferência da pausa e atalho + Novo.

## 6c. REG-04 — enqueue transacional

- `lib/reguaFeedbackEnqueue.ts` (`enfileirarReguaPosFeedback`), chamado uma vez em `registrarFeedback` (`widget.ts`) com o MESMO `tx` do `feedback.create`, após a conclusão de etapa. Resposta HTTP, Jornada, janela de reexibição e métricas não mudam.
- Flag `REGUA_FEEDBACK_ENABLED` desligada (padrão): retorna antes de qualquer consulta (zero consultas extras; só a leitura da env). Ligada: elegibilidade em memória (NPS com nota, `usuario_id` e `sistema` não vazios/whitespace do feedback persistido, contexto ≠ `SUPER_USUARIO`; não roda para always-show/QA nem contexto de Jornada) → UMA consulta de regras ATIVAS IN_APP da campanha/tenant (também exige `campanha.tenant_id` = tenant, contra `tenant_id` denormalizado incoerente; custo proporcional ao nº de regras ativas da campanha, não O(1); sem quota até decisão do PO) → `selecionarRegra` (REG-02) → `createMany({ skipDuplicates })` com unique `feedback_id` (no máximo 1 entrega, mesmo concorrente). Snapshot de regra/versão/canal/público/mensagem/tentativas; `disponivel_em`/`expira_em` a partir de `feedback.criado_em`. Sem nome/e-mail/telefone.
- EMAIL/WHATSAPP não são enfileirados (sem capacidade real). Sem provider, rede, cron ou entrega no tx; claim/lease/ack são a etapa separada REG-05 abaixo.
- Atomicidade: com a flag ligada, falha inesperada do enqueue propaga e faz **rollback do tx inteiro, feedback incluso** (erro não é escondido; resposta 500 existente). Com a flag desligada nada disso ocorre.
- Prova PG dirigida: `lib/reguaFeedbackEnqueue.pgitest.test.ts` (banco `reg04_descartavel`, fora do `npm test`).

## 6d. REG-05a — claim/ack/resposta in-app (backend; widget em REG-05b)

- Opt-in: `Tenant.regua_feedback_optin` (default false), ligado (sticky) na MESMA transação da primeira ativação de regra IN_APP (flag global já exigida). Chega pelo SELECT que `resolverTenantPublico` já faz; `GET /api/widget/aparencia` ganha `regua_feedback: true` só com flag global E opt-in (sem query nova; demais clientes recebem o JSON de sempre).
- Endpoints públicos (`POST /api/widget/regua/proxima|exibida|resposta`, `controllers/widget/regua.ts`): flag global off, usuário QA (`USERPULSE_ALWAYS_SHOW_USER_IDS`, checado ANTES de resolver o tenant, sem DB), tenant inválido ou sem opt-in → `proxima` 204 e `exibida`/`resposta` 404 genérico (204 diria falsamente que registrou); flag off e QA sem consulta. Body: `public_key`, `sistema`, `usuario_id` (+ `claim_token`, `resposta`). Resposta de `proxima`: só `mensagem` (estática da regra), `claim_token`, `claim_expira_em`; nunca ids, nota ou PII.
- Token/lease: token aleatório de 32 bytes (base64url); só o SHA-256 vai ao banco (`claim_hash`). `proxima` faz o claim num único UPDATE (`FOR UPDATE SKIP LOCKED`) com tenant+sistema+usuário, canal IN_APP, estado PENDENTE/ENTREGUE, janela, tentativas < máximo, lease livre e regra ATIVA; no máximo 3 candidatos por chamada. Lease de 120 s; expirado, outra aba (ou a mesma) pode reivindicar de novo e o token antigo perde validade.
- Uma reserva por identidade: o claim roda numa transação com lock advisory não bloqueante por tenant+sistema+usuário (concorrente recebe 204) e só reserva se nenhuma entrega da identidade tem lease ativo; outras identidades não se bloqueiam.
- Exibição: consultar NÃO conta. `exibida` (ack) só vale com lease vigente, regra ATIVA, validade e tentativas disponíveis; incrementa `tentativas` uma única vez por claim, marca ENTREGUE, reprograma `disponivel_em` (+60 min) se ainda há tentativas e validade (`proximaDisponibilidade`) e guarda o hash do token em `claim_acks` (máx 3). Repetir o ack de um token já confirmado é idempotente.
- Resposta: só com o token de uma exibição confirmada (`claim_acks`), entrega ENTREGUE e dentro da validade (`aceitaResposta`), mesmo com regra pausada ou novo claim não confirmado; token apenas reservado não responde; consumo atômico, uma vez; fica em `resposta_texto` (texto simples ≤ 2000), sem tocar Feedback/NPS. Pausar/expirar/esgotar impede nova exibição; SEM_OBSERVACAO cancela se há observação posterior do mesmo usuário/campanha/sistema (checada só no candidato).
- Limitações: identidade é a informada pelo widget (A5 adiado, não é prova); e-mail/WhatsApp seguem fora. Estado operacional conhecido é o do resumo datado, sem generalização para outros ambientes.
- Prova PG dirigida: `lib/reguaFeedbackEntrega.pgitest.test.ts` (banco `reg05a_descartavel`, fora do `npm test`).

## 6e. REG-05b — widget in-app (`web/public/widget.js`)

- Gate: SOMENTE a resposta real de `GET /api/widget/aparencia` com `regua_feedback === true` (chamada `reguaDefinirCapacidade` no `.real` do init). O cache local de aparência guarda só cor/logo, nunca esta flag; sem a flag (ou com falha de rede) o widget não faz nenhuma chamada da régua.
- Fora do escopo (nenhuma chamada): sem `usuario_id`/`public_key`/`sistema`, modo slug, preview/gravador, `usuario_tipo` = `SUPER_USUARIO`. Elegibilidade é revalidada na resposta e na abertura (ex.: `SUPER_USUARIO` surgido depois).
- Avaliação inicial: só busca depois que o `init()` iniciou as coletas de campanha/tour (fim do callback de `tourRetomarSeHouver`); a aparência pode resolver antes e nunca disputa com a retomada. O item entra na fila com `validoAte` = validade do lease.
- Contexto: mudança efetiva (identidade, URL ou contexto) invalida a busca em voo e fecha o modal SEM drenar a fila antes das novas coletas; `updateContext`/URL redundantes (mesma assinatura) preservam o modal e o texto digitado, sem piscar; assinatura inconclusiva fecha por segurança. Re-init redundante com modal da régua aberto é no-op (guard do `init()`); troca real de identidade/config descarta tudo.
- Intervalo: sem polling nem timer periódico. A busca (`POST /api/widget/regua/proxima`) só ocorre quando o coordenador fica ocioso (`presentationDrenar`: sem item ativo/pendente, sem coleta, sem modal/timer de campanha, tour, jornada ou destaque), no máximo 1 por janela de 60 s POR IDENTIDADE (mapa só em memória, sem storage, limitado a 20 identidades recentes: A→B→A mantém a janela de A e não cresce indefinidamente; o throttle sobrevive a re-init; outra identidade não é limitada). Aba oculta (`document.hidden === true`) não busca nem abre (logo nenhum ack invisível); sem listener/polling, a próxima oportunidade é o próximo ocioso do coordenador; disabled/não-opt-in não geram nenhum request.
- Rede: cada POST tem um único timeout pontual (10 s, `AbortController` quando existe), sem polling; request pendurado resolve como falha, libera a busca e nunca deixa o modal travado.
- Prioridade: item `regua:feedback` na classe 9 (abaixo de tudo); só abre se ainda estiver livre (`validar`); ação manual prioritária (`presentationAssumirFoco`) fecha o modal; navegação real também.
- Modal próprio (`up-widget-root`/`up-modal`, `role="dialog"`), mensagem sempre via `textContent`, resposta até 2000. O ack (`/exibida`) só é enviado DEPOIS de inserir o modal (consultar/claim não conta); com falha de rede há até 2 novas tentativas, e 404/falha persistente fecham sem travar a fila. O envio (`/resposta`) só habilita após o ack 204, NÃO depende mais do lease de 120 s (o backend aceita até a validade da entrega; 404 mostra "mensagem não disponível"), ocorre uma vez; no sucesso agradece e fecha sozinho após 1500 ms (timer único, só se a mesma instância ainda estiver aberta, limpo ao fechar), reliberando o foco (duplo clique ignorado), preserva o texto em erro e permite nova tentativa manual. Token e identidade são os capturados no claim e nunca vão a storage ou log.
- Limitação A5: a identidade (`sistema` + `usuario_id`) é a informada no `init()` do host; o widget não a comprova e a mensagem é a estática da regra (sem nota, comentário ou PII).

## 6f. REG-08 — resultados por régua (somente leitura)

- API (REGUA_FEEDBACK `VISUALIZAR`; tenant sempre da sessão; regra de outro tenant = 404): `GET /api/regua-feedback/:id/resumo` e `GET /api/regua-feedback/:id/respostas?cursor=`. Código: `lib/reguaFeedbackResultados.ts`, `controllers/reguaFeedback.ts`, UI `web/src/pages/regua/ReguaResultados.tsx` (rota `/regua-feedback/:id/resultados`, guard `REGUA_FEEDBACK:VISUALIZAR`; seleção explícita da regra, sem requisição por linha, sem polling). Sem migration (usa o índice `regra_id`), sem consulta no widget, sem tocar Feedback/NPS.
- Resumo: UMA agregação SQL parametrizada (`tenant_id` + `regra_id`, um único `agora`), sem carregar linhas. Cinco grupos de situação, exclusivos, somam o total: aguardando exibição (PENDENTE, nunca exibida, válida), aguardando resposta (ENTREGUE válida), respondidas, canceladas (só estado CANCELADO: pausar a regra NÃO cancela) e expiradas (EXPIRADO, ou PENDENTE/ENTREGUE com `expira_em <= agora`). Sobrepostas (rotuladas na UI, não somam): exibidas (cumulativa por `primeira_entrega_em`, qualquer estado) e esgotadas (subconjunto de aguardando resposta com `tentativas >= max_tentativas`; ainda aceitam resposta até a validade).
- Respostas: `id`, `canal` (da entrega), `mensagem` (snapshot), `resposta_texto`, `respondido_em`; cursor estável `(respondido_em, id)` decrescente, página de 50; sem token ou hash.
- Origem (REG-06, pedido do PO): só com `CAMPANHAS:VISUALIZAR`, além da Régua (mesma regra do dashboard/CSV, SAAS-004); sem isso o campo `origem` nem é enviado nem consultado. `origem` traz nota/escala do Feedback original, `nome` e `identificador` informados pelo host (A5: não comprovam a pessoa) e `email_envio`, só no canal EMAIL, quando a comprovação ainda atesta o endereço (tenant+sistema+usuário, versão, credencial, consentimento), o hash é o do envio e não há opt-out. Flag e piloto de envio não afetam a leitura. Feedback que não bata com a entrega: `origem: null`. `nome` com `@` não é enviado (endereço não verificado; a tela usa o ID). `GET /api/regua-feedback/campanhas` inclui `titulo` e `sistema` só com `CAMPANHAS:VISUALIZAR`.
- Tela: quatro cartões principais (agendadas, aguardando envio/exibição conforme o canal atual da regra, aguardando resposta, respondidas) e linha secundária (enviadas/exibidas, expiradas, canceladas, esgotadas); mensagem da régua recolhida em cada resposta.
- REG-06 (e-mail) e REG-07 (WhatsApp) permanecem DESABILITADOS: não há contato verificado nem consentimento para follow-up de NPS (`usuario_email`/`telefone_contato` vêm do host/browser e não provam titularidade) e o WhatsApp não tem provider; sem compra nem envio. Reabrir só por decisão do PO com fonte verificada, consentimento e opt-out.
- Prova: `lib/reguaFeedbackResultados.pgitest.test.ts` (PG `reg05a_descartavel`: contagem, expiração, isolamento, cursor/paginação); sem unitário próprio (a regra está na SQL).

## 7. Testes

Unitários da regra pura (`src/lib/reguaFeedback.test.ts`); testes PG dirigidos de configuração, enqueue, entrega e resultados são referenciados nas respectivas seções. Os PG citados ficam fora do `npm test` e exigem banco descartável autorizado; testes do widget usam VM. Não executar a partir deste guia sem inspecionar efeitos e escopo. Nenhum teste foi executado na DOC-02.

## 8. REG-06 — e-mail: diagnóstico e desenho mínimo (base `f5c32cc`; histórico — a base de confiança está na §9, que prevalece sobre o desenho abaixo)

### Por que não há envio

- **Contato:** não há fonte confiável do usuário final. `usuario_id`/`usuario_email`/`telefone_contato` chegam do browser com a `public_key`; não existe API servidor-servidor para contatos, credencial por tenant/sistema nem contexto assinado pelo host. `AdminUser.email` não tem marca de verificação e não é o usuário final (o onboarding interno deriva a identidade no servidor, só para admins do painel). O token de telefone prova autoria do feedback, não posse de contato.
- **Disparo:** contato verificado não basta. Quem tem a `public_key` pode gravar feedback com o `usuario_id` de outra pessoa (A5), provocar e-mail ao contato verificado dela e ter a resposta atribuída ao feedback forjado.
- **Consentimento:** não há registro nem opt-out por tenant+sistema+usuário.

Toda saída exige trabalho no **servidor do host**; o widget sozinho não resolve.

### Decisões que bloqueiam a implementação (PO)

1. Titularidade: aceitar a atestação do host autenticado (recomendado se o host já confirma e-mail) ou confirmar pelo UserPulse (double opt-in, só para endereço recebido servidor-servidor).
2. Disparo: identidade assinada pelo servidor do host e repassada ao `init()` (recomendado) ou aceitar o risco A5 com limite de frequência por destinatário e texto neutro.
3. Texto/base do consentimento, frequência máxima, retenção dos contatos e se o opt-out pode ser revertido (recomendado: nunca pela integração).
4. Quem gera, rotaciona e revoga a credencial (RBAC) e qual remetente/domínio usar.

### Desenho mínimo (após as decisões)

- **Integração:** credencial por tenant+sistema (só hash no banco, exibida uma vez); `PUT`/`DELETE /api/integracao/contatos/:usuario_id` com e-mail, finalidade, versão do texto e data do consentimento. Tenant e sistema vêm da credencial, nunca do corpo. A identidade assinada exige chave própria de assinatura, nunca a `public_key`.
- **Migration aditiva:** credencial e contato (`unique(tenant_id, sistema, usuario_id)`, consentimento, opt-out). Contato não é copiado para a entrega nem lido do Feedback.
- **Enqueue:** `regua_feedback_entregas` serve de outbox; `capacidades.EMAIL` calculada por feedback (sem contato/consentimento, a seleção cai na regra in-app elegível). `unique(feedback_id)` continua garantindo uma abordagem.
- **Worker:** mesmo padrão `setInterval` dos schedulers; claim por `claim_hash`/`claim_expira_em` com `FOR UPDATE SKIP LOCKED`, índice `(canal, estado, disponivel_em)`. Recheca sob o claim: flag, tenant, regra ATIVA, validade, observação posterior, consentimento e opt-out.
- **Tentativas:** contar antes de chamar o provider; sucesso grava `primeira_entrega_em` (aqui "aceito pelo provider") e não reenvia; falha reprograma em 60 min. `Idempotency-Key` = `regua:<entrega_id>`, com corpo idêntico entre tentativas (token derivado por HMAC, não aleatório). Envio ambíguo com mais de 23 h não é repetido, assumindo validade de 24 h da chave no Resend (confirmar na documentação ao implementar).
- **Resposta e opt-out:** link para página própria com token no fragmento da URL (fora de logs de acesso); abrir não altera nada (scanners de e-mail), só o `POST`. Opt-out continua válido após resposta/expiração. E-mail sem nota, observação ou identificador; logs só com id da entrega e código fixo.
- **Ativação:** `REGUA_FEEDBACK_EMAIL_ENABLED` desligada por padrão, provider configurado, opt-in do tenant e consentimento; nenhum basta sozinho. Ajustar o rótulo "exibidas" dos resultados (REG-08) para e-mail.
- **Provas exigidas:** provider falso; isolamento entre tenant/sistema; opt-out antes do envio; dois workers concorrentes (PG descartável); retentativa e expiração.

## 9. REG-06A — base de confiança (o envio está na §10)

Direção do mentor: integração **opcional**, servidor-servidor. Flag `REGUA_FEEDBACK_EMAIL_ENABLED` (padrão desligada): endpoint e geração de credencial respondem 404 e o feedback ignora `comprovacao` (revogação e opt-out continuam valendo). In-app não depende disto.
Código: `server/src/lib/reguaIdentidade.ts`, `controllers/reguaIdentidade.ts`; migration aditiva `20270105120000_add_regua_identidade`.

Prova PG dirigida (restrições, locks e concorrência): `server/src/lib/reguaIdentidade.pgitest.test.ts`, fora do `npm test`, só no banco local `reg06_descartavel` já migrado.

### Credencial (painel)

`POST` / `DELETE /api/sistemas/:id/credencial-integracao`: RBAC de escrita de CONFIGURACOES; tenant da sessão. `POST` devolve `{ segredo }` uma única vez (só o SHA-256 é gravado) e substitui a anterior na hora, sem sobreposição; respeita o bloqueio comercial. `DELETE` revoga e não exige flag nem passa pelo bloqueio comercial (montado antes de `requireAcessoOperacional`). `GET` (mesmo RBAC, atrás de `requireAcessoOperacional`) devolve `{ habilitado, envio_disponivel, integrado, criada_em }`; tela no modal de edição do sistema.

### Endpoint único do host

`POST /api/integracao/identidade`, `Authorization: Bearer <segredo>`, sem CORS. Tenant e sistema vêm da credencial. 600 chamadas/min por sistema e por processo.

| Corpo | Resposta |
|---|---|
| `{ usuario_id, email, email_verificado: true, consentimento: { versao, em } }` | 200 `{ comprovacao, expira_em }` (10 min, uso único); 200 com `null` se o endereço fez opt-out no tenant |
| `{ usuario_id, revogar: true }` | 204; apaga o e-mail e invalida as comprovações da identidade |

400 atestação incompleta ou `em` no futuro (tolerância 5 min); 401 credencial inválida, sistema inativo ou tenant sem acesso público; 409 atestado anterior à última revogação ou ao aceite gravado, ou com a mesma data e e-mail/versão diferentes. `consentimento.em` é a data do aceite no host (não a da chamada); trocar o e-mail ou reconsentir exige data nova.

Troca de e-mail, de `consentimento.versao` ou revogação invalida as comprovações anteriores da identidade, pendentes e já consumidas. Só renovar a data não invalida.

`usuario_id` é o mesmo texto enviado ao `init()`, e o `sistema` do `init()` precisa ser o `identificador` do sistema da credencial.

### Integração futura no host

```js
// Backend do host (o segredo nunca vai ao browser). Usuário, e-mail e consentimento saem da SESSÃO do host,
// nunca de parâmetro enviado pelo browser.
app.post('/userpulse/comprovacao', exigirLogin, async (req, res) => {
  const u = req.usuario
  if (!u.emailVerificado || !u.aceiteEmailEm) return res.json({ comprovacao: null })
  const r = await fetch(`${USERPULSE_URL}/api/integracao/identidade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.USERPULSE_SEGREDO}` },
    body: JSON.stringify({ usuario_id: String(u.id), email: u.email, email_verificado: true, consentimento: { versao: '1', em: u.aceiteEmailEm } }),
  })
  res.json(r.ok ? await r.json() : { comprovacao: null })
})

// Browser
UserPulse.init({ /* ...config atual... */
  comprovar_identidade: () => fetch('/userpulse/comprovacao', { method: 'POST' }).then(r => r.json()).then(j => j.comprovacao),
})
```

O widget só chama `comprovar_identidade` ao enviar feedback de campanha NPS, fora de Jornada e de contas internas/QA; erro, valor inválido ou mais de 3 s enviam sem comprovação. Sem a opção, o envio não muda. Quando o usuário retira o aceite, o host chama `revogar`.

### Contrato para a REG-06B

- Enviar somente para o retorno de `contatoElegivel(tenantId, feedbackId)`, chamado a cada tentativa: exige comprovação consumida por aquele feedback, mesma identidade e versão do contato, consentimento vigente, sistema ativo, credencial que atestou ainda vigente e endereço sem opt-out. Não usar `Feedback.usuario_email` nem guardar o endereço na entrega.
- A função **não** verifica status comercial do tenant, regra, validade nem observação posterior: rechecar no worker.
- O vínculo acontece depois do commit do feedback: o enqueue de EMAIL não pode depender dele dentro da transação.
- Opt-out: guardar na entrega o `emailHash` do envio; a página do destinatário chama `registrarOptout(tenantId, emailHash)`. Não há operação que desfaça.

### Retenção mínima

- E-mail apagado na revogação; a linha permanece (marca de revogação). A supressão guarda só tenant e hash do endereço.
- Comprovação não usada vale 10 min; as vencidas são apagadas na próxima emissão da mesma identidade (as de quem não volta ficam, só com hash).
- Comprovação consumida acompanha o feedback (cascade). Contato atestado por credencial trocada fica inelegível, mas não é apagado.

### Limites e decisões em aberto

- Confia-se na atestação do host: credencial vazada permite atestar outro endereço até ser revogada.
- O hash do opt-out é SHA-256 sem segredo (permite confirmar um endereço conhecido). A normalização é só `trim` + minúsculas: `+tag` e pontos contam como endereços distintos.
- Prazo de expurgo de contatos, texto do consentimento, frequência máxima e remetente continuam com o PO.
- A5 permanece no in-app: a `public_key` ainda permite gravar feedback em nome de outro (sem torná-lo elegível a e-mail), inclusive observação que cancela entrega `SEM_OBSERVACAO`.
- Trocar o `identificador` do sistema torna inelegíveis os feedbacks gravados com o antigo.

## 10. REG-06B — envio por e-mail (desligado por padrão)

Código: `lib/reguaEmail.ts`, `services/reguaEmailScheduler.ts`, `controllers/reguaEmail.ts`; migration aditiva `20270106120000_add_regua_email`.

- **Disponibilidade:** `REGUA_FEEDBACK_EMAIL_ENABLED=true`, provider de e-mail, `REGUA_EMAIL_TOKEN_SECRET` (32+) e `APP_URL`. Sem um deles, nada é enfileirado nem enviado e o scheduler não inicia.
- **Ativação por sistema:** ativar regra EMAIL exige, além do ambiente, que o sistema da campanha esteja ativo, com credencial vigente e ao menos um contato atestado por ela. A lista de regras marca e-mail disponível se algum sistema do tenant cumprir isso. Após rotacionar a credencial é preciso nova atestação para ativar de novo.
- **Enqueue:** depois do commit do feedback e só com comprovação vinculada (os demais clientes não têm consulta extra). Se a regra vencedora (prioridade entre in-app e e-mail) for de e-mail e o contato for elegível, assume a entrega in-app ainda não reivindicada ou cria uma; senão a in-app fica. Falha é retomada pelo scheduler por até 24 h; falha no próprio vínculo da comprovação não é recuperada.
- **Envio:** rodada a cada 60 s, até 10 entregas, claim por `UPDATE … SKIP LOCKED` com lease de 5 min. Antes de reservar e **de novo imediatamente antes do provider**: flag, lease, estado, validade, regra ATIVA/EMAIL e não editada desde o claim, situação comercial do tenant, `contatoElegivel` (versão, consentimento, credencial, sistema, opt-out) e observação posterior. Se algo mudou na segunda checagem, a reserva é desfeita (não conta tentativa nem consome o limite do endereço); queda do processo nesse intervalo mantém a tentativa contada (perde-se um e-mail, não duplica). Resta a janela entre a última checagem e a chamada de rede.
- **Conteúdo:** assunto e cabeçalho com `Sistema.nome`; uma frase com o título público (`Campanha.titulo`, nunca `nome_interno`) antes da mensagem da regra; UserPulse como plataforma no cabeçalho ("via UserPulse" com a logo; sem nome do sistema, logo e "UserPulse" como marca) e no rodapé. A logo é a imagem estática `https://userpulse.com.br/favicon.png` (20 px, sem query ou token), só neste e-mail; clientes podem bloqueá-la e o texto continua. Sem nota, comentário, e-mail ou ID no texto. Ambos são lidos do cadastro a cada tentativa (não há snapshot): renomear antes do primeiro envio usa o texto novo; depois de um envio ambíguo cai no `envio_hash` e não reenvia. Ausentes viram texto neutro. A página de resposta mostra o contexto por `POST /api/regua-email/contexto` (abaixo).
- **Contexto na página:** só leitura, não consome o token. Devolve nome do sistema, título e pergunta **atuais** da campanha (sem snapshot; a página os rotula só como "Pesquisa", sem prometer o texto da época do envio), nota do Feedback original e escala pelo tipo (NPS 0–10, CSAT 1–5); ausentes são omitidos. A página destaca o nome do sistema como marca (UserPulse como plataforma, com link fixo para a apresentação em nova aba, `noopener noreferrer` e sem token; a CSP libera imagem só da própria origem, para o `/favicon.png`; neutro sem contexto) e mostra a nota sobre o máximo da escala. Exige token válido, entrega ENTREGUE/RESPONDIDO (ou PENDENTE já tentada) dentro de `expira_em` e `contatoElegivel`; senão 404 genérico. É mais restrito que responder/sair: com flag desligada, consentimento revogado ou credencial trocada o contexto some, e essas ações seguem como antes. O link `&sair=1` não o carrega. Toda resposta de `/contexto` (200, 404, 500 e recusa do parser) sai com `Cache-Control: no-store`. As rotas `/api/regua-email` não têm rate limit na aplicação: os limitadores existentes não foram reaproveitados (`limitarAuth` é específico de autenticação e o limite por IP depende de IP confirmado pela infra; `mcp/rateLimiter` é por processo e ainda exigiria uma chave confiável).
- **White label na página (WHITE-LABEL 01):** só com `permite_white_label` no plano em vigor do tenant (o pendente não conta), depois de todas as checagens do contexto e com nome de sistema. Usa a aparência já configurada do widget (sistema, senão padrão do tenant): o campo opcional `aparencia` de `/contexto` leva `cor`/`texto`/`destaque` (HEX válido, com contraste) e/ou `logo`, e a página omite "via UserPulse". Sem cor ou logo válidas, ou em outro plano, nada muda. **Limitação:** a logo só aparece se for HTTPS na mesma origem de `APP_URL`, arquivo png/jpg/webp/gif, fora de `/api/`, sem credenciais, query ou fragmento; logo externa não é exibida (CSP e privacidade não são alargadas, sem proxy) e fica o nome do sistema. O link `&sair=1`, a falha no contexto, o e-mail e o widget seguem como antes; sem logo válida o favicon da aba continua o do UserPulse.
- **Regra editada:** como no in-app, a entrega usa o snapshot; edição anterior ao claim não cancela, salvo troca do canal para fora de EMAIL.
- **Tentativas:** `max_tentativas` da regra (padrão 1 = sem retentativa), a cada 60 min, mesma `Idempotency-Key` (`regua:<entrega>`), só até 23 h após a primeira. A retentativa exige conteúdo idêntico (`envio_hash`: remetente, destinatário, assunto, HTML e texto); se `APP_URL`, segredo, remetente ou template mudaram, as tentativas são encerradas sem reenviar. Aceito pelo provider vira `ENTREGUE` e não é reenviado. Não há fallback in-app depois que o e-mail assume o feedback.
- **Limite (escolha conservadora, a confirmar com o PO):** um e-mail por endereço no tenant a cada 7 dias; o excedente é cancelado, não adiado.
- **Destinatário:** `GET /email/regua#t=<token>` não grava; `POST /api/regua-email/resposta` e `/sair`. Token = HMAC do id da entrega, sem PII; só o SHA-256 (`token_hash`) é gravado na primeira tentativa e a validação compara com ele, então links antigos sobrevivem à rotação do segredo. Resposta única até `expira_em`, em `resposta_texto`; Feedback/nota não mudam. Responder a um envio ambíguo também registra `primeira_entrega_em`. Opt-out é permanente por tenant+endereço, vale com flag desligada e após expiração (depende de a entrega existir). Enquanto o contexto carrega (até 10 s), formulário, marca e frase ficam invisíveis com espaço reservado; em falha ou tempo esgotado o formulário aparece com o aviso. O botão de saída fica sempre visível.
- **Antes de ligar (PO/operação):** texto do e-mail e base do consentimento; limite de 7 dias; remetente/domínio; header `List-Unsubscribe` (não implementado).
- **Provas:** `lib/reguaEmail.test.ts` (provider falso) e `lib/reguaEmail.pgitest.test.ts` (PG `reg06_descartavel`).

## 11. Piloto por sistema e destinatário (REG-06C)

Duas variáveis opcionais, que só restringem (sem `REGUA_FEEDBACK_EMAIL_ENABLED=true` nada ativa):

- `REGUA_EMAIL_PILOT_SISTEMA_ID`: o `Sistema.id` exato (UUID em minúsculas), não o `identificador` nem o tenant.
- `REGUA_EMAIL_PILOT_EMAIL_HASH`: SHA-256 (64 hex minúsculos) do único destinatário, normalizado sem espaços nas pontas e em minúsculas. O endereço não entra em código, teste, doc ou ambiente. Para calcular sem deixá-lo no histórico do shell (bash): `read -rs E; printf %s "${E,,}" | sha256sum; unset E`. O hash não é anonimização: trate como dado pessoal.

As duas ausentes: vale o comportamento da §9/§10. Com qualquer uma definida, as duas precisam ser válidas. Lidas do ambiente do processo: mudar exige reiniciar, e todas as instâncias precisam dos mesmos valores. Versão anterior a este recorte ignora o que não conhece: não ligar a flag nela.

| Sistema fora do piloto | Comportamento |
|---|---|
| Gerar credencial; atestar contato | 404 (o painel esconde a geração) |
| Prova já emitida | não é consumida |
| Ativar regra EMAIL | recusado; regra já ativa não gera entrega e a in-app segue |
| Entrega EMAIL pendente | cancelada no envio (definitivo) |
| Revogar (painel, ou `revogar: true` com a flag ligada), opt-out, resposta por link | sem mudança |

No sistema piloto, endereço com outro hash: a atestação recebe 404 sem gravar (o contato já atestado permanece como estava); contato ou prova anteriores não geram e-mail e a in-app segue; entrega EMAIL pendente, inclusive retentativa, é cancelada no envio. Revogação, opt-out e resposta por link não mudam.

Uma variável sem a outra, vazia ou malformada fecha o canal para todos: nada é ativado, enfileirado ou enviado e o scheduler não inicia (pendências não são canceladas). UUID ou hash bem formados mas errados valem como outro piloto: **cancelam** as pendências dos demais.

Com ou sem piloto, a comprovação só é vinculada, e o e-mail só é enfileirado ou enviado, se o `sistema` do feedback (informado pelo navegador) for igual a `Campanha.sistema` e ao `identificador` do sistema que atestou o contato. Divergência não recusa o feedback nem muda a in-app; entrega EMAIL pendente divergente é cancelada no envio. Editar o sistema de uma campanha cancela as pendências anteriores.

### Homologação (não executada)

1. Ambiente de teste, nunca cliente real. Confirmar as migrations da §9/§10 aplicadas e este recorte em todas as instâncias.
2. Obter o `Sistema.id` do sistema de teste (é o `:id` de `/api/sistemas/:id`) e confirmar o tenant dele.
3. Confirmar por escrito o destinatário: caixa própria de teste, com consentimento, sem opt-out no tenant e sem e-mail da régua nos últimos 7 dias.
4. Configurar juntos as duas variáveis do piloto, flag, provider, `APP_URL` e `REGUA_EMAIL_TOKEN_SECRET`; reiniciar. Não registrar segredos em log, ticket ou chat.
5. Gerar a credencial só no sistema piloto e guardá-la só no backend do host. Conferir que outro sistema do mesmo tenant não oferece a geração.
6. Host atesta apenas o usuário de teste (§9) e usa `comprovar_identidade` no `init()`. Depois da primeira atestação, ativar uma única regra EMAIL, numa campanha NPS do sistema piloto, com atraso curto e `max_tentativas` 1.
7. Responder a campanha com o usuário de teste (envia a comprovação), conferir que só o destinatário confirmado recebeu, responder pelo link e testar "sair" (permanente para o endereço).
8. Encerrar: pausar a regra, revogar a credencial e desligar a flag. Não retirar as variáveis do piloto com a flag ligada: sem as duas, todos os sistemas e destinatários ficam liberados.
