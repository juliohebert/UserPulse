# Organizar jornadas e acompanhar o progresso

**Categoria:** Tours e jornadas  
**Para quem:** pessoas que gerenciam Jornadas ou acompanham seus resultados.  
**Versão:** 1.2 · 27/12/2026

Uma jornada reúne atividades em pacotes. Cada etapa pode abrir um tour, uma campanha ou um link. Ela ajuda a orientar uma sequência de aprendizado e acompanhar o progresso de pessoas identificadas.

## Criar uma jornada

1. Abra **Jornadas** e clique em **Nova Jornada**.
2. Preencha **Título** e **Descrição**.
3. Escolha **Sistema**. Para uma jornada de um produto específico, selecione esse sistema; **Todos os sistemas** tem alcance mais amplo.
4. Mantenha a jornada inativa enquanto prepara o conteúdo.
5. Em **Estrutura da jornada**, clique em **Adicionar pacote** e preencha **Título do pacote** e **Descrição** no **Painel de edição**. O pacote já vem com uma etapa de link, que você pode ajustar ou remover.
6. Dentro do pacote, em **Adicionar etapa**, escolha **Tour guiado**, **Campanha** ou **Link externo**.
7. Preencha **Título da etapa** e selecione o **Tour guiado**, a **Campanha** ou a **URL**, conforme o tipo. Para links, use endereço HTTPS válido. Em etapas de tour ou campanha, um título em branco é preenchido com o título do conteúdo escolhido.
8. Confira quais pacotes e etapas ficam ativos e quais são obrigatórios.
9. Revise **Público e segmentação** e, se precisar, abra **Opções avançadas** para ajustar refazer etapas, ordem dos pacotes e avaliação.
10. Com a jornada inativa, use **Salvar rascunho**. Confira a sequência pelo teste descrito abaixo. Para disponibilizá-la depois da revisão, edite, ligue a opção **Jornada ativa** e use **Salvar e publicar**.

## O que o botão de salvar faz

| Botão | Quando aparece | Resultado |
|---|---|---|
| **Salvar rascunho** | A jornada está e continua inativa | Guarda o trabalho; os usuários não veem. |
| **Salvar e publicar** | Você ligou **Jornada ativa** e ela ainda não estava ativa | A jornada fica disponível para os usuários. |
| **Salvar na jornada ativa** | A jornada já está ativa | As mudanças passam a valer assim que você salva. |
| **Salvar e desativar** | Você desligou **Jornada ativa** | A jornada deixa de aparecer. |

## Ver o que falta

Na barra do editor, **Pendências** mostra entre parênteses quantos avisos há e leva você à lista. No fim do **Painel de edição**, a lista **Antes de publicar** (ou **Antes de salvar**, se a jornada estiver marcada como ativa) mostra quantos itens faltam. Use **Ir para o item** para abrir o pacote ou a etapa já no campo certo.

- **Impede salvar:** corrija antes de salvar. Exemplos: título vazio, pacote sem etapa ou link sem `https://`.
- **Só para publicar:** o rascunho pode ser salvo; para publicar, corrija. Exemplos: tour sem passos ou campanha que não está ativa.
- **Conferir:** a tela não tem informação suficiente para afirmar que há problema. O sistema confere ao salvar.

A lista é uma ajuda. Ao salvar, o sistema confere tudo novamente e pode apontar algo que a tela não consegue ver, como um passo de tour sem o elemento definido.

Em uma jornada vinculada a um sistema, tours e campanhas das etapas precisam ser desse mesmo sistema. Confira também se os conteúdos referenciados estão prontos para uso.

## Usar a barra do editor

A barra fica no alto da tela e continua visível enquanto você rola a página. No celular, ela pode ocupar duas linhas. Os atalhos levam você até uma parte do editor e não salvam nada.

| Atalho ou aviso | O que faz | Quando aparece |
|---|---|---|
| **Estrutura** | Vai para a estrutura da jornada. | Em celular, tablet e janelas mais estreitas. |
| **Voltar à edição** | Vai para o **Painel de edição**, no item escolhido. | Em todas as telas, exceto as muito largas. |
| **Ver prévia** | Vai para a **Prévia ilustrativa**. | Em todas as telas, exceto as muito largas. |
| **Pendências** | Vai para a lista do que falta. | Sempre. |
| Botão de salvar | Salva a jornada. O nome muda conforme a situação, como explicado acima. | Sempre. |
| **Salvo** | Avisa que o salvamento deu certo. | Depois de salvar, até você fazer outra alteração. |
| **Ver erro** | Leva você à mensagem no alto do editor. | Quando há um erro ou conflito, como um salvamento recusado. |

