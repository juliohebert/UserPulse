# Criar e manter tours guiados

**Categoria:** Tours e jornadas  
**Para quem:** pessoas com permissão para gerenciar Tours, com apoio técnico para identificar elementos da tela.  
**Versão:** 1.2 · 27/12/2026

Um tour apresenta orientações em sequência, destacando partes da tela. Use-o para ensinar uma tarefa curta, com começo e fim claros.

## Planejar antes de cadastrar

Defina o sistema, a tela inicial e o objetivo. Escolha os elementos que serão destacados e peça ao responsável técnico sua identificação correta. Não adivinhe o conteúdo dos campos de identificação.

**Exemplo fictício:** ensinar a consultar relatórios em três passos: escolher o período, aplicar o filtro e ler o resultado.

## Preparar o sistema para gravar ou testar

1. Entre no painel com seu acesso. Gravar e testar passos de Tour exigem permissão para **Gerenciar Tours**, além da disponibilidade do recurso para sua conta. Se estiver usando uma senha temporária, troque-a antes.
2. Confira se o sistema está cadastrado e ativo em **Configurações → Sistemas**. Se você não acessa essa área, peça a conferência à administração.
3. Separe o endereço completo da página onde o fluxo começa. O site precisa corresponder à **URL base** ou aos **Domínios** cadastrados naquele sistema. Não basta o nome do produto ser parecido.
4. Confira com o responsável pela integração se essa página já tem o widget ligado à mesma conta e ao mesmo sistema.
5. Se a aplicação exigir login, entre nela antes de abrir o teste ou gravador pelo painel.

O painel pede uma autorização ao abrir cada nova aba. Aguarde **Autorizando…** e o aviso de abertura. Essa autorização não salva nem publica o tour. Sempre abra pelo painel; não reutilize links antigos nem tente montar o endereço do teste manualmente.

## Criar o tour

1. Abra **Tours Guiados** e clique em **Novo Tour Guiado**.
2. O editor abre na seção **Geral**. Preencha **Nome do Tour** e **Descrição**. No celular e no tablet, essa seção aparece antes dos passos ao criar um tour.
3. Em **Destino do tour**, selecione **Sistema**. Para uso independente de uma jornada, configure também como identificar a tela inicial: **Tela informada pelo sistema**, **Elemento da tela** ou **Caminho da URL**.
4. Na área **Passos**, selecione um passo ou use **Adicionar passo**.
5. Preencha **Título do passo** e **Descrição**. Em **O que acontece neste passo**, confira como a pessoa avança e se falta identificar o item da tela. A gravação preenche essa identificação para você.
6. Abra **Avançado: ajustes técnicos** só se precisar mudar o **Seletor** (o ponto da tela que será destacado; confirme o valor com a equipe técnica), a **Posição do tooltip** ou **Como avançar este passo?**. A opção **Avançar pelo botão Próximo** permite uma sequência conduzida pela pessoa. Se algo nesses campos impedir salvar, a tela abre a área e leva você até ele.
7. Organize a ordem dos passos.
8. Em **Exibição e distribuição**, escolha primeiro onde o tour será usado e, se for fora de uma jornada, defina a ativação e os gatilhos. Veja a seção seguinte.
9. Revise **Segmentação**, se precisar limitar o público. Separe os valores por vírgula; cada valor pode ter mais de uma palavra.
10. Clique em **Revisar e criar**, confira o resumo e conclua em **Criar tour**.

Ao editar, as ações correspondentes são **Revisar e salvar** e **Confirmar salvamento**.

No topo do editor, **Próximo passo** indica o que fazer em seguida e se há **Alterações não salvas**. É só uma orientação: nada é salvo nem publicado sozinho.

## Uso autônomo e uso em jornada

Em **Onde este tour será usado?**, marque **Dentro de uma Jornada**, **Autônomo, fora de Jornada** ou as duas opções. Uma jornada não exige que o tour esteja ativado nem que tenha gatilho.

No uso autônomo, **Exibição autônoma** mostra se ele está **Ativa** ou **Inativa**. Inativa, o tour não abre sozinho nem pelo comando da integração. O texto logo abaixo resume a situação atual.

**Destino e gatilho são coisas diferentes.** O **destino**, na seção **Geral**, registra o sistema e a tela onde o tour começa. O **gatilho** é o que abre o tour. Basta um dos gatilhos cadastrados ser atendido. O destino só decide a abertura em tours antigos salvos sem nenhum gatilho.

