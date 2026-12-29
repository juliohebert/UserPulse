# Validação local — HELP-CLIENTE-01B

**Pendência UX-CAD02:** `jornadas.md` foi atualizado para o editor reorganizado, ainda não publicado. `jornadas.html` foi regenerado na revisão do mentor (resultado OK informado por ele); depois disso a fonte mudou com os atalhos da barra do editor (JORN-UX-01C), então o HTML está desatualizado até o mentor executar o gerador. Conferir os rótulos no navegador antes de publicar.

**Versão atual:** 1.2 · **Data:** 27/12/2026. Complemento de Tours/Jornadas após integração da P0; conteúdo para release futura. Os demais guias permanecem como na revisão editorial anterior.

## Atualização atual — P0 integrada em 5bc3a50

- **Informação recebida do solicitante:** PR #347 integrada na main em `5bc3a50`; esta worktree foi atualizada preservando os arquivos dos guias. Isso informa integração, não publicação da aplicação ou dos artigos.
- **Git local conferido:** HEAD `5bc3a504f36ce80c84d5e4ba5c54a139495395db`, branch `docs/ajuda-usuario-final`. Status de entrada: somente `docs/ajuda-usuario/` e `web/public/guias/` não rastreados. A lista de worktrees foi consultada; não houve leitura de arquivos ou escrita nas outras worktrees.
- Recorte autorizado: instruções de `tours.md` e `jornadas.md`, seus HTML gerados e este registro. Fontes dos outros 11 artigos, gerador, CSS e catálogo são preservados. Mantida a versão editorial 1.2 para não alterar o versionamento dos demais artigos.
- `catalogo.json` mantém `url: null` no topo e em todos os artigos. O campo de referência anterior documenta a revisão geral em `ffe4a26`; este complemento documenta a revisão dirigida de Tours/Jornadas em `5bc3a50`. Nenhuma URL HTTPS de release foi confirmada.

## Fluxo conferido no código integrado

| Ponto | Fontes locais lidas | Instrução incorporada |
|---|---|---|
| Autorização pelo painel | `web/src/utils/autorizacaoPrevia.ts`, `hooks/useAutorizacaoPrevia.ts`; `server/src/controllers/autorizacaoPrevia.ts`, `lib/autorizacaoPrevia.ts`, `routes/{tours,jornadas}.ts` | Nova abertura a cada clique, sessão do painel, senha temporária e permissão necessária. Tours exigem Gerenciar; o teste de Jornada aceita Visualizar, sem permitir edição por esse nível. Plano/situação da conta continuam aplicáveis. |
| Sistema ativo e origem | Mesmas fontes; `web/src/pages/tours/{Form,Gravador}.tsx` | Selecionar sistema ativo e endereço correspondente à URL base ou domínios cadastrados; página com integração da mesma conta/sistema. Nos guias, explicado como correspondência do site, sem credenciais, parâmetros ou detalhes de implementação. |
| Modal da Jornada | `web/src/pages/jornadas/{Form,Index,TestarJornadaModal}.tsx` | Salvar antes de testar; Testar na aplicação abre a janela; vínculo fixa o sistema e jornada global exige escolha explícita. URL deve respeitar também os domínios da jornada. Abrir teste autoriza e abre outra aba. |
| Captura e retomada | `web/public/widget.js` (`recorderFinalizar`, `recorderFecharRevisao`, `previaRetomar` e persistência do gravador) | Pausar/Continuar, desfazer, tentativa de retomada na mesma aba após recarga, mesma pessoa/sistema/site e prazo restante. Falha transitória orienta recarregar; recusa exige nova abertura pelo painel. Não há promessa de recuperação de passos descartados. |
| Revisão e JSON | `widget.js` (`recorderHtmlRevisao`, `recorderGerarJsonFinal`, painel final); `pages/tours/Form.tsx` | Finalizar abre Revisar passos e para a captura; Passos prontos mostra o resultado. Copiar/baixar/fechar não apagam (Reabrir revisão ou Descartar com confirmação) nem salvam o tour (MOTOR-01B, local). Colar, Substituir passos e revisão/salvamento no painel (o atalho Atualizar Tour existente foi removido). Importação continua sujeita ao acesso próprio. |
| Validade | `server/src/lib/autorizacaoPrevia.ts`, `web/src/utils/autorizacaoPrevia.ts`, `widget.js` | Abertura autorizada por 10 minutos; gravação por 2 horas, aviso 5 minutos antes, sem reiniciar o prazo ao retomar. Expiração por tempo oferece cópia/download dos passos que restaram na própria aba, antes de sair/recarregar. Não foi descrito encerramento automático da prévia ao completar 10 minutos: esse prazo é da autorização de abertura. |
| Prévia sem operações/eventos reais | `widget.js` (`tourProximo`, modo teste de Jornada, bloqueios de conteúdo real e gravação de eventos) | Próximo simula o avanço, não clica em botões da aplicação, não abre links nem envia formulários. Não contabiliza eventos, respostas ou conclusões reais. Prévia não é retomada após recarga. A gravação é distinguida: os cliques da própria pessoa continuam sendo ações normais na aplicação. |
| Erros e próximo passo | `utils/autorizacaoPrevia.ts`, `TestarJornadaModal.tsx`, mensagens do widget | Tabelas de orientação para URL/sistema, popup bloqueado, sessão/permissão, expiração, recarga, integração incompleta, fluxo grande e ausência de passos. Textos técnicos da implementação não foram levados aos tutoriais. |

