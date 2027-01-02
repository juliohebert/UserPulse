# Frontend

## Objetivo e escopo

Registrar a estrutura do painel e suas fronteiras com API e widget. DOC-03 recebe detalhes de AGENTS/CLAUDE, na base `a983280` informada pelo mentor; não é auditoria visual/arquitetural geral.

## Comportamento implementado

Painel React 18, TypeScript, Vite 6 e React Router 7 conforme `web/package.json` inspecionado (não Vite 5 da base histórica). Rotas estão em `web/src/App.tsx`; páginas em `web/src/pages/`, componentes em `web/src/components/`, API em `web/src/services/` e tipos manuais em `web/src/types.ts`. `server/` e `web/` têm pacotes, node_modules e tsconfig independentes, sem pacote compartilhado.

## Regras relevantes

- Guards: `RequireAuth` → `RequireSenhaAtualizada` → `Layout` → guards específicos de módulo/config/SUPER_ADMIN.
- Backend é a autoridade de RBAC; guards de UX não substituem middleware.
- Vite usa proxy `/api` em dev. Sessão administrativa é cookie, não token no storage do frontend.
- Build web executa TypeScript/Vite e script de versionamento do widget.

## Rotas e espelho de autorização

- Ordem: `RequireAuth` → `RequireSenhaAtualizada` → `Layout` → guards de módulo/config/SUPER_ADMIN. `/trocar-senha` está fora de `RequireSenhaAtualizada` para evitar loop; a flag de senha temporária não é bloqueio universal de API (ver [auth](backend.md#auth-cadastro-trial-e-senha)).
- `/login`, `/cadastro`, `/esqueci-senha`, `/redefinir-senha` e `/convite/:token` são públicas de topo; não exigir sessão antes de criar/recuperar/aceitar acesso. `/minha-conta` exige sessão sem guard adicional de escrita, para editar apenas a própria senha.
- Conteúdo usa `RequireAcessoModulo` por VISUALIZAR/GERENCIAR; NENHUM impede navegação direta. Páginas CONFIGURACOES exigem VISUALIZAR e controles de edição refletem GERENCIAR. Billing e gestão de usuários usam guard administrativo próprio, sem herdar personalização de CONFIGURACOES; Minha Assinatura também bloqueia tenant interno.
- Atualizar `web/src/utils/permissions.ts` e guards ao mudar regra backend; Sets, níveis personalizados e exceções têm contrato em [multi-tenant](multi-tenant.md#rbac-efetivo-e-exceções). Não usar o antigo `RequireEscritaConteudo` como descrição geral da árvore atual.
- Cookie httpOnly vai pelo cliente HTTP; não armazenar JWT/segredos no frontend. Ao mudar payload Prisma/controller, revisar `types.ts`, serviço, preview e widget quando consumidores, não apenas a página.

## Erros HTTP e mensagens do Login (AUTH-UX)

`web/src/services/api.ts`: resposta não-ok em `get`/`post`/`put`/`del` lança `HttpError` (subclasse de `Error`, com `status`). `message` não mudou (campo `erro` ou corpo bruto), assim como os handlers 401/403. `getBlob` segue lançando `Error` comum.

O Login exibe só as frases fixas de `web/src/utils/loginErro.ts`, nunca corpo, mensagem do servidor ou texto de exceção:

- 400/401 indicam credenciais somente com a mensagem conhecida `E-mail ou senha inválidos.`; outro corpo (ex.: HTML de proxy) vira mensagem genérica de acesso.
- 403: falha de verificação, sem afirmar causa. 429: aguardar alguns minutos. 408/5xx: indisponibilidade.
- `TypeError`/`AbortError`: conexão. Demais casos, inclusive 2xx que não é JSON: genérica.

Testes: `web/src/utils/loginErro.test.ts` e `web/src/services/api.test.ts`.

Pendência futura: outras telas ainda exibem `Error.message` e podem mostrar corpo bruto, entre elas `Cadastro`, `EsqueciSenha`, `RedefinirSenha`, `TrocarSenha`, `AceitarConvite`, `MinhaConta`, assinatura, admin, campanhas, tours e jornadas. Não foram alteradas.

## Dashboard inicial (DASH-01)

`web/src/pages/Dashboard.tsx`: cabeçalho (`ListPageHeader`, "Nova campanha" e "Gravar fluxo"), indicadores (campanhas ativas de total; respostas e avaliações; tours cadastrados, inclusive inativos), card de ativação, "O que merece atenção" e listas recentes (5 campanhas, 3 tours). Sem filtro de período nem gráficos.

- Guia de ativação (ONB-UX01, `utils/ativacao.ts`): opcional, não bloqueante e dispensável neste navegador (localStorage por tenant); lista sistema, widget, publicação, primeiro uso e resultados. Encerra com exibição de campanha (`/dashboard/primeira-exibicao`, CAMPANHAS:VISUALIZAR) ou início de tour (`/dashboard/primeiro-inicio-tour`, TOURS:VISUALIZAR; evento `inicio`, sem `SUPER_USUARIO`), ficando só o card do marco mais antigo entre os visíveis, com link para o dashboard. Ausência só vira "pendente" quando as duas consultas respondem; sem acesso ou com falha é "não verificado". Instalação do widget é sempre "não verificada". Sistema vem de `/sistemas?ativo=true` (só com CONFIGURACOES). "Começar a explorar" no modal de trial apenas fecha o modal.

- Só requisita o autorizado: `/campanhas` e `/dashboard/primeira-exibicao` (CAMPANHAS), `/tours` (TOURS). Cada um tem loading/erro/retry próprio; módulo sem acesso é omitido; falha não vira zero.
- A tela é remontada ao mudar usuário, tenant, papel, visualização dos módulos, bloqueio de leitura ou permissão efetiva de escrita em campanhas, descartando dados, respostas tardias e confirmação de inativação pendente.
- `web/src/utils/dashboard.ts` espelha o bloqueio comercial (só UX): leitura bloqueada não faz GET; escrita bloqueada oculta criar, gravar, editar e inativar. CTAs de criação aplicam o limite de trial das listagens; em trial com limite, total ainda desconhecido (carregando ou erro) não navega e mostra aviso.
- Alerta "sem resposta": campanhas ativas com `feedback_habilitado`. Alerta global: nenhuma resposta, havendo campanha encerrada/inativa com feedback. Inativar só aparece para status `ATIVA`.

Testes: `web/src/utils/dashboard.test.ts`.

Validação confirmada pelo mentor (DASH-01), anterior aos ajustes de total desconhecido no trial e de descarte da confirmação por permissão de escrita:

- 336/336 testes web, type-check e build.
- Chrome com fixture e fonte existente local em 360, 375, 768, 1024, 1280 e 1440 px; visual aprovado.
- Cenários: leitor, `onlyTours`, sem módulo, sem config, suspenso, trial vencido, vazio, retry independente, inativação e downgrade de permissão via 403 com resposta antiga atrasada descartada.

## Busca global da Topbar (UXR-02)

`web/src/components/layout/Topbar.tsx`, com regras em `web/src/utils/buscaGlobal.ts`.

- Consulta só módulos com VISUALIZAR; o placeholder cita apenas esses. Sem nenhum, não há campo.
- Resposta é vinculada a usuário, tenant, visibilidade/nível dos módulos e termo; só a da chave atual é exibida, clicada ou aberta por Enter. Trocar identidade ou permissão limpa termo e resultados. Espera de 250 ms; a busca anterior é abortada.
- Destinos: campanha e tour abrem o dashboard; jornada abre edição com GERENCIAR e resultados com VISUALIZAR.
- Enter carregando ou sem resultado não navega (não há mais desvio para `?busca=` das listagens).
- Falha é informada por módulo, mantendo os resultados dos demais, e não aparece como vazio.
- Limitações: campanhas e jornadas ainda baixam a lista inteira do tenant a cada busca e filtram no navegador; até 5 por tipo e 12 no total. Escala exige busca paginada no servidor (outra tarefa, muda contrato).
- Campanhas (busca e Dashboard) usam `GET /campanhas?visao=resumo`: mesmas linhas e ordem, sem conteúdos, regras nem campos pesados. Sem o parâmetro, o array completo não muda. Campo novo lido por essas telas entra em `SELECT_CAMPANHA_RESUMO` (server) e `CampanhaResumo` (web).
- A listagem de Campanhas usa `GET /campanhas?page=&pageSize=` (opt-in, máx. 100), com `busca`, `status` (temporal), `tipo`, `sistema`, `respostas`, `sortKey`, `sortDirection`; devolve `{ items, total, page, per_page, total_pages, resumo, sistemas }`. Filtro e ordem rodam em Node sobre projeção leve (`server/src/lib/campanhaListagem.ts`, espelha status/rótulos do web): reduz payload, **não** a leitura do banco. Reordenar prioridade busca o array integral no clique.
- A listagem de Jornadas usa `GET /jornadas?page=&pageSize=` (opt-in, máx. 100), com `busca` (título + slug), `ativo`, `etapas` (`com`/`sem`), `sortKey`, `sortDirection`; devolve `{ items, total, page, per_page, total_pages, resumo }`. Filtro e ordem rodam em Node sobre projeção leve (`server/src/lib/jornadaListagem.ts`): reduz payload, **não** a leitura do banco. Sem `page`/`pageSize`, o array completo (busca global e editor) não muda.

Evidência informada pelo mentor na revisão final (não executada pelo executor): 355 testes web e build aprovados (regras em `web/src/utils/buscaGlobal.test.ts`). Chrome com dados fictícios em 390, 820 e 1366 sem overflow; 1 chamada por módulo autorizado; `onlyTours` e nenhum módulo; jornada abre edição para admin e resultados para viewer; Enter com termo antigo bloqueado e request abortada; Enter vazio; erro parcial 500; espaço e limpar/repetir termo; painel com scroll e 10 resultados em 390x390; downgrade e nova identidade/tenant após 403 descartam dados antigos. Esse descarte ocorre quando o `AuthContext` é revalidado (403 → `/auth/me`): troca de sessão em outra aba não é detectada instantaneamente, antes da revalidação.

## Estado da listagem no retorno (UXR-03: Campanhas, Jornadas e Tours)

`web/src/utils/memoriaListas.ts` e `web/src/hooks/useMemoriaLista.ts`. Decisão do PO: busca, filtros, ordem e página sobrevivem à ida ao cadastro; entrada pelo menu abre o padrão.

- Só em memória, por entrada do histórico (`location.key`); nada de busca/filtros em URL, storage ou `history.state`. Reload abre o padrão.
- Uma memória por módulo (`CAMPANHAS`, `JORNADAS`, `TOURS`), cada uma com limite de `LIMITE_ESTADOS` (50) entradas salvas mais recentemente; entrada descartada abre o padrão.
- A origem não é inferida pelo pathname. Os links e handlers da listagem (inclusive cards e QuickView) passam a referência opaca `state.retornoLista`; edição, prévia, dashboard e salvar a repassam (`useRetornoLista`). Menu, "+ Novo", busca global e Dashboard são entradas novas, mesmo partindo do editor ou da própria lista: não levam referência. Link novo dentro do fluxo precisa repassá-la.
- Voltar/avançar do navegador restaura a entrada. "Ver outras campanhas" e o breadcrumb do dashboard da campanha restauram só com referência válida; sem ela, abrem o padrão.
- Gravação exige o mesmo escopo em que o estado foi montado. Descarte no logout e na mudança de usuário, tenant, papel, nível no módulo (só a memória dele) ou bloqueio comercial de leitura (mesma limitação de revalidação da busca global).
- Página além do fim é corrigida após carga sem erro. Estado vazio oferece "Limpar filtros" (mesma ação do painel: status Todas, mantém a busca).
- Jornadas (UXR-03B): guarda busca, status (padrão Ativas), etapas, ordem e página. Lista, Nova Jornada, edição, duplicação, Resultados e Central de Ajuda levam a referência; os botões de voltar, o redirect pós-criação e a limpeza de `justSaved` a repassam. O antigo `?busca=` é ignorado e não é mais gravado. "Limpar filtros" também limpa a busca (status Todas, etapas Todas).
- Tours (UXR-03C): guarda busca, sistema, status (padrão Todas), passos, origem, ordem e página. Lista, Novo, edição, duplicação, importação, preview, dashboard (inclusive funil e `passo_ordem`), Guia e Gravador levam ou repassam a referência. O antigo `?busca=` é ignorado e não é mais gravado.
- Tours pagina no servidor (10 por página), com um único efeito de carga: mudança de consulta, recarga ou escopo aborta a anterior; só a digitação da busca espera 300 ms. Mutações e "Tentar novamente" mantêm filtros e página atuais; página além do fim é corrigida pela resposta bem-sucedida e recarregada. O sistema filtrado continua nas opções mesmo se deixar de existir.
- `?importarJson=1` é consumido pelo router (`replace`), com `retornoLista` apontando para a entrada substituída; sem permissão de importar, o parâmetro é removido sem abrir o modal, e quem gerencia Tours vê a orientação para colar os passos no editor. O modal abre só depois da substituição.
- Gravador (UXR-08A): sem tela própria. `/tours/gravador` redireciona para `/tours/novo?gravar=1`, que abre o painel do editor.
- Tours, ações em andamento: trocar de entrada ou de escopo (mesmo sem remontar) fecha mensagem e modais e cancela o redirect. Resultado antigo não mostra mensagem/modal nem abre o editor; na mesma identidade, mutações recarregam a lista atual e a exportação ainda baixa o arquivo. Sem teste automatizado.
- Limite conhecido: a ordenação do backend não tem desempate; itens empatados podem mudar de página.
- Colunas visíveis não são lembradas. Para outro módulo, ampliar `ModuloLista` e definir o escopo em `useAuth`.

Testes: `web/src/utils/memoriaListas.test.ts` (escritos, não executados pelo executor; sem build ou navegador).

## Proteção de saída dos editores (CONS-01A)

`web/src/hooks/useProtecaoSaida.tsx` e `web/src/utils/protecaoSaida.ts`.

- `ProtecaoSaidaProvider` (no `Layout`) guarda o editor montado e mostra o `ConfirmDialog`. `useProtecaoSaida(sujo, ocupado)` registra o editor; `useSaidaProtegida()` atende a Topbar. Só Tours e Jornadas se registram.
- `useSessaoEditor` define a `key` do formulário. Exceção: o pós-criação (`justSaved`) mantém a instância e o padrão anterior de consultas, sem novas requisições; o Tour ainda relê o catálogo (`/sistemas` e `/catalogo-telas`) na passagem para edição.
- O editor de Campanhas também usa `useSessaoEditor` (CONS-01B, [vigência, desativar e encerrar](../funcionalidades/campanhas.md#vigência-desativar-e-encerrar-cons-01b)), sem registrar proteção de saída.
- `useAvisoAoSair` é o único `beforeunload` do painel (Tours, Jornadas, Campanhas, Central de Ajuda). Logout, 401 ou troca de identidade que recarregam o documento (`encerrarRuntimeInterno`) liberam a saída.
- **Não cobertos:** menu lateral, voltar/avançar do navegador, "Minha conta", sino de notificações, avisos comerciais e demais links fora da lista acima saem sem confirmar. `beforeunload` só cobre recarregar e fechar. Modais filhos (ex.: nova tela) não entram na comparação. Histórico não é interceptado.
- Uma requisição de escrita já enviada não é cancelada ao sair por um caminho não coberto; o editor desmontado não redireciona.

Testes de regra: `web/src/utils/protecaoSaida.test.ts`.

**Prova do CONS-01A** (revisão final, informada pelo mentor e registrada em 27/12/2026; não executada pelo executor):

- 403 testes web, TypeScript e build OK; hash do widget `4189ce46e41f` inalterado.
- Chrome descartável com API sintética, em 390/820/1366: "+ Novo" em Tour e Jornada, confirmar/cancelar, `beforeunload`, erro de GET na Jornada A→B com retry, resposta atrasada de j2 sem sobrescrever j3 e bloqueio do segundo envio de `PUT` em Jornada e Tour.
- Pós-criação do Tour: preserva o título e fica limpo. Requisições: `POST /tours`, `GET /sistemas`, `/catalogo-telas` e `/tours/t3`, sem GET da lista.
- Regressões aprovadas: UXR-03B (criação e retorno da Jornada), UXR-01, UXR-02 e UXR-06.
- Viewer não abre os editores. Evento de sessão inválida, com runtime stub e rascunho, recarrega e redireciona para o login.

**Não provado:** logout, 401 e troca de identidade reais no Render; links fora do recorte.

## Página pública de apresentação (MKT-01)

`web/src/pages/Apresentacao.tsx`, rota `/apresentacao`, sem sessão. É material de marketing: ao mudar recurso, flag, papel ou snippet de integração, revisar os textos.

- Separar o que está na oferta, o que é condicionado (a Central de Ajuda aparece como "quando habilitado") e o que é simulado (demonstrações e miniaturas, com dados fictícios). MCP interno, régua pós-feedback e notificações ficam fora da landing. Não anunciar e-mail/WhatsApp, preços, clientes ou promessas sem prova.
- Não levar a rotas autenticadas como `/integracao`: usar âncoras, `/login` e `/cadastro`.
- A duração do trial vem só de `useCadastroConfig`; sem resposta, o texto fica neutro.
- O snippet segue `web/src/pages/Integracao.tsx`, com chave fictícia.
- **Demonstração por assunto:** a CTA das páginas de produto e artigos usa `/apresentacao?demo=<aba>#demonstracao`; o mapa por slug fica em `utils/demonstracao.ts` (página nova entra ali, senão abre Campanha). Sem `demo` ou com valor inválido, abre Campanha; o canonical continua sem o parâmetro.
- **Snippets de instalação (`utils/snippetIntegracao.ts`):** o loader vai sem `async`/`defer`, para `window.UserPulse` existir antes do `init()` colado logo abaixo. O `init` informa `tela`: regra `sistema_tela` só casa com o mesmo texto, e campanha sem tela escolhida grava `Geral`. `updateContext()` não muda a tela. Em Integração, `sistema` recebe o identificador real (escapado) só quando há exatamente um sistema ativo e o usuário visualiza Configurações; nos demais casos fica o exemplo a trocar.
- **DOM-01:** as regras por hostname ficam em `web/src/utils/dominioPublico.ts` (lista exata, testada em `dominioPublico.test.ts`). Sem sessão, `userpulse.com.br/` navega (`replace`) para `/apresentacao`; com sessão, `/` segue no painel. Demais rotas e hosts não mudam. Após clicar em Sair, `RequireAuth` leva sempre a `/login`, sem rota de retorno, em qualquer host; vale até a próxima autenticação ou recarga do documento. Se `POST /auth/logout` falhar por rede, a saída é só local: o cookie continua válido e uma recarga restaura a sessão. O loader dos snippets desta página e de Integração usa o próprio endereço em `userpulse.com.br` e `userpulse-866c.onrender.com`; nos demais hosts, mantém `userpulse-prod.onrender.com`. Os snippets por campanha (`utils/campanha.ts`) não mudaram.

Prévia revisada pelo PO em 27/12/2026; validação local em 320/390/768/1024/1440 px, cinco demonstrações interativas, navegação por teclado, typecheck e build aprovados. A publicação é confirmada separadamente no ambiente Render.

### Base de indexação (SEO-01)

- `web/src/data/paginasPublicas.ts` é a fonte única das páginas indexáveis (`/apresentacao`, `/produto/<slug>` e `/recursos/<slug>`): caminho, título, descrição, canonical, conteúdo e sitemap. Página ou artigo novo entra só ali; `pages/Produto.tsx` é o componente comum e `hooks/useMetadadosPublicos.ts` mantém title, description e canonical na navegação, removendo-os ao sair. O texto só afirma o que o produto comprova. Cada página cobre uma intenção própria: `/produto/campanhas-in-app` (avisos e novidades), `/produto/feedback` (capacidades de coleta e NPS) e `/recursos/como-coletar-feedback-in-app` (decisões de quem pergunta). A régua pós-feedback não é anunciada. Uma seção pode ter `link` contextual para outra página pública. Mapa de intenções, métricas e backlog: [plano editorial](../seo-plano-editorial.md).
- O build roda `web/scripts/prerender-apresentacao.mjs`, que gera o HTML de cada página a partir do componente e o `dist/sitemap.xml`. O cliente usa `createRoot` e substitui esse HTML. O que a página ler de `window` fora de efeitos precisa existir no script. `web/public/robots.txt` libera o rastreio (para o crawler ler o `noindex`) e aponta o sitemap.
- `server/src/painelMontagem.ts` entrega esses HTMLs e põe `X-Robots-Tag: noindex` no `/index.html` e no fallback SPA, exceto em `/`. Os endereços `.html` dessas páginas redirecionam (301) ao canônico. Seção nova de rota pública precisa ser registrado ali, em `App.tsx` e no script.
- Endereço inexistente continua HTTP 200, agora com `noindex`.
- **SEO-MARCA:** `GET /` no hostname exato `userpulse.com.br`, sem o cookie de sessão, entrega `apresentacao.html` (canonical `/apresentacao`); com cookie (só a presença, sem validar), em outro host ou sem o HTML, segue a casca da SPA. A raiz responde `Vary: Cookie` e, com cookie, `Cache-Control: private, no-store`.
- O JSON-LD (`WebSite`, `Organization` e `SoftwareApplication`, ligados por `@id`) e o Open Graph vêm de `gerarHeadSite()` e entram só no HTML da apresentação; a SPA os remove ao sair. `featureList` e descrição só afirmam o que o conteúdo público mostra; sem preço, avaliação, `sameAs`, endereço ou razão social. Sem `offers`/`aggregateRating`, o `SoftwareApplication` não se qualifica ao resultado rico de app. O `logo` é o `favicon.png` (decisão do PO, 31/12/2026), 80×80, abaixo do mínimo de 112×112 da [documentação de Organization](https://developers.google.com/search/docs/appearance/structured-data/organization): o Google pode ignorá-lo até haver um arquivo maior. Sem `og:image`. O Google decide favicon, [nome do site](https://developers.google.com/search/docs/appearance/site-names) e [título](https://developers.google.com/search/docs/appearance/title-link) por conta própria; nada aqui garante exibição, ranking ou citação por IA. Ver também [favicon na Pesquisa](https://developers.google.com/search/docs/appearance/favicon-in-search?hl=pt-BR).

**Search Console (após publicação, ação manual do PO):** adicionar a propriedade de domínio `userpulse.com.br`; criar no DNS o registro TXT informado e verificar; em *Sitemaps*, enviar `https://userpulse.com.br/sitemap.xml`; em *Inspeção de URL*, testar `/apresentacao` e as páginas `/produto/*` e `/recursos/*` e solicitar indexação. A indexação não é imediata nem garantida.

## Componentes e responsividade

Reutilizar componentes de `web/src/components/`, estilos de `index.css`, Tailwind e padrões da página antes de criar variantes/dependências. `DESIGN.md` descreve comércio Meta/e-commerce, não especifica o painel; direção visual é do PO.

`Layout`, `Sidebar` e `Topbar` implementam menu móvel, overlay e breakpoints; isso não comprova funcionamento de todos os formulários, modais, tabelas e widgets. Em mudança de UX, verificar viewport estreito/amplo, estados loading/erro/vazio, teclado/foco e ausência de overflow; registrar prova de browser quando pertinente e autorizada, ou a lacuna sem declarar “responsivo” só por classes CSS.

### Conexões MCP (UX-02)

`web/src/pages/ConexoesMcp.tsx` segue o padrão das listagens: largura disponível, um cartão com `ListPageHeader` (`description` opcional; sem ela, os demais consumidores não mudam) e seções "Conectar" e "Minhas conexões". Estados de erro, indisponível e vazio são compactados localmente, sem alterar `EmptyState`.

- Campos de conexão: 1 coluna até `xl`, 2 a partir de `xl`; valor íntegro com quebra e seleção manual (`select-all`).
- Cópia anuncia sucesso ou falha (inclusive clipboard ausente/rejeitado) em `aria-live` por 4 s, sem repetir o valor na mensagem nem em log.
- Ações de copiar, revogar e "Carregar mais" têm 44px; o nome acessível de revogar cita cliente e data; erro de paginação usa `role="alert"`.

Implementado sem build, testes ou prova em navegador pelo executor; validação a cargo do mentor. Regras de paginação, revogação, disponibilidade e API não mudaram.

**Ajuste UX-MCP-03:** "Copiar" e "Revogar" deixaram de ser ações só com ícone (sem tooltip) e usam `Button` ghost com texto visível fixo, 44px, foco visível e largura total no celular; "Copiar" fica fora da caixa do valor. Nomes acessíveis, cópia e revogação não mudaram. Motivo, comprovado pelo mentor no Chrome com fontes externas bloqueadas: o nome do ícone de copiar, em 24px, era cortado na caixa de 18px. Limites: os ícones dos estados compartilhados (`EmptyState`/`ErrorState`), CSS global e tooltip compartilhado ficaram fora do recorte. Validação do mentor: TypeScript web, build completo e 3.080 testes passaram; Chrome descartável, fontes externas bloqueadas, em 390/768/1024/1366/2048px, sem rolagem horizontal, quatro valores íntegros copiados, teclado, clipboard rejeitado/ausente e cancelamento da revogação sem DELETE.

### Tooltip (UX-01)

Usar `web/src/components/ui/Tooltip.tsx` (ou `TooltipIconButton`, que delega a ele) em ações só com ícone e ajuda explicativa; texto visível não precisa de tooltip. Não combinar com `title` nativo; o nome acessível continua no `aria-label` contextual do filho.

- Portal no `body`, acima ou abaixo do gatilho, contido na viewport; listeners só enquanto aberto.
- Abre por hover e foco de teclado; fecha por Esc, blur, scroll, resize, clique ou toque fora, sem interceptar eventos.
- Toque em ação executa no primeiro tap, sem abrir o tooltip. `toggleOnClick` é só para ajuda sem ação (abre/fecha por toque e liga `aria-describedby`).
- Filho único e elemento DOM. Em filho desabilitado, a dica depende do hover no wrapper (sem foco nem toque). `className` substitui o layout do wrapper quando o filho tem visibilidade responsiva.

Aplicado em: cabeçalho (menu móvel, sino, ajuda, marcar como lida), ações de linha de Campanhas, Jornadas e Tours, indicador de prioridade e consumidores de `TooltipIconButton`.

UX-01B acrescentou as ações só com ícone do Dashboard, QuickView (fechar), Sistemas, formulários de Jornada e Tour (inclui `+` de nova tela e fechar do modal de tela, também usados por Campanhas), Gestão SaaS (clientes, planos, permissões) e sidebar. Na sidebar, itens com rótulo mantêm o wrapper montado e só exibem a dica com o menu recolhido em `lg`; expandido, os itens de módulo usam `title` nativo (exceção à regra acima), pois o rótulo pode ser cortado. Paginação (`Pagination` e a do dashboard de campanha) ganhou apenas `aria-label`. Evidência informada pelo mentor: 345 testes web, build e 2532 testes server (sem banco real) e provas no Chrome em desktop, tablet e celular com dados fictícios. Fluxos relatados: no Dashboard, inativação só após confirmar; sidebar recolher/expandir e `data-onb`; em Sistemas, editar e fechar sem gravar; clientes/acessos da Gestão SaaS em desktop; duplicação de passo do Tour sem gravar. Não houve auditoria de todos os ícones.

Pendências: editor de campanha, dashboard de tour ("Editar passo"), reordenar prioridade, prévias, Usuários e demais telas; `subTooltip` do dashboard de campanha; indicador de prioridade não é focável por teclado nem abre por toque.

Ajuda interna e notificações reutilizam a sessão com limpeza/invalidação por identidade. Não duplicar contratos: [widget interno](../funcionalidades/widget.md#onboarding-interno-do-painel), [notificações](../funcionalidades/inventario.md#notificações-do-painel). Implementado não implica flag ativa.

## Leituras principais: erros e recuperação (CONS-03A, primeiro recorte)

- `mensagemLeituraApi(erro, recurso)` em `utils/erroApi.ts`: rede, 5xx, corpo técnico e erro inesperado viram texto genérico do recurso; 429 pede para aguardar; 400/403/404/409 aproveitam a frase curta e segura do campo `erro` (mesmo filtro de `motivoRecusa`), senão texto fixo. `HttpError` não muda.
- Aplicado à carga de: listas de Campanhas, Jornadas, Tours e Usuários; dashboards e prévias de Campanhas e Tours; editor de Campanha; permissões no modal de Usuários e da Gestão SaaS.
- Retry só por clique e só de GET. O editor de Campanha relê a campanha na mesma rota quando a carga inicial da entrada atual falha, mesmo que outra campanha ou entrada tenha carregado antes; após o sucesso não há retry. O retry do dashboard de Campanhas passa pelo efeito de carga, com cancelamento (antes entregava o evento do clique como `signal`).
- Fora do recorte: mensagens de escrita (salvar, duplicar, status, convites), consultas de ação (exportar, dependências, CSV) e demais telas, que ainda podem exibir `message` crua.
- Integridade do modal de permissões (Usuários e Gestão SaaS, `utils/guardaAlvo.ts`): trocar de alvo, fechar (inclusive o modal de Acessos) ou desmontar cancela a leitura e descarta a resposta antiga. Só grava o formulário carregado do alvo corrente, um envio por vez; durante o envio não se fecha nem se troca de alvo. PUT/DELETE, payload e RBAC não mudaram. Limite: o envio não tem timeout nem tratamento de resultado incerto (demanda separada). Validação do mentor: 2.655 testes da suíte do servidor e 3.080 na suíte completa, tipos/build aprovados. Chrome autenticado em 390, 820 e 1366 px: 162 falhas simuladas nas nove telas (502 HTML, rede, 429, 403 HTML, 403 JSON e 404 JSON) com recuperação real, sem vazamento de HTML nem rolagem horizontal. As duas entradas de permissões passaram nas três larguras: resposta atrasada descartada, retry, trava durante salvamento e usuário anterior inalterado em PostgreSQL descartável.

## Gestão SaaS: lista de clientes (SAAS-UX01)

- `pages/admin/Tenants.tsx`: lista única em grid responsivo (sem tabela nem versão separada para celular). Resumo: cliente, situação derivada (com o status bruto quando trial/licença venceu), plano e prazos. Editar, Acessos e Cobrança ficam visíveis; slug, public key, criação, datas e Suspender/Reativar/Cancelar ficam no `<details>` da linha, com a mesma confirmação. Tenant interno segue só com Acessos.
- Regra de exibição em `utils/clientes.ts` (testada): "Teste até"/"Licença até" seguem a situação e, como "Próxima cobrança", são os dados gravados, não previsão de fim do acesso (a listagem não conhece tolerância nem fim do cancelamento). Suspenso/cancelado não mostram datas no resumo; elas continuam nos detalhes. Filtros, handlers, API e permissões não mudaram.
- Sem prova em navegador pelo executor.
- Modal Acessos (SAAS-UX03): identidade e status em cima, com quebra de nomes/e-mails longos; ações com rótulo (Editar, Redefinir senha, Permissões, Ativar/Desativar) abaixo. Senhas temporárias (criar e redefinir) são `type=password` com `autoComplete=new-password`. Handlers, payload, confirmações e permissões não mudaram. Sem prova em navegador pelo executor.

## Gestão SaaS: cadastro de cliente (SAAS-UX02)

- Modal Novo/Editar (`pages/admin/Tenants.tsx`): dados; plano, status, "Teste até" e "Licença até"; administrador inicial (só na criação); e um `<details>` com as demais datas e a observação (fechado na criação, aberto na edição).
- Campos obrigatórios e as duas datas finais ficam fora do `<details>`: o backend aceita data final vazia, e sem ela o acesso não vence pela data.

## Gestão SaaS: planos (SAAS-UX04)

- `pages/admin/Planos.tsx`: lista única responsiva com preço, estado e nível; descrição, limites e recursos no `<details>` da linha. Interno só tem Editar; oficiais não têm Remover.
- Modal: nome, preço, nível e ativo no topo; limites e recursos visíveis; slug/descrição e Asaas em `<details>` (fechados na criação, abertos na edição). Filtros, handlers, payload, confirmações e API não mudaram.
- Limite nulo aparece como "Ilimitado". `0` aparece como `0` e, no backend (`server/src/lib/tenantGuards.ts`), significa nenhuma vaga em criação/ativação e downgrade (PGT-04-LIMIT-01). No trial, `utils/limiteTrial.ts` e `avisoCriacao` também avisam com limite `0`, mesmo com total zero ou desconhecido; nulo segue sem aviso e plano pago não tem espelho de UI.
- `limite_jornadas_ativas`, `eh_plano_trial` e `trial_dias` seguem fora desta tela. Sem prova em navegador pelo executor.

## Sistemas: erros e recuperação (UXR-05)

- Listagem: falha na primeira carga mostra `ErrorState` com "Tentar novamente"; falha em releitura mantém a lista e avisa. O retry só faz GET.
- Ativar e desativar pedem confirmação, na lista e no formulário quando `ativo` muda. Desativar tira do ar as jornadas vinculadas e a Central de Ajuda do sistema; campanhas, tours avulsos e jornadas globais continuam. Sistema padrão segue protegido.
- Uma operação por vez. Troca de usuário, tenant ou permissão `CONFIGURACOES` remonta a tela, descartando rascunho e diálogo.
- 400/403/404/409 são recusas, com o motivo sanitizado da API (`utils/erroApi.ts`, também usado na publicação de campanhas). Rede, 5xx e outros são incertos: nada é reenviado, só há conferência por GET. Criação incerta com slug ou identificador já presente continua bloqueada, pois não prova identidade.
- Ativar/desativar pela lista relê o registro antes de enviar; se a leitura falha, o registro sumiu ou mudou status/padrão, não há DELETE/PUT. A reativação envia os dados atuais.
- Salvar uma edição relê o registro antes do PUT. Se sumiu ou o conteúdo, status ou padrão diferem do que foi aberto, não há PUT: o rascunho fica visível e salvar só volta após descartar e recarregar explicitamente a versão atual (ou fechar e reabrir o editor).
- Com envio incerto, os campos do formulário ficam bloqueados (só Fechar e Conferir). Com a lista em releitura ou com falha, criar, editar e ativar/desativar ficam bloqueados até um GET concluir.
- Limitações: uma requisição já enviada não é cancelada ao sair da tela. A conferência logo após falha de rede pode ocorrer antes de o servidor concluir, e uma leitura concluída não garante que a escrita incerta não chegue depois.
- Histórico (UXR-05): não havia controle de versão; as releituras só reduziam a sobrescrita, e versão e padrão único eram backlog. Tratados em CONS-02E ([contrato do servidor](backend.md#escritas-de-sistema-concorrência-e-versão-cons-02e)).

**CONS-02E — versão vista:**

- O formulário envia o `atualizado_em` do registro aberto, e o diálogo de ativar/desativar o do registro capturado; nunca o de uma releitura. Versão diferente conta como mudança mesmo com conteúdo igual.
- No conflito do formulário (releitura, 409 `EDICAO_CONCORRENTE` ou conferência), aparece o `AvisoEdicaoConcorrente`: rascunho preservado, envio bloqueado, GET só ao confirmar "Descartar e recarregar" (limite de 15 s; falha mantém o rascunho e permite repetir). Escape no diálogo aninhado não fecha o modal.
- Na conferência de envio incerto, conteúdo igual ao anterior com outra versão não libera reenvio.
- 409 de versão ao ativar/desativar fecha o diálogo, avisa, relê e exige nova confirmação. O opt-in da Central envia o token do sistema exibido e guarda o carimbo devolvido; o formulário de conteúdo não é alterado.
- Regras em `web/src/utils/{sistemas,centralAjuda}.ts` e testes correspondentes. Validação em navegador com contas fictícias e API real em 390, 820 e 1366 px: conflitos, recuperação de rascunho, resultado incerto, status, opt-in, permissões e ausência de overflow nos diálogos. Regressão da Central de Ajuda nas mesmas larguras.

## Catálogo de Telas: erros e recuperação (UXR-05B)

- Telas e sistemas carregam de forma independente, com retry só de GET. Falha em releitura de telas mantém a lista, avisa e bloqueia escritas. Sem sistemas, a lista aparece e ativar/desativar segue disponível, mas criar e editar ficam bloqueados.
- O GET de sistemas inclui inativos. Cadastro novo oferece só ativos; a edição mostra também o sistema atual da tela, mesmo inativo. O backend não exige sistema ativo (só do mesmo tenant), então salvar mantendo-o é permitido.
- Ativar e desativar pedem confirmação, na lista e no formulário quando `ativo` muda. A ação só tira ou devolve a tela nos seletores; não altera campanhas e tours configurados (ver ressalva do editor em [Campanhas](../funcionalidades/campanhas.md#catálogo-de-telas-e-destino)). Desativar pela lista usa `DELETE` (soft); reativar usa `PUT` com os campos relidos.
- Antes de status ou `PUT`, o registro é relido. Se sumiu ou mudou status, sistema, conteúdo ou versão, nada é enviado.
- **CONS-02F:** `PUT` e `DELETE` enviam o `atualizado_em` visto na abertura do editor ou do diálogo, nunca o de uma releitura ([contrato](backend.md#escritas-do-catálogo-de-telas-concorrência-e-versão-cons-02f)). No conflito do formulário (releitura, 409 `EDICAO_CONCORRENTE` ou conferência), o `AvisoEdicaoConcorrente` preserva o rascunho e bloqueia o envio; "Descartar e recarregar" relê telas e sistemas (limite de 15 s) e só substitui o rascunho se ambas derem certo. Escape no diálogo não fecha o modal. 409 ao ativar/desativar fecha o diálogo, avisa, relê e exige nova confirmação. Conteúdo igual com outra versão não libera reenvio na conferência. Provas em Chrome com dois administradores fictícios, em 390, 820 e 1366 px, validaram conflito, descarte, foco, Escape, erro de releitura, resultado incerto, acesso restrito e criação rápida via busca nos editores de Campanhas e Tours.
- 400/403/404/409 são recusas sanitizadas (`utils/erroApi.ts`). Rede, 5xx e outros são incertos: rascunho congelado e apenas conferência por GET. **Criação incerta nunca reenvia o mesmo formulário**, mesmo sem registro igual na lista.
- Uma operação por vez; fechar fica bloqueado no envio. Troca de usuário, tenant ou permissão `CONFIGURACOES` remonta a tela. Regras puras em `utils/catalogoTelas.ts`.
- `TelaCatalogoModal` é compartilhado com a criação rápida em Campanhas e Tours. Os controles de recuperação são props opcionais; Escape, contenção e retorno de foco são só da página do catálogo.
- Limitações: criação sem idempotência nem unicidade pode duplicar (inclusive por outra aba ou criação rápida); escrita incerta pode ser aplicada depois da conferência. A criação rápida em Campanhas e Tours não tem este tratamento. A lista não é paginada.

## Suporte do painel (UX-SUP-01B)

- Rotas lazy: `/suporte`, `/suporte/novo` e `/suporte/:id` para qualquer autenticado (menu "Suporte"); `/admin/chamados` e `/admin/chamados/:id` sob `RequireSuperAdmin` (aba "Chamados" da Gestão SaaS). Sem módulo de permissão. O modal de contratação não aparece em `/suporte`. Nada no widget; o botão Ajuda não mudou. Contrato em [backend](backend.md#suporte-do-painel-ux-sup-01a).
- Rascunho e chave de idempotência ficam só na memória da tela (sem storage). A chave é mantida após falha ou resultado incerto e só é trocada após sucesso ou descarte explícito (conflito de chave).
- `PATCH` nunca é reenviado sozinho: depois de qualquer resultado o chamado é relido e os campos voltam ao valor do servidor. Resposta do atendente envia o `atualizado_em` lido.
- `criarSincronia` serializa mensagem, `PATCH`, "Atualizar" e "Carregar anteriores" em cada chamado aberto. Para o atendente, escrita que pede releitura (todo `PATCH`; mensagem com sucesso ou conflito) bloqueia novas escritas até uma releitura do topo dar certo; para o cliente, falha de releitura não bloqueia. Mensagem incerta não relê: o rascunho fica e a nova tentativa usa a mesma chave.
- "Carregar anteriores" só acrescenta histórico; o chamado e seu `atualizado_em` mudam apenas na leitura do topo.
- A fila SaaS é ordenada pela abertura; "Última movimentação" (`atualizado_em`) aparece na lista e no detalhe, sem reordenar.
- SAAS-UX05 (`pages/suporte/Fila.tsx`): fila em lista única responsiva, na largura das outras abas da Gestão SaaS (quatro colunas em `xl`). No detalhe, identificação, cliente e controles ficam num só card. Filtros continuam só status e prioridade (não há busca textual); requisições, payload e telas do cliente não mudaram. Sem prova em navegador pelo executor.
- Modal de contratação e aviso de conta suspensa/cancelada têm "Falar com o suporte" (`/suporte`), sem mudar o bloqueio nem marcar a modal como fechada. O aviso omite o atalho dentro de `/suporte`.
- Troca de usuário ou tenant remonta a tela; respostas atrasadas são ignoradas. Conteúdo é renderizado como texto.
- Proteção de saída cobre Topbar, botões "Voltar"/"Cancelar", fechar aba e, apenas em `/suporte*` e `/admin/chamados*`, os links do menu lateral (clique simples, mesma origem e aba). Voltar do navegador, logout e links fora do menu/Topbar não são interceptados; nos demais editores o menu lateral segue sem proteção.
- Regras puras em `web/src/utils/suporte.ts`. No Vite, só `/api/suporte` e `/api/admin/suporte` usam `changeOrigin: false`; produção é same-origin.

## Referências

`web/src/App.tsx`, `web/src/components/auth/`, `web/src/utils/permissions.ts`, `web/src/services/api.ts`, `web/src/types.ts`, `web/src/pages/`, `web/vite.config.ts`, `web/tailwind.config.js`, `web/src/index.css`.

## Dependências e contratos

Payloads JSON do servidor são espelhados manualmente nos tipos da web. Páginas cobrem campanhas, dashboards, tours, jornadas, administração, usuários e assinatura.

## Pontos de atenção

Atualizar `types.ts` e manter espelho de permissões ao alterar API/RBAC. `DESIGN.md` descreve comércio Meta, não é especificação confiável do painel; direção visual cabe ao PO.

## Limitações / não confirmado

Sem build, testes ou inspeção de navegador nesta consolidação. Há arquivos de teste web, mas `web/package.json` não declara runner próprio.
