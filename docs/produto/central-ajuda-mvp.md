# Central de Ajuda — MVP (HELP-01..06)

Status: HELP-02 implementado (validação de link externo). HELP-03..06 ainda não existem. Nada ativado, sem custo e sem integração de terceiros.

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

## Checklist

- [x] HELP-02 URL HTTPS segura (backend + defesa no widget)
- [ ] HELP-03 Central opt-in: chave no `/aparencia`, abertura lazy (`abrirCentral`), `help_selector` opcional, fallback FAB, zero fetch de navegação com a Central nova
- [ ] HELP-04 Conteúdo reutilizável: modelo tipado DOCUMENTACAO/NOVIDADE (migration aditiva), CRUD admin com RBAC existente, endpoint público paginado lazy por tenant
- [ ] HELP-05 Abas da Central: jornadas (reuso do motor de tour manual), documentação e novidades; sem alterar progresso histórico
- [ ] HELP-06 Admin da Central e documentação de integração (aviso: catálogo público; sem credenciais/conteúdo privado)