A pendência anterior de aguardar a integração da nova prévia está **atendida para este recorte documental**, pela revisão do código integrado. Não se afirma que houve deploy da P0. Os guias foram preparados para acompanhar a release futura.

## Confirmação de recuperação de senha recebida

**Júlio confirmou a entrega de e-mail de recuperação de senha às 20h33 de 27/12/2026**, conforme informação recebida nesta solicitação. A pendência de prova de envio daquele fluxo fica atualizada por essa confirmação operacional datada; não foi um envio realizado por este executor.

A confirmação é de recebimento dessa mensagem de recuperação. Não implica entrega garantida para todas as pessoas, testes de todos os convites ou validação de todas as etapas de troca de senha. Os demais guias conservam a orientação de conferir endereço, spam e administração quando necessário. Nada nessa confirmação habilita canais externos da régua pós-feedback.

## Evidências recebidas do mentor

Relato trazido pelo solicitante nesta etapa, **não reexecutado aqui**:

- Mentor verificou **3.199 testes**.
- Verificação em **Chrome, em 390/820/1366**, com **painel + host e PostgreSQL (PG)**.
- Verificação de **14 guias/páginas em três larguras**. O pacote local tem 13 artigos e um índice HTML, totalizando 14 páginas.

Essas evidências são registradas como recebidas. Não equivalem a publicação nem a uma nova rodada visual executada sobre o texto acrescentado nesta atualização. A leitura de código e o `--check` locais têm alcance próprio, descrito abaixo.

## Verificações locais desta atualização

- Antes das edições, foi calculada uma assinatura dos **29 arquivos fora do recorte de alteração**, incluindo os outros guias, catálogo, gerador, CSS, índice e HTML correspondentes. SHA-256 agregado: `a66a0d160e2a03cf6eafc6de65d9a4560bec5fa233ac642965dd2454cf4dbc19`. A assinatura exclui apenas `tours.md`, `jornadas.md`, `validacao.md`, `tours.html` e `jornadas.html`.
- Executados `ls "web/public"` para conferir o diretório-pai, `python3 -B docs/ajuda-usuario/gerar_guias.py` e `python3 -B docs/ajuda-usuario/gerar_guias.py --check`. Ambos os comandos do gerador passaram. Resultado: **14 HTML + 1 CSS; 246 referências locais válidas; 120.970 bytes UTF-8**. Escape, estrutura, âncoras, catálogo, padrões de dados privados e determinismo conferidos; saída final idêntica às fontes. O modo `--check` não escreveu arquivos.
- Assinatura agregada repetida após a geração: **29 arquivos, mesmo SHA-256** `a66a0d160e2a03cf6eafc6de65d9a4560bec5fa233ac642965dd2454cf4dbc19`. Confirmada a preservação byte a byte de todos os arquivos fora do recorte, incluindo os outros 11 guias, catálogo, índice, CSS e gerador. Só `tours.md`, `jornadas.md`, `validacao.md`, `tours.html` e `jornadas.html` tiveram conteúdo alterado nesta atualização.
- Leitura dos dois HTML regenerados confirmou os novos passos e tabelas de erro. O catálogo foi conferido e mantém `url: null` em todas as entradas; nenhuma URL de release foi inventada.
- `git status --short --branch` final: `docs/ajuda-usuario-final`, com os mesmos dois diretórios não rastreados. `git diff --exit-code HEAD` retornou código 0, sem alteração rastreada da aplicação. Nenhuma suíte do produto ou navegador foi executado aqui; as provas do mentor permanecem registradas como recebidas.

