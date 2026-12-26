# Widget público

## Objetivo e escopo

Descrever distribuição e runtime do widget incorporável e a fronteira separada de onboarding interno. DOC-02, base `a983280`; operação informada em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Loader enfileira `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug`; injeta IIFE versionado. Runtime serve campanhas/destaques/SCROLL/SLIDES, avaliações, tours e jornadas por `/api/widget/*`.

O runtime também oferece `abrirCentral()` e catálogo de Ajuda sob demanda. Esse método não está no stub de fila do loader: chamar após o runtime pronto; `abrirJornadas()` continua enfileirável e equivale à Central quando esse modo está confirmado. Régua in-app integra-se ao coordenador, sob capacidade retornada pela aparência; ver [condições no inventário](inventario.md#condições-de-disponibilidade-código-não-leitura-de-ambiente).

## Regras relevantes

- `web/public/widget.js` e loader são JavaScript cru, fora de TypeScript/bundler.
- API pública usa CORS aberto. O embed externo exige `public_key`, sem fallback Quark para chave ausente/inválida; preview de jornada usa token próprio, conforme os contratos.
- Tenant suspenso/cancelado não resolve pelo widget; status `EXPIRED` por si só não bloqueia leitura pública.
- Host fornece `usuario_id`; widget não autentica o usuário no sistema externo.
- `init` lê chaves contextuais conhecidas; `contextProvider`/`updateContext` mesclam superficialmente, não recursivamente.
- Flags de Central/régua vêm da resposta real de aparência, não do cache local de cor/logo. Modo legado permanece quando a Central externa não está habilitada. Catálogo por chave pública não admite conteúdo privado.

## Onboarding interno do painel

Ajuda sob clique em `web/src/services/onboardingRuntime.ts`: carrega loader do próprio origin e inicializa modo interno. O prefixo `/api/onboarding/widget` exige cookie administrativo, acesso operacional e contexto do documento vinculado à sessão. Escritas validam Origin; nenhuma credencial ou chave pública do tenant dedicado é embutida no init.

`onboardingContexto.ts` exige flag/configuração válidas e exatamente um tenant dedicado marcado, não suspenso/cancelado, com sistema ativo. Identidade opaca, tenant, sistema e perfil vêm do servidor; cliente só fornece campos técnicos em allowlist. Tenant interno nunca resolve pelo caminho externo de `public_key`, mesmo com a flag ligada. Central interna dispensa `CENTRAL_AJUDA_ENABLED`, mas mantém opt-in do sistema. Rotas permitidas estão nos [contratos](../integracoes/contratos-widget.md#onboarding-interno-autenticado).

**Abertura e estados da Central interna (PERF-01B, `widget.js`):** clique antes da decisão abre o painel só com "Carregando…", sem abas, busca ou conteúdo; jornadas/catálogo só são pedidos após `central_ajuda: true`. O painel depende do `widget.js` já carregado (antes disso, o indicador é o do topo). Cada aba mantém no máximo um pedido em voo e o reaproveita ao alternar; fechar, reinit ou navegação (Central confirmada) aborta e descarta. Reabrir busca jornadas de novo. Falha de rede, timeout ou 5xx mostra erro com "Tentar novamente" (nunca lista vazia); 4xx de acesso (exceto 400/408/429) descarta a Central e o próximo clique consulta a aparência novamente, sem polling. Limite: `GET /aparencia` responde 200 sem opt-in também em erro interno capturado, indistinguível de flag off; o novo clique é a recuperação. A aparência interna usa `cache: 'no-store'` e `AbortController` próprio, abortado no teto de decisão, no reinit e a cada retry (sem isso o Chrome enfileirava o GET idêntico atrás do pendurado). Com foco dentro do painel, re-render preserva Fechar/"Tentar novamente" (retry ausente → aba atual ou Fechar), sem puxar foco de fora. Fechar tem 44 px só na Central interna. Modo externo mantém o comportamento anterior. Provas: `server/src/widgetModoInterno.test.ts` (VM) e roteiro headless temporário com fixtures em localhost (não versionado); sem homologação em ambiente real.

Logout/troca de identidade invalida carga e respostas tardias e limpa o namespace interno de sessionStorage; runtime carregado é encerrado com recarga do documento. Não confundir esse recurso com o onboarding progressivo proposto para o dashboard. Estado operacional conhecido, sem nova consulta ao ambiente: ver índice.

## Referências

`web/public/widget.js`, `widget-loader.js`, `server/src/routes/{widget,onboardingWidget}.ts`, `controllers/widget.ts`, `middleware/onboardingContexto.ts`, `lib/{onboardingInterno,centralAjuda,widgetVersion}.ts`, `server/src/index.ts`; `web/src/services/onboardingRuntime.ts`.

## Dependências e contratos

Ver [`../integracoes/contratos-widget.md`](../integracoes/contratos-widget.md); embed externo exige `public_key` e payload do host compatível, exceto preview com token próprio. O prefixo interno usa sessão/contexto autenticados, não o contrato externo de identidade.

## Pontos de atenção

Não transmitir credenciais do host. Alterações requerem cache-busting e sintaxe válida. Falhas de rede são silenciosas em alguns fluxos; observabilidade real não confirmada.

## Limitações / não confirmado

Sem teste de browser, CSP, CORS produtivo ou telemetria nesta consolidação.
