# Regenerar e conferir os guias estáticos

**HELP-CLIENTE-01B · versão 1.2 · 27/12/2026**

Instruções editoriais locais. Este arquivo não é artigo de usuário e não é copiado para `web/public/guias`.

## Fontes e saída

- Texto: os 14 `.md` relacionados em `catalogo.json`, neste diretório.
- Títulos, resumos, categorias e ordem: `catalogo.json`. Título, categoria e versão dos Markdown são conferidos contra ele.
- Aparência: `estilos.css`, com cores/fontes de sistema alinhadas a `web/tailwind.config.js` e `web/src/index.css`, sem importar esses arquivos em runtime.
- Conversão e moldura HTML: `gerar_guias.py` (Python 3.9 ou superior, somente biblioteca padrão).
- Saída versionada: `web/public/guias/index.html`, 14 artigos `<slug>.html` e `guias.css`.

Edite os Markdown e o CSS-fonte, não as cópias geradas. Alterar texto, sumário ou navegação manualmente no HTML cria divergência, detectada por `--check`.

## Comandos locais e efeitos

Na raiz **desta worktree**, com Python já instalado:

```sh
python3 -B docs/ajuda-usuario/gerar_guias.py
python3 -B docs/ajuda-usuario/gerar_guias.py --check
```

O primeiro comando lê somente o catálogo, os artigos listados, o CSS-fonte e a pasta de saída; cria ou regrava apenas os 16 arquivos em `web/public/guias/`. Nenhum arquivo desconhecido é apagado. Um arquivo não gerado no destino faz a operação parar para revisão. O segundo comando **não escreve arquivos** e falha se faltar uma saída, se ela divergir da fonte ou se a validação falhar. `-B` evita criar cache Python.

Não instalam pacotes, abrem rede, executam subprocessos, acessam banco, carregam `.env`, iniciam aplicação ou alteram a configuração/build global. Não há dependências de npm. A geração fica fora do build existente. Futuras execuções devem respeitar as autorizações da missão em andamento.

Para ler sem iniciar a aplicação, abra **`web/public/guias/index.html` como arquivo local** em um navegador. Todos os links e o CSS são relativos, inclusive categoria, sumário e navegação anterior/próximo. O arquivo também poderá ocupar `/guias/index.html` quando uma publicação futura o disponibilizar no domínio próprio. Sua presença no repositório não prova publicação.

## Subconjunto Markdown e escape

São aceitos: título H1 na primeira linha, os metadados atuais, seções H2, parágrafos, quebras com dois espaços finais, listas simples de um nível, tabelas com cabeçalho, negrito, código inline e links entre os artigos conhecidos do catálogo.

- Cada bloco deve ser separado por linha vazia. Não usar listas aninhadas, imagens, HTML executável, blocos de código, includes ou extensões.
- Texto literal é escapado com `html.escape`; HTML bruto não é inserido como marcação nem avaliado.
- Links Markdown aceitos apontam apenas para nomes `.md` presentes no catálogo e são convertidos em `.html` relativo. Destinos externos, rotas da aplicação, caminhos fora do catálogo e esquemas como `javascript:` são rejeitados. Não há abertura de URL pelo gerador.
- Não é um processador Markdown geral. Se precisar de outra sintaxe, revisar o renderizador antes, em vez de colar HTML na fonte.
- As fontes são arquivos editoriais versionados, não conteúdo enviado por usuários. O renderizador não usa `eval`, execução de comandos ou plugins.

## O que é conferido automaticamente

Em ambas as formas de execução:

1. Catálogo JSON legível; slugs únicos e seguros; ordem; tipo Documentação; títulos/resumos/categorias nos limites de 150/500/60; todos os `url: null` nesta edição.
2. Correspondência entre arquivo, slug e `caminho_estatico`; metadados dos artigos consistentes.
3. HTML com tags/atributos restritos; nenhuma tag de script, imagem, iframe, formulário ou handler; um H1 e um main; idioma pt-BR e viewport; IDs sem duplicidade; tabelas com escopo de coluna.
4. Todas as referências em `href` resolvidas no pacote: arquivos, CSS, links entre artigos e âncoras. Não há links para `.md`, rotas de produto, Clinic ou rede no HTML.
5. CSS sem importações ou carregamento de recursos; saída sem imagens, JavaScript, tracking ou fontes externas.
6. Exercícios sintéticos do escape de HTML/código, conversão de link e rejeição de destinos não permitidos.
7. Duas renderizações em memória idênticas; em `--check`, comparação byte a byte com os arquivos versionados, inclusive CSS.
8. Busca dirigida por padrões de credenciais, chaves privadas, JWT, conexões de banco, e-mails e UUIDs nas fontes dos artigos e na saída. A verificação não imprime valores suspeitos. Ela é uma triagem adicional, não uma garantia de que qualquer dado privado imaginável será detectado. A revisão humana continua necessária e não envolve leitura de segredos do ambiente.
9. HTML público sem os rótulos internos da edição anterior. O sumário usa lista não numerada, evitando acrescentar outro número a seções que já têm numeração no título. Estados reais do produto, como “Rascunho” e “Salvar como rascunho”, continuam nos artigos.

O índice editorial, estas instruções e o JSON ficam fora do pacote público. Categorias do índice HTML são apenas grupos de links nos próprios arquivos, sem navegação nova no produto.

## Layout e validação visual pendente

O CSS é mobile-first: largura fluida com limite de leitura, texto com quebra de palavras longas, colunas de grid com mínimo zero e tabelas de largura fixa em 100%, com células quebráveis. Não se esconde overflow horizontal para mascarar conteúdo cortado. Em largura pequena, cards e navegação ficam em uma coluna. A partir de 640 px, podem usar duas colunas.

No cálculo estático com fonte-base de 16 px, a área de leitura tem aproximadamente 358 px em viewport de 390 px, 756 px em 820 px e 816 px em 1366 px. Isso descreve as regras do CSS, **não é uma medição de browser**. Zoom e preferências do usuário podem mudar o cálculo.

Recursos de acessibilidade implementados: link “Pular para o conteúdo”, foco visível, landmarks, hierarquia de títulos, breadcrumbs com página atual, sumário nativo expansível, links descritivos e tabelas sem remover sua semântica. Impressão usa `@media print` e a opção nativa do navegador, sem JavaScript.

Antes de publicação, conferir visualmente 390/820/1366, teclado, zoom 200%/400%, leitura de tabelas, leitor de tela e impressão. Não foi executado navegador nesta missão e não há comprovação visual ou certificação integral de acessibilidade.

## Publicação e catálogo

`caminho_estatico` informa o caminho real do arquivo preparado, não uma URL de produção. `url` permanece `null`. O gerador desta edição rejeita URLs publicadas para não confundir revisão local com publicação confirmada.

Depois de HTTPS em produção confirmado em missão autorizada, revisar essa condição do gerador e atualizar o catálogo para o novo estado. O cadastro será exclusivamente na **Central existente → Documentações → sistema Painel UserPulse → tenant interno UserPulse**, com os links dos artigos. Não cadastrar este índice HTML como uma segunda Central. Nada foi cadastrado, ativado ou publicado nesta etapa.

## Evidência desta entrega

Registro final dos comandos, revisão por artigo e limites em `validacao.md`. HEAD local conferido em `ffe4a267483f0180109f93f628ab1622a4fb9f11`, branch `docs/ajuda-usuario-final`; nenhuma leitura do ambiente real.