## Limites da entrega atual

- Somente leitura local e escrita dos arquivos autorizados; sem execução da aplicação, suíte de testes do produto, navegador, acesso externo, segredos ou banco por este executor.
- Nenhum commit, merge ou deploy. Nenhuma edição de código do produto, rotas, widget, build, gerador ou estilo.
- Integração da P0, evidências do mentor e entrega do e-mail são informações recebidas, distintas da conferência local. Release HTTPS e cadastro dos links na Central existente continuam fora desta missão.

## Histórico — revisão editorial geral em ffe4a26

Os registros seguintes descrevem a revisão anterior da versão 1.2. A antiga pendência da P0 e a pendência de entrega do e-mail são históricas e foram atualizadas pelas seções acima.

### Base efetivamente conferida na revisão anterior

- Branch local: `docs/ajuda-usuario-final`.
- HEAD e referência solicitada: `ffe4a267483f0180109f93f628ab1622a4fb9f11` (`ffe4a26`). Mensagem local: merge da entrega de domínio próprio do UserPulse.
- `git status --short --branch`: pacote já existente em `docs/ajuda-usuario/` e `web/public/guias/` como não rastreado; nenhuma alteração rastreada na aplicação.
- `git worktree list --porcelain`: lista consultada apenas para identificar esta worktree; sem leitura ou edição de arquivos das outras.
- `git diff --exit-code ffe4a26 -- server/src web/src web/public/widget.js web/public/widget-loader.js`: código 0, sem diferenças. Por isso, as leituras dirigidas do código local correspondem à referência solicitada.
- O estado publicado em `ffe4a26` é informação recebida do solicitante. O Git confirma a revisão local, não uma nova consulta ao ambiente de produção. Não houve rede, banco ou leitura de segredos.

### Revisão dos 13 artigos contra ffe4a26

