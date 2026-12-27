# Contratos do widget

## Objetivo e base

Contrato técnico atualizado na DOC-02, base `a983280` confirmada pelo mentor. Origem da worktree e confirmações datadas do Render/flags estão em [`../README.md`](../README.md#base-e-escopo); não houve acesso operacional nesta revisão. Base histórica deste contrato: `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb` (PR #203), não o HEAD atual informado.

## API JavaScript e carregamento

Loader `/widget-loader.js` mantém fila anterior ao IIFE. API pública inclui `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug` (`web/public/widget.js`). Usar loader versionado em vez de `/widget.js` sem `?v=`.

`abrirCentral()` existe no runtime pronto, mas não no stub enfileirável do loader. `help_selector` opcional permite inserir botão próprio do widget ao lado do elemento do host; sem alvo válido usa FAB. `abrirJornadas()` no modo Central confirmado equivale a abrir a Central. Regras de carregamento lazy e opt-in no [guia especializado](../produto/central-ajuda-mvp.md).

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
| GET | `/api/widget/jornadas` | Jornadas elegíveis |
| GET | `/api/widget/jornadas/preview` | Preview em modo teste, autorizado por token próprio emitido no admin; não por `public_key` |
| POST | `/api/widget/jornada/evento` | Progresso de jornada |
| GET | `/api/widget/ajuda/conteudos` | Catálogo publicado lazy, por sistema/tipo/cursor; flag externa + opt-in do sistema ativo |
| POST | `/api/widget/regua/proxima` | Reserva de entrega in-app elegível (não conta exibição) |
| POST | `/api/widget/regua/exibida` | Ack da exibição real |
| POST | `/api/widget/regua/resposta` | Resposta complementar separada do NPS |

`/aparencia` pode incluir, só na Central externa confirmada e quando diferentes do padrão, `central_botao_posicao` (`"esquerda"`), `central_botao_inferior` (16–240; padrão 88), `central_botao_lateral` (16–160; padrão 24) e `central_abas_com_conteudo` (`true`). Ausência = padrão. Não entram no cache local de aparência. Com `central_abas_com_conteudo`, o clique que abre o painel faz, em paralelo, `GET /jornadas` e a primeira página de `/ajuda/conteudos` para `DOCUMENTACAO` e `NOVIDADE` (nada no init; trocar de aba não pede de novo). Regras no [guia da Central](../produto/central-ajuda-mvp.md#ux-ajuda-04--posição-do-botão-e-abas-com-conteúdo).

Flags/opt-ins e estados de indisponibilidade: [inventário](../funcionalidades/inventario.md), [Central](../produto/central-ajuda-mvp.md) e [régua REG-05a/b](../produto/regua-pos-feedback.md). Não inferir ativação pelo fato de a rota estar montada.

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
- `POST /api/widget/eventos` possui leitura própria de campos diretos e do objeto JSON `contexto`; não generalizar a normalização para qualquer endpoint/campo.
- `ocultarTenantId` percorre respostas e remove `tenant_id`, `codigo`, `nome_interno`; não é sanitização geral.

## Semântica de tracking e progresso

Eventos de campanha e eventos de negócio do usuário têm contratos distintos; respostas silenciosas podem ser no-op. A janela de 5 s de `/eventos` é deduplicação por consulta, não exclusão atômica de concorrentes. Locks/histórico de feedback e confirmação são específicos: ver [campanhas](../funcionalidades/campanhas.md#eventos-e-avaliações) e [reexibição](../funcionalidades/reexibicao.md).

Eventos comuns de jornada exigem execução e chave idempotente compatíveis com usuário/referência; conclusão de tour/campanha passa pelo endpoint do conteúdo. `feedback_jornada` deriva sua chave no servidor e depende de opt-in/conclusão. Preview usa token temporário emitido em `POST /api/jornadas/:id/preview-token`, retorna modo teste e o runtime não registra progresso. Ver [tours/jornadas](../funcionalidades/tours-jornadas.md), sem generalizar essas garantias para todo tracking.

## Fechamento e reexibição

Fechamento manual suprime reabertura de rotina na mesma URL/config; navegação real limpa essa supressão transitória. Elegibilidade futura segue política de frequência: histórico servidor para identificado e `localStorage` nos fluxos anônimos aplicáveis. `reexibir_a_cada_24h` está implementada. Detalhes em [`../funcionalidades/reexibicao.md`](../funcionalidades/reexibicao.md).

## Isolamento entre identidades (JORN-AUD01)

Identidade no runtime = `public_key` (ou o fallback sem chave), `sistema` e `usuario_id` do `init()`; no modo interno, também o `contexto_documento`. É isolamento de UX no cliente: não autentica o usuário final nem substitui as validações do servidor.

- Trocar a identidade, inclusive A→B→A, descarta sucesso e erro do clique em "Ajuda" ainda em voo (e o painel na fila), a resposta atrasada de aparência, a marcação de etapa de link e o botão flutuante anterior. Navegação legítima, `updateContext` e `init()` da mesma identidade preservam o clique no fluxo legado, desde que `jornadaContextoValido()` siga verdadeiro: se o contexto estiver em rota pré-login quando a resposta chega ou quando o painel for aberto pela fila, a resposta/item é descartado. A checagem vale nesses momentos; navegar ao pré-login e voltar antes da resposta pode deixar o clique continuar. O modo Central mantém as regras próprias.
- A resposta de `POST /jornada/evento` não regrava `execucao_jornada_id`: o widget salva o ID antes do envio e o servidor apenas o ecoa. Se o servidor passar a gerar outro ID, este contrato precisa ser revisto.
- A continuação de tour (`userpulse:tour_resume:v1`, 60 s) guarda o dono: `public_key` (sem ela, também o `sistema`), `usuario_id` e o documento interno. Com `public_key`, trocar de sistema não impede a retomada. Sem `usuario_id` no `init()`, a continuação identificada não retoma e é preservada; com outro usuário identificado, é descartada. Continuação sem dono (formato anterior) não retoma. Tour anônimo retoma somente sem usuário. A prévia do gravador não usa dono.
- Um `init()` aplicado durante a retomada invalida a anterior: o GET antigo não sobrescreve a lista, não limpa a continuação nem roda o callback do `init()` antigo.
- Limite: enquanto a continuação identificada espera o `usuario_id`, um tour automático anônimo iniciado nesse intervalo ocupa o mesmo slot e a substitui.

Regressões em `server/src/widgetIsolamentoContexto.test.ts` (runtime em `vm`, sem DOM, rede ou banco reais).

## Retomada de tour de jornada após reload (JORN-AUD02)

Continuação com `jornadaContexto` (todo tour aberto por etapa, exclusivo ou não) não usa `GET /tour?slug=`: a retomada consulta `GET /jornadas`, também no modo interno, e usa o tour embutido na etapa. O "Ajuda" legado mantém sua própria consulta de elegibilidade. Tour autônomo e prévia do gravador seguem como antes.

- Só retoma se jornada, pacote e etapa salvos vierem no retorno atual, a etapa for `tour` com o mesmo `tour.id` (gravado como `tourId`) e `slug`, o pacote não estiver bloqueado por ordem e a etapa não estiver concluída (ou tiver sido aberta como "refazer" e `permitir_refazer` continuar ligado). Continuação de jornada sem `tourId` é descartada.
- `200` sem essa combinação descarta em silêncio, sem nova consulta. Vale para contexto de segmentação que o host ainda não entregou no `init()`.
- 4xx (exceto 408 e 429) encerra em silêncio. Rede, 408, 429, 5xx e corpo inválido repetem após 0,5, 1, 2, 4 e 8 s (depois a cada 8 s) dentro dos 60 s da continuação; sem tempo para outra tentativa, mostra o aviso de erro do tour.
- Cada tentativa espera no máximo o menor entre 10 s (`CENTRAL_TIMEOUT_MS`) e a validade restante; resposta posterior é ignorada. Com `AbortController`, o pedido é abortado e o timeout conta como falha transitória (mesma repetição acima); sem ele, encerra com o aviso de erro, sem pedido concorrente.
- Novo `init()` ou mudança de contexto (`updateContext`, navegação SPA) invalida resposta e repetições, sem apagar a continuação. Outro tour, prévia, painel aberto ou continuação substituída também impedem a retomada.
- `execucao_id`, `execucaoJornadaId` e `contextoExtra` salvos são reaproveitados. Se o servidor já tiver registrado a conclusão antes do reload, a etapa vem concluída e a tela final não é reapresentada.

## Cache e versionamento

`/widget-loader.js` usa `no-cache, must-revalidate`; `/widget.js` usa `max-age=31536000, immutable`; loader injeta `?v=` (`server/src/index.ts`, `web/public/widget-loader.js`). `widgetVersion.ts` prioriza `WIDGET_VERSION`, `.widget-version`, `npm_package_version`, timestamp. Determinismo depende do artefato/pipeline utilizado; arquivos versionados não provam o deployment efetivo.

## Integração QuarkClinic

Formato `Object.assign({ sistema: "QuarkClinic", contexto: contextoUserPulse }, contextoUserPulse)` informado pelo PO e análise plana/aninhada estão em [`quarkclinic.md`](quarkclinic.md). Não é confirmação do código implantado no host.

## Limitações

O cache local de aparência é indexado só por `sistema`, sem tenant; a resposta atrasada não é aplicada na sessão atual, mas ainda atualiza esse cache.

No fluxo legado, um painel de jornadas já aberto pode continuar visível após navegação SPA sem novo `init()`, inclusive para rota pré-login: a revalidação acima não fecha painel aberto. Constatação por leitura de código, ainda sem prova em execução.

Não há contrato OpenAPI identificado. Rate limiting, CSP, limites de payload, navegadores suportados e domínio ativo requerem validação operacional.
