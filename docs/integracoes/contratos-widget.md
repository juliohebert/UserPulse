# Contratos do widget

## Objetivo e base

Contrato técnico atualizado na DOC-02, base `a983280` confirmada pelo mentor. Origem da worktree e confirmações datadas do Render/flags estão em [`../README.md`](../README.md#base-e-escopo); não houve acesso operacional nesta revisão. Base histórica deste contrato: `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb` (PR #203), não o HEAD atual informado.

## API JavaScript e carregamento

Loader `/widget-loader.js` mantém fila anterior ao IIFE. API pública inclui `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug` (`web/public/widget.js`). Usar loader versionado em vez de `/widget.js` sem `?v=`.

`abrirCentral()` existe no runtime pronto, mas não no stub enfileirável do loader. `help_selector` opcional permite inserir botão próprio do widget ao lado do elemento do host; sem alvo válido usa FAB. `abrirJornadas()` no modo Central confirmado equivale a abrir a Central. Regras de carregamento lazy e opt-in no [guia especializado](../produto/central-ajuda-mvp.md).

O clique manual em "Ajuda" não espera campanha, régua ou tooltip de destaque (`presentationAbrirManual`). Campanha e régua ficam escondidas, sem evento, request nem dispensa, e voltam ao fechar a Central se identidade, URL e contexto forem os mesmos; senão são descartadas. O tooltip de destaque só é fechado (o badge fica; novo clique reabre). Uma campanha escolhida dentro da Central substitui a escondida. Convite automático de tour ainda na introdução é desmontado (sem dispensa, progresso ou evento, e sem capturar teclado) e o mesmo convite reabre ao fechar a Central, antes da fila, se identidade, URL e contexto forem os mesmos; etapa de Jornada ou outro tour pedido o descartam. Convite do gatilho `botao_ajuda` não entra nessa regra. Tour iniciado e preview seguem a fila.

Rotas públicas em `server/src/routes/widget.ts`:

| Método | Rota | Função |
|---|---|---|
| GET | `/api/widget/campanha` | Busca campanha específica/elegível |
| GET | `/api/widget/candidatas` | Candidatas para runtime |
| POST | `/api/widget/evento` | Eventos de campanha |
| POST | `/api/widget/feedback` | Feedback geral |
| PATCH | `/api/widget/feedback/:id/telefone` | Telefone de contato |
| POST | `/api/widget/feedback/utilidade-destaque` | Utilidade de destaque |
| POST | `/api/widget/confirmacao` | Confirmação de leitura |
| POST | `/api/widget/conclusao-evento` | Conclusão vinculada a evento |
| POST | `/api/widget/eventos` | Histórico global do usuário |
| GET | `/api/widget/tour`, `/tour/candidatas` | Busca tours |
| POST | `/api/widget/tour/evento` | Eventos de tour |
| GET | `/api/widget/aparencia` | Aparência por tenant/sistema |
| GET | `/api/widget/jornadas` | Jornadas elegíveis. Com `sistema`, a jornada escondida da Central daquele sistema vem com `oculta_na_central: true` (marca de apresentação: continua na resposta, aceita eventos e aparece no legado; [regras](../produto/central-ajuda-mvp.md#ux-help-02--exibição-por-sistema-na-central)). O catálogo `/ajuda/conteudos` já não devolve os conteúdos escondidos |
| POST | `/api/widget/autorizacao/{tour,tour/retomar,jornada}` | Resgate de prévia/gravador por autorização emitida no painel ([contrato](#autorização-de-prévia-e-gravador-sec-preview-01)) |
| POST | `/api/widget/jornada/evento` | Progresso de jornada |
| GET | `/api/widget/ajuda/conteudos` | Catálogo publicado lazy, por sistema/tipo/cursor e `busca` opcional (UX-HELP-01: até 100 caracteres, sem controle; título/resumo/categoria, sem diferenciar maiúsculas; cursor vinculado à busca, troca = 400); flag externa + opt-in do sistema ativo. No interno, `busca` está na allowlist de `aplicarContextoOnboarding`. [Pastas](../produto/central-ajuda-mvp.md#pastas-de-documentação-por-categoria): `pastas=true`, `categoria` exata ou `sem_categoria=true`, também na allowlist |
| POST | `/api/widget/regua/proxima` | Reserva de entrega in-app elegível (não conta exibição) |
| POST | `/api/widget/regua/exibida` | Ack da exibição real |
| POST | `/api/widget/regua/resposta` | Resposta complementar separada do NPS |

`/aparencia` pode incluir, só na Central externa confirmada e quando diferentes do padrão, `central_botao_posicao` (`"esquerda"`), `central_botao_inferior` (16–240; padrão 88), `central_botao_lateral` (16–160; padrão 24) e `central_abas_com_conteudo` (`true`). Ausência = padrão. Não entram no cache local de aparência. Com `central_abas_com_conteudo`, o clique que abre o painel faz, em paralelo, `GET /jornadas` e a primeira página de `/ajuda/conteudos` para `DOCUMENTACAO` e `NOVIDADE` (nada no init; trocar de aba não pede de novo). Regras no [guia da Central](../produto/central-ajuda-mvp.md#ux-ajuda-04--posição-do-botão-e-abas-com-conteúdo).

`init({ comprovar_identidade })` (opcional, REG-06A): função chamada só ao enviar `POST /feedback` de campanha NPS, fora de Jornada e de contas internas/QA; a string devolvida vai no campo `comprovacao`. Falha ou mais de 3 s não bloqueia o envio. Endpoint servidor-servidor `/api/integracao/identidade` (fora do widget): [régua §9](../produto/regua-pos-feedback.md).

Flags/opt-ins e estados de indisponibilidade: [inventário](../funcionalidades/inventario.md), [Central](../produto/central-ajuda-mvp.md) e [régua REG-05a/b](../produto/regua-pos-feedback.md). Não inferir ativação pelo fato de a rota estar montada.

## Autorização de prévia e gravador (SEC-PREVIEW-01)

Backend (01A), widget (01B) e painel (01C) implementados e publicados juntos (#347): Render, release `d800a70`, 27/12/2026 (confirmação informada pelo mentor). O teste na página de prévia (UX-CAD01-P1B, `Preview.tsx`) ainda **não foi publicado**. As rotas antigas `GET /api/widget/jornadas/preview` e `POST /api/jornadas/:id/preview-token` foram removidas e respondem 404. Links gerados antes deixam de funcionar; um widget antigo em cache não entende os links novos.

Emissão e resgate recusam usuário com senha temporária.

### Emissão (painel, cookie de sessão; não grava nada)

| Rota | Permissão | Corpo (schema estrito) | 200 |
|---|---|---|---|
| `POST /api/tours/autorizacao` | TOURS/GERENCIAR (guard de escrita) | `modo` (`previa`/`gravador`), `sistema_id`, `url`; opcionais `titulo` ≤200, `descricao` ≤2000, `prioridade`, `tour_existente`, `passos` | `token`, `expira_em`, `modo`, `origin`, `sistema` |
| `POST /api/jornadas/:id/autorizacao-previa` | JORNADAS/VISUALIZAR | `sistema_id`, `url` | `token`, `expira_em`, `jornada_id`, `origin`, `sistema` |

`passos` aceita só `titulo`, `descricao`, `seletor_tipo`, `seletor`, `tooltip_posicao`, `acao_ao_avancar`, `modo_avanco_interacao`, `seletor_confirmacao`, `secao` (sem `id`/`ordem`), validados por `validarPassos` e normalizados como na gravação do Tour. Seletor pode estar vazio; prévia exige ao menos um passo. Erros: 400 dados/URL, 403 papel/conta/plano, 404 sistema ou jornada, 413 fluxo grande.

Limites, sem truncar: 100 passos, rascunho de 32 KiB (corpo HTTP 100 kB). Fluxo maior: dividir em Tours menores ou encurtar textos.

### Resgate (widget, sem cookie, header `Origin` obrigatório)

Corpo `{ public_key, token }`; token nunca em query. O painel deve entregá-lo no fragmento `#` e o widget removê-lo da barra antes do POST.

| Rota `/api/widget/…` | Token aceito | 200 |
|---|---|---|
| `autorizacao/tour` | lançamento (10 min) | `modo`, `sistema`, `expira_em`, `rascunho`; no gravador, `sessao: { token, expira_em }` |
| `autorizacao/tour/retomar` | sessão do gravador (2 h) | `modo`, `sistema`, `expira_em` (não renova; passos ficam no widget) |
| `autorizacao/jornada` | lançamento de Jornada (10 min) | `modo_teste: true`, `sistema`, `expira_em`, `jornada` |

Recusa única: 404 `{ codigo: "AUTORIZACAO_INVALIDA" }`. Toda resposta usa `no-store`.

### Lançamento pelo painel (fragmento)

| Uso | Parâmetro no `#` |
|---|---|
| Prévia ou gravador de Tour (o `modo` vem no token) | `userpulse_autorizacao_tour=<token>` |
| Prévia de Jornada | `userpulse_autorizacao_jornada=<token>` |

- Formas aceitas: `url#userpulse_autorizacao_tour=T`, `url#/rota?x=1&userpulse_autorizacao_tour=T` e `url#ancora&userpulse_autorizacao_tour=T`. O token vai sem reescapar (JWT). O painel deve preservar query e rota existentes e **não** enviar outros parâmetros: rascunho, título e passos vão no corpo da emissão.
- Separador de rota (só Jornada): destino **sem query e sem rota hash** recebe `?up_preview_route=1#userpulse_autorizacao_jornada=T`, para routers de host que reconhecem a rota por `url.split('?')[0]`. Não é segredo, mas chega ao servidor/log do host. O nome é de propósito um `up_preview_*`: o widget já o remove junto do token. Se o fragmento se perder e o marcador ficar, a aba falha fechada com o aviso de link antigo, sem conteúdo real nem eventos até recarregar.
- O widget lê no `init()`, remove só os próprios parâmetros (`history.replaceState`) e mantém o token apenas em memória.
- São recusados e removidos: `userpulse_preview`, `userpulse_recorder`, `userpulse_jornada_preview`, `up_preview_*`, `up_rec_*` (query ou fragmento) e os parâmetros novos na query.
- O `init()` precisa informar `public_key` e `sistema` (igual ao identificador emitido). Sem eles o conteúdo fica suspenso e um `init()` posterior pode completar. `modo_interno` ignora a URL.

### Comportamento no widget

- Do link até recarregar a página (ou trocar `public_key`, `sistema`, usuário identificado, ou logout via `init()`): sem campanhas, réguas, tours ou jornadas reais e sem eventos, feedback, visualização ou marcas de "já visto". Vale também para validação em voo, recusa, falha e depois de encerrar a prévia ou a gravação.
- Reload durante a validação ou a prévia: `userpulse:previa_marca:v1` (sem credencial) mantém a aba suspensa até `expira_em` e pede novo link. A prévia não é retomada.
- Nenhuma prévia clica, preenche, chama `history.back()`, abre links, envia formulários, gera evento ou grava progresso; na prévia de revisão o botão é "Simular avanço" (ver "Interação obrigatória" abaixo). Na Jornada, etapa `indisponivel_no_destino` fica desabilitada.
- **Gesto real na prévia** (implementado, não publicado): teste no sistema real, "Pré-visualizar como usuário final" e teste de Jornada observam o clique/alteração da pessoa e avançam como o runtime; a última etapa configurada conclui só na tela. No teste de Jornada a continuação SPA fica em memória. A prévia de revisão e o "Testar passo" continuam manuais (no alvo único, o clique é só lembrado). Passo de navegação segue simulado por "Simular chegada". Nesses modos o aviso do passo informa que a ação é real no sistema; a prévia de revisão mantém o aviso de simulação.
- **Interação obrigatória** (implementado, não publicado; runtime autônomo, Jornada, teste real, prévia de usuário final): são obrigatórios `ao_clicar` (fora de campo editável/combobox), `ao_alterar_valor` (alvo com campo editável, não `readonly`), `ao_aparecer_elemento`/`ao_sumir_elemento` com `seletor_confirmacao` e `acao_ao_avancar: clicar_elemento`. Sem a ação não há "Próximo", "Concluir", "Pular passo" nem "Pular este passo", inclusive com alvo ausente ou procurando; os handlers repetem a checagem. "Voltar" pede a ação de novo. "Pular"/fechar encerra o tour (`pulado`), sem concluir. Nas confirmações, "Próximo" aparece sem avanço automático quando houve gesto no alvo e o estado esperado vale naquele momento (ex.: campo já preenchido). As demais combinações continuam manuais.
- **`seletor_confirmacao` em `ao_aparecer_elemento`** (runtime e prévia): algum elemento casado precisa ter tamanho, não estar `display:none`/`visibility:hidden` e cruzar o viewport, e a condição precisa passar de ausente para visível a partir do primeiro gesto no alvo. Já visível no gesto (ex.: campo preenchido) não avança; "Próximo" continua. `ao_sumir_elemento` segue por presença no DOM (gaveta que só sai da tela não conta como sumida). Limites: `opacity:0`, elemento coberto e wrapper sem caixa própria não são tratados; mudança que o host faça antes do primeiro evento observado (ex.: teclado) conta como já presente.
- Gravador: a captura do usuário real continua ativa. `userpulse:recorder:v2` (sessionStorage) guarda captura, sessão, `public_key`, `sistema`, usuário, origem e expiração; caminhos visitados não são salvos (só a contagem). Retoma após reload só com `autorizacao/tour/retomar` aceito; 4xx (exceto 429) apaga, rede/429/5xx preserva para novo reload. Cancelar/Descartar (com confirmação), expirar, trocar de escopo ou abrir link novo apaga; concluir, copiar, baixar e fechar **não** apagam (ver MOTOR-01B).
- Há um aviso 5 minutos antes de a sessão expirar. Na expiração **por tempo**, captura, prévia e armazenamento encerram e os passos já capturados ficam só em memória, na mesma aba, para copiar ou baixar o JSON (sem "abrir importação"). Recarregar, fechar o painel, gerar link novo ou `init()` com outro `public_key`/`sistema`/usuário (inclusive logout) descarta. Recusa na retomada nunca oferece exportação. Logout do host que não chame `init()` não é detectável.
- Troca de escopo também fecha o painel final já gerado.

### Painel

- Cada clique emite uma autorização nova. A aba `about:blank` abre no próprio clique, só navega após resposta válida (origem igual à pedida e não expirada) e fecha em qualquer falha; popup bloqueado não emite. Clique repetido é ignorado; saída da tela, logout ou troca de conta descartam a resposta atrasada.
- O corpo leva só a **origem** da URL digitada; caminho, query e rota hash ficam no navegador e voltam no destino. Token nunca vai para estado, storage, log ou tela.
- Tour usa o sistema ativo selecionado; Jornada vinculada usa o próprio sistema e Jornada global exige escolha explícita. `segmentar_dominios` continua restringindo a URL do teste.
- Pontos: `web/src/utils/autorizacaoPrevia.ts`, `hooks/useAutorizacaoPrevia.ts`, `pages/tours/{Form,Gravador,Preview}.tsx`, `pages/jornadas/TestarJornadaModal.tsx`.

### UX e erros

Avisos na página de destino (10 s): link antigo; não autorizado ou expirado; falha ao validar (abrir novo link); falha ao retomar (recarregar); página sem `public_key`/`sistema`; prévia encerrada pelo reload; gravação expirando e expirada. O painel deve gerar um link a cada clique (10 min), orientar a permitir o host em `url_base`/`dominios` e não reaproveitar links.

Limites: host que redireciona (ex.: login em outra página) ou remove o fragmento antes do `init()` perde o token; é preciso novo link após autenticar. Prévia não atravessa navegação com carga completa. Na Jornada, "simular" não muda a validade do token.

### Regras

- JWT HS256 com `ADMIN_JWT_SECRET`, sem `sub`, audiências distintas (`userpulse:tour-autorizacao:v1`, `userpulse:gravador-sessao:v1`, `userpulse:jornada-preview:v2`), claims estritos, assinado e não cifrado.
- Destino: origem exata da `url_base`, ou HTTPS porta padrão com hostname exato em `dominios`; HTTP só em localhost/127.0.0.1/[::1] igual à `url_base`. Sem curinga ou credenciais; o servidor não acessa a URL.
- Cada resgate relê `public_key`/tenant, usuário ativo, troca de senha, RBAC, bloqueios comerciais, sistema ativo e origem. Tour usa os guards de escrita e `permite_tours`; Jornada segue a leitura (sem `permite_jornadas`).
- Limites de segurança: token ao portador, legível e utilizável por script da página de destino; `Origin` só restringe navegadores. Sem persistência não há uso único nem revogação individual (logout não revoga): resgates repetidos em 10 min geram novas sessões, janela máxima de cerca de 2h10. Sem rate limit próprio.

## Retorno direto da gravação (TOUR-RET01)

Implementado localmente, não publicado; migration não aplicada. Backend: Prisma validate, TypeScript e 71 testes focados. Widget e painel (TOUR-RET02): TypeScript e testes **não executados**. Flag `TOUR_RETORNO_DIRETO_ENABLED` (desligada por padrão). Entrega temporária: nunca grava Tour, e é a única escrita das autorizações de prévia/gravador.

- **ID:** com a flag, a emissão em modo `gravador` devolve `entrega_id` (UUID) e o assina no token de lançamento. O resgate com `?ret=1` o copia para o token de sessão e responde `retorno_direto: true` (a retomada também). Widget sem `ret`, ou sessão antiga, segue com copiar/colar.

| Rota | Quem | Entrada | Respostas |
|---|---|---|---|
| `POST /api/widget/autorizacao/tour/entrega` | widget; mesma revalidação do resgate (assinatura, `public_key`, `Origin`, usuário, RBAC, comercial, sistema) | `{ public_key, token: <sessão>, passos }` | 201 aceito; 200 repetição igual; 409 `GRAVACAO_DIVERGENTE`; 410 `GRAVACAO_CONSUMIDA` (já aplicada, igual ou não); 400; 413; 429; 404 `AUTORIZACAO_INVALIDA` |
| `GET /api/tours/gravacoes/:id?sistema_id=` | painel; TOURS/GERENCIAR + bloqueios comerciais + sistema ativo | — | 200 `{ passos, expira_em }`; 404 ausente, vencida, de outro tenant/usuário/sistema, sistema inativo ou ainda não enviada; 410 consumida |
| `POST /api/tours/gravacoes/:id/consumir` | idem | `{ sistema_id }` | 200 (idempotente); 404 |

- `passos` usa o schema estrito da emissão (sem `id`/`ordem`), de 1 a 100, com 32 KiB medidos no bruto e de novo após a normalização (o parser da rota limita o corpo antes, sem log); campo extra é 400. Seletor pode vir vazio. O painel chama `consumir` só depois de o editor aplicar os passos.
- Armazenamento (`tour_gravacao_entregas`): vence junto com a sessão; o primeiro envio vence; no consumo os passos são apagados e fica o tombstone (hash) até 10 min além do vencimento, para cobrir sessões de outro resgate do mesmo link; envio que vence esperando o lock é recusado. Envio e consumo usam o mesmo advisory lock por usuário; teto de 20 linhas vivas. Limpeza a cada 10 min.
- Sem rate limit próprio. Logout do painel não revoga a sessão do gravador (limite já existente).

### Widget e editor (TOUR-RET02)

- Widget: com `retorno_direto` e sessão válida, o painel final tem “Enviar para o editor” como ação principal; copiar e baixar continuam. Envia só os passos exportáveis (os mesmos do copiar), com limite de 20 s. “Fechar” é ignorado durante o envio; nenhuma resposta fecha ou descarta. 404/409/410 desativam o botão; rede, 400, 413, 429 e 5xx permitem repetir.
- Editor: guarda em memória ID, sistema, identidade do rascunho e prazo (link + 2 h), no máximo 5. Consulta a mais recente a cada 10 s, e as anteriores a cada 60 s e ao voltar para a aba; só com ela visível e sem confirmação, salvamento ou conflito em curso. 404/429/5xx/rede mantêm; 400/410 descartam; 401/403 encerram. Sair, recarregar, trocar de sistema ou rascunho encerra.
- Os passos passam pelo importador da colagem (mesma confirmação de substituição), nunca salvam sozinhos e só são consumidos depois de aplicados. “Manter atuais” deixa o JSON no campo manual, sem consumir; aplicar depois o mesmo conteúdo, na mesma tela, consome (só a última entrega recebida é lembrada; as demais vencem sozinhas). Falha no consumo não afeta o editor.
- Servidor antigo ou flag desligada: sem `entrega_id`/`retorno_direto`, nada muda. Widget antigo: o editor consulta até o prazo e recebe 404.
- Pontos: `web/src/utils/retornoGravacao.ts`, `hooks/useRetornoGravacao.ts`, `pages/tours/Form.tsx`.

#### Roteiro E2E local (não executado)

Sem banco, cliente ou dado real: painel e página host locais, com a API respondida por um mock (não versionado) ou por substituição de respostas no navegador. O host serve `web/public/widget.js` e chama `init({ public_key: 'pk', sistema: 'erp', usuario_id: 'u1' })`; o sistema `erp` do mock usa a origem do host em `url_base`.

| Chamada | Resposta do mock |
|---|---|
| `POST /api/tours/autorizacao` | `{ token: "tk.mock", modo: "gravador", origin, sistema: "erp", expira_em, entrega_id }` |
| `POST …/autorizacao/tour` e `/retomar` | `{ modo: "gravador", sistema: "erp", expira_em, rascunho, sessao: { token, expira_em }, retorno_direto: true }` |
| `POST …/autorizacao/tour/entrega` | 201; repetir o roteiro com 404, 409, 410, 413, 429 e sem rede |
| `GET /api/tours/gravacoes/:id` | 404 até o envio; depois `{ passos, expira_em }` |
| `POST /api/tours/gravacoes/:id/consumir` | 200; repetir com 500 |

Conferir: envio e recebimento sem colar; nenhum `PUT`/`POST /tours` automático; confirmação quando há passos e “Manter atuais”; consumo só após aplicar; aba oculta sem consultas; troca de sistema e saída encerram; copiar/baixar em cada falha; sem `retorno_direto`, painel igual ao anterior; layout do painel em tela estreita.

## Onboarding interno autenticado

Prefixo distinto `/api/onboarding/widget`, montado sem CORS, atrás de `requireAdminAuth` + `requireAcessoOperacional`. Allowlist de `routes/onboardingWidget.ts`: GET `/tour`, `/tour/candidatas`, `/jornadas`, `/ajuda/conteudos`, `/aparencia`, `/central`; POST `/tour/evento`, `/jornada/evento`. Sem campanhas, feedback de campanha ou régua; caminho desconhecido termina em 404 JSON.

**`GET /central` (PERF-01C, só interno; `controllers/widget/centralInicial.ts`):** primeira abertura da Central em uma resposta, reaproveitando `montarAparenciaPublica` e `listarJornadasComProgresso` (mesmas consultas e segmentação de `/aparencia` e `/jornadas`, que seguem inalteradas). Resposta `Cache-Control: no-store`: `{ aparencia }` sem opt-in, sem consultar jornadas/progresso; `{ aparencia, jornadas }` com `central_ajuda: true`; `jornadas: null` se só elas falharem. Erro na aparência/resolução = 500 (diferente de `/aparencia`, que responde 200 vazio). Negações vêm dos mesmos middlewares. No widget, fechar a casca com o pedido em voo e reabrir antes do retorno aborta/invalida o pedido anterior e consulta de novo (as promessas em espera resolvem com a nova decisão); fechar sem reabrir apenas confirma o modo, sem apresentar nem gerar evento.

`middleware/onboardingContexto.ts` aplica flag/configuração, Origin de escrita e header `X-UserPulse-Onboarding-Context` vinculado ao documento/sessão (não é token nem substitui cookie). Identidade, sistema, perfil e capacidade interna são criados no servidor, nunca aceitos do host. O contexto inválido recebe 409; tenant interno não é acessível pela sua chave pública. A Central interna mantém opt-in do sistema, mas dispensa a flag de exposição externa. Detalhes de runtime/limpeza em [widget](../funcionalidades/widget.md#onboarding-interno-do-painel).

## Campos e segmentação

- `init({public_key|publicKey, slug|sistema+tela, usuario_id, ...})`: `slug` prevalece sobre sistema/tela. `public_key` identifica o tenant, não autentica o usuário final.
- Chaves contextuais planas conhecidas incluem IDs de cliente/unidade/usuário, `usuario_tipo`, organização/clínica, `Perfil`/`perfil`, `Estado`/`estado` e nomes; ver `CONTEXT_KEYS`/`canonizarContexto` em `web/public/widget.js`.
- Desde PR #203 (`7aa650d`), `perfil`/`Perfil` e `estado`/`Estado` são trimados e canonizados para `Perfil`/`Estado`; se as duas formas forem informadas, maiúsculas vencem. Valores vão para query keys `perfil`/`estado`.
- Campanhas/jornadas filtram cliente, unidade, perfil, tipo de usuário, estado e domínio. Tours têm regras JSON próprias (incluem campos como `organizacao_id`, `clinica_id`, usuário, tela/sistema e operadores).
- `init({contexto: objeto})` não copia genericamente o objeto aninhado. `contextProvider` e `updateContext` fazem merge raso; isso não é deep merge.
- `null` explícito em `perfil`/`Perfil`, `estado`/`Estado` ou `usuario_tipo` remove o valor (`updateContext`, fila anterior ao `init`, `contextProvider` e metadata de `track`), salvo se a outra grafia trouxer valor válido. Campo omitido, vazio ou só com espaços preserva o anterior.
- `POST /api/widget/eventos` possui leitura própria de campos diretos e do objeto JSON `contexto`; não generalizar a normalização para qualquer endpoint/campo.
- `ocultarTenantId` percorre respostas e remove `tenant_id`, `codigo`, `nome_interno`; não é sanitização geral.

## Semântica de tracking e progresso

Eventos de campanha e eventos de negócio do usuário têm contratos distintos; respostas silenciosas podem ser no-op. A janela de 5 s de `/eventos` é deduplicação por consulta, não exclusão atômica de concorrentes. Locks/histórico de feedback e confirmação são específicos: ver [campanhas](../funcionalidades/campanhas.md#eventos-e-avaliações) e [reexibição](../funcionalidades/reexibicao.md).

Eventos comuns de jornada exigem execução e chave idempotente compatíveis com usuário/referência; conclusão de tour/campanha passa pelo endpoint do conteúdo. `feedback_jornada` deriva sua chave no servidor e depende de opt-in/conclusão. Prévia usa a [autorização](#autorização-de-prévia-e-gravador-sec-preview-01), retorna modo teste e o runtime não registra progresso. Ver [tours/jornadas](../funcionalidades/tours-jornadas.md), sem generalizar essas garantias para todo tracking.

## Confirmação e reenvio da conclusão de tour

Implementado localmente, não publicado. O widget só anuncia a conclusão com resposta 2xx (em Jornada, também `etapa_concluida: true`). Só o evento `concluido` tem prazo, de 12 s, com `AbortController` quando existe; sem resposta, mostra erro com "Tentar novamente". O reenvio repete `execucao_id` e `passo_ordem`; resposta do pedido anterior ou de tour já encerrado é ignorada. Se o original tiver sido gravado, o servidor responde 200 `deduplicado: true`, sem novo evento de tour; em Jornada relê a etapa do mesmo tenant e execução e devolve o progresso (409 se não corresponder). O abort não desfaz o que o servidor já recebeu. Provas: `server/src/widgetTourConclusao.test.ts` e `server/src/controllers/widget/toursReenvio.test.ts`.

## Fechamento e reexibição

Fechamento manual suprime reabertura de rotina na mesma URL/config; navegação real limpa essa supressão transitória. Elegibilidade futura segue política de frequência: histórico servidor para identificado e `localStorage` nos fluxos anônimos aplicáveis. `reexibir_a_cada_24h` está implementada. Detalhes em [`../funcionalidades/reexibicao.md`](../funcionalidades/reexibicao.md).

## Isolamento entre identidades (JORN-AUD01)

Identidade no runtime = `public_key` (ou o fallback sem chave), `sistema` e `usuario_id` do `init()`; no modo interno, também o `contexto_documento`. É isolamento de UX no cliente: não autentica o usuário final nem substitui as validações do servidor.

- Trocar a identidade, inclusive A→B→A, descarta sucesso e erro do clique em "Ajuda" ainda em voo (e o painel na fila), a resposta atrasada de aparência, a marcação de etapa de link e o botão flutuante anterior. Navegação legítima, `updateContext` e `init()` da mesma identidade preservam o clique no fluxo legado, desde que `jornadaContextoValido()` siga verdadeiro: se o contexto estiver em rota pré-login quando a resposta chega ou quando o painel for aberto pela fila, a resposta/item é descartado. A checagem vale nesses momentos; navegar ao pré-login e voltar antes da resposta pode deixar o clique continuar. O modo Central mantém as regras próprias.
- A resposta de `POST /jornada/evento` não regrava `execucao_jornada_id`: o widget salva o ID antes do envio e o servidor apenas o ecoa. Se o servidor passar a gerar outro ID, este contrato precisa ser revisto.
- A continuação de tour (`userpulse:tour_resume:v1`, 60 s) guarda o dono: `public_key` (sem ela, também o `sistema`), `usuario_id` e o documento interno. Com `public_key`, trocar de sistema não impede a retomada. Sem `usuario_id` no `init()`, a continuação identificada não retoma e é preservada; com outro usuário identificado, é descartada. Continuação sem dono (formato anterior) não retoma. Tour anônimo retoma somente sem usuário. Continuação de prévia fica só em memória (navegação SPA).
- Um `init()` aplicado durante a retomada invalida a anterior: o GET antigo não sobrescreve a lista, não limpa a continuação nem roda o callback do `init()` antigo.
- Limite: enquanto a continuação identificada espera o `usuario_id`, um tour automático anônimo iniciado nesse intervalo ocupa o mesmo slot e a substitui.

Regressões em `server/src/widgetIsolamentoContexto.test.ts` (runtime em `vm`, sem DOM, rede ou banco reais).

## Gravação pronta e recaptura (MOTOR-01B)

Implementação local, não publicada. Mesma chave `userpulse:recorder:v2`, mesma aba e origem, mesmo token e expiração: nada de `localStorage`, servidor, `opener` ou `postMessage`, e nenhuma request por passo.

- `dados.fase`: `captura`, `revisao` (após "Finalizar"), `final` (após "Passos prontos") ou `recolhido` (resultado fechado). `dados.pausadoAntesRevisao` restaura a pausa em "Voltar a gravar". Sessão salva sem `fase` vale como `captura`.
- Fora de `captura` não há listener de captura nem poll de URL. Reload revalida em `autorizacao/tour/retomar` (como antes) e reabre a mesma fase, com as edições.
- "Fechar" no resultado deixa a barra "Passos prontos" com "Reabrir revisão" e "Descartar" (confirmação). O resultado principal é copiar os passos ("Copiar passos para o editor" no tour novo, "Copiar passos para atualizar o Tour" na edição); o texto JSON e "Baixar arquivo" ficam em "Avançado". Com `tour_existente` booleano no rascunho autorizado (origem no editor), não há "Copiar e abrir importação".
- Expiração por tempo mantém a regra SEC-PREVIEW-01: apaga a sessão salva e os passos ficam só em memória. Com o timer atrasado (aba suspensa), persistir e `pagehide` conferem o prazo em memória e apagam em vez de regravar; prazo salvo que vence durante a revalidação não restaura. O `sessionStorage` nunca autoriza sozinho: toda retomada passa pelo servidor.
- Um campo gera um passo. Desfazer, remover ou trocar o alvo liberam o campo; o regravado entra no fim da lista.
- Proveniência: `dados.pagina` e `passos[].pagina` são um contador local (fora do JSON exportado; nenhuma URL ou hash é salvo). Sobe a cada endereço diferente (captura de passo, poll ou `pagehide`) e a cada carga que não seja reload do endereço em que o documento foi carregado. Só são religados a campos visíveis os passos com o número atual; passo de outra página, herdado do tour ou voltando a uma página anterior não é religado e pode repetir (removível na revisão). Na dúvida, repete em vez de bloquear.
- Limite: telas diferentes de uma SPA **no mesmo endereço** são indistinguíveis; após reload, um campo de mesmo seletor na tela inicial é tratado como o já gravado.
- Debounce de `input` pendente é invalidado ao finalizar, pausar, abrir revisão/troca/prévia, descartar ou mudar de contexto; texto digitado menos de 500 ms antes, sem `change` (ex.: `contenteditable`), não vira passo.
- Escopo salvo: `public_key`, `sistema`, origem, `usuario` e expiração. O primeiro `init()` anônimo não apaga nem retoma gravação identificada; quem se identifica depois passa a ser o dono salvo. A retomada nunca estende `expira_em`.
- Cópia: Clipboard API; ausente ou recusada, abre "Avançado", seleciona o texto e tenta `execCommand`; se falhar, o botão orienta Ctrl+C.

## Navegação durante a gravação (MOTOR-01D1)

Implementação local, não publicada. API, schema, formato `userpulse.tour.v1`, player e runtime de `url_contem` não mudaram.

- Endereço novo (poll ou carga que não seja recarga do mesmo endereço) mostra na barra que os passos continuam na mesma gravação, sem apagar outro aviso visível.
- Passos novos recebem `secao` "Trecho da navegação N" a partir da segunda navegação **com passo gravado**; os anteriores sem seção recebem o número do trecho deles. É sequência, não identidade de tela: voltar abre outro número. Seção preenchida não é trocada; `trecho` e `trecho_sem_rotulo` ficam só na sessão do gravador. Nenhuma URL, ID, query ou texto do host entra no rótulo.
- O rótulo é uma seção comum: vai no JSON e é salvo com o tour. Desfazer ou remover passos pode deixar um número só ou uma lacuna; o campo é editável.
- Destino inicial em rota por hash (`#/`, `#!`): sugere `caminho#/rota` só se caminho e rota forem inteiros e seguros, sem query e com caminho diferente de `/`; senão vazio. A sugestão é sempre um recorte da anterior (só o caminho). App com hash na raiz (`/#/agenda`) continua vazio. Vale a semântica de trecho do `url_contem` (`#/agenda` também casa `#/agenda/123`). Âncora comum (`#topo`) não muda nada.
- Barra e painel de revisão (só CSS): até 600px, barra com altura máxima `min(260px, 45vh)` e rolagem própria, painel termina acima dela; 601–999px, barra à esquerda e painel à direita; a partir de 1000px, posição inalterada. Abaixo de 1000px a posição arrastada vale só para o pill. A dica do checkbox some abaixo de 1000px. A partir de 1000px, um painel arrastado ainda pode cobrir a barra. Ajuste e asserções em `web/scripts/motor01d1-browser.mjs` **não executados**.

Provas preparadas: `server/src/widgetMotorNavegacao.test.ts` (navegador fictício em `vm`); **não executadas** na entrega. Próximo passo apenas proposto: [MOTOR-01D2](../produto/proposta-motor-01d2-navegacao.md).

## Passo de navegação (MOTOR-01D2)

Branch `feat/motor01d2-navegacao`, sem integração nem publicação. O mentor informou, sobre a revisão v2: 2993/2993 testes, builds de servidor e web e aceite em navegador 6/6 (Voltar do navegador, reload e Jornada), em `/tmp/motor01d2-verificacao-v2-29.log`, não lido pelo executor. O executor **não executou** nada; o que veio depois da v2 (seção [Provas](#provas-motor-01d2)) está sem execução.

**Gate.** `TOUR_NAVEGACAO_ENABLED=true` no servidor libera navegação **nova**. Padrão: desligada.

| Com a flag desligada | Comportamento |
|---|---|
| Gravador | Não sugere navegação (o resgate não anuncia `navegacao: true`); o fluxo anterior não muda |
| Criar, duplicar, importar com navegação; acrescentar ou trocar rota | 403 |
| Ativar tour, ligar uso autônomo, liberar para Jornada, ativar Jornada ou vincular tour com navegação | recusado |
| Editar mantendo ou removendo o que já existe | permitido |
| Entrega a `cap=nav1`, prévia e dados salvos | continuam |

A flag não interrompe o que já foi publicado; para isso, desative o tour ou a Jornada.

**Campo.** `TourPasso.navegacao` (JSON, nulo nos passos comuns): `{ "v": 1, "rota": "/app/agenda" | null }`. Chaves extras ou outra versão são inválidas. `rota` é `/caminho` ou `/caminho#/rota`, só com palavras do vocabulário fechado do gravador (`VOCABULARIO_ROTA` espelha o widget), sem query, ID ou barra final. O passo pode não ter seletor.

**Publicável.** Tour ativo ou usado em Jornada exige rota não nula e nunca pode ter navegação no último passo; duas seguidas só no formato `v: 2` ([MOTOR-01D3](#navegações-consecutivas-motor-01d3)). `rota: null` só existe em rascunho inativo e prévia: o autor deve regravar ou remover. Não há continuação manual nem progresso sem comprovação.

**Entrega (`cap=nav1`).** O widget envia `cap=nav1` em `GET /tour`, `/tour/candidatas`, `/jornadas`, `/central` e nos `POST /api/widget/autorizacao/*`. Sem a capacidade, ou com navegação não publicável: `GET /tour` responde 404, o tour sai das candidatas e **a Jornada inteira** é omitida, inclusive se o tour passou a ser de outro sistema. Prévia e gravador exigem só capacidade e contrato conhecido, porque o rascunho pode estar incompleto. Tour sem o campo mantém as regras anteriores (na Jornada, só a etapa inválida sai).

**Player.** Não navega, não clica e não chama `history.back` em tour com navegação.

- Avança sozinho só com a rota atual igual a `rota` **e exatamente um** alvo visível e interativo do passo seguinte. Zero ou vários não comprovam. Query na URL atual não comprova.
- Passo revisitado por "Voltar" do balão não avança sozinho; com a prova, oferece "Próximo".
- Sem "Pular passo" nem "Concluir" no passo de navegação.
- Continuação de 10 min só nesse passo. Vencida: "Tentar novamente" ou "Fechar", sem conclusão.
- Mudança de dono encerra o tour; mudança de endereço não encerra tour com navegação.
- Prévia: "Próximo" simulado, sem eventos.

**Gravador.** `pushState` (ou carga completa por link) até 3 s depois de um clique gravado marca esse passo. `popstate` (voltar, avançar, hash, `history.back` de um botão do sistema) e carga por voltar/recarregar **nunca** são atribuídos ao clique: viram um passo "Mude de tela", sem deduzir a direção. Outro clique, gravado ou não, encerra a atribuição ao anterior. Navegação no último passo não é exportada. Nenhuma URL bruta, query ou texto do host é salvo ou enviado; o estado local guarda só a rota segura ou `?`.

**Painel.** Editor, cópia, duplicação, prévia e import/export levam o campo. O JSON usa `userpulse.tour.v2` só quando há navegação; o import aceita v1 e v2.

**Edição (`PUT /api/tours/:id?cap=nav1`).** Se o tour salvo tem navegação e o pedido envia `passos`, exige `cap=nav1` **e** a chave `navegacao` (objeto ou `null`) em todo passo. Sem isso: 409 `EDITOR_DESATUALIZADO`, nada é escrito. Remover é sempre explícito (`null` ou retirar o passo). Sem `passos` (metadados, ativar ou inativar) e em tour sem navegação, nada muda. A regra vale com a flag ligada ou desligada. A corrida é coberta pela reserva CAS sobre `atualizado_em`: quem perde recebe 409 `EDICAO_CONCORRENTE` sem tocar em metadados nem passos. Painel antigo mostra a mensagem e precisa recarregar.

**Publicação.** A flag fica desligada em todo o processo.

1. Migration `20270102120000_add_tour_passo_navegacao` (coluna nula), antes do servidor.
2. Servidor novo.
3. Widget e painel; conferir o `widget.js` servido e o cache.
4. Ligar a flag só depois das provas (testes, navegador e migration em PostgreSQL descartável) e com autorização (mudar variável pode disparar deploy).

**Rollback.** Primeiro, desligar a flag: barra navegação nova e preserva a salva.

| Há `tour_passos.navegacao` gravado? | O que pode |
|---|---|
| Não (conferir com contagem autorizada) | Voltar ao servidor anterior; a coluna fica |
| Sim | **Manter o servidor novo** com a flag desligada. O anterior entregaria os passos a qualquer widget e, ao salvar, descartaria o campo |

Para interromper o que já foi publicado, desativar o tour ou a Jornada. Não apagar coluna nem dados.

**Limites.**

- Rota com palavra fora do vocabulário não é verificável; URL com query (ex.: `utm`) nunca comprova chegada.
- A janela de 3 s é heurística: redirecionamento automático ou endereço digitado logo após o clique pode ser atribuído a ele. O autor confere na revisão.
- Alvo seguinte repetido na tela impede o avanço até o prazo.
- Widget antigo em cache deixa de ver toda Jornada que contenha tour com navegação.
- Link nativo de hash dispara `popstate`: a navegação não fica no clique e vira um passo "Mude de tela" a mais.
- Voltar e Avançar seguidos, sem ação entre eles, viram uma só espera com a tela final (com `transicao`, a volta fica separada: MOTOR-01D3).
- Com a flag desligada, reativar um tour inativo com navegação também é recusado.
- Não coberto pelo gate: num vínculo já existente de Jornada publicada, reativar etapa ou pacote, ou repetir a etapa, é aceito.

### Provas MOTOR-01D2

| Arquivo | O que cobre | Situação |
|---|---|---|
| `server/src/lib/tourNavegacao.test.ts`, `server/src/controllers/tourNavegacaoGate.test.ts` | contrato; gate desligado e ligado; capacidade do editor, CAS e token antigo; Jornada; `GET /tour` e candidatas | não executados |
| `server/src/controllers/autorizacaoPrevia.test.ts` (bloco 01D2) | prévia, gravador e prévia de Jornada por capacidade | não executado |
| `server/src/widgetMotorContencao.test.ts`, `server/src/widgetMotorNavegacao.test.ts`, `server/src/controllers/jornadaSistema.test.ts` | player, gravador, trechos, omissão da Jornada | na contagem informada da v2 |
| `web/scripts/motor-aceite01-browser.mjs` | ponta a ponta com painel | 6/6 informado na v2; painel mudou depois |
| `web/scripts/motor-nav01d2-browser.mjs` | hash, Voltar/Avançar, rotas parecidas, alvo ausente/repetido, outra aba e conta | não executado |
| `server/src/controllers/tourNavegacaoMigration.pgitest.ts` | SQL da migration em PostgreSQL | não executado |

Na v2, `server/package.json` tinha `tourNavegacao.test.ts` e `web/src/utils/ativacao.test.ts` colados num só caminho (corrigido). Presume-se que os dois não rodaram: esperar contagem maior que 2993.

Comandos, na raiz do worktree. O pgitest só aceita banco local com "descartavel" no nome, ignora `DATABASE_URL` e usa schema próprio, apagado no fim; exige o Prisma Client gerado:

```
npm --prefix server test
node web/scripts/motor-aceite01-browser.mjs
node web/scripts/motor-nav01d2-browser.mjs
(cd server && NAV01D2_PG_URL=postgresql://USUARIO:SENHA@127.0.0.1:PORTA/nav_descartavel npx tsx --test src/controllers/tourNavegacaoMigration.pgitest.ts)
```

O pgitest aplica o SQL sobre uma tabela mínima: prova o `ALTER`, não a cadeia inteira de migrations. Para a cadeia, o mentor pode rodar `prisma migrate deploy` num banco descartável vazio, com autorização e `DATABASE_URL` explícita na própria linha, conferindo o host antes.

## Navegações consecutivas (MOTOR-01D3)

Branch `fix/motor01d3-navegacoes-consecutivas` sobre `575d1c5` (#379). O mentor executou 3060/3060 testes na **primeira versão**. A revisão posterior (provas com prazo, carga completa, gravador sem fusão, continuidade) foi **feita só por leitura: sintaxe, testes, `tsc`, build e navegador não executados sobre ela**. Sem commit, integração ou publicação.

**Problema.** O D2 só comprovava a chegada pelo alvo do passo seguinte. Em "Geral" (abre o Dashboard) → Voltar → "Atendimento" há duas navegações seguidas: o tour não podia ser ativado nem avançava.

**Contrato.** `TourPasso.navegacao` ganha `{ "v": 2, "origem": "/app/home" | null, "rota": "/app/relatorios/dashboard" | null }`, com as mesmas regras de rota do D2 (vocabulário fechado, sem ID, query ou barra final). `origem` igual a `rota` é inválida. `v: 1` não muda. Sem migration nem flag novas: mesma coluna JSON e `TOUR_NAVEGACAO_ENABLED`.

**Publicável.** Duas navegações seguidas só se **ambas** forem `v: 2`, com `origem` e `rota` não nulas; o último passo nunca é navegação. A cadeia é contínua: a `origem` de cada `v: 2` é a `rota` da `v: 2` anterior (servidor recusa ativar ou publicar; o painel espelha). Navegação isolada continua `v: 1`.

**Capacidade.** Parâmetro separado `nav=2`, junto de `cap=nav1`, nas entregas, nos resgates de autorização e no `PUT` do editor. `POST /tours`, `POST /tours/importar` e `PUT` que **enviem** passo `v: 2` sem `nav=2` recebem 409, mesmo que o tour salvo não tenha navegação. Com algum passo `v: 2` e sem `nav=2`: o tour é recusado inteiro (404, fora das candidatas, prévia/gravador recusados), a Jornada inteira é omitida e o `PUT` com passos responde 409 `EDITOR_DESATUALIZADO`. `alvo=1` segue independente. Servidor anterior ignora `nav`.

**Player (só passo `v: 2`).**

- Exige ter **visto** a transição exata `origem → rota`, com as duas telas adjacentes. Estar no destino, recarregar, rota parecida ou passar por tela intermediária não comprovam.
- **Elegibilidade.** Só vale o que for visto depois: (a) da entrada no passo; (b) da transição anterior da cadeia, para a ida e volta rápida; ou (c) da ação real da pessoa no alvo do passo comum anterior, se a navegação vier em até 5 s. Clique em outro lugar desfaz (c). Visita anterior não conta.
- **Uso único e prazo.** A prova vale 15 s até ser usada. Antes de um passo comum, sair do destino a descarta. Descartar uma prova descarta as seguintes; "Voltar" e "Tentar novamente" zeram.
- A prova fica em memória, presa a tour, sistema, usuário/contexto e documento. `replaceState` só conclui uma transição até 3 s após o `pushState` (redirecionamento); depois disso não cria transição.
- Seguido de outra navegação, a transição vista basta. Seguido de passo comum, também exige estar em `rota` com alvo único.
- Sem prova no destino, o balão pede para voltar à tela anterior e refazer o caminho. Não há pular nem concluir; o prazo do passo continua em 10 min.
- **Carga completa.** Ao sair da `origem`, o documento elegível grava na continuação (`sessionStorage`) `navSaida { para, origem, sistema, em }`, consumida uma vez, em até 15 s. Ela não basta: exige carga `navigate` (nunca recarga ou Voltar/Avançar), `document.referrer` **igual** a `location.origin + origem` e documento carregado em `rota`. Referrer ausente, reduzido, com query ou de outra página não comprova. A `origem` (rota do vocabulário, sem query) é a única rota persistida; o `referrer` só é lido.
- **Cache de Voltar/Avançar.** A página restaurada descarta provas, assume o passo salvo pela página seguinte e encerra o tour se a continuação não existir mais (progresso encerrado ou revogado).
- Nada navega nem clica pela pessoa. A prévia segue simulada.

**Gravador.** Com `TOUR_NAVEGACAO_ENABLED`, o resgate anuncia `transicao: true`. A pessoa só navega: navegações em sequência saem como `v: 2`. Cada `pushState` ou Voltar/Avançar é uma etapa própria (A→B→C nunca vira A→C). `replaceState` até 3 s depois corrige o destino (redirecionamento); fora disso não vira etapa. Saem com origem `null` (revisão: regravar o trecho, não publicável): origem não observada ou não verificável, carga completa sem origem direta comprovável, clique que navegou só por `replaceState` e quebra de continuidade. Sem `transicao`, o gravador exporta só `v: 1` e funde como no D2.

**Publicação (não autorizada).** Servidor, depois widget/painel. Depois de persistir `v: 2`, **não voltar** a um servidor anterior a este: ele não conhece o formato. Para conter, desativar o tour ou a Jornada. O servidor anterior também recusa importar arquivo com `v: 2`.

**Limites.**

- Roteador que guardou o `pushState` original antes do widget só é visto pelo poll (250 ms): uma ida e volta mais rápida não é provada e o tour pede para refazer. O mesmo vale para `pushState` e `back` no mesmo ciclo do navegador.
- Menu que navega só com `replaceState` não gera transição.
- Redirecionamento por `replaceState` depois de 3 s, URL com query ou palavra fora do vocabulário não comprovam. Redirecionamento feito com um segundo `pushState` vira duas etapas.
- Mudança vista só pelo poll não distingue `replaceState` de navegação: roteador que guardou o `replaceState` original pode ter uma correção de endereço aceita como transição.
- Se o passo da cadeia já avançou e o host redireciona depois, o avanço não é desfeito; a transição seguinte ainda exige a própria origem.
- Carga completa não comprova com origem `/`, rota por hash, `Referrer-Policy` que reduza o referrer, redirecionamento do servidor para outra rota, nem pelo Voltar/Avançar do navegador: a pessoa precisa usar um link do sistema. Em sistema multipágina isso pode travar o passo de volta; validar antes de ativar.
- Redirecionamento HTTP do servidor que termine em `rota` mantém o referrer e é aceito como a mesma transição.
- Ação no passo anterior seguida de resposta lenta (mais de 5 s até navegar) pede para refazer.
- Rascunho gravado antes do D3 com navegações seguidas não tem origem: é preciso regravar.
- Reordenar ou remover passos no editor pode deixar a origem incoerente com o passo anterior; o player espera a transição declarada.
- Widget antigo em cache deixa de ver toda Jornada que contenha passo `v: 2`.

**Provas preparadas, não executadas:** cenários MOTOR-01D3 em `server/src/widgetMotorContencao.test.ts`, `lib/tourNavegacao.test.ts`, `controllers/tourNavegacaoGate.test.ts`, `controllers/jornadaSistema.test.ts`, `controllers/autorizacaoPrevia.test.ts` e `web/src/pages/tours/tourForm.utils.test.ts` (todos no `npm test` do servidor), e `web/scripts/motor01c3-browser.mjs`. Inspecionar o ambiente antes: sem banco real.

```bash
node --check web/public/widget.js
npm --prefix server test
npm --prefix server run build
npm --prefix web run build   # gera artefatos
node web/scripts/motor01c3-browser.mjs
node web/scripts/motor-nav01d2-browser.mjs
node web/scripts/motor-aceite01-browser.mjs
node web/scripts/motor01d1-browser.mjs
node web/scripts/motor01c1-browser.mjs
node web/scripts/motor01-browser.mjs
node server/scripts/prova-motor01c2.mjs
```

## Alvo único do passo (MOTOR-01C2)

Branch `feat/motor01c2-alvo-seguro` sobre `3828bde` (#377). **Implementado sem execução de testes, `tsc`, build ou migration**; sem integração nem publicação.

**Contrato.** `TourPasso.politica_alvo` (`INTEGER NULL`, migration `20270103120000_add_tour_passo_politica_alvo`, sem backfill): `NULL` = legado, `1` = alvo único. Outro valor é recusado na escrita (400) e falha fechado no widget. O campo trafega em CRUD, duplicação, export/import, rascunho assinado de prévia e JSON do gravador.

**Gate.** `TOUR_ALVO_UNICO_ENABLED=true` no servidor libera política **nova**. Padrão: desligada. Desligada, `criar`, `importar`, `duplicar` e `PUT` que aumente a quantidade de passos estritos respondem 403; o que já existe é preservado, editável, ativável e entregue como estrito. O gravador recebe `alvo_unico` no resgate/retomada autorizados e o editor em `GET /tours/recursos` (RBAC `TOURS` visualizar); sem isso, captura e passos novos seguem legados.

**Quem nasce estrito (flag ligada):** passo capturado ou reapontado no gravador e passo novo no editor. Passos salvos, JSON antigo e passos de modelo continuam legados; **apontar o item de novo** converte o passo.

**Painel antigo e rebaixamento.** Sobre tour com passo estrito, `PUT` com `passos` exige `?alvo=1` e `politica_alvo` (1 ou null) em todo passo; senão 409 `EDITOR_DESATUALIZADO` (cobre omissão, reordenação e troca de seletor). Só metadados continua permitido. Rebaixar é recusado (409 `ALVO_REBAIXADO`): o mesmo alvo voltar sem a regra, ou estritos diminuírem enquanto legados aumentam. Sem id estável de passo, remover um estrito e salvar antes de acrescentar um legado continua possível. Token `atualizado_em` e reserva na transação seguem valendo.

**Formato.** Com algum passo estrito, export, cópia e gravador emitem `userpulse.tour.v3` com os passos em **`passos_v3`**: importador, servidor e "Colar passos" antigos não os leem, em vez de descartar o campo. Sem política, `v1`/`v2` inalterados. Um objeto `tour` colado sem envelope num servidor antigo sem passos é recusado pela falta de `passos`.

**Capacidade.** O widget envia `alvo=1` na query, separado de `cap=nav1`. Sem ela, tour com passo estrito não é entregue (`/tour` 404, fora das candidatas, prévia/gravador recusados) e a **jornada inteira** que o contém é omitida, como no MOTOR-01D2: um widget antigo ignoraria o campo e escolheria o primeiro. Servidor anterior ignora a query. A allowlist do onboarding interno inclui `alvo`.

**Runtime do passo estrito.**

- Só há destaque com exatamente **um** candidato visível e interativo; duplicata oculta não conta. Nunca se escolhe por ordem.
- A identidade é revalidada na mudança do DOM (a vigília dura o passo inteiro), em scroll/resize, em Próximo/Concluir e no instante de cada clique/`input`/`change`, em captura. O host nunca é bloqueado.
- O passo fica preso ao **nó** destacado. Alvo repetido ou ausente retira o destaque; volta sozinho só quando o **mesmo nó** é o único. Outro nó com o mesmo seletor (inclusive re-render legítimo que troca o elemento) só vale depois de **Tentar novamente**: não há evidência estrutural automática que prove a identidade.
- Sem ação comprovada no alvo, o passo estrito não oferece "Pular este passo", "Pular passo", Próximo nem Concluir; restam fechar, Voltar e Tentar novamente. Depois da ação, Próximo/Concluir ficam disponíveis (nos passos de interação, só com a ação concluída; ver "Interação obrigatória"). Passo legado manual não muda.
- Depois de uma ação válida no alvo, ele sumir ou se repetir é consequência esperada: o avanço aceito e a confirmação seguem. `seletor_confirmacao` continua sendo presença de um item, não identidade, e só conta após ação válida.
- Prévia segue sem eventos e sem ações no host.

**Captura (flag ligada).** Atributo seguro repetido é composto com o container estável já permitido (`[role="dialog"] [data-cy="salvar"]`) só quando o resultado é único e é o item clicado. Qualquer posição (`:nth-of-type`/`:nth-child`) é tratada como ambígua e pede recaptura. Nenhum texto livre é gravado. Desligada, a captura é a anterior.

**Custo.** A vigília do passo estrito dura o passo inteiro; recálculos por mutação/scroll são espaçados em 200 ms (o destaque acompanha o nó a cada frame) e encerrados na troca de passo. A validação no clique é imediata. A prova de navegador mede as consultas num DOM de 20 mil nós fictícios; ainda **não executada**.

**Limites.** Unicidade não prova semântica: na primeira localização (inclusive após reload, Voltar a outro passo ou Tentar novamente) o único candidato é aceito mesmo que o item original tenha mudado. Mudança só por CSS sem mutação nem resize é percebida apenas na próxima ação.

**Legado ambíguo — proposta, sem aprovação nem implementação.** (1) medir, só com contagem técnica (tour, passo, quantidade de candidatos), quantos passos legados têm mais de um candidato; (2) avisar no editor e na revisão do gravador, com "Apontar novamente"; (3) converter por tenant, por escolha explícita, após revisão dos casos que dependem do primeiro resultado. Nenhum backfill automático.

**Publicação (não autorizada).** Ordem: migration, servidor, widget/painel, com a flag desligada; ligar só depois das provas. **Não voltar a um servidor anterior depois de persistir `politica_alvo`**: ele ignora a coluna, trata tudo como legado e um `PUT` apaga a política. Para conter, desligar a flag e manter o servidor novo.

**Provas preparadas, não executadas nesta revisão:** `server/src/lib/tourAlvo.test.ts` e os cenários MOTOR-01C2 de `server/src/widgetMotorSemantica.test.ts` (ambos em `npm test`), casos de `tourForm.utils.test.ts`, e `server/scripts/prova-motor01c2.mjs` (Chrome headless, host fictício, loopback; fora do `npm test`).

## Item de menu por `title` (MOTOR-01C3)

Branch `fix/motor01c3-menu-navegacao` sobre `18d176f` (#378). **Versão revisada após bloqueio de segurança; sintaxe, testes, build e navegador não executados** nesta versão (o ambiente do executor recusa os comandos); sem integração nem publicação. A primeira versão passou `node --check` com o mentor e a fixture foi abortada (token na query em vez do fragmento). Origem: relato de homologação em ambiente de testes com menu lateral em `div[title]`, sem `role`, `data-cy`, `id` próprio ou `href`, em que quatro passos ficaram ambíguos. A causa foi deduzida por leitura, não reproduzida.

API, schema e formato não mudaram (`seletor_tipo: css`, `politica_alvo: 1`, envelope v3). Só vale com `TOUR_ALVO_UNICO_ENABLED` ligado; desligado, a captura é a anterior.

**Reconhecimento (todas as condições):**

- `div`, `span`, `a` ou `button` com `title` formado inteiramente por `RECORDER_ROTULOS_NAVEGACAO`, lista fechada separada do vocabulário de atributos. Acentos do português são ignorados só na conferência; o seletor guarda o `title` original. Palavra nova exige revisão: nunca nome ou termo de saúde.
- Item simples: até 8 descendentes (interior de `svg` não conta) e nenhum `title` diferente por dentro.
- **Região comprovada:** ancestral (até 8 níveis) que é `nav`, `aside` ou role de navegação/menu/abas/árvore **e** tem ID técnico: palavras de `RECORDER_VOCABULARIO` ou de `module feature selector rail scroll group body row children inner`. Sem região, não há seletor por `title`; não existe reconhecimento por vizinhança.
- Nunca dentro de `main`, formulário, tabela/grid, `ul`/`ol`/`li` ou role de lista, listbox/opção, diálogo, drawer, modal, tooltip, overlay de framework ou `contenteditable`. Menus em `ul`/`li` ou dentro de `main` ficam fora deste recurso.
- `<div>`/`<span>` com rótulo aceito sem essa prova fica **bloqueado** (não cai em seletor por classe).

Clique no ícone ou no texto interno grava o item, também em "Apontar novamente". Atributos aceitos antes (`data-cy`, `id`, `name`, `href`) continuam com prioridade.

**Seletor:** cadeia de filhos diretos da região ao item, sem posição, texto ou classe, com `:has()` só no nível que tem cabeçalho (nunca `:has` global):

```css
aside#moduleSelector > div#moduleList > div[title="Relatórios"]
aside#featurePanel > div#featureBody > div:has(> div[title="Dashboard"]) > div > div > div[title="Geral"]
```

Cabeçalho é um `title` que não é par do item (tag ou classe diferente; as classes só são comparadas, nunca gravadas). Bloqueiam o passo: cabeçalho anterior com título fora da lista; grupo que se repete sem ID nem cabeçalho; tag fora da lista no caminho; seletor que não encontra exatamente o elemento clicado. O servidor e o schema não limitam o tamanho de `seletor`; a profundidade (8) e o rótulo (50 caracteres) o mantêm curto. Se o host inserir ou retirar um contêiner no caminho, o alvo deixa de ser encontrado.

**Player:** vale só para passo estrito `css` nesse formato exato (um seletor manual com o mesmo formato recebe as mesmas restrições; os demais, manuais ou legados, não mudam). Não conta o candidato que esteja num dos contextos proibidos acima, transparente, com `clip-path`, recortado a menos de 2 px ou à esquerda da tela. Item apenas rolado para fora de uma área com rolagem continua valendo. Duas cópias visíveis continuam ambíguas. A pessoa precisa abrir o grupo; nada é clicado por ela.

**Limites:**

- `:has()` exige Chrome/Edge 105, Safari 15.4 ou Firefox 121. Em navegador anterior o alvo não é identificado (não escolhe outro).
- Depende de `title` e rótulos estáveis no mesmo idioma. Renomear ou usar palavra fora da lista bloqueia o passo.
- Cabeçalho sem `title` não diferencia grupos. Se só um item igual estava montado na gravação e depois só o outro estiver, o outro é aceito.
- Grupos de mesmo nome em módulos diferentes não são diferenciados quando o painel não expõe o módulo; o tour depende da ordem dos passos.
- Botão ou aviso com `title` fora da lista antes dos itens, com classe diferente, bloqueia os itens seguintes.
- Contêiner pequeno com `title` aceito e sem outro `title` por dentro ainda pode ser tomado como item.
- Região com ID técnico não prova o conteúdo: dados renderizados em `div` sem semântica, exatamente na mesma cadeia e com o mesmo rótulo, seriam indistinguíveis do menu.
- Recorte por `transform` sem contêiner que corte, máscara, outro elemento por cima ou item fora da tela à direita/abaixo não são detectados.
- Fade do host por `opacity`, sem nova mutação, pode adiar o destaque até a próxima ação.

**Campos de escolha (`nz-select` e `nz-date-picker`, só com `TOUR_ALVO_UNICO_ENABLED`; preparado, não executado):**

- Abrir o campo grava um passo dele, em "Botão Próximo", com "Escolha uma opção/data e continue.". O tour não escolhe nada nem avança sozinho na escolha.
- Opção só é do último campo gravado quando há um único dropdown na tela e ele é o único `nz-select` aberto (no autocomplete, o campo em foco, que passa a "Botão Próximo"; input com `aria-autocomplete="list"` já nasce assim). Fora disso a opção vira passo bloqueado. Dia de calendário só é do campo de data com um único popup e o foco nele; senão vira um passo bloqueado, sem data. Clique fora do campo solta o vínculo com o popup (reabrir o campo restaura); troca de rota e pausa o descartam. Texto de busca e data escolhida não entram no JSON.
- **Exceção ao vocabulário do MOTOR-01A (requer aprovação):** quando `data-cy`/`id`/`name` não servem, o seletor usa, dentro de `form` com ID seguro e fora de contexto de dados, nesta ordem: `formcontrolname`; `label[for]` do `nz-form-item`; tag de componente próprio que envolve só aquele campo. Os três passam pelo vocabulário fechado, acrescido apenas de `colorido hora picker procedimento time` (só para nome de campo). Sem prova, o passo fica bloqueado; não há recurso ao campo anônimo. `validade_carteira` fica bloqueado por isso.
- No menu, `tratamentos` entrou na lista de rótulos de navegação (só dentro de região comprovada).
- Com `TOUR_ALVO_UNICO_ENABLED`, clique de script não grava passo.
- Limites: se o campo original sumir e outra instância do mesmo componente for a única na tela, ela é destacada; a escolha por teclado não é gravada, e outro calendário aberto só pelo teclado, sem clique, não é distinguido do campo anterior; a associação opção→campo e o `aria-autocomplete` supõem o DOM do ng-zorro 8, não conferido no host real.

**Ida e volta imediata:** o bloqueio do fluxo relatado, que vinha do D2, é tratado em [MOTOR-01D3](#navegações-consecutivas-motor-01d3).

**Prova preparada, não executada:** `web/scripts/motor01c3-browser.mjs` (Chrome headless, host fictício, token só no fragmento, gravação por clique, exportação e player), incluindo o fluxo completo com o Voltar e o caso de já estar no destino ou em rota errada.

```bash
node web/scripts/motor01c3-browser.mjs   # na raiz; 0 passou, 1 falhou, 2 sem Chrome
```

## Navegação assistida (Próximo abre)

Implementação local (31/12/2026), não publicada. Sem migration: `acao_ao_avancar: abrir_com_proximo`, sempre com `modo_avanco_interacao: ao_clicar` (o servidor recusa outro par). Widget antigo ignora a ação e exige o clique real.

**Liberação pelo hospedeiro** (só em código; o editor de tours não libera nada):

```js
window.UserPulse.init({
  // ...chave, sistema, usuário
  acoes_seguras: [
    { alvo: '[data-cy="btn-novo-agendamento"]', resultado: '<seletor específico da gaveta aberta>' },
  ],
})
```

Cada `init()` substitui a lista; ausente ou vazia = nada liberado. O hospedeiro responde pelo que registra: `alvo` só pode abrir menu ou formulário, sem gravar nada, e `resultado` precisa existir **visível** apenas com ele aberto (gaveta fechada fora da tela não conta).

**Condições para "Próximo" agir** (qualquer falha = passo comum de clique real): passo e registro apontam para o mesmo e único item visível; `button`, `summary` ou papel `button`/`menuitem`/`tab`; sem `type` diferente de `button`, sem atributo `form`, fora de formulário, link com `href`, campo, lista, grade ou área desabilitada; texto e identificadores sem termos de gravar, enviar, excluir, cancelar, fechar, pagar, concluir, selecionar, executar, importar/exportar ou sair; não é o último passo. No clique, o item também não pode estar coberto. O filtro por termos é defesa extra, não prova de que a ação é segura.

**Execução:** só pelo botão "Próximo" do balão; nunca ao abrir, voltar, retomar ou recarregar. Um clique por passo em cada execução do tour. Avança quando o `resultado` aparece; após 8 s sem aparecer, não repete e pede o clique real. Com o resultado já visível (por exemplo, depois de "Voltar"), "Próximo" segue **sem clicar**. O clique real no item continua avançando como em qualquer `ao_clicar`. Vale no tour real, na prévia de usuário final e nos testes de tour e Jornada (a ação é real no sistema); a prévia de revisão apenas simula. Nenhum evento novo e nenhum dado de formulário é lido ou enviado.

**Limites:** a memória de "já acionado" não sobrevive a recarga da página (um novo toque em "Próximo" pode acionar de novo); o gravador não cria nem oferece esta opção.

Provas: `server/src/widgetNavegacaoAssistida.test.ts` e `web/scripts/tour-assistida-browser.mjs` (ainda não executadas).

## Gravação e avanço de tour (MOTOR-01A)

Implementação local, não publicada. API, schema e formato `userpulse.tour.v1` não mudaram; tours salvos não são migrados.

**Gravador (passos novos):**

- Título só pelo tipo do elemento ("Clique no botão", "Preencha o campo", "Abra o link"…). Texto visível, valor digitado, `aria-label`, `title` e placeholder nunca são copiados. **Única exceção:** o `title` de item de menu, nas condições do [MOTOR-01C3](#item-de-menu-por-title-motor-01c3).
- De `data-cy`/`data-testid`/`data-test`/`data-qa`, `id`, `name`, `type`, classe e segmentos de `href` só entra valor formado inteiramente por palavras do vocabulário fechado `RECORDER_VOCABULARIO` (ações, componentes e poucos nomes de módulo), separadas por `-`, `_` ou camelCase, até 50 caracteres. Uma palavra fora da lista descarta o valor inteiro. Atributos de linha, célula, opção e item de lista fora de navegação/menu são ignorados. `href` com query, fragmento ou segmento recusado não é usado. `aria-label`/`title` também saíram de "Trocar elemento".
- `url_contem` só recebe o caminho **inteiro** quando todos os segmentos são aceitos; nunca um prefixo (cortar ID ou nome ampliaria o gatilho). Caminho com ID/nome, e a raiz `/` (o gatilho `url` usa `indexOf`, casaria com tudo, inclusive rotas em `#/`), vêm vazios; o painel final pede revisar o destino no editor. Vazio não gera gatilho.
- Alvo ambíguo **bloqueia** "Passos prontos" (antes "Gerar JSON"): seletor sem alvo único, achado só por estrutura em lista/tabela de dados, seletor genérico de lista (incl. `.cdk-overlay-container [role="option"]` e `[data-cy^=…]`, também em passo reaberto) e passo de "Criar próximo passo". Saídas: "Apontar novamente" em algo fixo (campo que abre a lista ou a área) ou remover e gravar de novo. Item sem identificador único dentro de lista continua bloqueado se regravado. Com a autorização expirada, o JSON só aparece depois de remover esses passos.
- **Orientar escolha no campo anterior (MOTOR-01C5):** na opção de lista bloqueada (`role="option"`, `nz-option-item`, `nz-auto-option`, item `ant-select`), a revisão oferece a ação só quando o passo imediatamente anterior é o controle de lista (`select`, `nz-select`, `combobox` ou `aria-haspopup="listbox"`) gravado logo antes dela na mesma tela, com seletor não vazio e sem ambiguidade, sem navegação em nenhum dos dois, e a opção não tem texto do autor (título exatamente "Selecione uma opção da lista" e descrição vazia). Outra opção antes dela não serve de evidência. Confirmada, o campo passa a "Botão Próximo" sem ação no host, ganha "Escolha uma opção e continue." apenas se estiver sem descrição, e o passo da opção é removido. Posição do balão automática ou vazia vira "acima" para não cobrir a lista (posição escolhida pelo autor fica); sem espaço acima, o player ainda usa outra posição. Nada é associado sozinho: proximidade não prova relação, quem confirma é o autor. Reordenar outro passo para antes da opção ou apontar de novo desfaz a oferta. O vínculo vive só na sessão do gravador, fora do JSON.

**Limites da contenção (não é detector de dado pessoal):** a garantia cobre apenas o que o gravador copia de atributos e caminho. Não cobre nomes de tags (inclusive elementos customizados), seletores de passos já salvos, textos digitados pelo admin na revisão, nem `usuario_id` e identificadores que o host passa no `init`. Palavra nova no vocabulário exige revisão: nunca nome, sobrenome, apelido ou termo de saúde.

**Player:**

- Não há clique sintético, salvo na [navegação assistida](#navegação-assistida-próximo-abre). `acao_ao_avancar: clicar_elemento` (inclusive em tours antigos) espera o clique real no alvo; o rodapé não oferece "Próximo" nem "Pular passo". `ao_alterar_valor` e modos com `seletor_confirmacao` também esperam a ação (ver "Interação obrigatória"); `clicar_elemento` manual em campo editável mantém "Próximo".
- `ao_aparecer_elemento`/`ao_sumir_elemento` só avançam depois de clique, alteração ou clique direito (`contextmenu` com `isTrusted`) no alvo ou dentro dele.
- A continuação gravada ao exibir um passo aponta para o **próprio passo**. Navegação, `replaceState`, hash, back e reload o mantêm; se o alvo saiu do DOM, é procurado de novo, sem novo evento. Enquanto houver continuação válida, a navegação não encerra o tour.
- Clique disparado por script do host (`isTrusted=false`) não conta.
- Em passo sem avanço automático, avança por navegação só com: clique real no alvo há até 5 s, sem clique posterior em outro lugar, URL diferente aberta por `pushState` ou link `#` (nunca só `replaceState`, voltar ou avançar) e próximo alvo encontrado (senão volta ao passo atual). Em carga completa de página, só quando o navegador a classifica como `navigate` (nunca `reload`/`back_forward`), sem a checagem de URL. Nunca conclui a última etapa sem ação configurada ou "Concluir".
- Último passo já exibido cujo alvo sai da tela (navegação SPA) mantém "Concluir" manual, no lugar de "Pular este passo"; nada conclui sozinho por isso. Essa tela só aparece depois de esgotada a busca do alvo (16 tentativas, ~18 s); durante a espera o rodapé de "Aguardando" também oferece "Concluir". Depois de recarga completa o widget não sabe que o passo foi exibido e mostra "Elemento não encontrado" com "Pular este passo" (pendente).
- Conservador por desenho (o passo fica e a pessoa usa "Próximo"): roteador que navega com `replaceState`, `location.hash` definido após espera e recarga feita pelo próprio host como efeito do clique. Limite oposto: até 5 s após o clique, digitar um endereço ou usar favorito também conta como carga `navigate`.

**Decisões pendentes (levar ao PO):**

- D1 (legado): tours já salvos e rascunhos reabertos no gravador podem conter texto, `aria-label` ou seletor com nome de pessoa. Não são alterados. Decidir entre varredura somente leitura, aviso no editor ou regravação.
- D2 (seletor frágil): vocabulário fechado gera mais seletores por posição e `url_contem` vazio. Decidir a lista de palavras e a origem de termos do integrador. Ambíguo já bloqueia a geração no gravador (a marca não vai no JSON; o salvamento no painel não a confere), o que impede tour com clique em opção/linha específica sem identificador: decidir se haverá forma de apontar "qualquer item". Frágil só avisa.
- D5: confirmar que a raiz `/` deve continuar vindo vazia, mesmo quando é a tela desejada.
- D3 (legado): tours com `clicar_elemento` mudam de comportamento; alvo que não recebe clique (área, desabilitado) só sai por "Pular passo". Decidir se o valor é renomeado ou retirado do editor, cujo rótulo ainda diz "Clicar no elemento destacado e avançar".
- D4: confirmação por aparecer/sumir sem interação no alvo (ex.: fim de carregamento) agora depende de "Próximo".

Provas preparadas: `server/src/widgetMotorContencao.test.ts` (host fictício em `vm`) e `web/scripts/motor01-browser.mjs` (Chrome local, host e API fictícios):

```bash
cd server && ./node_modules/.bin/tsx --test src/widgetMotorContencao.test.ts
node web/scripts/motor01-browser.mjs   # na raiz; 0 passou, 1 falhou, 2 sem Chrome
```

### Semântica e contexto na captura (MOTOR-01C1)

Implementação local, não publicada. O mentor informou 60/60 testes alvo e navegador aprovado (recaptura automática, "Avançado" e guias) antes do rebase sobre o MOTOR-01B; a combinação B+C e o aviso de modo abaixo **ainda não foram executados**. Só o gravador mudou: API, schema, `userpulse.tour.v1`, modos de avanço existentes, player e tours salvos são os mesmos.

- Tipo do passo: tag e `role` decidem antes do nome. Botão, link, `summary`, `radio`, `switch`, `checkbox`, aba e item de menu/opção → `ao_clicar`; campos nativos (gravados no evento) e `combobox`/`listbox` → `ao_alterar_valor`. A pista por nome (`search`, `busca`, `dropdown`) só vale para elemento sem semântica.
- `<input type="button|submit|reset|image">` passa a ser gravado no clique, como `manual`: o player não avança por clique em `<input>`.
- Clique em ícone ou texto sem identificador seguro dentro de um controle grava o controle, também em "Apontar novamente". Fora de controle, a recaptura usa o ponto clicado.
- Botão que cita "e-mail" é gravado só com seletor seguro, nunca texto. Continuam ignorados, agora com aviso neutro no clique: campo sensível, botão cujas pistas têm `@` e menção a senha, documento, telefone, cartão ou token.
- Contexto: `dialog`, `form`, `nav` e `menu` nativos servem de âncora quando não há `data-cy`, `id`, `role` ou classe acima, e só se o conjunto apontar para um único elemento. `role` de diálogo, menu, listbox, formulário, navegação e toolbar já era âncora.
- Item sem identificador dentro de `[role="listbox"]`, localizado por estrutura, agora bloqueia o JSON mesmo sendo o único visível.
- "Apontar novamente" aplica o alvo sem perguntar só quando ele passaria na captura (relevante e sem marca de ambiguidade), está fora de dados de lista/tabela e o seletor tem um único match, que é o item clicado e que o player resolve. Senão nada muda e a escuta continua; "Avançado", na barra, abre a escolha manual, com o mesmo bloqueio de antes.
- `<label>` com `label.control` checkbox/radio habilitado não gera passo próprio (o `change` grava o controle) e, na recaptura, aponta o controle. Radio já marcado não dispara `change`, então o clique no rótulo segue gravado.
- Na revisão e no painel lateral, seletor, posição, modos de avanço e confirmação ficam em "Avançado", fechado a cada redesenho.

Limites: não lê shadow DOM nem componentes sem tag/`role`; rótulo com identificador próprio e controle só localizável por posição passa a valer o controle; recapturar não muda modo, ação, título nem descrição: quando o modo difere do comum para o novo alvo, a revisão avisa e oferece "Usar …" (área escolhida à mão não tem aviso; `modo_sugerido` fica só na sessão, fora do JSON; a proveniência de página do MOTOR-01B é atualizada, para o reload não religar o campo pela página antiga); área ou container sem identificador só pela escolha manual; a mini revisão pós-clique ("revisar cada passo") não mudou; o botão "Trocar elemento deste passo" da prévia (player) mantém o nome antigo; `combobox` que não é campo depende de "Próximo".

```bash
cd server && ./node_modules/.bin/tsx --test src/widgetMotorSemantica.test.ts src/widgetMotorContencao.test.ts
node web/scripts/motor01c1-browser.mjs   # na raiz; 0 passou, 1 falhou, 2 sem Chrome
```

## Retomada de tour de jornada após reload (JORN-AUD02)

Continuação com `jornadaContexto` (todo tour aberto por etapa, exclusivo ou não) não usa `GET /tour?slug=`: a retomada consulta `GET /jornadas`, também no modo interno, e usa o tour embutido na etapa. O "Ajuda" legado mantém sua própria consulta de elegibilidade. Tour autônomo segue como antes; prévia não é retomada após reload.

- Só retoma se jornada, pacote e etapa salvos vierem no retorno atual, a etapa for `tour` com o mesmo `tour.id` (gravado como `tourId`) e `slug`, o pacote não estiver bloqueado por ordem e a etapa não estiver concluída (ou tiver sido aberta como "refazer" e `permitir_refazer` continuar ligado). Continuação de jornada sem `tourId` é descartada.
- `200` sem essa combinação descarta em silêncio, sem nova consulta. Vale para contexto de segmentação que o host ainda não entregou no `init()`.
- 4xx (exceto 408 e 429) encerra em silêncio. Rede, 408, 429, 5xx e corpo inválido repetem após 0,5, 1, 2, 4 e 8 s (depois a cada 8 s) dentro dos 60 s da continuação; sem tempo para outra tentativa, mostra o aviso de erro do tour.
- Cada tentativa espera no máximo o menor entre 10 s (`CENTRAL_TIMEOUT_MS`) e a validade restante; resposta posterior é ignorada. Com `AbortController`, o pedido é abortado e o timeout conta como falha transitória (mesma repetição acima); sem ele, encerra com o aviso de erro, sem pedido concorrente.
- Novo `init()` ou mudança de contexto (`updateContext`, navegação SPA) invalida resposta e repetições, sem apagar a continuação. Outro tour, prévia, painel aberto ou continuação substituída também impedem a retomada.
- `execucao_id`, `execucaoJornadaId` e `contextoExtra` salvos são reaproveitados. Se o servidor já tiver registrado a conclusão antes do reload, a etapa vem concluída e a tela final não é reapresentada.

## Popup do campo destacado no tour

Com o popup do **próprio** campo aberto (`nz-select`, `nz-date-picker`, autocomplete), o balão sai de cima do popup ou some até ele fechar, o destaque com sombra é ocultado e o Escape não encerra o tour (`tourPopupDoCampo`/`tourAplicarPopup`). Dono por estrutura: único popup visível do tipo, select aberto/foco no campo e encostado nele; na dúvida, nada muda. Nesses campos a vigia dura o passo inteiro. Nada no DOM do host é alterado. Prova: `node web/scripts/tour-popup-browser.mjs` (validada em 1280×800 e 390×700).

## URLs de campanha (SEC-CTA-01)

`GET /api/widget/campanha`, `/candidatas`, `/jornadas` (e a abertura interna `/central`, que o reaproveita) e o resgate da prévia autorizada de Jornada devolvem `url_botao`/`video_url` inválidos como `null` (inclusive em `conteudos` e `destaques`), sem alterar o banco; isso cobre widgets antigos em cache. O `widget.js` atual repete a checagem antes de criar botão/iframe e antes de `window.open`. Regra e efeitos em [campanhas](../funcionalidades/campanhas.md#urls-de-botão-e-vídeo-sec-cta-01).

## Consultas de `/candidatas` (lote)

Para usuário identificado, a quantidade de consultas não cresce com o número de candidatas. JSON, ordenação e regras pretendidos são os mesmos; `GET /campanha` não mudou. Mudanças **intencionais** de SQL:

| Antes (por campanha) | Depois (por requisição) |
|---|---|
| `eventoUsuario.findMany` (conclusão) | `eventoUsuario.groupBy` por contexto distinto, `evento IN (...)`, uma por sistema distinto sem caixa |
| `findMany` de visualização, fechamento, feedback e confirmação (histórico inteiro) | 3 SQL parametrizados (`verificarHistoricoPorRegraEmLote`): `MAX(criado_em)` por campanha, tipo e `__up_regra`, limitados aos IDs candidatos e ao usuário; fechamento só para IDs 24h |
| `feedback.findMany` de destaques | uma consulta com os itens das campanhas elegíveis |

Always-show continua sem consultar histórico. A ordem dentro de `destaques_respondidos` segue a devolvida pelo banco (consulta sem `ORDER BY`, como antes).

`candidatasLote.test.ts` usa emulação em memória (`historicoLoteFake.ts`) e não prova o SQL; SQL e desempenho se provam em PostgreSQL. Os hashes de `buscarCandidatas` em `widgetCaracterizacao` e `reexibicaoCaracterizacao` não foram regerados: devem divergir até a auditoria das saídas brutas.

## Cache e versionamento

`/widget-loader.js` usa `no-cache, must-revalidate`; `/widget.js` usa `max-age=31536000, immutable`; loader injeta `?v=` (`server/src/index.ts`, `web/public/widget-loader.js`). `widgetVersion.ts` prioriza `WIDGET_VERSION`, `.widget-version`, `npm_package_version`, timestamp. Determinismo depende do artefato/pipeline utilizado; arquivos versionados não provam o deployment efetivo.

## Integração QuarkClinic

Formato `Object.assign({ sistema: "QuarkClinic", contexto: contextoUserPulse }, contextoUserPulse)` informado pelo PO e análise plana/aninhada estão em [`quarkclinic.md`](quarkclinic.md). Não é confirmação do código implantado no host.

## Limitações

O cache local de aparência é indexado só por `sistema`, sem tenant; a resposta atrasada não é aplicada na sessão atual, mas ainda atualiza esse cache.

No fluxo legado, um painel de jornadas já aberto pode continuar visível após navegação SPA sem novo `init()`, inclusive para rota pré-login: a revalidação acima não fecha painel aberto. Constatação por leitura de código, ainda sem prova em execução.

Não há contrato OpenAPI identificado. Rate limiting, CSP, limites de payload, navegadores suportados e domínio ativo requerem validação operacional.