| Artigo | Fontes lidas na revisão | Resultado editorial |
|---|---|---|
| Primeiros passos | `web/src/App.tsx`, menu e páginas dos módulos; `web/src/utils/permissions.ts` | Menu e acesso condicionados às permissões; Central reaproveitada. Sem promessa de entrega de e-mail. Retirado aviso editorial de preview. |
| Sistemas | `web/src/pages/Sistemas.tsx`, `server/src/controllers/sistemas.ts` | Nome/slug/identificador, padrão, ativação e conferência preservados; explicitada separação de múltiplos domínios por vírgula. |
| Integração com widget | `web/src/pages/Integracao.tsx`, rotas de Configurações | Seções e botão Copiar correspondem à tela; texto distingue cadastro e instalação, sem novo procedimento de integração do próprio painel. |
| Campanha de aviso | `web/src/pages/campanhas/{Index,CampanhaForm}.tsx`, `server/src/controllers/campanhas.ts` | Rascunho/publicação, frequência em Exibição, datas em Agendamento e vigência e ações de status conferidos. |
| Confirmação de leitura | `web/public/widget.js`, `web/src/pages/campanhas/{CampanhaForm,CampanhaDashboard}.tsx` | Acrescentado o passo real: marcar “Confirmo que li esta comunicação” antes de “Li e entendi”. Resultado descrito pelos cartões existentes, sem supor listagem individual de confirmações. Taxa usa exibições como denominador. |
| Feedback/NPS | `web/src/pages/campanhas/CampanhaForm.tsx`, `server/src/controllers/dashboard.ts` | Opção Enviar feedback, comentários por categoria e cálculo NPS conferidos; sem misturar média, confirmação ou resposta complementar. |
| Indicadores | `web/src/pages/campanhas/CampanhaDashboard.tsx`, `server/src/controllers/dashboard.ts` | Botão CSV, período, filtros de tabela e indicadores mantidos; visualizações não tratadas como pessoas distintas. |
| Tours | `web/src/pages/tours/Form.tsx`, permissões de conteúdo | Nome, passos, revisão/salvamento e distribuição conferidos. Destino independente exigido somente quando há uso independente; tour exclusivo de jornada não recebe essa exigência. Nenhuma instrução da nova prévia acrescentada. |
| Jornadas | `web/src/pages/jornadas/{Form,Index,Resultados}.tsx`, `server/src/controllers/jornadas.ts` | Pacotes/etapas, sistema, ativação, avaliação e resultados conferidos. Troca de sistema exige inatividade e ausência de eventos. Nenhuma instrução da nova prévia acrescentada. |
| Administração da Central | `web/src/pages/jornadas/CentralAjuda.tsx`, `server/src/routes/{conteudosAjuda,centralAjudaConfig}.ts` | Campos/limites, tipo/sistema imutáveis, rascunho/publicação/arquivamento/reativação preservados. Retirada referência ao tenant interno da instrução pública; destino editorial interno permanece nesta documentação de gestão. |
| Permissões | `web/src/pages/Usuarios.tsx`, `web/src/utils/permissions.ts`, `server/src/lib/permissoesModulo.ts`, `server/src/middleware/requireEscritaTenant.ts` | Níveis por módulo, tetos administrativos e configuração da Central conferidos. Concessão de Campanhas não concede Régua por personalização. Convite e senha temporária sem promessa de recebimento de e-mail. |
| Régua pós-feedback | `web/src/pages/regua/{ReguaFeedback,ReguaResultados}.tsx`, `server/src/{controllers/reguaFeedback,lib/reguaFeedback,lib/reguaFeedbackEnqueue}.ts` | Canais externos continuam não ativáveis no controller; in-app condicionado; limites e resultados conferidos. Pausar não cancela agendamentos nem altera NPS. |
| Troubleshooting/FAQ | Fontes dos módulos acima e `server/src/lib/tenantGuards.ts` | Conferência de status, conflitos, limites e mensagens; acrescentado checkbox da confirmação. Retirada pergunta editorial sobre preview, sem substituí-la por fluxo futuro. |

Todos os artigos receberam versão simples **1.2**. Estados e botões reais como **Rascunho** e **Salvar como rascunho** não são marcas editoriais e continuam documentados.

### Pendência anterior de integração — substituída pela atualização em 5bc3a50

**Informação recebida do solicitante:** a nova prévia segura ainda está em validação. Não é comportamento publicado confirmado em `ffe4a26` e não foi incorporada aos tutoriais. Nenhum arquivo ou implementação dessa outra entrega foi consultado.

**Ajuste obrigatório após integração:** conferir a revisão integrada e a validação do novo fluxo; só então revisar `tours.md` e `jornadas.md` com os rótulos e passos realmente disponíveis e regenerar os HTML. A pendência fica somente neste arquivo, sem avisos de rascunho nem instruções futuras nas páginas públicas. Não há afirmação de que a nova prévia já esteja liberada.

### E-mail — informação recebida na revisão anterior

O solicitante informou nesta revisão que **o domínio de e-mail está verificado, mas o teste de envio ainda está pendente**. Verificação do domínio não comprova entrega de convite ou recuperação de senha. Não houve teste, rede nem leitura de configuração nesta missão. Os artigos orientam conferir endereço, spam e administração sem prometer recebimento. Isso também não habilita os canais de e-mail/WhatsApp da régua, que o controller de `ffe4a26` mantém indisponíveis para ativação.

### Apresentação e verificação da revisão geral da versão 1.2