Em telas muito largas, estrutura, painel e prévia aparecem lado a lado, por isso os três primeiros atalhos não são necessários. O botão **Cancelar** fica no alto da página, fora da barra.

## Criar um tour exclusivo dentro da jornada

Em uma etapa do tipo **Tour guiado**, quem tem permissão para gerenciar Tours pode usar **+ Criar Tour exclusivo desta Jornada**. O tour nasce como rascunho, fica selecionado na etapa e não é apresentado sozinho. Você continua no editor, e a jornada ainda precisa ser salva.

- Jornada de um sistema: o tour é criado nesse mesmo sistema. A frase abaixo do botão mostra qual é.
- Jornada para **Todos os sistemas**: se houver mais de um sistema ativo, escolha **Sistema do novo Tour** antes de criar.
- Se o botão estiver indisponível, leia o aviso abaixo dele. O sistema da jornada pode estar inativo, ou a lista de sistemas pode não ter carregado; nesse último caso, use **Tentar carregar os sistemas novamente**.

Enquanto o tour está sendo criado, os botões de mover e excluir ficam pausados. Se a tela avisar que o tour foi criado, mas não foi vinculado, abra a etapa desejada, clique em **Atualizar lista de tours** e selecione-o.

Antes de disponibilizar a jornada, grave os passos do novo tour, como explicado abaixo.

## Gravar os passos sem sair da jornada

Com um tour selecionado na etapa, quem tem permissão para gerenciar Tours vê o botão **Gravar passos** (tour ainda vazio) ou **Editar passos** (tour que já tem passos). Se a lista de tours não carregou, o botão se chama **Gravar ou editar passos**.

1. Clique no botão. O tour abre em uma nova aba e a jornada continua aberta, com o que você ainda não salvou.
2. Na nova aba, faça a gravação, traga os passos com **Colar passos gravados** e **salve o tour**. A gravação sozinha não salva nada.
3. Volte à aba da jornada e clique em **Atualizar lista de tours**. A lista de pendências é conferida de novo, sem recarregar a página.
4. Quando terminar, salve a jornada.

A lista não se atualiza sozinha. Se você publicou uma campanha em outra aba, use **Atualizar lista de campanhas** na etapa de campanha. Se a atualização falhar, a tela mantém o que já estava e você pode tentar de novo.

## Encontrar e organizar os itens no editor

- **Estrutura da jornada** reúne as informações gerais, os pacotes e as etapas. Clique no item para editá-lo. Use as setas para mudar a ordem e a lixeira para remover.
- **Painel de edição** mostra os campos do item escolhido. No computador, fica ao lado da estrutura; no celular e no tablet, logo abaixo. Para ir de um ao outro, use **Estrutura** e **Voltar à edição** na barra do editor, ou role a página.
- **Prévia ilustrativa** simula o rascunho na Central de ajuda, inclusive o que ainda não foi salvo; não é a tela real. Os usuários só veem a Central de ajuda quando ela está habilitada para o sistema. A prévia só permite navegar entre pacotes e etapas, sem alterar nada. Itens inativos aparecem sinalizados para conferência.

Mudanças na estrutura, inclusive remoções, só são gravadas quando você salva.

Ao excluir um pacote que tem etapas, a tela pede confirmação e informa quantas etapas saem junto. **Cancelar** mantém tudo como estava. Se houver itens já salvos, depois do salvamento o progresso das pessoas nessas etapas deixa de contar e o histórico perde o vínculo com elas.

## Exemplo fictício

**Jornada:** Primeiros relatórios no Portal Horizonte.  
**Pacote:** Conheça os relatórios.

1. Tour para localizar os filtros.
2. Campanha explicando como interpretar o resultado.
3. Link para um guia de consulta já disponível em HTTPS.

O link da etapa é diferente de um artigo da aba Documentações. Consultar Documentações e Novidades não altera o progresso da jornada.

## Testar na aplicação antes de disponibilizar

Para abrir o teste, você precisa estar conectado ao painel, com permissão para **Visualizar Jornadas** e acesso disponível à conta. Se estiver usando uma senha temporária, troque-a antes. Criar ou alterar a jornada continua exigindo permissão para gerenciar o módulo.