| Gatilho | Quando o tour abre |
|---|---|
| Entrada na tela | O sistema informa exatamente o nome de tela cadastrado. |
| Endereço (URL) | O endereço da página contém o texto cadastrado. |
| Elemento na tela | O elemento está na página quando o UserPulse verifica. |
| Botão de ajuda | A pessoa aciona a ajuda, em integrações sem a Central de Ajuda nova. |
| Evento do sistema | O sistema envia o evento cadastrado. |
| Manual (integração) | A equipe técnica inicia por comando. Sozinho, não abre o tour. |

Quando o destino já está preenchido, a tela pode sugerir o gatilho equivalente. Ele só é incluído se você clicar, e os gatilhos existentes continuam. Confira o texto sugerido: no endereço, o gatilho procura o trecho em qualquer parte.

Gatilho incompleto impede salvar, mesmo com o tour inativo ou com o uso autônomo desmarcado. A tela indica o campo a corrigir. Se ela pedir o tipo de identificação de um elemento, confirme o valor correto com a equipe técnica. Se não precisar do gatilho, remova-o.

Se você trocar o **Sistema**, nada é apagado: destino, gatilhos e domínios anteriores continuam preenchidos e aparece um aviso. Ajuste o que for preciso e clique em **Manter como está**, ou volte ao sistema anterior. **Limpar tela de início** apaga somente o destino; o aviso continua enquanto houver gatilhos ou domínios a conferir.

O comando para iniciar o tour pela integração aparece na tela **Testar tour**, em **Avançado**, somente com a exibição autônoma ativa e o gatilho **Manual (integração)** salvo.

Um tour exclusivo de jornada não exige destino. Nesse caso, confira o sistema e os elementos dos passos que serão usados nas etapas da jornada.

Não ative apresentação automática apenas para tornar um tour utilizável em uma jornada. Primeiro defina a forma de uso desejada.

## Gravar ou completar um fluxo no sistema

1. No editor do tour, confira **Nome do Tour** e **Sistema** na seção **Geral**.
2. No topo, clique em **Gravar fluxo**, para um tour novo, ou **Editar fluxo**, para um já cadastrado. A área de gravação abre na mesma tela.
3. Confira a **Página onde o fluxo começa**. Se o sistema tiver um só endereço cadastrado, ele já vem preenchido; se tiver mais de um, escolha na lista. Ajuste quando o fluxo começar em outra página. Se houver mais de um sistema, você também pode trocá-lo ali. Um endereço digitado por você é mantido na troca; se não pertencer ao novo sistema, o painel avisa.
4. Clique em **Iniciar gravação no sistema** ou **Editar fluxo no sistema**, conforme o caso.
5. Aguarde a nova aba e a barra **Gravando Tour**. No tour existente, os passos atuais também são levados ao gravador, se estiverem dentro do limite indicado pela tela.
6. Faça a sequência de cliques e preenchimentos que deseja ensinar. Use **Pausar** para deixar de capturar por um momento e **Continuar** para voltar. Use **Desfazer último passo** se capturar algo por engano.
7. Ao terminar, clique em **Finalizar** na barra ou **Finalizar e revisar** no painel lateral. Isso abre **Revisar passos** e a captura para.

**Gravar é diferente de visualizar uma prévia:** na gravação, você está interagindo com a aplicação e seus próprios cliques podem realizar ações normais nela. Prepare o exemplo com sua equipe antes de começar. A gravação não é contabilizada pelo UserPulse como uso real do tour.

O atalho **Gravar fluxo** da tela inicial, disponível conforme seu acesso, abre um tour novo já com a área de gravação. É o mesmo caminho descrito acima. Se houver mais de um sistema ativo, escolha o sistema antes de iniciar. O nome do tour só é exigido ao salvar, e nada é salvo sozinho.

## O que o gravador preenche e o que você revisa

Para proteger os dados da sua aplicação, o gravador não copia textos da tela, nomes nem o que foi digitado. Os títulos vêm genéricos, como **Clique no botão** ou **Preencha o campo**: escreva o título definitivo na revisão, sem dados de pessoas. Ele só aproveita identificadores da tela formados por palavras comuns de interface; os demais ficam de fora. O endereço inicial fica em branco quando tem número, nome, é a página principal ou não dá para identificar a tela com segurança: antes de ativar, revise o destino no editor.

Você pode navegar normalmente durante a gravação: a barra avisa e os passos continuam na mesma gravação. Quando há passos em mais de um momento da navegação, o campo **Seção** vem preenchido como **Trecho da navegação 1**, **2** e assim por diante, só para organizar a lista. Voltar a uma tela abre um novo trecho. Você pode trocar o nome; o que você escreveu é mantido.

