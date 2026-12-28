# Ajuda de uso do UserPulse

Pacote editorial **HELP-CLIENTE-01B · versão 1.2 · 27/12/2026**. Os 13 guias foram revisados contra o código da referência `ffe4a26`, disponível nesta worktree. A revisão atual simplifica a apresentação pública e mantém o histórico editorial abaixo.

## Destino e estado da entrega

Material destinado exclusivamente à aba **Documentações da Central de Ajuda já existente**, no sistema **Painel UserPulse**, da conta interna **UserPulse**. A Central oferece Jornadas, Documentações e Novidades. Este pacote não cria outra Central.

Os artigos têm páginas HTML locais para revisão em `web/public/guias/`, com índice em [`index.html`](../../web/public/guias/index.html). Nenhum conteúdo foi cadastrado na Central ou publicado em produção. O destino acima foi informado na solicitação; nomes e identificadores dos registros não foram consultados em banco. O widget Clinic não é destino deste pacote.

Este índice é uma ficha editorial para quem fará a revisão e o cadastro. **Cadastrar somente os 13 artigos do catálogo**, todos como Documentação; não cadastrar esta ficha, o índice HTML nem o JSON. O índice HTML serve apenas de navegação entre os arquivos de leitura, sem nova Central, seção ou menu na aplicação.

## Artigos e categorias

| Ordem | Artigo | Categoria | Público principal |
|---|---|---|---|
| 1 | [Primeiros passos no UserPulse](primeiros-passos.md) | Comece aqui | Todos os usuários do painel |
| 2 | [Cadastrar e organizar sistemas](sistemas.md) | Configuração e integração | Administração |
| 3 | [Preparar a integração com o widget](integracao-widget.md) | Configuração e integração | Administração e responsável técnico |
| 4 | [Criar uma campanha de aviso](campanha-aviso.md) | Campanhas | Quem gerencia campanhas |
| 5 | [Pedir confirmação de leitura](confirmacao-leitura.md) | Campanhas | Quem gerencia campanhas |
| 6 | [Coletar feedback com NPS](feedback-nps.md) | Feedback e indicadores | Quem gerencia campanhas |
| 7 | [Entender os indicadores de campanhas](indicadores.md) | Feedback e indicadores | Quem acompanha resultados |
| 8 | [Criar e manter tours guiados](tours.md) | Tours e jornadas | Quem gerencia tours |
| 9 | [Organizar jornadas e acompanhar o progresso](jornadas.md) | Tours e jornadas | Quem gerencia jornadas |
| 10 | [Administrar documentações e novidades da Central](central-ajuda-administracao.md) | Central de Ajuda | Administração e edição de conteúdo |
| 11 | [Entender usuários e permissões](permissoes.md) | Acessos | Administração e colaboradores |
| 12 | [Configurar a régua pós-feedback e conhecer seus limites](regua-pos-feedback.md) | Feedback e indicadores | Quem gerencia a régua |
| 13 | [Resolver dúvidas e problemas frequentes](troubleshooting-faq.md) | Dúvidas frequentes | Todos os usuários do painel |
| 14 | [Contratar um plano e retomar o pagamento](contratacao-pagamento.md) | Assinatura e pagamento | Administração da conta |

**Guia 14 (PGT-03A, 28/12/2026):** descreve comportamento ainda não publicado e não integra a revisão `ffe4a26` dos 13 anteriores. Cadastrar ou disponibilizar somente depois que a versão correspondente do sistema estiver no ar. As contagens de “13” no restante desta ficha referem-se à edição 1.2.

As categorias são sugestões editoriais para o campo de texto existente; não são módulos novos. Todos os exemplos dos artigos são fictícios.

## Como usar o catálogo

[`catalogo.json`](catalogo.json) é uma lista editorial, **não um importador nem um corpo de requisição**. Cada entrada contém título, resumo, categoria, slug, arquivo-fonte, público, rota de painel confirmada quando houver e caminho do arquivo estático criado.

