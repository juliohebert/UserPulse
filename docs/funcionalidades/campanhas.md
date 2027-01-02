# Campanhas

## Objetivo e escopo

Descrever ciclo de vida, configuração e métricas conforme controller, schema e widget. Atualização DOC-02 na base `a983280`; origem e estado operacional informados pelo mentor em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Criação, edição, duplicação, reordenação, encerramento, inativação, simulação de elegibilidade, CSV e dashboard. Destinos tela/URL/`data_cy`, prioridades, gatilhos, datas; conteúdo simples/rich text, SCROLL/SLIDES e destaques.

## Regras relevantes

- Status persistido: `RASCUNHO`, `ATIVA`, `INATIVA`. Transições `RASCUNHO→ATIVA`, `ATIVA→INATIVA`, `INATIVA→ATIVA`.
- `DELETE /api/campanhas/:id` inativa; `POST /:id/encerrar` ajusta vigência sem trocar status. Campanha agendada (`ATIVA` com início futuro) não pode ser encerrada: 400 sem escrita; pode ser desativada. Já encerrada continua respondendo sem alteração.
- `ativo` é legado/compatibilidade; `status` é fonte do ciclo de vida.
- Datas de vigência não criam status separado `agendada`/`encerrada`.
- Regras/conteúdo novos coexistem com campos legados para compatibilidade.
- Leitura/CSV/simulação exigem CAMPANHAS/VISUALIZAR; escrita exige `requireEscritaConteudo('CAMPANHAS')`, sensível à personalização por módulo. A simulação usa POST, mas não escreve. Reordenação recebe o grupo concorrente inteiro, não todos os IDs do tenant.
- Tenant vem da sessão no admin; limites/status e bloqueio operacional são camadas adicionais (incluindo leitura quando aplicável), não substituídas por esconder botões.
- Evento de conclusão (widget e simulação) compara o `sistema` sem diferenciar caixa; tenant, usuário, evento e segmentação seguem valendo. O armazenamento do evento não muda.
- Simulação com regra mista: se tela/URL não casam mas há `data-cy`, não há bloqueio por destino; sem outro bloqueio nem concorrente na frente, o resultado é indeterminado (`depende_elemento`, `exibiria=false`). Com concorrente na frente, o resultado informa a concorrente. Concorrente identificada só por `data-cy` não é verificável na simulação. O OR do widget não muda.

## Botão de ação no cadastro (UX-CAD03)

