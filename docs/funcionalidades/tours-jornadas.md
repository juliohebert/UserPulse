# Tours guiados e jornadas

## Objetivo e escopo

Distinguir tours passo a passo de jornadas/checklists. DOC-02, base `a983280`; confirmações operacionais e histórico da revisão em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Tours têm passos ligados a seletores, ações de avanço, gravação/edição, preview, import/export, eventos e dashboards. Jornadas são centrais/checklists em blocos e etapas, que referenciam tours, campanhas ou links externos e registram progresso.

Tours também expõem dependências e duplicação. Jornadas têm duplicação como cópia inativa (revalida sistema, referências e links HTTPS, sem copiar progresso), preview com autorização temporária, resultados acumulados e avaliação opcional após conclusão.

## Regras relevantes

- Tour usa segmentação JSON; jornada usa filtros de contexto/domínio próprios.
- Importação/hard delete de tours e hard delete de jornadas têm guardas; DELETE de campanha é inativação.
- Jornada tem `sistema_id` opcional (F04): NULL = todos os sistemas (legadas inalteradas); preenchido = só aparece e só aceita evento (direto, de Tour ou de Campanha) para esse Sistema ATIVO informado/da referência; sistema omitido ou desconhecido só vê jornadas globais; Sistema inativo (soft-delete) esconde a jornada sem torná-la global. Tour/Campanha das etapas precisam ser do mesmo sistema. O vínculo não muda se a jornada já tem eventos (409). Migration `20260926120000_add_sistema_jornada` (aditiva).
- "Criar Tour exclusivo" no editor (UXR-07A) usa o Sistema ativo da jornada; em "Todos os sistemas" com mais de um ativo, exige escolha (com um só, usa esse; sem nenhum, mantém o identificador `aplicacao`). Sem o catálogo lido, ou com o sistema da jornada inativo, não cria. É regra do painel: `POST /tours` não valida o identificador contra o catálogo.
- Alterar o sistema de uma jornada exige também que ela esteja inativa e sem eventos; atualização condicionada protege contra mudança concorrente. Não converter sistema inativo em jornada global.
- Progresso de jornada exige usuário identificado e, nos eventos comuns, `execucao_jornada_id` + chave correspondente ao contexto; duplicatas são verificadas contra o evento persistido. Etapas de tour/campanha são concluídas pelos endpoints do conteúdo, não por `etapa_concluida` enviado diretamente. Conclusão de blocos/jornada é sincronizada no servidor. Etapa de campanha com confirmação já feita antes (avulsa ou outra execução) conclui ao confirmar de novo dentro da etapa, sem segunda linha de confirmação ([reexibição](reexibicao.md)); etapas já pendentes não são reprocessadas sozinhas.
- Etapa de campanha no widget (CAMP-AUD02): confirmação, feedback e CTA capturam etapa, execução e conta antes do envio. A resposta atrasada atualiza o progresso em memória só da etapa de origem, na mesma chave pública/sistema/usuário e execução; não fecha nem redesenha outra campanha. Se conta ou execução mudaram, a tela ignora o retorno e o servidor segue autoritativo (estado vem na próxima carga da Central). Essa guarda não cobre conclusão de etapas de tour ou link, nem as respostas de `/jornada/evento`. Ver [widget](widget.md#regras-relevantes).
- `feedback_jornada` tem contrato próprio: opt-in, usuário e conclusão autoritativa; contexto só com valor permitido, chave derivada no servidor. Não altera NPS de campanha nem o funil de progresso.
- UXR-08A (implementação local em 28/12/2026, sem integração nem publicação): a gravação tem uma única entrada no editor (`/tours/novo` ou `/tours/:id/editar`). Dashboard e `/tours/gravador` levam a `/tours/novo?gravar=1`, sob o mesmo guard TOURS/GERENCIAR. A URL vem preenchida só quando o sistema ativo tem um único endereço (URL base válida e domínios), com escolha explícita se houver vários, sem trocar o que foi digitado (endereço de outro sistema gera aviso; validação #347 inalterada). No atalho `?gravar=1` com mais de um sistema ativo, nenhum sistema é pré-selecionado; o editor normal mantém a pré-seleção. A tela `Gravador.tsx`, sem import, foi removida. **Colar passos gravados** confirma antes de substituir passos preenchidos e nunca salva sozinho. Em `/tours?importarJson=1`, quem gerencia Tours sem permissão de importar recebe orientação em vez do modal. Widget, backend e RBAC não mudaram. Pendências: recortes B e C (persistência final/desfazer/inputs; seletor ambíguo e privacidade com título genérico).
- MOTOR-01D1 (implementação local sobre `516fb1a`, sem commit, integração ou publicação; sintaxe e testes **não executados**): o gravador avisa a troca de endereço, agrupa passos novos por trecho da navegação e não sugere só o caminho em rota por hash. [Contrato e limites](../integracoes/contratos-widget.md#navegação-durante-a-gravação-motor-01d1).
- MOTOR-01B (implementação local sobre `253436c`, sem commit, integração ou publicação; sobre a primeira versão o mentor informou 79/80 testes alvo (uma asserção de texto antigo) e, no navegador, falha no cenário de resultado fechado porque a prova clicava no host atrás do overlay; **as correções posteriores de proveniência, debounce, cópia e dono da gravação e as provas revisadas ainda não foram executadas**): revisão e resultado não capturam e sobrevivem a fechar e recarregar na mesma sessão autorizada; descarte só explícito; desfazer/remover liberam o campo. Contrato e limites em [contratos](../integracoes/contratos-widget.md#gravação-pronta-e-recaptura-motor-01b).
- MOTOR-01A (contenção P0; implementação local em 28/12/2026, sem integração nem publicação; o mentor informou, antes do recorte pós-revisão independente, 590 testes de widget, 2903 da suíte, 12/12 casos de navegador e builds aprovados. Depois do recorte pós-revisão — `url_contem` só inteiro, bloqueio de alvo ambíguo e "Concluir" no último passo — o mentor informou sintaxe e guias (274 refs) e 598/598 testes de widget aprovados, e navegador 13/14. A falha, no caso do "Concluir", foi atribuída por leitura de código à espera da prova (~10 s), menor que a busca do alvo pelo widget (~18 s); a prova foi ajustada e passou em 14/14 cenários. Após atualização sobre a main com as PRs de Jornada, a suíte completa passou 2920/2920, ambos os builds foram aprovados e os guias totalizaram 277 referências válidas): gravador não copia texto, valor nem nomes do host (atributos só por vocabulário fechado); player não clica pelo usuário; rota, `replaceState`, back e reload não avançam nem concluem passo. Contrato e limites em [contratos](../integracoes/contratos-widget.md#gravação-e-avanço-de-tour-motor-01a). Sem migração de tours salvos. Decisões pendentes do PO (D1–D4) na mesma seção. Próximos recortes: B (gravação final/desfazer), C (semântica/seletores), D (captura de ida e volta), E (editor de Jornada).
- SEC-PREVIEW-01 (#347; publicada no Render, release `d800a70`, 27/12/2026, informado pelo mentor): prévia/gravador de Tour e prévia de Jornada só com autorização temporária, emitida a cada clique, lançada por fragmento e resgatada por POST; parâmetros antigos de URL e as rotas antigas de preview não existem mais. Contrato em [contratos](../integracoes/contratos-widget.md#autorização-de-prévia-e-gravador-sec-preview-01). Provas: `server/src/lib/autorizacaoPrevia.test.ts`, `controllers/autorizacaoPrevia.test.ts`, `widgetPreviaAutorizada.test.ts` e `web/src/utils/autorizacaoPrevia.test.ts` (Prisma substituído e DOM sintético).
- UX-CAD01-P1B (não publicado): a página `tours/:id/preview` testa o Tour salvo no sistema real pelo mesmo fluxo protegido do editor (`prepararAberturaTour` + `useAutorizacaoPrevia` + `POST /tours/autorizacao`, modo `previa`), com o sistema ativo de mesmo identificador e a `url_base` pré-preenchida quando válida. Não exige ativação nem registra uso. Só TOURS/GERENCIAR vê o teste e os atalhos de edição; VISUALIZAR vê o resumo, sem POST. O comando `iniciarTour` fica em seção avançada (só com exibição autônoma ativa), marcado como uso real. `test-embed.html` segue como ferramenta local de desenvolvimento, fora do painel. Provas: helpers em `web/src/utils/autorizacaoPrevia.test.ts`. Revisão informada pelo mentor: 3212 testes, `tsc`, build, guias gerados e validação manual automatizada local em navegador (390/820/1366, PostgreSQL fictício; harness descartável não versionado): prévia de tour salvo inativo pelo teclado, URL externa rejeitada, ação do passo não clicada, contagens do banco iguais e 403 para visualizador. Após a contenção dos ícones, repetimos 3.212 testes, typecheck, build e navegação em 390/820/1366: clique real sem fontes externas, entrada pelo editor e Dashboard, bloqueio de popup sem emissão, erro e recuperação da consulta de sistemas; todos aprovados.
- MOTOR-01C1 (implementação local, sem execução de testes, integração nem publicação): o gravador reconhece o tipo do controle por tag/`role`, grava o controle em vez do ícone e usa contexto nativo único. Contrato e limites em [contratos](../integracoes/contratos-widget.md#semântica-e-contexto-na-captura-motor-01c1).
- MOTOR-01E (implementação local sobre `a4563ce`, só frontend; **type-check, testes, build e navegador não executados** pelo executor; sem commit, integração ou publicação): no editor de Tour, cada passo mostra título, descrição e "O que acontece neste passo"; tipo/seletor, diagnóstico, posição, ação, modo de avanço, confirmação e alertas ficam em **Avançado**, recolhido, com os mesmos valores e obrigatoriedades. Erro de envio seleciona o passo, abre Avançado quando o campo é técnico e foca. Uma faixa mostra o próximo passo e se há alteração não salva (mesma comparação da proteção de saída); colar passos oferece "Conferir os passos". Regras puras em `web/src/pages/tours/tourForm.utils.ts`. Payload, validações, autorização #347, RBAC, widget e backend não mudaram. Pendências para o PO: (1) a revisão antes de salvar e a página Testar tour ainda falam em "seletor"/"data-cy"; (2) o rótulo "Clicar no elemento destacado e avançar" sugere clique automático, que o player não faz (MOTOR-01A), e o gravador usa o mesmo; (3) "publicar" um Tour continua sendo ativar a exibição autônoma ou usá-lo em Jornada, sem ação única; (4) o teste exige salvar antes, salvo pelo caminho de colar manualmente.
- MOTOR-01D2 (branch `feat/motor01d2-navegacao`; sem integração nem publicação, `TOUR_NAVEGACAO_ENABLED` desligada por padrão): passo "Navegação para outra tela", sugerido pelo gravador, que espera a pessoa navegar (inclusive pelo Voltar do navegador). Só é publicável com rota verificável. Widget antigo não recebe o tour nem a Jornada que o usa. [Contrato, publicação e limites](../integracoes/contratos-widget.md#passo-de-navegação-motor-01d2).
- Planos podem bloquear recursos/limites de tours e jornadas.
- MOTOR-01C3 (branch `fix/motor01c3-menu-navegacao`; **versão revisada não executada**, sem integração nem publicação): com o alvo único ligado, o gravador reconhece itens de menu em `div` com `title` de navegação conhecido, inclusive em grupos repetidos, sem seletor manual. Exige que o menu esteja em `nav`/`aside` (ou role de navegação) com ID técnico; sem isso o passo fica bloqueado e o sistema hospedeiro precisa ser ajustado. Voltar imediatamente após navegar é tratado no MOTOR-01D3. [Contrato e limites](../integracoes/contratos-widget.md#item-de-menu-por-title-motor-01c3).
- MOTOR-01D3 (branch `fix/motor01d3-navegacoes-consecutivas`; **não executado**, sem integração nem publicação): o tour pode ter navegações seguidas (ir a uma tela e voltar), gravadas só navegando. Só avança se vir a pessoa sair da tela de origem e chegar à de destino; na dúvida, pede para refazer o caminho. [Contrato e limites](../integracoes/contratos-widget.md#navegações-consecutivas-motor-01d3).
- MOTOR-01C2 (branch `feat/motor01c2-alvo-seguro`; implementação **sem execução de testes**, integração ou publicação): desligado por padrão (`TOUR_ALVO_UNICO_ENABLED`). Ligado, passo novo só destaca e avança quando há **um único** item correspondente; repetido, ausente ou trocado na tela, o tour explica em linguagem comum, não oferece pular e não finge conclusão. Passos já salvos não mudam. A pessoa apenas grava e navega; para corrigir um passo, usa **Apontar novamente**. Contrato, migration, limites e proposta para o legado: [alvo único](../integracoes/contratos-widget.md#alvo-único-do-passo-motor-01c2).

## Proteção do editor (CONS-01A)

Só frontend, nos editores de Tour e Jornada. Aprovado pelo PO; mecânica em [frontend](../arquitetura/frontend.md#proteção-de-saída-dos-editores-cons-01a).

- O formulário pertence a um registro (ou a uma entrada "novo"), usuário, tenant, papel e nível no módulo. Mudou um deles, rascunho, erros e estado de tela são descartados. "+ Novo" abre vazio (com os defaults do sistema).
- Na edição, o formulário só aparece e salva depois da leitura daquele id. Falha mostra erro com "Tentar novamente", sem formulário.
- Há alteração quando o que seria persistido difere do lido ou salvo. Jornada: formulário e pacotes. Tour: corpo do `POST`/`PUT`, sem contar a ordem das regras de segmentação. Aba, seleção, URL do gravador e JSON colado ainda não aplicado não contam.
- Confirmam antes de sair: "+ Novo", busca global, Cancelar, voltar do editor e, no Tour, Guia, Testar tour e Dashboard. Durante salvamento ou criação inline, essas saídas e um segundo envio ficam bloqueados.

## Editor de Jornada sem surpresa (JORN-UX-01A, não publicado)

Só frontend: `pages/jornadas/{Form.tsx,jornadaForm.utils.ts}`. Sem mudança de API, payload, schema, widget, RBAC ou regra de publicação. O servidor continua sendo a autoridade.

- **Rótulo principal** pelo status salvo e o do formulário: Salvar rascunho, Salvar e publicar, Salvar na jornada ativa, Salvar e desativar.
- **Pendências** (`pendenciasJornada`) espelham `controllers/jornadas.ts`: ao mudar uma regra lá, mudar aqui. `salvar` bloqueia sempre; `publicar` só com a jornada ativa; `atencao` nunca bloqueia. O link repete `validarUrlExternaHttps`. Recusa do servidor no formato "Pacote N, etapa M" ganha "Ir para o item".
- **Limites do espelho:** catálogo ausente (sem permissão ou falha) não gera pendência de referência. `GET /tours` traz só a contagem de passos, então seletores ficam com o servidor. `GET /campanhas` não traz `destaques`: sem outra ação de conclusão, o editor só alerta. Limites de plano e bloqueios comerciais não são antecipados.
- **Catálogo desatualizado:** tours e campanhas são lidos ao abrir o editor. Passos gravados ou campanha publicada depois, em outra aba, aparecem como pendência até usar a recarga explícita (JORN-UX-01B, abaixo).
- **Excluir pacote com etapas** pede confirmação. No servidor, a remoção salva zera o vínculo dos eventos (`SetNull`) com o pacote e as etapas. A exclusão de etapa avulsa continua sem confirmação.

**Decisão pendente do PO (registrada em 28/12/2026, não alterada):** "Adicionar pacote" cria uma etapa de link, obrigatória, ativa e vazia, que logo aparece como pendência. Alternativas: manter; criar o pacote sem etapa e deixar a pessoa escolher o tipo. Não há dado de uso que sustente a troca.

Provas: `pages/jornadas/jornadaForm.utils.test.ts` (16/16 em 28/12/2026, execução informada pelo mentor) e `web/scripts/jorn-ux01a-visual.mjs` (browser local, API simulada, origem externa bloqueada; **preparado, ainda não executado**). Depois daquela execução, `Form.tsx` mudou: criar tour exclusivo com o catálogo de tours indisponível o mantém desconhecido, sem acusar as outras etapas. Typecheck precisa cobrir essa versão; build não executado.

## Gravar o Tour da etapa e voltar (JORN-UX-01B, não publicado)

Só frontend, sobre `f2e6801` (#366). Sem mudança de API, payload, schema, widget, RBAC, CAS, publicação ou autorização de prévia (#347).

- **Atalho:** etapa de Tour com `tour_id` e TOURS/GERENCIAR mostra "Gravar passos" (contagem zero), "Editar passos" ou "Gravar ou editar passos" (catálogo desconhecido). É um link para `/tours/:id/editar?gravar=1` em nova aba, com `noopener noreferrer`, sem `opener`/`postMessage`. Some se o catálogo lido não contém o Tour.
- **Retorno:** manual. "Atualizar lista de tours/campanhas" relê `GET /tours` e `GET /campanhas`, cada um só com VISUALIZAR no módulo, sem recarregar a página nem tocar no rascunho. Falha ou 15 s sem resposta mantém a lista anterior; a leitura inicial também tem esse limite. Uma leitura por vez; foco da janela não relê.
- **Editor de Tour:** Tour salvo sem passos é apresentado como gravação ("Gravar fluxo no sistema"), não como edição de 1 passo.
- **Criação exclusiva:** o resultado era aplicado por índices capturados no clique. Agora mover e excluir ficam pausados durante o `POST /tours` e o vínculo só ocorre se a etapa do clique continuar igual (`podeVincularTourCriado`: id, tipo e `tour_id`). Senão, o Tour fica em rascunho e a tela orienta. Criar e atualizar não correm em paralelo.
- **Escala:** as duas rotas seguem sem paginação, como antes; a mudança só acrescenta leituras por clique.
- **Decisão reservada ao PO:** retorno automático (aviso do servidor ou entre abas) não foi implementado.

Provas preparadas: `pages/jornadas/jornadaForm.utils.test.ts` (regras de vínculo e rótulo) e `web/scripts/jorn-ux01b-visual.mjs` (browser local, API simulada). **Nenhuma delas, nem typecheck ou build, foi executada** nesta entrega (execução dependia de aprovação).

## Edição concorrente da Jornada (CONS-02A)

Vale só para `PUT /api/jornadas/:id`. Sem migration: o token é o próprio `atualizado_em`.

**Problema reproduzido** (PG descartável, via HTTP autenticado, informado pelo mentor): dois admins leram a mesma versão; o save antigo recebeu 200, reativou a jornada, substituiu o título, apagou a etapa nova e zerou o vínculo do evento (`SetNull`).

**Contrato**
- `atualizado_em` é opcional no corpo. Só a forma ISO UTC canônica devolvida pela API (`2026-12-27T10:00:00.123Z`); `null` ou outro formato dá 400.
- Token diferente da versão do tenant: 409 `{ codigo: "EDICAO_CONCORRENTE", erro }`, antes das validações de conteúdo. O 409 de troca de sistema não tem esse código.
- A primeira escrita da transação é um update condicional (id, tenant e carimbo), antes de pacotes e etapas. Zero linhas: 404 se a jornada sumiu, senão 409. Falha posterior desfaz tudo, inclusive o carimbo.
- Todo save avança o carimbo (`max(agora, anterior + 1 ms)`), mesmo mudando só etapas; a resposta sai da própria transação.
- **Sem token** (consumidor legado): saves em sequência continuam como antes (o último vence). Só há 409 se outra escrita acontecer durante a própria requisição.
- O token cobre escritas por este `PUT`. Exclusão de Tour/Campanha referenciados não muda o carimbo.

**Editor:** envia o token da carga e o troca só pela resposta de um save. No conflito, o rascunho permanece editável, Salvar fica bloqueado e há "Abrir versão atual em nova aba" e "Descartar e recarregar" (com confirmação; se a leitura falhar, nada é descartado). A recarga tem timeout de 15 s: sem resposta, falha e o rascunho é preservado. Não há sobrescrever nem merge. Se um save for gravado mas a resposta se perder na rede, a nova tentativa acusa conflito.

**Rollout:** enquanto houver instância antiga do servidor, ela aceita `PUT` sem conferir o token. A proteção só vale com todas atualizadas; reverter o código a remove.

Provas: `server/src/lib/edicaoConcorrente.test.ts`, `web/src/utils/edicaoConcorrente.test.ts` e `server/src/controllers/jornadasEdicaoConcorrencia.pgitest.ts` (`CONS02_PG_URL`, banco local descartável).

**Evidência** (validação concluída, confirmada pelo mentor; registrada em 27/12/2026):
- `npm` no server: 2.599 testes. Suíte completa server+web: 3.009/3.009. TypeScript de server e web e build concluídos.
- PG descartável, 9 testes: 20 rodadas simultâneas, sempre um vencedor (200/409); rollback, outro tenant, save sem token e exclusão.
- Reprodução do problema reexecutada: status 409, com título, ativo, etapa e evento de A preservados.
- Navegador real em 390, 820 e 1366 px, com dois admins, sem rolagem horizontal: novo save de A usa o token novo; B é bloqueado com o rascunho intacto; outra aba; cancelar; GET 500 com nova tentativa; novo save de B.

## Limites sob concorrência (Tours e Jornadas)

Branch `fix/limites-tours-jornadas-concorrencia`; **testes não executados** pelo executor, sem publicação. Regras, mensagens e contratos de limite não mudaram.

- Criar, duplicar e importar Tour, e ativar Tour ou Jornada, contam e gravam na mesma transação, sob o lock consultivo por tenant de `lib/campanhaCadastro` (o mesmo de campanhas e do cadastro de Jornada). O lock vem antes de travar a linha do Tour/Jornada.
- Na ativação, a versão é relida sob o lock: se mudou, 409 `EDICAO_CONCORRENTE`, não "limite atingido".
- A checagem anterior ao lock continua só para preservar a ordem das respostas.
- Recursos já acima do limite não são desativados.
- A proteção vale com todas as instâncias atualizadas.

Provas preparadas: `controllers/limiteToursJornadas.test.ts` (cliente falso, no `npm test`) e `.pgitest.ts` (`CONS02_PG_URL`, banco local descartável).

## Editor de Tour: cadastro (UX-CAD-01)

Só frontend e um texto do widget; sem mudança de API, schema ou regra de execução. Fonte: `web/src/pages/tours/{Form.tsx,tourForm.utils.ts}`.

- Abre em **Geral**. Só no tour novo, as configurações vêm antes dos passos no DOM (visual, Tab e leitor de tela em coluna única). Com duas colunas, o grid mantém passos à esquerda e configurações à direita, então ali o Tab começa pela coluna direita. A edição segue passos → configurações. O corte é pela largura do container (MOTOR-01E2, abaixo), não mais por `xl`.
- Listas de segmentação guardam o texto digitado e sobem a lista a cada mudança (mesmo parser de Campanhas, que descarta repetidos); normalizam no blur.
- "Substituir passos" altera só a memória. O atalho "Atualizar Tour existente", que também gravava as demais edições sem revisão, foi removido; a gravação passa por revisão e confirmação. Widget em cache antigo pode ainda citar o atalho.
- Gatilho **Elemento** preserva `seletor_tipo` e rotula o campo. Sem tipo e com valor, segue como `data_cy` (leitura do widget); gatilho novo nasce `css`. Não há seletor para trocar o tipo.

Prova: `web/src/pages/tours/tourForm.utils.test.ts`.

### Layout adaptativo (MOTOR-01E2, não publicado)

Só layout; sem mudança de regra, payload, autorização ou ação de salvar. **Type-check, testes, build e navegador não executados** pelo executor.

- **Editor:** container queries nomeadas em `web/src/index.css`, pela largura disponível (vale com sidebar aberta ou recolhida). `tour-editor` ≥1000px: passos + configurações (360–440px). `tour-passos` ≥620px: lista (200–240px, `sticky`) + editor do passo. Os pares de campos de Avançado (≥420px) e de configurações (≥640px) seguem o próprio container.
- **Revisão do gravador** (`widget.js`): `box-sizing:border-box` escopado em `.up-rec-overlay` (os overlays ficam fora de `.up-widget-root`) e grade de Avançado com `minmax(0,1fr)`. O `box-sizing` vale para todos os modais do gravador; nenhum CSS atinge elementos do host.
- **Provas preparadas:** `web/scripts/motor01e-visual.mjs` (390/768/1366/1440/1680, editor ≥340px) e `web/scripts/motor-aceite01-browser.mjs` (revisão sem transbordo nas mesmas larguras).

### Distribuição e revisão (UX-CAD01-P2, não publicado)

Só frontend; sem mudança de API, payload, backend ou widget.

- **Exibição e distribuição:** 1) Jornada e/ou autônomo; 2) exibição autônoma e texto de estado; 3) gatilhos; frequência e prioridade. Gatilhos e frequência também aparecem com o autônomo desmarcado se estiverem inválidos, porque o backend os valida em todo salvamento.
- **Destino x gatilho (código atual):** com gatilhos salvos, o widget ignora o destino; ele só vale como fallback quando `gatilhos` está vazio. `iniciarTour(slug)` exige `ativo`, `permite_autonomo` e gatilho `manual`, sem considerar destino ou sistema.
- **Sugestão de gatilho:** mesma correspondência de `gatilhosLegados`, só por clique, sem duplicar nem alterar os existentes. O gatilho `url` compara trecho do endereço completo; o fallback legado compara caminho.
- **Validação na tela** (`tourForm.utils.ts`): gatilho incompleto (espelho de `validarGatilhosTour`), intervalo não inteiro positivo e exibição ativa sem gatilho bloqueiam a revisão e focam o campo. Todas já eram recusadas pelo backend.
- **Troca de sistema:** nada é apagado. Destino, gatilho com valor (inclui evento) ou domínio selecionado abrem aviso e item de atenção na revisão (não bloqueia). Editar, escolher ou limpar o destino só o encerra se não restar gatilho com valor nem domínio; fora disso, termina com "Manter como está" ou ao voltar ao sistema de origem (se um destino foi preenchido no intervalo, ele passa a pedir conferência). Enquanto o destino for o herdado, não há sugestão de gatilho. Vive só na sessão do editor.
- **Correção de campos:** tipo de identificação recusado pelo backend (desconhecido, ou ausente com valor) abre escolha explícita, sem trocar o dado sozinho. Com o autônomo desmarcado, os campos que estiveram inválidos seguem visíveis até recarregar o editor.
- **Comando na Prévia:** aparece só quando `iniciarTour` funcionaria; ativo e autônomo sem `manual` mostra a instrução.

**Pendências para o PO (mantidas como estavam):** a tela exige destino para rascunho autônomo inativo, embora o backend só exija com o tour ativo; a troca de sistema não limpa nem invalida destino, gatilhos ou domínios.

Prova: `web/src/pages/tours/tourForm.utils.test.ts` (helpers). Suíte, typecheck, build e navegador desta revisão: não executados na implementação.

**UXR-TOUR-01 (branch `feat/uxr-tour-simplicidade`, não publicado; só `pages/tours/Form.tsx`):** sem uso autônomo, a tela de início fica recolhida como opcional e sem asterisco; ao marcar autônomo ela abre. A revisão troca a contagem de seletores por "itens da tela" e o aviso de seletor CSS vira orientação neutra de teste, sem mudar validações, payload ou widget. Prova local com API simulada: `uxr08a-visual.mjs` (22/22), `motor01e-visual.mjs` (30/30), `motor-aceite01-browser.mjs` (6/6) e build/`tsc`; sem homologação em ambiente real.

**UXR-TOUR-02 (mesma branch, não publicado; widget e textos do editor):** gravador aberto pelo editor (autorização com `tour_existente` booleano) não oferece mais **Copiar e abrir importação**. No tour novo, o botão é **Copiar passos para o editor** e o painel manda voltar à aba de origem, colar e usar **Revisar e criar**. Edição, clipboard com fallback, `/tours?importarJson=1`, backend e RBAC não mudaram. Hoje só o editor emite autorização de gravação; o ramo sem origem (com o botão) fica apenas como defesa. Prova: build web e sintaxe do widget aprovados; testes focados e navegador desta revisão **não executados**.

**Decisão adiada ao PO: devolver a gravação sem copiar/colar.** Não há canal pronto: a aba do sistema nasce sem `opener`, o armazenamento do navegador não cruza origens, o token de sessão do gravador não autoriza escrita e o editor não tem rascunho local reutilizável. Desenho mínimo a avaliar: `POST` público que aceite só a sessão do gravador e guarde os passos validados por poucos minutos (uso único, mesmo tenant, usuário e origem), lido pelo editor com sessão e RBAC, sem salvar o tour. Cria escrita pública e armazenamento temporário; exige revisão de segurança antes de qualquer implementação.

## Editor de Jornada: organização (UX-CAD02, não publicado)

Só frontend, em `web/src/pages/jornadas/Form.tsx`; sem mudança de API, payload, backend, widget, validação, 409 ou proteção de saída.

- **Três áreas, nesta ordem no DOM:** Estrutura da jornada, Painel de edição e Prévia ilustrativa. Abaixo de `xl`, uma coluna; em `xl`, estrutura à esquerda, painel e prévia à direita; a partir de 1680px, três colunas (em 1536px, com o menu lateral de 296px, o painel ficaria com cerca de 416px). Sem altura fixa ou rolagem interna nas áreas; a única parte fixa é a barra do editor (JORN-UX-01C, abaixo).
- **Foco e rolagem:** ao mover, o foco acompanha o item (mesma seta; na ponta, a oposta); ao remover, vai ao item vizinho, nunca à lixeira, ou ao pacote / “Adicionar pacote” quando a lista esvazia.
- **Barra do editor (JORN-UX-01C, não publicado, sobre `205b45b`):** `sticky` sob a Topbar, com “Estrutura” (abaixo de `xl`), “Voltar à edição” e “Ver prévia” (abaixo de 1680px), “Pendências (n)” e o único botão de salvar. Os atalhos rolam e focam o título da área. Mostra “Salvo” enquanto não há alteração nova e “Ver erro” quando há recusa ou conflito, cujas mensagens seguem no topo. A altura medida da barra vira `scroll-padding-top` do documento enquanto o editor está aberto, para foco e rolagem não pararem sob ela. “Cancelar” e a frase de status ficam no cabeçalho; “Voltar à estrutura” do painel foi substituído pela barra. A prévia passa a se chamar “Prévia ilustrativa”, com o aviso de habilitação da Central no topo. Sem mudança de API, payload, widget, RBAC, CAS, publicação ou tipo padrão. Validação do mentor, informada por ele (não reexecutada pelo executor): `tsc` OK; prova visual 23/23 em `web/scripts/jorn-ux01a-visual.mjs`, que inclui os casos “01C” (390/768/1024/1280/1366/1680); regressão JORN01B 15/15; capturas de 390 e 1366px sem sobreposição. Limites: o mock bloqueia as fontes externas, então o texto no lugar dos ícones não comprova como fica em produção; em 390px a barra quebra em duas linhas e ocupa espaço, mas passa. Suíte, build e geração dos guias ficam com o mentor.
- **Ícones:** usam `ICONE_CONTIDO`; sem a fonte externa, a ligatura é recortada e não intercepta o botão vizinho. Ícones de componentes compartilhados não mudaram.
- **Estrutura:** único lugar para adicionar, ordenar e remover pacotes e etapas (um botão por tipo em cada pacote). Selecionar ou adicionar leva o foco ao painel e rola até ele quando o topo está fora da área útil; ordenar e remover não movem o foco.
- **Prévia:** só leitura e navegação; acompanha o pacote selecionado. O título se edita no painel. O cenário fictício e o abrir/fechar do painel simulado foram removidos.
- **Causas corrigidas (leitura do código):** a prévia tinha altura presa e conteúdo com `min-h-0`, que encolhia e sobrepunha o texto informativo aos cartões; o painel `sticky top-5` passava sob a Topbar de 64px; após mover um pacote, a prévia podia continuar mostrando outro.
- **Limite:** a prévia mostra itens inativos sinalizados (“Inativo”, “inativa”), embora o painel informe que eles ficam ocultos ao usuário. Ocultá-los é decisão do PO.

Sem helper de regra novo, portanto sem unitário novo. Revisão do mentor sobre a primeira versão (informada por ele): 3.226 testes, `tsc`, build e geração dos guias OK; Chrome em 390px com fontes externas bloqueadas apontou ícone de seta interceptando o botão vizinho e a Topbar sobre controles após rolagem. Os ajustes posteriores (ícones, rolagem, foco, 1680px e rótulos de inativo) não estavam validados naquela revisão; a validação mais recente é a do item JORN-UX-01C acima.

## Pacote novo com escolha do tipo (JORN01D, não publicado)

Só frontend (`pages/jornadas/Form.tsx`), sem mudança de API, payload, schema, widget, RBAC ou regra de publicação. “Adicionar pacote” cria o pacote **sem etapas** (antes vinha uma etapa “Link externo” vazia). O painel do pacote sem etapas pergunta “Como será a primeira etapa?” e oferece Tour guiado, Campanha e Link externo; o mesmo aparece se todas as etapas forem removidas. Os botões “Adicionar etapa” da estrutura seguem iguais. Pacotes e etapas existentes não mudam. Pacote sem etapa continua recusado ao salvar, inclusive como rascunho (tela e servidor).

Provas preparadas: casos “JORN01D” em `web/scripts/jorn-ux01a-visual.mjs` (browser local, API simulada) e ajuste em `motor-aceite01-browser.mjs`. **Não executados**, assim como type-check, testes e build: a execução dependia de aprovação.

Propostas para o PO (não implementadas): título de pacote e de etapa preenchido por padrão (hoje ambos são obrigatórios e nascem vazios); escolha do tipo já no estado vazio da jornada, sem o passo “Adicionar pacote”.

## Edição concorrente do Tour (CONS-02B)

Vale para `PUT /api/tours/:id`. Sem migration; mesmo token (`atualizado_em`) e helper da Jornada.

**Problema reproduzido** (PG descartável, via HTTP autenticado, informado pelo mentor, antes da correção): um toggle desligou o tour e o rascunho antigo o reativou e trocou o título (200); dois saves simultâneos receberam 200 e duplicaram os passos, com ou sem passo prévio.

**Contrato**
- Token opcional, 400, 409 `EDICAO_CONCORRENTE` e carimbo monotônico como na CONS-02A. O conflito vem antes da checagem de impacto em Jornadas; o 409 de impacto continua sem `codigo`, com `dependencias`.
- A primeira escrita da transação é o update condicional (id, tenant e carimbo), antes de apagar passos. Zero linhas: 404 se o tour sumiu, senão 409. Falha posterior desfaz tudo.
- **Sem token** (consumidor legado): saves em sequência continuam como antes (o último vence). Só há 409 se outra escrita acontecer durante a própria requisição.
- `DELETE` apaga o tour primeiro e os passos caem pelo cascade, na mesma ordem de locks do save. Exclusão repetida em corrida dá 404. Regras de permissão, confirmação de dependências e bloqueio por eventos não mudaram.

**Editor:** envia o token da carga no `PUT` de Confirmar salvamento (único caminho de gravação do editor) e o troca só pela resposta de um save; o `POST` não leva token. No conflito, rascunho e JSON colado ficam, "Revisar e salvar" e "Confirmar salvamento" ficam bloqueados, e o aviso e a recarga (timeout de 15 s) são os da Jornada. Só a recarga bem-sucedida troca rascunho e token e limpa o JSON colado, com seus erros, avisos, sucessos e link de teste; cancelar ou falhar a leitura preserva tudo.

**Listagem:** o toggle envia o token da linha exibida (decisão do mentor). No conflito, explica, relê a lista e não repete a ação; se a releitura falhar, o erro da lista oferece tentar de novo. Não renova o token de um editor já aberto: o save seguinte dele acusa conflito.

**Rollout:** como na CONS-02A, a proteção só vale com todas as instâncias atualizadas.

**Fora do recorte:** dependência de Jornada criada entre a checagem de impacto e a gravação; corrida de slug na edição de título. O limite de tours é tratado abaixo.

Prova: `server/src/controllers/toursEdicaoConcorrencia.pgitest.ts` (`CONS02_PG_URL`, banco local descartável).

**Evidência** (resultado final, confirmado pelo mentor; registrado em 27/12/2026):
- `npm` no server: 2.599 testes. Suíte completa: 3.009, repetida após a correção do segundo save e a limpeza do JSON colado.
- PG descartável: 13 provas.
- TypeScript e build finais de frontend e server OK. Widget inalterado.
- Navegador com o app real, router HTTP autenticado e PostgreSQL descartável, em 390, 820 e 1366 px, sem rolagem horizontal; passou integralmente após o ajuste responsivo:
  - saves seguidos com o token novo; conflito do outro editor, comparação e cancelamento; falha do GET e nova tentativa;
  - JSON colado, normal e em conflito, preservado, inclusive ao cancelar e com GET falho; o descarte o limpa só após GET com sucesso;
  - toggle desatualizado: 409, lista atualizada e nova tentativa com 200; o editor antigo recebe 409.
- Regressão da Jornada em 390, 820 e 1366 px OK.

**Corrigido durante a validação:**
- Segundo save travado (preexistente, reproduzido em HEAD): após um 200, "Revisar e salvar" abria a revisão com o sucesso anterior ainda ativo, escondendo a confirmação. Toda nova tentativa de envio agora limpa o sucesso anterior, inclusive quando a validação falha.
- Rolagem horizontal em 820 px (`scrollWidth` 919), causada pela barra de ações do cabeçalho do editor: o cabeçalho fica empilhado abaixo de `xl` e as ações podem quebrar linha.

## Resultados e Central

`GET /api/jornadas/:id/resultados` exige JORNADAS/VISUALIZAR e escopo da sessão. Funil acumulado por usuários distintos: abriram, iniciaram, concluíram e interseção de início/conclusão; taxa = iniciaram e concluíram / iniciaram (sem denominador: `null`, UI “n/d”). “Ainda não concluíram” não significa abandono. Conclusões sem início e pacotes removidos são apresentados sem inventar histórico. Avaliação fica separada. PRs #299/#300 são otimizações sem mudança de regras, segundo o mentor (ver índice).

A [Central de Ajuda](../produto/central-ajuda-mvp.md) reutiliza jornadas e tours manuais; documentos/novidades são catálogo independente, não etapas nem eventos de conclusão. O [onboarding interno](widget.md#onboarding-interno-do-painel) reutiliza o motor por uma fronteira autenticada, distinta do embed público e da proposta de onboarding progressivo SaaS.

## Referências

`server/src/controllers/tours.ts`, `jornadas.ts`, `controllers/widget/{tours,jornadas}.ts`; `server/src/lib/jornada{Conclusao,Duplicacao,Resultados,Feedback}.ts`, `tourContracts.ts`, `autorizacaoPrevia.ts`; `server/src/routes/tours.ts`, `jornadas.ts`; models no `schema.prisma`; `web/src/pages/tours/`, `web/src/pages/jornadas/`, `web/public/widget.js`.

## Dependências e contratos

Tours dependem de seletores e navegação SPA do host. Jornadas dependem de IDs válidos de conteúdos referenciados e tracking.

## Pontos de atenção

Runtime de tours e jornadas compartilha o IIFE do widget. Remoção de conteúdo referenciado pode deixar etapa sem alvo, devendo ser sinalizada.

## Limitações / não confirmado

Não foram testadas navegação real, importação browser ou telemetria do sistema cliente.