- `rota_painel_confirmada` aponta para uma tela existente da aplicação, não para o endereço do artigo. Valor `null` significa que o artigo não tem tela própria confirmada.
- `caminho_estatico` corresponde ao HTML em `web/public/guias/`, por exemplo `/guias/primeiros-passos.html`. O arquivo existe localmente; isso não prova que está disponível por HTTPS em produção. O campo substitui `caminho_estatico_proposto` da versão 1.0.
- `url` é `null` em todos os itens: não há URL publicada verificada. **Não colar `null`, caminhos relativos ou endereços fictícios no campo Link HTTPS.**
- A tela exige título e resumo e, para Documentação, um link HTTPS absoluto. Categoria é opcional no produto, mas está preenchida em todas as propostas. Limites confirmados: título 150, resumo 500 e categoria 60 caracteres.
- Sem link HTTPS real, a documentação ainda não pode ser salva pela tela. A entrega atual inclui as fontes e os arquivos estáticos para revisão.

## Leitura estática local e disponibilização posterior

Foram criados **13 HTML de artigos, um índice HTML e um CSS compartilhado** em `web/public/guias/`, gerados a partir dos Markdown e do catálogo. O layout reutiliza branco, azul e fontes de sistema do painel. Não foram alterados build global, rotas, menus, widget nem arquivos preexistentes da aplicação.

Os links entre artigos são convertidos de `.md` para `.html` relativo. As páginas incluem breadcrumbs, sumário por seções, anterior/próximo, retorno ao índice e estilo de impressão. Não usam JavaScript, recursos externos, imagens, fontes remotas ou tracking. Somente os textos de uso entram nas páginas; esta ficha editorial, o catálogo e as instruções de geração não são copiados para a área pública.

Fonte única do texto: os 13 Markdown. O gerador [`gerar_guias.py`](gerar_guias.py) usa apenas Python stdlib; o CSS-fonte está em [`estilos.css`](estilos.css). Passos, efeitos e limites em [`regenerar.md`](regenerar.md). A geração é local e não depende do build da aplicação.

Uma publicação futura poderá reutilizar a estrutura existente do domínio próprio sob `/guias/<slug>.html`, sem novo serviço ou custo contratado. Depois de disponibilizados e conferidos os endereços HTTPS reais, revisar o catálogo para essa nova etapa e cadastrar manualmente em **Jornadas → Central de Ajuda → sistema Painel UserPulse → Documentações → Novo conteúdo**, dentro da conta interna UserPulse. Conferir a conta e o sistema antes de cada lote. Cadastro e publicação dependem de autorização posterior. Não alterar ativação, configuração ou outras abas para cadastrar estes artigos.

O catálogo existente tem paginação de até 50 itens por página; os 13 artigos não exigem um catálogo paralelo. Na Central interna, Documentações é carregada ao escolher a aba. Os textos são renderizados antes da publicação, sem processamento de Markdown em runtime. Tamanho em bytes e referências locais são informados pelo gerador; tempo de carregamento real, cache e comportamento em volume não foram medidos.

## Base e conferência realizada

- **Referência publicada informada pelo solicitante:** `ffe4a26`. Git local conferido nesta revisão: HEAD `ffe4a267483f0180109f93f628ab1622a4fb9f11`, branch `docs/ajuda-usuario-final`. O código em `server/src`, `web/src` e os dois arquivos do widget está sem diferenças frente à referência. A leitura dirigida desses arquivos sustenta a revisão dos 13 artigos; não houve acesso ao ambiente publicado.
- Leitura da entrada de documentação e dos guias de Campanhas, Tours/Jornadas, Central, Régua, permissões e verificações; conferência dirigida de rotas, páginas, rótulos, validações e permissões no código local.
- Rotas e menu: `web/src/App.tsx` e `web/src/components/layout/Sidebar.tsx`.
- Sistemas e integração: `web/src/pages/Sistemas.tsx`, `Integracao.tsx` e `server/src/controllers/sistemas.ts`.
- Campanhas e resultados: `web/src/pages/campanhas/{Index,CampanhaForm,CampanhaDashboard}.tsx` e `server/src/controllers/dashboard.ts`.
- Tours/Jornadas: `web/src/pages/tours/{Index,Form}.tsx`, `web/src/pages/jornadas/{Index,Form,Resultados}.tsx` e guias funcionais correspondentes.
- Central: `web/src/pages/jornadas/CentralAjuda.tsx`, `server/src/routes/{conteudosAjuda,centralAjudaConfig}.ts`, `server/src/controllers/conteudosAjuda.ts` e `docs/produto/central-ajuda-mvp.md`.
- Permissões: `web/src/{utils/permissions.ts,utils/permissoesUsuario.ts,pages/Usuarios.tsx,components/admin/PermissoesUsuarioModal.tsx}`, `server/src/lib/permissoesModulo.ts` e `server/src/middleware/requireEscritaTenant.ts`.
- Régua: `web/src/pages/regua/{ReguaFeedback,ReguaResultados}.tsx` e `docs/produto/regua-pos-feedback.md`.