1. Salve a jornada e as alterações feitas no editor. O teste usa **a última versão salva**, não o que ainda estiver sendo digitado.
2. No editor, na área **Prévia ilustrativa**, clique em **Testar na aplicação**. Você também encontra essa ação no ícone de olho da lista de **Jornadas**.
3. Na janela **Testar na aplicação**, confira **Sistema**. Se a jornada pertence a um sistema específico, ele já vem escolhido e não pode ser trocado nessa janela. Se ela vale para **Todos os sistemas**, escolha onde quer testar.
4. Preencha **URL da aplicação** com o endereço completo da página de início. Quando há URL base cadastrada para o sistema escolhido, ela pode vir preenchida; confira se é a página desejada.
5. O sistema precisa estar cadastrado e ativo. O site da página deve corresponder à **URL base** ou aos **Domínios** desse sistema e, se a jornada tiver uma restrição de domínio, também respeitá-la.
6. Confira com o responsável pela integração se essa página tem o widget associado à mesma conta e ao sistema escolhido. Se ela exigir login, entre na aplicação antes de abrir o teste.
7. Clique em **Abrir teste** e aguarde **Autorizando…**. O painel autoriza a abertura e mostra o horário de validade; o teste aparece em uma nova aba.
8. Na aba aberta, percorra os pacotes e etapas disponíveis e confira os textos e a sequência.

Escolher um sistema para testar uma jornada global não altera o cadastro da jornada. No teste, etapas que pertencem a outros sistemas ficam indisponíveis. Para conferi-las, volte ao painel e abra outro teste com o sistema correspondente.

## O que a prévia faz e o que não faz

O teste é uma simulação. **Ele não realiza ações na aplicação nem contabiliza eventos, respostas ou conclusões nos resultados reais da jornada.**

- Ao abrir uma etapa de tour, use os controles da prévia para simular o avanço. Eles não acionam os botões da aplicação nem enviam formulários.
- Ao escolher uma etapa de link, a prévia avisa **“Prévia: o link não é aberto.”**; ela não abre a página de destino.
- O progresso mostrado no teste é apenas da simulação; não é o progresso real de uma pessoa.

A autorização de abertura vale por **10 minutos**. Cada clique em **Abrir teste** gera uma nova autorização. Não reutilize endereços antigos. Se recarregar a página da prévia, ela não retoma: volte ao painel e abra outro teste. Se a aplicação redirecionar para login, entre nela e depois volte ao painel para uma nova abertura.

Para criar ou ajustar o tour de uma etapa, use o editor de **Tours Guiados**. A gravação, a retomada e a revisão até **Passos prontos** estão em [Criar e manter tours guiados](tours.md). Testar uma jornada não grava um fluxo nem salva mudanças nos tours.

## Se o teste não abrir

| Mensagem ou situação | O que fazer em seguida |
|---|---|
| “Salve a Jornada como rascunho…” ou aviso de alterações não salvas | Salve a jornada; depois clique novamente em Testar na aplicação. |
| “Escolha o sistema onde o teste será aberto” | Na janela de teste da jornada global, selecione um sistema ativo. |
| Sistema inativo ou indisponível | Peça à administração para conferir ou reativar o sistema vinculado. Não escolha outro sistema para contornar o vínculo. |
| URL fora dos endereços do sistema ou dos domínios da jornada | Corrija o endereço ou peça a conferência do cadastro e das restrições de domínio. |
| Nova aba bloqueada | Permita pop-ups para o UserPulse e clique novamente em Abrir teste. |
| Sessão encerrada ou falta de permissão | Entre novamente no painel; se o aviso continuar, peça à administração que confira seu acesso e a situação da conta. |
| Prévia antiga, expirada ou encerrada pelo recarregamento | Volte ao painel e abra outro teste. |
| Falha ao carregar os sistemas | Feche a janela e use Testar na aplicação novamente. Se persistir, procure a administração. |

## Pedir uma avaliação ao final

A opção **Pedir avaliação ao concluir** oferece três respostas: não ajudou, ajudou e muito útil. A participação é opcional, sem texto livre, com uma resposta por pessoa nessa jornada. Essa avaliação não é o NPS de uma campanha.

## Acompanhar resultados

Na lista de **Jornadas**, abra **Resultados** da jornada desejada.

- **Abriram:** pessoas identificadas que abriram a jornada.
- **Iniciaram:** pessoas identificadas que iniciaram.
- **Concluíram:** pessoas identificadas com conclusão registrada.
- **Taxa de conclusão:** entre quem iniciou, a proporção que também concluiu.

Os resultados são acumulados desde o início, por pessoas distintas identificadas. “Ainda não concluíram” não significa abandono. Uma conclusão histórica sem início registrado pode aparecer em Concluíram sem entrar na taxa; leia a observação exibida pela tela.

## Cuidados ao mudar uma jornada

Trocar o sistema só é permitido com a jornada inativa e sem eventos registrados. Se o sistema vinculado ficar inativo, a jornada não passa automaticamente a valer para todos os outros sistemas.

Se houver conflito de edição, preserve suas anotações e compare com a versão atual antes de recarregar.

Veja também [Tours guiados](tours.md).