- Campanha nova nasce sem botão (`formInicial`, campo legado e primeiro conteúdo). Antes, nascia ligado com "Saiba mais" e sem link, e o backend recusava o cadastro simples.
- Na edição, o botão segue o salvo: existe quando há texto ou link (`hidratarFormState`). A duplicação é feita no servidor e não mudou.
- Backend, modal (`validarConteudos`): texto sem link é recusado; link sem texto recebe "Saiba mais"; o formato segue [URLs de botão e vídeo](#urls-de-botão-e-vídeo-sec-cta-01).
- Backend, destaque em elemento (`validarDestaques`): botão sem link é aceito e o widget não o desenha.
- Web (`validarCtaForm`): no modal, botão adicionado sem link não é enviado, mesmo sem texto, e o campo do conteúdo com problema recebe o foco. Destaque só exibe a orientação no campo.
- Caminho relativo mostra aviso no campo e é salvo; esquema não permitido impede salvar.

## URLs de botão e vídeo (SEC-CTA-01)

Regra única, espelhada em `urlCampanhaSegura` (`server/src/lib/validacao.ts`, `web/public/widget.js`, `campanhaForm.utils.ts`): mantenha as três iguais.

| Campo | Aceito |
|---|---|
| `url_botao` (campanha, conteúdo, destaque) | `http`, `https`, `mailto`, `tel`, relativo e `//host` |
| `video_url` (campanha, conteúdo) | `http`, `https`, relativo e `//host` |

- Recusados: outros esquemas, controles C0/C1, barra invertida, usuário/senha em `http(s)` e valor que não seja texto. `localhost:3000/x` é lido como esquema. Não há limite de tamanho; ausente, `null` ou só espaços continua vazio.
- Criar e atualizar: 400 sem escrita, apenas para o que veio no corpo. Publicar pela listagem não revalida o salvo.
- Duplicar: 400 se a original tiver URL inválida no que seria copiado (destaques inativos não entram). A checagem é feita no insert, sob o lock: repetição com a mesma chave, conflito de chave e limite respondem antes, mesmo que a original tenha ficado inválida; a recusa não grava nem consome a chave.

**Registros antigos:** nada é apagado nem migrado.

- A API pública entrega `null` no lugar da URL inválida; o widget também checa antes de desenhar e de abrir. Sem botão, não há `clique_cta`.
- Painel (lista rápida, prévia, editor) não cria `href` nem `iframe` com ela.
- Editar exige corrigir o campo. O espelho legado do topo, sem campo na tela, passa a seguir o primeiro conteúdo quando é inválido. Em destaque em elemento, um `video_url` legado inválido (não usado nesse formato) permanece salvo ao editar; o editor avisa e oferece removê-lo, com efeito só ao salvar.
- Limitação: em destaque em elemento, `conteudos` ocultos que sobraram de uma troca de formato e tenham URL inválida não têm campo na tela e mantêm a duplicação recusada.
- Jornadas: a Jornada abre a campanha como modal, então, havendo `conteudos`, só o CTA deles conta (`temCtaDeJornada`); sem eles valem o legado e, como antes, os destaques. CTA inválido não conta como ação de conclusão. Etapa que só dependia dele sai da jornada pública (mesmo filtro de execução já existente), o que muda o total exibido; etapa, eventos e progresso não são apagados. Salvar ou ativar a jornada informa que a campanha não possui ação de conclusão.

## Criar e duplicar sem repetir (CONS-04A)

`POST /api/campanhas` e `POST /api/campanhas/:id/duplicar` aceitam `chave_criacao` (UUID, opcional) no corpo. A web envia sempre; clientes sem a chave continuam podendo repetir.

| Pedido | Resposta |
|---|---|
| Sem a chave | Como antes, sem consulta de chave |
| Chave fora do formato UUID (inclusive `null` ou vazio) | 400 `{ erro }` |
| Chave nova | 201; campanha e chave gravadas na mesma transação |
| Mesma chave, usuário, operação, origem e corpo | 201 com a campanha já criada, no estado atual e no mesmo formato da rota; não conta limite, não gera slug, não insere |
| Mesma chave com qualquer um desses diferente | 409 `{ codigo: "CHAVE_CRIACAO_REUTILIZADA", erro }`, sem dados do pedido anterior |

- A chave vale por tenant. A busca roda sob o lock de cadastro e antes do limite, então a repetição funciona com o trial lotado.
- RBAC, bloqueio comercial, validações do corpo e o 404 da origem continuam antes, também na repetição.
- O hash é do corpo recebido: ordem dos campos não importa; campo a mais, a menos ou com outro valor muda o pedido.
- Pedido recusado ou desfeito não consome a chave.
- Persistência, rollback e rollout: [banco](../arquitetura/banco-de-dados.md#chaves-de-criação-de-campanha-cons-04a). Regras: `lib/campanhaChaveCriacao.ts`, `lib/campanhaCadastro.ts` e `lib/campanhaIdempotencia.test.ts`.

### Na web

- A tentativa (chave e corpo exato) fica só em memória; nada vai para o storage. Não há reenvio automático.
- Recusa é 400/401/403/404 com `erro` da API. Rede, timeout, 5xx, HTML, 429 e outros são incertos. 409 `CHAVE_CRIACAO_REUTILIZADA` não é reenviado.
- Depois de um resultado incerto, a chave só sai com sucesso ou descarte confirmado: recusa num reenvio não prova que o primeiro não gravou.
- **Criar:** o formulário fica bloqueado; há "Tentar o mesmo envio", lista em nova aba e "Voltar a editar" (mantém a chave: se o primeiro gravou, vem 409). Novo cadastro após o 409 exige confirmação.
- **Duplicar:** uma pendência por campanha de origem, no aviso acima da lista; a lista é relida, sem afirmar qual item veio do envio. O ícone não reenvia origem pendente. Um envio por vez na conta.
- **Limites:** recarregar ou fechar a aba perde a tentativa. No editor, sair da tela ou mudar de conta/permissão também (os botões do editor avisam; menu, topo e histórico não). Na listagem, a pendência volta ao retornar; um sucesso que chega com ela fechada ou reaberta não navega nem insere a linha. Duas abas e dois usuários usam chaves diferentes.
- Regras em `web/src/utils/cadastroCampanha.ts` e teste correspondente.

## Publicar e reativar pela listagem (UXR-04A)

Só frontend (`campanhas/Index.tsx`, textos em `publicacao.ts`); contrato `PUT /api/campanhas/:id {status:'ATIVA'}` e regras do backend inalterados.

- Tabela e cards pedem confirmação com nome, sistema e, se houver início futuro, data em America/Sao_Paulo. Cancelar, Escape ou clique fora não enviam nada. Confirmações nos primeiros 400 ms são ignoradas (duplo clique/toque).
- Um envio por vez; diálogo travado enquanto pendente. Sucesso mantém filtro, página, QuickView e `_count`, com aviso fora da lista.
- 400/403/404 mostram o motivo do campo `erro` da API, se for uma frase curta sem marcas técnicas; senão (proxy, HTML, JSON, stack), texto fixo. Permitem nova tentativa deliberada. 401 segue o login.
- Demais falhas (500, rede, timeout) são resultado incerto: o mesmo diálogo não reenvia; "Atualizar lista", "Cancelar", Escape e clique no fundo fecham e fazem só o GET da lista, mantendo filtros e página. Depois da recarga é possível decidir de novo.
- Se a entrada ou o escopo mudar com envio pendente ou incerto, na mesma conta a listagem faz o GET (se pendente, só quando o envio terminar), sem PUT nem resultado antigo. Publicar/Reativar fica bloqueado até um GET posterior dar certo; o clique avisa para aguardar ou dispara a recarga. Sem envio anterior, a navegação não gera chamada extra.
- O diálogo exige permissão de gestão; perder a permissão ou trocar escopo, identidade ou entrada da lista o fecha, com ou sem envio pendente, descarta mensagens e a resposta atrasada. Se só o acesso mudou, fica um aviso genérico. O backend continua sendo a autoridade.
- Com uma confirmação aberta (ou a reordenação), a listagem não abre outra, inclusive por teclado. O diálogo compartilhado segue sem contenção de foco.
- Editor e Prévia têm fluxo próprio (seção seguinte).
- **Limites:** não há timeout próprio no cliente; lista desatualizada passou a receber 409 ([CONS-02C](#edição-concorrente-da-campanha-cons-02c)). O bloqueio vale só enquanto a listagem está montada: ao sair da tela e voltar com envio pendente, o GET inicial pode chegar antes do resultado.
- **Prova:** testes e validação em navegador pendentes.

## Publicar e reativar pelo editor e pela Prévia (UXR-04B)

Só frontend (`campanhas/usePublicacaoCampanha.ts`, textos em `publicacao.ts`); mesmo `PUT` e mesmas regras do backend.

- Editor: Publicar (rascunho) e Reativar (inativa) pedem confirmação. Prévia: só Publicar (rascunho). Salvar e publicar continuam ações separadas; salvar uma campanha ativa não pede confirmação.
- Editor com alterações não salvas não abre a confirmação, e a verificação se repete ao confirmar. Com diálogo aberto ou envio pendente, ficam bloqueados salvar (inclusive Enter), descartar, prioridade, desativar, encerrar e sair pelos botões do editor.
- Cancelar, Escape ou fundo antes do envio não enviam nada; confirmações nos primeiros 400 ms são ignoradas; um `PUT` por vez. Sucesso permanece na tela, com aviso `role="status"` e a data se houver início futuro.
- Recusas 400/403/404 seguem a regra de mensagem segura da listagem; 401 segue o login.
- Resultado incerto (500, rede etc.): "Conferir status" faz só `GET /campanhas/:id`; Cancelar, Escape e fundo fecham e fazem o mesmo GET. Até um GET dar certo, o botão apenas confere. Se o status não for `ATIVA`, a tela avisa que não houve confirmação e permite nova tentativa manual. Nunca há reenvio automático.
- Envio e conferência atualizam só `status`, `data_inicio` e `data_fim`: formulário, alterações digitadas durante o envio e simulação da Prévia são preservados. Desde CONS-02C a conferência da Prévia substitui o registro inteiro (ver abaixo).
- Trocar identidade, tenant, permissão, campanha ou entrada fecha o diálogo e descarta a resposta atrasada.
- **Limites:** sem timeout próprio no cliente; o bloqueio vale só com a tela montada; o menu e o histórico do navegador continuam permitindo sair; tela desatualizada passou a receber 409 (CONS-02C).
- **Prova:** testes, build e validação em navegador pendentes.

## Vigência, desativar e encerrar (CONS-01B)

Editor, listagem e Dashboard (`campanhas/useAcaoStatusCampanha.ts`); no backend, só a recusa de campanha agendada.

- `PUT` de edição envia `data_inicio` e `data_fim` apenas quando cada uma muda (modo ou campos visíveis; inputs ocultos não contam). Modo com data incompleto é recusado. A omitida mantém o valor salvo, com segundos, e é esse valor que o cliente compara com a data alterada (`validarVigenciaForm`), como o backend. A criação envia as duas.
- Datas que mudaram no servidor atualizam campanha exibida e base; o formulário só no lado sem edição pendente (`reconciliarVigencia`). Salvar depois, inclusive após Desativar, não apaga o encerramento; reativar segue bloqueado com término no passado.
- "Encerrar" só aparece para campanha ativa em exibição. Na agendada, o editor e a confirmação de Desativar explicam o motivo.
- Salvar, Desativar, Encerrar e Publicar/Reativar não se sobrepõem, inclusive por Enter.
- Resposta 400/403/404 é recusa e mostra o motivo seguro. Demais falhas são incertas: "Conferir status", Cancelar, Escape e fundo fazem só `GET /campanhas/:id`; a ação nunca é reenviada automaticamente. Até um GET dar certo, abrir de novo a ação apenas confere.
- Enquanto não conferido, a tela mostra "Conferir status". No editor ficam bloqueados salvar, publicar/reativar e prioridade da campanha; na listagem, publicar/reativar o alvo e reordenar.
- Na listagem, publicação em voo ou incerta também bloqueia Desativar, Encerrar e reordenar.
- Se conta, tenant, permissão ou alvo mudarem, a resposta não é aplicada nem reconsultada. Se só a entrada da rota mudar, há apenas o GET.
- O editor é remontado por campanha, usuário, tenant, papel e permissão (`useSessaoEditor`): diálogo, estados e resposta atrasada de um não alcançam outro.
- **Limites:** edição simultânea é tratada à parte (CONS-02C, abaixo); a marcação de resultado incerto e o bloqueio valem só com a tela montada (sair, abrir a Prévia ou outra tela os perde, sem store global); menu, topo e histórico seguem sem proteção de saída.
- **Prova:** testes, build e validação em navegador pendentes.

## Edição concorrente da Campanha (CONS-02C)

Sem coluna nem migration: a versão é `atualizado_em` (`lib/edicaoConcorrente.ts`). Levantamento desta etapa: só o admin grava a linha da campanha (PUT, DELETE, encerrar, reordenar); eventos, feedback, confirmação e evento de usuário do widget não a alteram. Status e prioridade são mudanças reais e geram conflito.

| Ação | Token opcional | Resposta |
|---|---|---|
| `PUT /api/campanhas/:id` | `atualizado_em` no corpo | campanha, como antes |
| `DELETE /api/campanhas/:id` | query `atualizado_em` | `mensagem` + `status`, `ativo`, `data_inicio`, `data_fim`, `atualizado_em` |
| `POST /:id/encerrar` | `atualizado_em` no corpo | campanha, como antes |
| `POST /reordenar` | `versoes`: objeto `id → ISO`, exatamente os `ids` | `ok: true` + `versoes: [{id, atualizado_em, prioridade}]` |

- Token é a data ISO UTC devolvida pela API. Outro formato (ou `versoes` incompleta/excedente): 400. Versão diferente: 409 `{ codigo: "EDICAO_CONCORRENTE", erro }`, antes das validações de conteúdo, status, regra e idempotência. Autorização, 404 por tenant, bloqueio de escrita e a checagem de booleanos do PUT continuam antes; na reordenação, o ownership dos ids também.
- Sem token (cliente legado) as ações sequenciais funcionam como antes, mas a escrita que acontecer entre a leitura e a gravação da própria requisição é recusada com 409.
- PUT, DELETE e encerrar: a primeira escrita é um update condicional por `id + tenant_id + atualizado_em`, antes de qualquer nested write, na mesma transação; falha desfaz tudo. Campanha que sumiu nesse intervalo: 404.
- Publicação (status `ATIVA`): a ordem é lock do tenant → linha; versão divergente responde 409 antes do limite do plano. Sem token, a checagem de limite anterior à transação pode responder 403 antes do conflito.
- O carimbo é sempre maior que o anterior (mínimo +1 ms). No-op (já inativa, já encerrada) devolve o carimbo lido. A reordenação avança todas as campanhas do grupo, mesmo com prioridade igual.
- **Rollout:** a proteção só vale com todas as instâncias atualizadas.
- **Prova:** `campanhasEdicaoConcorrencia.pgitest.ts` (`CONS02_PG_URL`, banco local descartável) e caracterizações de campanhas. Resultados em [Prova final](#prova-final-cons-02c).

### Frontend

Envio do token, regras em `campanhas/versaoCampanha.ts`; o 409 é reconhecido por `utils/edicaoConcorrente.ts` e nunca é tratado como resultado incerto nem reenviado.

- **Editor:** guarda a versão da carga à parte do registro exibido. PUT de edição (nunca o POST de criação), publicar/reativar, desativar e encerrar enviam essa versão. Ela só avança por resposta da própria ação feita sobre ela; GET de conferência, prévia, lista ou resposta sem carimbo não a avançam. Conferência com carimbo diferente preserva o rascunho e vira conflito, mesmo sem alterações.
- **Conflito no editor:** `AvisoEdicaoConcorrente` bloqueia salvar, publicar/reativar, desativar, encerrar e reordenar; oferece a versão atual em nova aba e "Descartar e recarregar" (limite de 15 s; a tela só é trocada se a leitura der certo).
- **Reordenar:** envia `versoes` do grupo como o usuário o viu. No editor, a lista é relida antes de abrir o modal; se a versão desta campanha já não é a do rascunho, não abre. Prioridade e versão do rascunho vêm só da resposta, quando a versão enviada era a dele. Em 409 não há nova tentativa no mesmo modal, e um envio em voo não se repete por duplo clique.
- **Reordenar no editor:** durante a releitura e com o modal aberto, ficam bloqueados salvar (inclusive Enter), publicar/reativar, desativar, encerrar, descartar e as saídas do editor. O modal vale só para a entrada de rota que o abriu; resposta de outra entrada não altera o rascunho.
- **Desativar:** datas e status vêm da resposta do `DELETE`; campo ausente (backend antigo) preserva o valor da tela.
- **Listagem, Dashboard e Prévia:** enviam a versão do registro exibido. Resposta própria avança status e carimbo juntos; conferência substitui o registro inteiro; 409 fecha o diálogo, avisa e relê.
- **Limites (preexistentes):** o salvamento não tem limite próprio de tempo; no Dashboard, repetir antes da releitura apenas recebe outro 409; o bloqueio vale só com a tela montada; menu, topo e histórico do navegador seguem sem proteção de saída.

### Prova final CONS-02C

Resultados confirmados pelo mentor; não reexecutados pelo executor nesta atualização documental.

- **Testes e build:** 2610 testes npm do server; suíte completa com 3027, incluindo frontend, repetida após a revisão de layout; types/build do server e do frontend final aprovados. Widget inalterado (`6b6b8b1dbae4`). `versaoCampanha.test.ts` cobre as regras puras do frontend.
- **PostgreSQL:** 17 provas novas e 46 regressões existentes, todas aprovadas (ativação 3, cadastro 12, duplicação 10, reordenação 7, concorrência 11, lock timeout 3).
- **Antes e depois (local, autenticado):** antes, dois `PUT` retornavam 200 e duplicavam o conteúdo, e uma tela desatualizada reativava a campanha. Depois, os dois `PUT` retornam 200/409, com conteúdo único; a tela desatualizada recebe 409 e a campanha segue `INATIVA`, com o título preservado.
- **Navegador:** app real, router autenticado e PostgreSQL descartável; 390/820/1366 aprovados após o ajuste de layout. Aviso, diálogo e modal sem scroll horizontal; página da lista sem overflow.
- **Cenários no navegador:** dois salvamentos seguidos avançando a versão; conflito preservando o rascunho e bloqueando ações; abrir em nova aba; cancelar; GET 500 e nova tentativa; reordenar a própria campanha e em seguida mudar o status (o modal bloqueia salvar); grupo desatualizado; editor, Prévia e lista desatualizados; desativar, reativar e encerrar a própria campanha e salvar mantendo `data_fim`; `DELETE` efetivado com resposta perdida, conferido só por GET, sem sobrescrever o rascunho nem renovar o token.
- **Layout do editor:** a rodada anterior mediu `scrollWidth` 1374 em 1366 (barra do Preview e cards de modo de navegação); corrigido só com classes em `CampanhaForm.tsx`, antes da validação acima.
- **Limite da prova:** fontes externas bloqueadas no navegador; a aparência com elas carregadas não foi validada.

## Alterações não salvas no editor (UXR-01, etapa 1)

Proteção **parcial**, só no frontend (`CampanhaForm.tsx`); sem autosave ou rascunho local.

- Base de comparação: campanha carregada (edição) ou formulário inicial com o sistema padrão (nova). Sem base durante carga ou erro. A reordenação de prioridade, já persistida, atualiza a base.
- "Descartar alterações" (edição) e "Limpar" (nova) restauram a base, com confirmação; ficam desabilitados sem alterações. Não chamam a API.
- Com alterações, "Ver outras campanhas" e os três atalhos "Gerenciar sistemas" pedem confirmação; fechar/recarregar usa o aviso do navegador, que pode não aparecer em alguns dispositivos. Durante o salvamento essas saídas internas ficam bloqueadas.
- **Sem proteção:** menu lateral, topo, logout, voltar/avançar e demais navegações internas (fase posterior).
- O destino só é limpo automaticamente quando o catálogo o tem em outro sistema e não no atual, e ele difere do destino salvo (ou a campanha é nova); a ordem dos itens não interfere (`destinoPertenceAOutroSistema`).
- **Evidência posterior à correção dessa limpeza:** 352 testes web e build passaram. No Chrome, com dados fictícios (390/820/1366, edição e nova), foram confirmados: confirmação, Escape, sair sem salvar, `beforeunload` (evento cancelado só com alterações), restauração e a colisão de destino no catálogo, revertida ao final (`CATALOGO DUPLO true false`).
- **Prova extra, só em desktop:** texto rico e segmentação restaurados; "Gerenciar sistemas" cancelado; erro ao salvar preserva a edição, sucesso navega e a saída fica bloqueada durante o salvamento; o preenchimento assíncrono do padrão preserva a edição.
- **Limite da prova:** nem todas as variantes foram testadas.

## Catálogo de telas e destino

- Campanhas e tours copiam o destino, sem vínculo com a tela. Desativar ou reativar no catálogo ([UXR-05B](../arquitetura/frontend.md#catálogo-de-telas-erros-e-recuperação-uxr-05b)) só tira ou devolve a tela nos seletores, sem alterar o que está salvo.
- **Destino salvo preservado (UXR-05C, só frontend):** o editor carrega só telas ativas. Antes, se a tela do destino não estivesse entre elas e outro sistema tivesse uma com modo e alvo idênticos, o destino era limpo ao abrir a campanha, e salvar no modo tela gravava `Geral` (reproduzido pelo mentor no navegador com API fictícia). Agora, enquanto sistema, modo, tela, URL e `data_cy` forem exatamente os salvos, nada é limpo, inclusive após "Descartar alterações". Destino ou sistema alterado e campanha nova seguem a proteção anterior.
- Na aba Destino, uma tela preenchida sem correspondência ativa no sistema é informada por um aviso, que não bloqueia o salvamento. Se o GET do catálogo falhar, o aviso diz apenas que não foi possível conferir.
- **Limite:** campanhas já salvas como `Geral` por essa causa não são recuperadas automaticamente.
- **Prova do UXR-05C:** 388 testes web e build aprovados. Em Chrome descartável com API fictícia, sem dados reais, em 390/820/1366: alvo ERP Faturamento preservado com catálogo próprio, ambos, vazio, com falha e com outro único CRM; atrasos alternados de GET; descarte mantém a base, sem dirty; URL e `data-cy` preservados; troca deliberada de sistema continua limpando o destino incompatível. Regressão UXR01-extra aprovada.

## Eventos e avaliações

- `/api/widget/evento` registra eventos de campanha; `visualizacao`, clique CTA, interação de badge, dispensa e fechamento manual têm semânticas distintas. Rascunho/início futuro recusam gravação; campanha inativa/vencida só admite os fluxos com prova de exibição anterior previstos em `lib/campanhaGravacao.ts`. Evento sem essa prova pode retornar sucesso silencioso sem persistir; não interpretar todo HTTP 201 como nova linha.
- `/api/widget/eventos` registra evento de negócio do usuário (`track`) com tenant+sistema+usuário; não é visualização da campanha. A deduplicação por consulta dos últimos 5 segundos não é garantia atômica contra concorrência. Chave inválida produz no-op silencioso.
- Feedback geral NPS/CSAT, utilidade de destaque, confirmação de leitura e conclusão por evento têm endpoints próprios. Feedback identificado revalida histórico sob lock na transação; confirmação tem tratamento por ciclo em [reexibição](reexibicao.md). Não há uma garantia única de idempotência para todos os eventos.
- Clique CTA, resposta, confirmação ou evento configurado podem concluir etapa de jornada, validando tenant, referência e contexto na mesma transação. O cliente não conclui diretamente etapa de tour/campanha pelo endpoint genérico da jornada.
- **Confirmação de leitura (CAMP-AUD01):** no widget, sem `usuario_id` fora do preview nada é enviado nem aparece sucesso; a campanha continua aberta com aviso de que o sistema não identificou o usuário (em modal obrigatório surge também "Fechar", sem registrar). Falha de rede ou resposta ilegível mostra mensagem própria; `erro` da API é mantido. No editor, trocar entre Feedback e Confirmar leitura preserva "até responder/confirmar"; só "Apenas visualizar" volta para "uma vez". Campanhas já salvas não são alteradas (sem backfill). Exibir ou não essas campanhas a anônimos segue decisão de produto pendente.
- **Resposta atrasada (CAMP-AUD02):** sucesso, erro e telefone valem só para a exibição que enviou; ver [widget](widget.md#regras-relevantes).
- A [régua](../produto/regua-pos-feedback.md) pode enfileirar follow-up no mesmo tx do feedback elegível quando habilitada; resposta complementar fica separada e não altera NPS original. PATCH de telefone exige token específico de curta duração/uso único, não só UUID do feedback.

## Referências

`server/src/controllers/campanhas.ts`, `server/src/routes/campanhas.ts`, `server/src/controllers/widget.ts`, `server/src/lib/{regrasExibicao,campanhaGravacao,jornadaConclusao,feedbackTelefoneToken}.ts`, schema `Campanha`, `CampanhaRegraExibicao`, `CampanhaConteudoItem`, `CampanhaDestaqueItem`; `web/src/pages/campanhas/`; runtime `web/public/widget.js`.

## Dependências e contratos

Widget consome `/api/widget/campanha` e `/api/widget/candidatas`; eventos/feedback alimentam dashboard e CSV.

## Pontos de atenção

Atualizar `web/src/types.ts`, widget, preview e testes em alterações de payload. SCROLL/SLIDES têm runtime; tracking por clique em conteúdo não implica métrica de visualização por item.

## Limitações / não confirmado

Suporte de cada campo varia por tipo de campanha. Não houve validação de navegador/queries reais nesta consolidação.
