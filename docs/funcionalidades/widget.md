# Widget público

## Objetivo e escopo

Descrever distribuição e runtime do widget incorporável e a fronteira separada de onboarding interno. DOC-02, base `a983280`; operação informada em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Loader enfileira `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug`; injeta IIFE versionado. Runtime serve campanhas/destaques/SCROLL/SLIDES, avaliações, tours e jornadas por `/api/widget/*`.

O runtime também oferece `abrirCentral()` e catálogo de Ajuda sob demanda. Esse método não está no stub de fila do loader: chamar após o runtime pronto; `abrirJornadas()` continua enfileirável e equivale à Central quando esse modo está confirmado. Régua in-app integra-se ao coordenador, sob capacidade retornada pela aparência; ver [condições no inventário](inventario.md#condições-de-disponibilidade-código-não-leitura-de-ambiente).

## Regras relevantes

- `web/public/widget.js` e loader são JavaScript cru, fora de TypeScript/bundler.
- No build, o Vite copia a fonte para `web/dist/widget.js`; `web/scripts/minificar-widget.mjs` aplica esbuild via Vite com sintaxe/whitespace, sem renomear identificadores e preservando comentários legais. Só o artefato servido é minificado: fonte, loader, preview e debug continuam disponíveis. `.widget-version` é calculado depois, sobre os bytes finais servidos. Prova focada: `npm run test:widget-build --prefix web` (memória; API pública, determinismo/hash e redução de bytes). O build completo também gera `dist`, prerender e `.widget-version`.
- API pública usa CORS aberto. O embed externo exige `public_key`, sem fallback Quark para chave ausente/inválida; preview de jornada usa token próprio, conforme os contratos.
- Tenant suspenso/cancelado não resolve pelo widget; status `EXPIRED` por si só não bloqueia leitura pública.
- Host fornece `usuario_id`; widget não autentica o usuário no sistema externo. Sem ele, a confirmação de leitura avisa e não registra ([campanhas](campanhas.md#eventos-e-avaliações)).
- **Exibição vigente (CAMP-AUD02):** cada abertura, troca, fechamento ou `init` não redundante de campanha modal zera formulário, telefone, contexto de Jornada e auto-close, e gera um novo token (`campanhaNovaExibicao`). Retorno atrasado de confirmação, feedback ou telefone não altera nem fecha outra exibição, inclusive a mesma campanha reaberta. `init` redundante, `pushState` na mesma URL e `updateContext` sem troca de campanha preservam a resposta. A requisição não é cancelada nem reenviada: a gravação no servidor permanece, mas o resultado não aparece na tela; a campanha reaberta mostra o formulário de novo e um novo envio segue a política do servidor. Se a troca ocorrer antes da resposta do feedback, o telefone deixa de ser oferecido. Prova: `server/src/widgetCampanhaRespostaTardia.test.ts` (VM; não cobre navegador nem banco).
- `init` lê chaves contextuais conhecidas; `contextProvider`/`updateContext` mesclam superficialmente, não recursivamente.
- Flags de Central/régua vêm da resposta real de aparência, não do cache local de cor/logo. Modo legado permanece quando a Central externa não está habilitada. Catálogo por chave pública não admite conteúdo privado.

## Onboarding interno do painel

Ajuda sob clique em `web/src/services/onboardingRuntime.ts`: carrega loader do próprio origin e inicializa modo interno. O prefixo `/api/onboarding/widget` exige cookie administrativo, acesso operacional e contexto do documento vinculado à sessão. Escritas validam Origin; nenhuma credencial ou chave pública do tenant dedicado é embutida no init.

`onboardingContexto.ts` exige flag/configuração válidas e exatamente um tenant dedicado marcado, não suspenso/cancelado, com sistema ativo. Identidade opaca, tenant, sistema e perfil vêm do servidor; cliente só fornece campos técnicos em allowlist. Tenant interno nunca resolve pelo caminho externo de `public_key`, mesmo com a flag ligada. Central interna dispensa `CENTRAL_AJUDA_ENABLED`, mas mantém opt-in do sistema. Rotas permitidas estão nos [contratos](../integracoes/contratos-widget.md#onboarding-interno-autenticado).

**Abertura e estados da Central interna (PERF-01B/01C, `widget.js`):** o `init` interno não faz requisição; a primeira abertura explícita (ou nova tentativa após falha/recusa) pede `GET /central`, que decide o opt-in e já traz as jornadas, sem prefetch nem cache. Exceção: com continuação de tour salva, o `init` busca só `/aparencia` e as jornadas continuam exigindo clique. Até a resposta, o painel mostra só "Carregando…", sem abas, busca ou conteúdo; o catálogo só é pedido ao escolher a aba. Se o painel for fechado antes, as jornadas recebidas são descartadas (reabrir usa `/jornadas`; reabrir antes da resposta reaproveita o pedido em voo); se houver navegação SPA durante a espera, são descartadas e `/jornadas` é consultada de novo. O painel depende do `widget.js` já carregado (antes disso, o indicador é o do topo). Cada aba mantém no máximo um pedido em voo e o reaproveita ao alternar; fechar, reinit ou navegação (Central confirmada) aborta e descarta. Reabrir busca jornadas de novo. Falha de rede, timeout ou 5xx mostra erro com "Tentar novamente" (nunca lista vazia); 4xx de acesso (exceto 400/408/429) descarta a Central e o próximo clique consulta `/central` novamente, sem polling. Falha só das jornadas em `/central` vira erro na aba, e a nova tentativa usa `/jornadas`. O pedido que decide a Central (`/central`, ou `/aparencia` na retomada de tour) usa `cache: 'no-store'` e `AbortController` próprio, abortado no teto de decisão, no reinit e a cada retry (sem isso o Chrome enfileirava o GET idêntico atrás do pendurado). Com foco dentro do painel, re-render preserva Fechar/"Tentar novamente" (retry ausente → aba atual ou Fechar), sem puxar foco de fora. Fechar tem 44 px só na Central interna. Modo externo mantém o comportamento anterior. Provas: `server/src/widgetModoInterno.test.ts` (VM) e `server/src/controllers/centralInicial.test.ts` (router real em loopback, Prisma simulado). **PERF-01C (26/12/2026): escritos, ainda não executados pelo executor; ganho de tempo não medido** (esperado: um RTT a menos na primeira abertura). Sem homologação em ambiente real. Documentações/Novidades já usam uma consulta por aba; medir o tempo delas é prova separada proposta, sem mudança de contrato.

Logout/troca de identidade invalida carga e respostas tardias e limpa o namespace interno de sessionStorage; runtime carregado é encerrado com recarga do documento. Não confundir esse recurso com o onboarding progressivo proposto para o dashboard. Estado operacional conhecido, sem nova consulta ao ambiente: ver índice.

## Referências

`web/public/widget.js`, `widget-loader.js`, `server/src/routes/{widget,onboardingWidget}.ts`, `controllers/widget.ts`, `middleware/onboardingContexto.ts`, `lib/{onboardingInterno,centralAjuda,widgetVersion}.ts`, `server/src/index.ts`; `web/src/services/onboardingRuntime.ts`.

## Dependências e contratos

Ver [`../integracoes/contratos-widget.md`](../integracoes/contratos-widget.md); embed externo exige `public_key` e payload do host compatível, exceto preview com token próprio. O prefixo interno usa sessão/contexto autenticados, não o contrato externo de identidade.

## Pontos de atenção

Não transmitir credenciais do host. Alterações requerem cache-busting e sintaxe válida. Falhas de rede são silenciosas em alguns fluxos; observabilidade real não confirmada.

## Limitações / não confirmado

Sem teste de browser, CSP, CORS produtivo ou telemetria nesta consolidação.