**Resultado da leitura:** reutilização da Central existente, sem campo de corpo de artigo; permissões de conteúdo ligadas a Jornadas e configuração da Central com exigência administrativa adicional; Régua independente de Campanhas. HTML de leitura não altera esses contratos nem libera recursos. Em HELP-CLIENTE-01B foi corrigido o rótulo da exportação no guia de indicadores: o botão real diz **CSV**, com a explicação de exportação na dica (`CampanhaDashboard.tsx`). Frequência continua documentada em Exibição; início/término em Agendamento e vigência.

## Lacunas e revisão posterior

1. Git local conferido nesta etapa: branch/SHA acima, lista de worktrees consultada e pacote de guias ainda não rastreado. Nenhuma outra worktree foi editada ou teve seus arquivos consultados. Nas etapas anteriores, a consulta Git não tinha sido executada.
2. Em HELP-CLIENTE-01 houve somente revisão manual. HELP-CLIENTE-01B acrescenta geração e verificação local pelo Python stdlib, sem executar a aplicação. As verificações estruturais não equivalem a homologação visual ou teste completo de acessibilidade.
3. Nomes exatos dos registros internos, acesso efetivo de quem cadastrará e comportamento do painel publicado dependem de conferência posterior autorizada. A configuração do ambiente não foi consultada.
4. Os arquivos estáticos e links relativos foram preparados para revisão local. Links HTTPS finais e comprovação visual em 390/820/1366 continuam pendentes. Não há endereço de artigo publicado a informar.
5. Não foi confirmada entrega de e-mails de convite ou recuperação; os artigos não prometem recebimento. E-mail/WhatsApp da régua não são apresentados como canais ativáveis. Não há promessa de cobrança automática, tickets ou integração geral por MCP.

Evidências por artigo, informações operacionais recebidas e pendências de integração estão concentradas em [`validacao.md`](validacao.md), fora do HTML público.

Provas adequadas para uma próxima etapa autorizada: abrir o índice e os artigos com tabelas em 390/820/1366; conferir foco por teclado, leitores de tela, zoom e impressão; comparar rótulos com o painel da versão aprovada; conferir HTTPS depois de publicação autorizada; revisar o cadastro na Central interna. Não houve navegador, aplicação, build, banco ou acesso ao ambiente real nesta etapa.

## Histórico de versões

- **1.0 — HELP-CLIENTE-01:** primeira redação de 13 artigos e catálogo editorial; revisão manual, sem geração HTML ou validação automática.
- **1.1-P0 — HELP-CLIENTE-01B (histórico):** base aprovada para revisão, páginas estáticas locais, CSS compartilhado, gerador/verificador stdlib, correção do rótulo CSV e indicação de edição em desenvolvimento. Integração à Central e publicação não realizadas.
- **1.2 — revisão editorial:** conferência da base local `ffe4a26` e dos 13 guias, apresentação pública “Guia de uso / Versão 1.2”, retirada de avisos editoriais internos, sumário sem contador numérico adicional, explicação completa da confirmação de leitura e distinção do destino de tours exclusivos de jornada. Estado “rascunho” e botões correspondentes continuam documentados onde fazem parte do produto.