- Retirados o selo P0, o aviso de desenvolvimento e o metadado de não indexação usado na edição anterior. Cabeçalho/rodapé passam a mostrar “Guia de uso” e “Versão 1.2”. Não há mudança de autenticação, acesso ou infraestrutura.
- Sumário convertido de lista ordenada para lista não numerada; números que já pertencem aos títulos não recebem contador adicional. Âncoras e navegação relativa são preservadas.
- HTML/CSS permanecem estáticos, sem JavaScript, fontes remotas, recursos externos, imagens ou tracking, usando a Central existente como destino futuro dos links.
- Comandos executados nesta versão: `ls "web/public"` para confirmar o diretório-pai, `python3 -B docs/ajuda-usuario/gerar_guias.py` e `python3 -B docs/ajuda-usuario/gerar_guias.py --check`. Geração e conferência aprovadas; o modo `--check` não gravou arquivos.
- Resultado atual: **14 HTML + 1 CSS, 236 referências locais válidas, 105.445 bytes UTF-8**. Saída final idêntica byte a byte às fontes renderizadas; catálogo, escape, estrutura, âncoras, padrões de dados privados e determinismo aprovados.
- Inspeção dirigida dos HTML: cabeçalho/rodapé com versão 1.2; sumário em `<ul>`, sem lista ordenada adicional; checkbox e cartões de confirmação documentados. Busca local sem ocorrências de P0, desenvolvimento, preview/prévia, aviso editorial antigo, scripts, imagens, iframes, links externos ou links `.md` nos HTML.
- `git status --short --branch` ao final: mesma branch e somente os dois diretórios do pacote como não rastreados; nenhuma alteração rastreada da aplicação. Não houve commit.

### Ressalvas daquela revisão

- Nenhum app, build ou navegador executado. Visual em 390/820/1366, foco real, leitores de tela, zoom e impressão continuam sem nova prova de navegador.
- Nenhum HTTPS de produção consultado e nenhum artigo cadastrado na Central. `url` segue `null` no catálogo; caminho estático local não comprova hospedagem.
- As únicas escritas são no pacote documental e nos HTML/CSS gerados nesta worktree. Nenhum commit, merge, deploy, banco ou rede.

## Histórico — validação da versão 1.1-P0

Os registros seguintes descrevem a etapa anterior (HELP-CLIENTE-01B). Seus limites e estados editoriais são históricos, substituídos pela revisão 1.2 acima.

### Escopo efetivo (histórico)

Preparação de leitura estática a partir dos 13 artigos aprovados como base de revisão. Foram criados somente arquivos do pacote documental em `docs/ajuda-usuario/` e arquivos de saída em `web/public/guias/`. Nenhum build global, rota, menu, widget ou outro código preexistente da aplicação foi alterado nesta etapa.

Destino futuro dos links: **Documentações da Central existente, sistema Painel UserPulse, tenant interno UserPulse**. Nenhum cadastro, ativação, publicação, commit, merge, deploy, banco ou ambiente real foi acessado.

### Comandos executados na versão 1.1-P0

1. `ls "web/public"`: conferência do diretório-pai antes de gerar arquivos, contendo apenas os três arquivos preexistentes; nenhuma alteração.
2. `python3 -B docs/ajuda-usuario/gerar_guias.py`: primeira execução parou na validação estrutural em memória, antes de gravar. Faltava `section` na lista de tags permitidas do verificador; lista corrigida.
3. `python3 -B docs/ajuda-usuario/gerar_guias.py`: geração local aprovada após a correção, inicialmente com 110.492 bytes.
4. Após ajuste do rótulo CSV e quebras de linha para facilitar a revisão dos HTML, `python3 -B docs/ajuda-usuario/gerar_guias.py`: geração final aprovada.
5. `python3 -B docs/ajuda-usuario/gerar_guias.py --check`: aprovado, sem escrita; comparação byte a byte dos arquivos finais com as fontes.

Resultado reportado naquela etapa:

```text
OK: 14 HTML + 1 CSS; 237 referências locais válidas; 110826 bytes UTF-8.
Catálogo, escape HTML, links permitidos, estrutura, âncoras, padrões de dados privados e determinismo conferidos.
Saída idêntica às fontes; nenhum arquivo escrito.
```

