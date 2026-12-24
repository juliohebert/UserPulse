# Central de Ajuda — MVP (HELP-01..06)

Status: HELP-02 (validação de link externo) e HELP-03 (base opt-in) implementados. HELP-04..06 ainda não existem. Nada ativado, sem custo e sem integração de terceiros.

## Arquitetura (decisões)

- A Central reaproveita a Jornada existente (`Jornada → BlocoJornada → EtapaJornada`), o motor de tour manual (`iniciarTour` com contexto de jornada), o coordenador de apresentação, o RBAC do módulo `JORNADAS`/`TOURS` e o `GET /api/widget/aparencia` como canal de descoberta. Jornadas e tours atuais e seus dados não mudam.
- Ativação **opt-in** explícita por tenant (chave no `/aparencia`, como `regua_feedback`). Sem a chave: modo legado intacto (FAB "Ajuda" e fetch de jornadas como hoje). Nada de flag default false que desative o que já existe.
- Catálogo por tenant (e por sistema quando aplicável). Leitura pública por `public_key`: **a chave pública não é autorização privada** e o contexto informado pelo host (`usuario_id`, perfil etc.) **não comprova identidade** (A5 adiada). Nenhum conteúdo privado, credencial, token ou URL com usuário/senha no catálogo.
- Documentação e novidades são **independentes do progresso**: não são etapas, não geram `EventoJornada` nem alteram conclusão. Uma entidade tipada (`DOCUMENTACAO`/`NOVIDADE`) com relação opcional a jornada só se necessário (HELP-04).
- Links externos: só HTTPS, abrem em nova aba com `noopener,noreferrer`, sem API/sync/consulta de rede. Lazy sob clique, sem polling, sem fetch novo na navegação.

## HELP-02 (feito) — URL externa de etapa link

- Regra única: `validarUrlExternaHttps` em `server/src/lib/validacao.ts` (https absoluto, sem credenciais/controles/espaços/barra invertida, ≤ 2048). Usada em `controllers/jornadas.ts` (`validarEtapas`) na criação e edição de jornada. Não há duplicação ou importação de jornada no código atual; futuras entradas devem reusar o helper.
- Legado: dados existentes não são alterados nem migrados; a revalidação de dados persistidos (ativar/pausar) não bloqueia por link antigo inválido.
- Widget (`widget.js`, `urlExternaHttpsSegura`, mesma regra espelhada): link inválido aparece como "Link indisponível" (botão desabilitado), clique não abre, não registra `etapa_aberta`/`etapa_concluida` e não avança o progresso. Links válidos seguem como antes. Sem consulta nova.
- API pública (`POST /api/widget/jornada/evento`, `controllers/widget/jornadas.ts`): `etapa_concluida` de etapa link com URL inválida é recusada com 400 ("Este link está indisponível."), sem escrita, para que chamada direta não avance o progresso. Demais eventos (ex.: `etapa_aberta`), eventos já gravados e a validação de tour/campanha não mudam. Prova: `controllers/jornadaConclusaoCaracterizacao.test.ts` (cenário HELP-02).

## HELP-03 (feito) — base da Central opt-in

