# Multi-tenancy e autorização

## Objetivo e escopo

Documentar fronteiras tenant e camadas de permissão. DOC-03 migra detalhes de AGENTS/CLAUDE e corrige divergências comprovadas em código, base `a983280` informada pelo mentor. Auditoria geral fica para DOC-04; [índice](../README.md) separa estado operacional de hipótese.

## Comportamento implementado

`Tenant` relaciona dados operacionais. Não há bypass geral de tenant. Caminhos distintos devem manter identidade, autenticação e autorização próprias, mesmo ao reutilizar handlers.

## Regras relevantes

- Consultas admin devem escopar pelo `tenant_id` de sessão ou validar o pai antes de acessar tabela filha.
- Filhas como `Feedback`, `EventoCampanha`, `TourPasso`, `BlocoJornada` e confirmações não têm `tenant_id`; itens denormalizados exigem validar tenant e pai.
- `SUPER_ADMIN` também pertence a tenant e não tem bypass operacional genérico.
- Gestão SaaS cross-tenant requer `requireSuperAdmin`; roles e permissões modulares são enforcement no backend.
- Status/limites e acesso operacional são camadas diferentes; não usar “bloqueia só escrita” como regra geral. Contratos abaixo.

## Fronteiras de identidade

| Caminho | Resolução e restrições |
|---|---|
| Admin | Cookie JWT + leitura atual de AdminUser/Tenant/Plano/permissões em `requireAdminAuth`; tenant de `req.adminUser`, nunca do corpo/parâmetro para operar no próprio tenant |
| Gestão SaaS | `requireAdminAuth` + `requireSuperAdmin` para cross-tenant deliberado; não estender esse alcance a controllers operacionais |
| Widget externo | `resolverTenantPublico` com `public_key` válida; ausente/inválida falha fechado sem fallback Quark. SUSPENDED/CANCELED negam; EXPIRED por si não bloqueia leitura/tracking público. Contexto/`usuario_id` do host não prova identidade; catálogo não é privado |
| Onboarding interno | Prefixo same-origin autenticado, flag/configuração e contexto do documento; tenant dedicado só por capacidade criada no servidor, nunca pela chave pública. Identidade opaca/segmentação vêm do servidor, campos técnicos em allowlist; [contrato](../integracoes/contratos-widget.md#onboarding-interno-autenticado) |
| Preview de jornada | Token temporário emitido no admin, com tenant/jornada, distinto de chave pública; runtime em modo teste, sem progresso |
| MCP | Não montado no app. Scope/token não escolhe tenant/RBAC: fachada consulta banco. Modo externo vincula `(iss, sub)`; modo próprio local usa sessão/Grant vivo. [Contrato do módulo](../../server/src/mcp/README.md) |

Filhas como `EventoTour`, `EventoJornada`, `EtapaJornada` e `ConfirmacaoLeitura` também herdam isolamento do pai. Para modelos denormalizados com tenant próprio, validar coerência de ambas as referências; não inventar `tenant_id` onde não há. Fonte: `schema.prisma` e controllers do recurso.

## RBAC efetivo e exceções

Fonte: `server/src/lib/permissoesModulo.ts`, `middleware/requireEscritaTenant.ts`, `requireAcessoModulo.ts`, routers. Níveis NENHUM < VISUALIZAR < GERENCIAR; GERENCIAR inclui leitura.

- Sem personalização: ADMIN gerencia módulos; EDITOR gerencia CAMPANHAS/REGUA_FEEDBACK/TOURS/JORNADAS; VIEWER visualiza esses quatro. EDITOR/VIEWER têm NENHUM em CONFIGURACOES por padrão.
- Com personalização: nível vem da linha do módulo, ausente = NENHUM, sem fallback ao papel/outro módulo. `nivelAcessoEfetivo` dá **sempre GERENCIAR a SUPER_ADMIN**, ignorando overrides. Isso não remove isolamento nem regras de negócio.
- `requireEscritaConteudo(modulo)` usa GERENCIAR personalizado ou os papéis padrão; VIEWER com concessão personalizada pode ter escrita comum. `requireExclusaoOuImportacaoConteudo` preserva teto ADMIN/SUPER_ADMIN e, quando personalizado, exige também GERENCIAR efetivo. EDITOR/VIEWER não ganham hard delete/importação só pela concessão.
- `DELETE /campanhas/:id` inativa, não apaga: usa escrita comum. Hard delete de tours/jornadas e importação de tours usam o guard específico. Não deduzir permissão pelo verbo HTTP.
- `requireGerenciarModuloConfiguracoes` segue GERENCIAR personalizado ou papel padrão. `requireEscritaConfiguracao` é baseado só em ADMIN/SUPER_ADMIN e permanece em billing/usuários; não unificar automaticamente. Opt-in da Central exige ambos conforme router.
- GET de sistemas/catálogo permanece sem guard CONFIGURACOES por atender seletores em outros módulos (ainda exige sessão/acesso operacional); não confundir rota de UI com todos os endpoints usados nela. Conferir o router antes de generalizar.
- Backend é autoridade; manter `web/src/utils/permissions.ts` e guards React sincronizados. Sets e tabela padrão de backend também devem permanecer coerentes. Não editar só o espelho de UX.

### Permissão própria da Régua — rollout em duas etapas

Decisão do PO: nas permissões personalizadas, gerenciar campanhas e gerenciar disparos ficam totalmente separados.

**Etapa 1 (Live no Render em `80f8d69`, informado pelo mentor):** somente o valor `REGUA_FEEDBACK` no enum, sem exposição nem uso.

**Etapa 2 (implementada no código; publicação não confirmada):**

- Régua usa `REGUA_FEEDBACK`: `VISUALIZAR` lê regras, resultados/respostas e o seletor `GET /api/regua-feedback/campanhas`; `GERENCIAR` cria, edita, pausa e ativa conforme as regras e flags já existentes. Não dá acesso a `/campanhas` nem a dashboards. Sem personalização, os padrões são os de Campanhas.
- Migration `20261001120000` copia o nível de `CAMPANHAS` (inclusive `NENHUM`) para matrizes salvas, ativas ou não, e convites não aceitos/cancelados; sem linha de Campanhas, nada é criado. Não repetir manualmente: depois do Live concederia a Régua a quem ficou sem ela por ausência.
- Payload de edição sem o módulo preserva a linha existente (retirar exige `NENHUM`). Usuário ou convite novo com matriz sem o item fica `NENHUM`.
- MCP mantém a lista própria de quatro módulos.

**Prova do backfill** (SQL global; só em banco local recém-criado e migrado, o teste aborta se houver dados), a partir de `server/`: `RBAC_BACKFILL_PG_URL=postgresql://...@127.0.0.1:PORTA/userpulse_rbac_backfill_descartavel npx tsx --test src/lib/permissoesReguaBackfill.pgitest.test.ts`.

**Janela operacional:** do backfill até o novo app estar Live, não editar permissões nem criar, reenviar ou aceitar convites. O app anterior ainda grava só `CAMPANHAS`: uma revogação nesse intervalo não chegaria à Régua, e um acesso criado ficaria sem ela. Se houver mudança na janela, conferir e ajustar a Régua desses usuários após o Live.

**Rollback:**

- Etapa 1 → versão anterior: possível enquanto nenhuma linha usar o valor novo (Prisma antigo falha ao ler essas linhas, reprodução informada pelo mentor). O valor no enum permanece.
- Etapa 2 → somente até a etapa 1 (`80f8d69`, mínimo). A Régua volta a seguir `CAMPANHAS`, portanto quem tinha a Régua separada recupera o acesso antigo; avaliar antes. Voltar além exigiria remover linhas e itens de convites com o valor novo, ação de dados com autorização própria.
- Para reaplicar a etapa 2, reconciliar mudanças feitas no intervalo; a migration de cópia já aplicada não roda de novo.

Nenhuma etapa altera flags ou integrações.

## Estado comercial e limites

`TenantStatus`: TRIAL, ACTIVE, EXPIRED, SUSPENDED, CANCELED. `obterSituacaoComercialTenant` considera datas trial/licença sem mudar status persistido automaticamente. Código de `tenantGuards.ts` prevalece sobre comentários de fases antigas.

- `motivoBloqueioEscrita` bloqueia trial vencido, licença vencida fora de tolerância, SUSPENDED e CANCELED. Licença paga tem tolerância de 5 dias (`TOLERANCIA_INADIMPLENCIA_DIAS`); trial/suspensão/cancelamento não. `motivoBloqueioAtivacao` hoje é alias, não permissão para editar EXPIRED que a escrita já negou.
- `requireAcessoOperacional` barra **leitura e escrita** por trial vencido/inadimplência além da tolerância nos routers montados em `index.ts`. SUPER_ADMIN é dispensado **desse guard**. Auth, billing, Gestão SaaS e webhook não recebem esse bloqueio; usuários, Ajuda, régua, notificações e onboarding interno recebem. Suspenso/cancelado ainda tem condições próprias de escrita, widget e onboarding; não afirmar que esse middleware bloqueia tudo nesses estados.
- `checarLimiteCampanhasAtivas`/Tours/Jornadas contam total cadastrado (inclusive inativo) em plano trial; nos demais contam ativos (campanha por status ATIVA). `deveChecarLimiteCadastro` aplica na criação/duplicação/importação mesmo inativa quando trial. Limite null/undefined é ilimitado; `0` é nenhuma vaga (PGT-04-LIMIT-01), como no encaixe de downgrade, e vale também para administradores e convites (inclui reenvio). Os avisos de UX `limiteTrial`/`avisoCriacao` no `web/` seguem a mesma leitura de `0` e nulo, só em plano trial; quem bloqueia é o backend.
- Capacidade de acessos (CAP-02): self-service e Gestão SaaS contam `contarUsoAcessos` (ativos + convites pendentes válidos) contra o plano efetivo, sob `comLockDeCapacidade`; só criação e reativação (inativo → ativo) são barradas, nunca edição ou desativação, mesmo acima do limite. Antes, a criação direta na Gestão SaaS ignorava convites e a reativação por lá não checava limite. A mensagem HTTP de cada fluxo continua própria. `motivoRecursoNaoPermitido` controla `permite_tours`/`permite_jornadas`.
- `planoEfetivoParaLimite` combina menores limites numéricos atual/futuro apenas quando `downgradeAgendamentoCompleto`; claim incompleto não reduz capacidade. Flags de recurso continuam do plano atual. Checagem e escrita precisam preservar os locks/transações existentes; não contar fora do tx supondo que isso serialize concorrência.

Billing, cadastro e automação de licença: [backend](backend.md#billing-e-licenciamento-asaas). Planos oficiais/interno: [banco](banco-de-dados.md#planos-oficiais-interno-e-personalizados).

**Exceção do suporte (UX-SUP-01A):** `/api/suporte` não aplica `requireAcessoOperacional` e filtra por tenant **e usuário** da sessão; só `/api/admin/suporte` (`requireSuperAdmin`) cruza tenants. Ver [contrato](backend.md#suporte-do-painel-ux-sup-01a).

## Aparência por tenant e sistema

`AparenciaWidget` declara `@@unique([tenant_id, sistema])` e `@@unique([tenant_id, sistema_id])`, **não** unicidade global por sistema. Admin e público escopam ao tenant. Default com `sistema_id:null` usa `findFirst`; unicidade composta nullable não garante uma única linha default. A migration `20260811123000_aparencia_widget_default_tenant` cria índice único parcial por `tenant_id` onde `sistema_id IS NULL`, garantindo no máximo um default por tenant no banco, embora ainda seja possível corrida no primeiro save com falha por unicidade, não duplicação de defaults. Conferir `controllers/aparenciaWidget.ts`, `lib/aparenciaResolucao.ts`, `controllers/widget.ts` (`buscarAparencia`) e schema pelos símbolos, não por linhas antigas.

Cor/logo têm fallback específico/default; opt-in da Central está em `Sistema.central_ajuda`, sem herança da aparência. Matriz de flags e estado datado: [inventário](../funcionalidades/inventario.md#condições-de-disponibilidade-código-não-leitura-de-ambiente). Default off não significa produção off; desligar/ligar exige autorização, não é ação documental.

## Referências

`server/prisma/schema.prisma`, `server/src/lib/tenantGuards.ts`, `requireAdminAuth.ts`, `requireSuperAdmin.ts`, `requireEscritaTenant.ts`, `requireAcessoModulo.ts` e routers.

## Dependências e contratos

Admin obtém tenant do usuário de sessão. Widget recebe `public_key` e contexto não autenticado do host. `web/src/utils/permissions.ts` é espelho de UX; backend é fonte de verdade.

## Pontos de atenção

Falha em escopo pode expor dados cross-tenant. Verificar queries filhas em cada mudança. Há testes RBAC de wiring sem request e integrações dirigidas por módulo; consultar [testes](../operacao/testes.md), sem presumir cobertura integral.

## Limitações / não confirmado

Sem pen-test ou consultas ao banco. Isolamento de deployment também depende de configuração externa não acessada.
