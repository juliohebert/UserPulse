# Régua pós-feedback — in-app e evolução multicanal

Status DOC-02, base `a983280`: configuração API/UI, enqueue transacional, entrega in-app e resultados implementados (REG-03/04/05/08). **In-app desligado**, e-mail/WhatsApp sem ativação, conforme mentor em 26/12/2026; ver [registro operacional](../README.md#base-e-escopo). Não houve leitura de ambiente, envio ou teste nesta revisão.
Código: `server/src/lib/reguaFeedback*.ts`, `controllers/reguaFeedback.ts`, `controllers/widget/regua.ts`, `routes/reguaFeedback.ts`; `web/src/pages/regua/` e `web/public/widget.js`. Modelos `ReguaFeedbackRegra`/`ReguaFeedbackEntrega`; migrations de fundação e claim preservadas.

## Estado atual e leitura rápida

- Ativação IN_APP exige `REGUA_FEEDBACK_ENABLED === 'true'`; primeira regra ativada grava opt-in do tenant. Entrega ainda depende de identidade/elegibilidade; o widget só habilita pela resposta real da aparência, não pelo cache. Default off não prova o valor de outro ambiente.
- Configuração e resultados: REG-03/08 abaixo. Runtime: REG-04/05a/05b. Claim não é exibição; ack conta tentativa; resposta complementar não modifica Feedback/NPS original.
- EMAIL/WHATSAPP continuam indisponíveis para ativação no código atual; provider/contato verificado/consentimento são pré-requisitos de trabalho futuro, não uma combinação de flags já suficiente para enviá-los. Propostas pendentes estão na seção 6.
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
- UI na escrita (`utils/reguaFeedback.ts`): o editor guarda a regra como foi aberta; com formulário aberto, operação em andamento ou lista não lida, Nova regra/Editar/Pausar ficam bloqueados (Resultados não). Conflito preserva o rascunho e só recarrega após confirmação. Pausa pede confirmação. Envio sem resposta nunca é repetido automaticamente: edição e pausa conferem a regra por id; criação não volta a enviar pelo mesmo formulário e exige revisar a lista antes de outra. `POST` não tem chave de idempotência, então a duplicata por resposta perdida depende dessa revisão humana. Validação do mentor: 2.647 testes na suíte do servidor, 3.072 na suíte completa, 12 provas PG de configuração e 25 de regressão de enqueue/entrega/resultados em bancos descartáveis, build e tipos aprovados. Chrome real em 390/820/1366 px: conflito, rascunho protegido, confirmação, GET falho, edição e pausa incertas, criação sem reenvio (um único rascunho) e acesso de leitura. No celular também foram testados falha na conferência da pausa e atalho + Novo.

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

- API (REGUA_FEEDBACK `VISUALIZAR`; tenant sempre da sessão; regra de outro tenant = 404): `GET /api/regua-feedback/:id/resumo` e `GET /api/regua-feedback/:id/respostas?cursor=`. Código: `lib/reguaFeedbackResultados.ts`, `controllers/reguaFeedback.ts`, UI `web/src/pages/regua/ReguaResultados.tsx` (seleção explícita da regra, sem requisição por linha, sem polling). Sem migration (usa o índice `regra_id`), sem consulta no widget, sem tocar Feedback/NPS.
- Resumo: UMA agregação SQL parametrizada (`tenant_id` + `regra_id`, um único `agora`), sem carregar linhas. Cinco grupos de situação, exclusivos, somam o total: aguardando exibição (PENDENTE, nunca exibida, válida), aguardando resposta (ENTREGUE válida), respondidas, canceladas (só estado CANCELADO: pausar a regra NÃO cancela) e expiradas (EXPIRADO, ou PENDENTE/ENTREGUE com `expira_em <= agora`). Sobrepostas (rotuladas na UI, não somam): exibidas (cumulativa por `primeira_entrega_em`, qualquer estado) e esgotadas (subconjunto de aguardando resposta com `tentativas >= max_tentativas`; ainda aceitam resposta até a validade).
- Respostas: só `id`, `mensagem` (snapshot), `resposta_texto`, `respondido_em`; cursor estável `(respondido_em, id)` decrescente, página de 50; sem PII, token, hash ou nota.
- REG-06 (e-mail) e REG-07 (WhatsApp) permanecem DESABILITADOS: não há contato verificado nem consentimento para follow-up de NPS (`usuario_email`/`telefone_contato` vêm do host/browser e não provam titularidade) e o WhatsApp não tem provider; sem compra nem envio. Reabrir só por decisão do PO com fonte verificada, consentimento e opt-out.
- Prova: `lib/reguaFeedbackResultados.pgitest.test.ts` (PG `reg05a_descartavel`: contagem, expiração, isolamento, cursor/paginação); sem unitário próprio (a regra está na SQL).

## 7. Testes

Unitários da regra pura (`src/lib/reguaFeedback.test.ts`); testes PG dirigidos de configuração, enqueue, entrega e resultados são referenciados nas respectivas seções. Os PG citados ficam fora do `npm test` e exigem banco descartável autorizado; testes do widget usam VM. Não executar a partir deste guia sem inspecionar efeitos e escopo. Nenhum teste foi executado na DOC-02.