- **Opção persistente:** `AparenciaWidget.central_ajuda Boolean @default(false)` (mesma resolução tenant/sistema da aparência existente; migration aditiva `20260923120000_add_central_ajuda_aparencia`, ainda não aplicada). Sem UI de gestão (HELP-06): hoje só se liga por dado, deliberadamente.
- **Rollout global desligado:** `CENTRAL_AJUDA_ENABLED=true` é exigido além do opt-in (`lib/centralAjuda.ts`). `GET /api/widget/aparencia` ganha `central_ajuda: true` só com ambos, na MESMA query já existente (sem consulta nova); qualquer outra combinação mantém o JSON de sempre.
- **Widget (`widget.js`):** a decisão vem SOMENTE da resposta real da aparência (nunca de cache). Modos: `legado` (padrão: FAB, `abrirJornadas()` com gatilho `botao_ajuda` e consultas de jornadas exatamente como antes), `pendente` (init com aparência a buscar: a avaliação de jornadas espera a resposta, evitando a corrida da primeira consulta) e `central`. A espera é LIMITADA pelo timeout de aparência existente (1200 ms, um único timer, limpo na decisão e no reinit): sem resposta real a tempo ou com falha de rede, aquele init degrada para `legado` (cache nunca autoriza a Central) — nesse caso excepcional pode haver a consulta legada de jornadas; uma Central já confirmada continua com zero consultas. Resposta tardia não muda o modo daquele init. Um clique explícito (`abrirCentral()`/`abrirJornadas()`) durante a espera guarda no máximo UMA intenção, sem consulta nem tour antes de saber o modo, e é executado quando o modo é decidido.
- **Modo central:** zero fetch de jornadas/tours no init, na navegação e em `updateContext`; só o clique (`UserPulse.abrirCentral()`, ícone ou FAB) busca jornadas — um fetch por clique (cliques simultâneos ignorados) — e abre o painel já existente pela fila/foco/preview atuais, sem acionar tour automático. Resposta ou item na fila obsoletos (mudança de contexto/SPA/reinit/config) são descartados reaproveitando a geração do coordenador (`validar` do item), sem tocar o fluxo legado. A consulta do clique tem timeout de 10 s (um timer, limpo ao concluir): se a rede nunca responder, o clique é invalidado, aparece o aviso "Não foi possível carregar a ajuda agora.", um novo clique é permitido e a resposta tardia é descartada. Mudança de contexto (`presentationNovoContexto`) e reinit também invalidam o clique em voo e limpam o timer. Ícone/FAB da Central usam o ícone "?" circundado. `abrirJornadas()` no modo central equivale a `abrirCentral()`; no legado segue o comportamento anterior. Sem conteúdo novo (docs/novidades: HELP-04/05).
- **Ícone no header (opcional):** `init({ help_selector: '#meu-header-ajuda' })` é só uma referência de elemento. O widget cria o PRÓPRIO botão como irmão seguinte do elemento, sem alterar filhos, atributos ou handlers do host; seletor ausente, inválido ou sem elemento → FAB flutuante; se o host remover o header depois, o ícone deixa de contar como ativo (sem observer) e o FAB assume na próxima reavaliação (navegação/`updateContext`/abertura-fechamento de outro conteúdo). O ícone é removido no reinício (init com mudança real) e remontado, sem consulta, na navegação/`updateContext`; sem MutationObserver nem polling. Alternativa sem seletor: o host chama `UserPulse.abrirCentral()` de um botão seu.
- **Limites (A5 adiada):** `usuario_id` é o informado pelo host e nenhum identificador do navegador autentica; o catálogo é público por `public_key` — sem conteúdo privado nem credenciais. Rollout: ligar `CENTRAL_AJUDA_ENABLED` só depois de HELP-04..06.
- **Prova:** `widgetCentralAjuda.test.ts` (opt-in/fallback, zero chamadas até o clique, legado e tour preservados, ícone/FAB) e `lib/centralAjuda.test.ts` (rollout × opt-in).

## Checklist

- [x] HELP-02 URL HTTPS segura (backend + defesa no widget)
- [x] HELP-03 Central opt-in: chave no `/aparencia`, abertura lazy (`abrirCentral`), `help_selector` opcional, fallback FAB, zero fetch de navegação com a Central nova
- [ ] HELP-04 Conteúdo reutilizável: modelo tipado DOCUMENTACAO/NOVIDADE (migration aditiva), CRUD admin com RBAC existente, endpoint público paginado lazy por tenant
- [ ] HELP-05 Abas da Central: jornadas (reuso do motor de tour manual), documentação e novidades; sem alterar progresso histórico
- [ ] HELP-06 Admin da Central e documentação de integração (aviso: catálogo público; sem credenciais/conteúdo privado)