Se aparecer **“Alvo não identificado com segurança”**, o botão **Passos prontos** fica bloqueado, porque o tour poderia apontar para o item errado. Use **Apontar novamente** e clique em algo que não muda, como o campo que abre a lista: quando o item é reconhecido com segurança, a troca é feita na hora. Se não for, o passo continua como estava; clique em outro controle fixo ou cancele a troca. Você também pode usar **Remover** e, se quiser, **Voltar a gravar**. Gravar outra vez o mesmo item de uma lista costuma repetir o aviso. Os ajustes técnicos do passo, como posição e forma de avançar, ficam em **Avançado**.

Apontar novamente não muda a forma de avançar que você escolheu. Se o novo item for de outro tipo, por exemplo um campo no lugar de um botão, a revisão avisa e oferece um botão para usar a forma mais comum para ele. Só muda se você tocar.

## Como o tour avança para quem usa

O tour não clica na aplicação pela pessoa, com uma única exceção: a opção **O botão Próximo abre o item**, para menus e formulários que a integração do seu sistema liberou. Nela, ao tocar em **Próximo**, o tour abre o item uma vez e só continua quando a tela aparece. Escolher profissional, data ou paciente e salvar ou confirmar continuam sendo ações da pessoa. Sem a liberação, o passo pede o clique no item.

Quando o passo pede uma ação (clicar no destaque, preencher um campo ou esperar um resultado aparecer ou sumir), **Próximo** e **Concluir** só aparecem depois que ela é feita, e não há como pular só essa etapa. Continuam disponíveis **Voltar**, que pede a ação de novo, e **Pular**, que encerra o tour sem contá-lo como concluído. Trocar de página, voltar ou recarregar, sem clicar no destaque, não conclui o passo.

## Retomar e respeitar a validade da gravação

O link de abertura vale por **10 minutos**; o painel mostra até que horário ele é válido. Depois de abrir o gravador, a sessão de captura vale por **2 horas**, com aviso **5 minutos antes** do término. Retomar não reinicia esse prazo.

Se a página recarregar durante a gravação, o UserPulse tenta retomar na mesma aba, com a mesma pessoa, sistema e site, enquanto a sessão estiver válida. Aguarde a barra voltar antes de continuar. Se aparecer **“Não foi possível validar a gravação agora. Recarregue a página para tentar de novo.”**, recarregue para uma nova tentativa.

Se o prazo terminar e houver passos capturados, a captura para e aparece a opção de copiar os passos. Faça isso **na própria aba, antes de recarregar, fechar ou sair**. Depois de sair, não conte com a recuperação desses passos. Se a autorização for recusada, volte ao painel para iniciar uma nova gravação.

## Revisar, copiar os passos e salvar no painel

1. Em **Revisar passos**, confira títulos, descrições, ordem e forma de avanço. Ajuste ou remova os passos que não devem fazer parte do tour.
2. Se faltou algum passo, clique em **Voltar a gravar**. A barra retorna; se estiver pausada, use **Continuar**. Um passo removido pode ser gravado de novo e entra no fim da lista.
3. Quando estiver pronto, clique em **Passos prontos**. Essa ação encerra a captura e apresenta o resultado; **não salva o tour no painel**.
4. Clique em **Copiar passos para o editor** (na edição, **Copiar passos para atualizar o Tour**). Dá para copiar quantas vezes precisar. Em **Avançado** ficam o texto técnico e **Baixar arquivo**.

Se você clicar em **Fechar** no resultado, a barra **Passos prontos** oferece **Reabrir revisão** ou **Descartar**, que pede confirmação. Recarregar a página na mesma aba também recupera os passos, enquanto a sessão de 2 horas estiver válida e a pessoa, o sistema e o site forem os mesmos. Fechar a aba, abrir um novo link de gravação ou o fim do prazo descartam: copie antes. Se o navegador recusar a cópia, o texto aparece selecionado em **Avançado**: use **Ctrl+C** (ou **Cmd+C**). Depois de mudar de página ou recarregar, confira na revisão se algum campo ficou repetido e remova o que sobrar.

Depois de copiar:

5. Volte à aba do editor e clique em **Colar passos gravados**. Se o formulário já tiver passos, confirme em **Substituir** ou escolha **Manter atuais**.
6. Se o navegador não liberar a área de transferência, a tela abre um campo: cole com **Ctrl+V** (ou **Cmd+V**) e clique em **Usar passos colados**.
7. Confira a lista no formulário e use **Revisar e criar → Criar tour**, para um tour novo, ou **Revisar e salvar → Confirmar salvamento**, para o existente. Aguarde a confirmação de salvamento.

Colar os passos troca apenas a lista que está na tela. Nada é salvo nem publicado até você revisar e confirmar. Se sair antes, o painel avisa sobre as alterações não salvas.