Esses comandos Python foram usados exclusivamente para a geração/verificação local solicitada em HELP-CLIENTE-01B. Não iniciam app, subprocessos, HTTP ou banco, não leem `.env` nem outras worktrees. `-B` evita cache Python. A restrição anterior a comandos Git foi preservada.

### Verificações e alcance da etapa anterior

| Item | Evidência local |
|---|---|
| Quantidade | 13 artigos HTML, um índice HTML e um CSS em `web/public/guias`. |
| Catálogo | JSON lido pelo gerador, metadados e limites conferidos; `url: null` no topo e nos 13 artigos. |
| Caminhos | `caminho_estatico` corresponde a `/guias/<slug>.html` e ao arquivo local. Nenhuma URL publicada foi inventada. |
| Links | 237 referências de arquivos/CSS/âncoras conferidas; destinos limitados ao próprio pacote e sem links `.md` no HTML. |
| Estrutura | Parser stdlib confere tags/atributos permitidos, fechamento, IDs únicos, H1/main únicos, idioma, viewport e cabeçalhos de tabela. Não é validação W3C completa. |
| Escape | Exemplos sintéticos de HTML/código são escapados; destinos externos, caminhos fora do catálogo e esquemas não permitidos são rejeitados. |
| Recursos | Sem JS, imagens, iframes, fontes remotas, importações CSS ou requisições externas pelos arquivos gerados. Nenhum widget ou tracking incluído. |
| Dados | Leitura humana dos artigos de exemplo e triagem por padrões de chaves, JWT, conexão de banco, e-mails e UUIDs em fontes/saída, sem ocorrências detectadas. Não prova detecção de todo tipo possível de informação privada. |
| Reprodutibilidade | Duas renderizações em memória iguais e arquivos finais idênticos byte a byte; sem relógio, IDs aleatórios ou dados do ambiente na saída. |
| Estilo | Revisão do CSS-fonte contra as cores/fontes locais do painel; regras fluidas para texto, tabelas e navegação, com coluna única em tela estreita. |

### Revisão editorial anterior

- Texto-base e exemplos fictícios preservados; versão marcada como 1.1-P0 em desenvolvimento.
- Corrigido **Exportar CSV → botão CSV** no artigo de indicadores, conforme `web/src/pages/campanhas/CampanhaDashboard.tsx` (rótulo e dica da exportação).
- Conferidos os campos de Sistema e a localização da frequência de campanhas: Exibição, enquanto datas ficam em Agendamento e vigência.
- Preview permanece descrito apenas como em revisão. Não foram acrescentadas promessas de envio de e-mail, canais externos da régua, cobrança automática, tickets ou MCP geral.
- Índice editorial e instruções de regeneração ficam fora de `web/public/guias`.

### Pendências e limites registrados na etapa anterior

- **Sem execução de app, build ou navegador.** Não foram produzidos screenshots nem medidos `scrollWidth`, foco, contraste renderizado, zoom ou impressão. A configuração responsiva foi revisada no código; comprovação visual em **390/820/1366** continua pendente. Conferir especialmente as tabelas de Primeiros passos, Indicadores, Permissões e Régua.
- Acessibilidade: estrutura, foco visível e semântica foram preparados; leitor de tela e navegação real por teclado não foram exercitados.
- Referência LIVE `ffe4a26` é informação do solicitante. Branch/SHA/status/lista de worktrees não verificados por Git; `.git` foi lido apenas nesta worktree. Não se afirma equivalência verificada entre arquivos locais e produção.
- Nenhum acesso HTTPS de produção foi testado. Arquivos locais não provam hospedagem, cache ou alcance pela Central existente. O catálogo mantém `url: null` até confirmação posterior autorizada.
- Naquela etapa, a identificação P0 e o texto de preview estavam marcados para revisão. A versão 1.2 acima removeu os avisos públicos; a pendência atual de integração está descrita no início deste arquivo.

Para revisão local sem app, abrir `web/public/guias/index.html` como arquivo no navegador. Regeneração e procedimentos em [`regenerar.md`](regenerar.md).