O gravador aberto pelo editor não leva à importação: volte à aba de onde saiu, onde está o seu rascunho. A importação por arquivo continua na lista de tours, com permissão mais restrita.

## Testar um tour salvo no sistema real

Não é preciso ativar o tour. Quem tem apenas permissão de visualizar vê o resumo, sem a opção de testar.

1. Salve o tour. O teste usa a última versão salva.
2. Na listagem, no editor ou nos resultados do tour, clique em **Testar tour**.
3. Em **Testar no sistema real**, confira o sistema e a **URL de destino**. Quando a URL base do sistema é válida, ela já vem preenchida; ajuste para a página onde o fluxo começa, dentro dos endereços permitidos que a tela mostra.
4. Clique em **Testar no sistema real**. Aguarde a autorização e a nova aba.

É o modo teste: o tour abre na sua aplicação, sem registrar eventos, cliques ou conclusões. Se a tela avisar que falta sistema, endereço ou passo, corrija o cadastro indicado e volte a testar.

## Testar passos colados antes de salvar

1. No editor, abra **Gravar fluxo** ou **Editar fluxo** e clique em **Colar manualmente ou testar antes**.
2. Confira o sistema ativo e o endereço e cole no campo o que você copiou no gravador.
3. Clique em **Testar estes passos**. Aguarde a autorização e a nova aba.
4. Siga as orientações do tour, fazendo as ações que ele pedir (elas são reais na aplicação). O teste usa os passos colados; não substitui a lista do formulário nem salva o tour.

**Na prévia, os controles do tour não clicam em botões da aplicação, não abrem links e não enviam formulários.** Na revisão do gravador e em **Testar passo**, um passo que depende de interação mostra **Simular avanço**: nada é feito na aplicação. No teste no sistema real, na visualização como usuário final e no teste de jornada não há simulação desse passo: o tour avança como para quem usa, quando **você** faz a ação no item destacado; essa ação é real na aplicação e pode salvar ou enviar dados. A prévia não contabiliza eventos, visualizações ou conclusões nos resultados reais. Ela ajuda a conferir a apresentação, mas não comprova que uma operação foi realizada na aplicação.

A abertura é válida por **10 minutos**, com horário informado no painel. Se recarregar a página, a prévia não é retomada: volte ao painel e abra um novo teste. Se a aba mostrar uma tela de login em vez da prévia, entre na aplicação e depois gere outra abertura pelo painel.

## Se a gravação ou o teste não abrir

| Mensagem ou situação | O que fazer em seguida |
|---|---|
| “Selecione um sistema ativo…” | Confira o Sistema do tour; peça à administração para cadastrar ou reativar o sistema correto. |
| “A URL não pertence aos endereços cadastrados…” | Corrija a URL inicial ou peça a conferência da URL base e dos domínios. Abra novamente pelo painel. |
| “O navegador bloqueou a nova aba…” | Permita pop-ups para o UserPulse e clique novamente na ação de abertura. |
| A aba abre, mas a barra **Gravando Tour** não aparece | Entre no sistema, se ele pedir login, e abra a gravação de novo pelo painel. Se continuar, peça ao responsável técnico para conferir o widget daquela página. |
| “Sua sessão terminou” ou falta de permissão | Entre novamente no painel; se continuar bloqueado, peça à administração que confira seu acesso e a disponibilidade do recurso. |
| Link antigo, prévia não autorizada ou expirada | Volte ao painel e abra um novo teste ou gravador. Não reutilize o link anterior. |
| Aviso de que a página não informou o sistema necessário | Peça ao responsável técnico para conferir a integração da página com o sistema escolhido; depois abra novamente pelo painel. |
| Fluxo grande demais | Divida em tours menores ou encurte os textos. Se a tela oferecer gravador vazio, copie os passos atuais antes e use essa opção apenas se quiser começar outra captura sem eles. |
| Nenhum passo capturado | Faça ao menos uma interação que deva fazer parte do fluxo antes de finalizar. |

## Manter o tour atualizado

Se a tela mudar, revise os elementos destacados e a sequência. Um tour pode deixar de encontrar o alvo quando um botão é removido, renomeado ou passa a aparecer em outro momento.

Antes de alterar ou excluir um tour usado em jornadas, leia os avisos de dependência e combine a mudança com quem mantém essas jornadas. Importação e exclusão definitiva têm permissões mais restritas que edição comum.

Se surgir aviso de edição por outra pessoa, copie o que precisar e compare com a versão atual antes de descartar e recarregar. Veja [Jornadas](jornadas.md) e [Dúvidas frequentes](troubleshooting-faq.md).
