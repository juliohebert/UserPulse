# Backend

## Objetivo e escopo

Mapa da API e regras transversais do servidor. DOC-03 redistribui detalhes antes em AGENTS/CLAUDE, com conferência estática dirigida na base `a983280` informada pelo mentor. Não é auditoria geral (DOC-04). Estado operacional e router: [índice](../README.md).

## Comportamento implementado

Express 4 + TypeScript. Rotas em `server/src/routes/`, controllers em `server/src/controllers/`, middleware em `server/src/middleware/`, regras comuns em `server/src/lib/` e integrações/schedulers em `server/src/services/`. Prisma conecta ao PostgreSQL.

Routers incluem auth, campanhas, régua, notificações, widget, dashboard, tours, jornadas, Ajuda, sistemas, catálogo de telas, aparência, usuários, gestão de tenants/planos, billing, onboarding interno e webhook Asaas (`server/src/index.ts`). MCP não é montado no app; piloto/provider local não equivalem a serviço publicado.

## Regras relevantes

- `requireAdminAuth` autentica cookie e carrega o usuário/tenant.
- `requireSuperAdmin` é distinto dos guards operacionais dentro do tenant.
- Guards do tenant aplicam status/limites na escrita; `requireAcessoOperacional` também pode impedir leitura. Regras e exceções em [multi-tenant](multi-tenant.md).
- Cadastro, redefinição de senha e widget possuem rotas públicas deliberadas.
- Webhook Asaas usa token próprio.

## Fluxo da requisição e projeções públicas

`index.ts` monta CORS, sessão e, nos routers operacionais, `requireAcessoOperacional`; cada router acrescenta guards de módulo/papel. Controller valida corpo → status/recurso/limite → consulta escopada → JSON. Não presumir que verbo GET seja suficiente para autorizar leitura ou POST implique escrita: a simulação de campanha é leitura.

`corsAdmin` usa credenciais e origens de `CORS_ORIGINS`; sem a variável o código aceita origem ampla, inclusive se ambiente de produção estiver mal configurado. Não alegar restrição produtiva garantida só por `NODE_ENV`. `corsWidget` é aberto para embeds; onboarding interno é same-origin sem CORS. Nenhuma dessas políticas substitui autenticação/autorização. [Contratos do widget](../integracoes/contratos-widget.md) guardam as diferenças público/interno/preview e cache.

`usuarioPublico()`/`tenantPublico()` em `controllers/auth.ts` são projeções canônicas de login, `/me` e troca de senha: não devolver `password_hash` ou segredos, nem expor token de sessão/reset em JSON. Capacidades específicas de preview/feedback têm contrato próprio, não autorizam exposição genérica. Os tipos de resposta web são manuais; alterar controller/schema requer revisar consumidores e `web/src/types.ts`.

## Escritas de Sistema: concorrência e versão (CONS-02E)

Fonte: `server/src/lib/{sistemaEscrita,lockTransacional,edicaoConcorrente}.ts`, `controllers/{sistemas,centralAjudaConfig}.ts`. Implementado no código; sem migration, rota, dependência, mudança de widget ou de permissão.

- **Antes (baseline com PG descartável):** PUT antigo reativava sistema desativado; opt-in antigo ligava a Central depois de edição alheia; duas primeiras criações concorrentes davam 201 e dois padrões.
- **Lock:** criar, `PUT`, `DELETE` e opt-in da Central rodam em uma transação sob advisory lock `sistemas:<tenant>`, tomado antes de qualquer leitura ou gravação de `Sistema` (contagem e guards inclusos). Espera de 5 s (fixa, sem variável própria), `maxWait` 10 s e `timeout` 15 s; estourou: 500 genérico, nada gravado, sem retry. `lockTransacional.ts` é o helper genérico; Campanhas/Jornadas usam o mesmo, com prefixo, prazo e configuração inalterados.
- **Token:** `atualizado_em` opcional (ISO UTC canônico) no corpo do `PUT` e do opt-in, e na query do `DELETE`. Ordem: permissão e bloqueio comercial → 404 por tenant → 400 token inválido → 409 `{ codigo: "EDICAO_CONCORRENTE", erro }` → validações e regra do padrão. O 409 de unicidade segue sem `codigo`; `DELETE` segue 204.
- **Carimbo:** gravação condicional por tenant e carimbo lido, sempre crescente, também no padrão rebaixado e no fallback eleito. Rebaixa só quem está `padrao=true`; os demais mantêm a versão. Opt-in que muda o valor muda a versão e devolve `atualizado_em`; opt-in com o mesmo valor e `DELETE` de sistema já inativo não gravam o registro.
- **Filhas:** telas e aparências só são atualizadas quando o `identificador` muda (antes, em todo `PUT`). Salvar sem trocar o identificador não repara mais texto divergente nas filhas.
- **Limites:** provisionamento de tenant (`adminTenants`) cria o primeiro sistema em tenant ainda invisível até o commit e não usa o lock; o seed é demonstração offline e também não. Políticas atuais mantidas (padrão inativo é possível; tenant pode ficar sem padrão). Escritas de aparência e outras leituras de `Sistema` não entram no lock; o catálogo de telas passou a entrar em CONS-02F (abaixo). Cliente sem token continua aceito, sem proteção contra rascunho antigo. A exclusão mútua e o token só valem com todas as instâncias da API e o painel atualizados.
- **Provas no repositório:** `controllers/sistemasEdicaoConcorrencia.test.ts` (Prisma simulado, no `npm test`) e `.pgitest.ts` (rotas reais, `CONS02_PG_URL` ou `REF009_PG_URL`, banco local descartável). Validados pelo mentor: 11 provas PostgreSQL (incluindo 100 rodadas de corridas concorrentes), regressão da Ajuda, 2.630 testes do servidor e 3.053 na suíte completa; build e tipos aprovados.

## Escritas do Catálogo de Telas: concorrência e versão (CONS-02F)

Fonte: `server/src/controllers/{catalogoTelas,sistemas}.ts`. Sem migration, rota, dependência, mudança de widget ou de permissão.

- **Antes (levantamento com PG descartável):** PUT antigo reativava tela desativada; PUT antigo restaurava o sistema anterior; POST simultâneo a um rename de sistema gravava o identificador antigo.
- **Lock:** `POST`, `PUT` e `DELETE` usam o mesmo lock por tenant das escritas de Sistema (mesmos prazos; estouro é 500, nada gravado). Todas as leituras que decidem a escrita vêm depois do lock, na mesma transação. `GET` e widget não mudam.
- **Token:** `atualizado_em` da **tela**, opcional, no corpo do `PUT` e na query do `DELETE`. Ordem: permissão e bloqueio comercial → booleano estrito (`PUT`) → 404 por tenant → 400 token inválido → 409 `{ codigo: "EDICAO_CONCORRENTE", erro }` → campos, sistema e URL. No `PUT`, o 404 passou a preceder a validação de campos.
- **Gravação:** condicional por id, tenant e carimbo lido (mesmo sem token), com carimbo estritamente crescente. O `PUT` devolve a linha relida na transação. `DELETE` segue 204; em tela já inativa não grava, mas token velho é 409. Cliente sem token continua aceito, sem proteção contra rascunho antigo. Sistema inativo e texto/ID de sistema seguem aceitos como antes.
- **Rename de sistema:** um único `UPDATE` parametrizado nas telas do tenant/sistema cujo texto difere, avançando `atualizado_em` para o maior entre o relógio do banco (UTC) e o anterior + 1 ms. Editores abertos dessas telas recebem 409.
- **Dívida separada:** as escritas de Aparência continuam fora do lock e sem token; o rename segue atualizando-as como antes.
- **Provas no repositório:** `controllers/catalogoTelasEdicaoConcorrencia.test.ts` (Prisma simulado, no `npm test`) e `.pgitest.ts` (rotas reais, `CONS02_PG_URL` ou `REF009_PG_URL`). Validados pelo mentor: 9 provas PostgreSQL novas (incluindo 80 rodadas concorrentes), 11 de Sistemas e 9 de Ajuda; 2.639 testes do servidor e 3.064 na suíte completa, build e tipos aprovados. Os três cenários reproduzidos antes passaram (409, 409 e identificadores coerentes).

## Auth, cadastro, trial e senha

- Sessão JWT em cookie httpOnly, SameSite=Lax, secure em produção, sem tabela de sessões. `requireAdminAuth` verifica assinatura, recarrega usuário ativo, tenant, plano atual/downgrade e permissões no banco a cada request; anexar `req.adminUser` não autoriza sozinho a operação. Suspensão comercial é decidida pelos guards correspondentes, não pelo JWT.
- `ADMIN_JWT_SECRET` ausente falha no boot via `getSessionSecret()`. Não há modo dev sem auth nem fallback Bearer/`ADMIN_TOKEN` antigo. A implementação exige presença; não inferir validação de força do segredo que o código não faz.
- Cadastro público (`POST /api/auth/cadastro`, config por GET) cria Tenant+AdminUser em uma `$transaction`; papel ADMIN e status TRIAL são definidos no servidor. Plano trial exige exatamente um `eh_plano_trial:true`; zero/múltiplos falham fechado com 503 genérico. `trial_dias` válido do plano prevalece, null usa 14; plano/duração/papel nunca vêm do body.
- `motivoSenhaFraca`/`REGRAS_SENHA_FORTE` centralizam cadastro, troca e redefinição. Reset administrativo mantém mínimo de 8 caracteres como senha temporária; não alterar essa exceção sem decisão. `senha_temporaria` redireciona no frontend para troca, mas o backend administrativo geral não bloqueia todas as chamadas por essa flag; onboarding/OIDC têm condições próprias. Não confundir UX com enforcement universal.
- Esqueci-senha responde igualmente exista ou não o e-mail. Token bruto só em memória/e-mail; banco guarda SHA-256. Pedido concorrente é serializado por lock consultivo do usuário; consumo usa UPDATE condicional atômico, nunca SELECT+UPDATE como proteção principal.
- Troca/redefinição atualizam `senha_alterada_em`; middleware invalida JWT anterior segundo `sessaoInvalidadaPorTrocaSenha` (margem de precisão de 1 s). Troca autenticada reemite cookie; **redefinição pública não autentica automaticamente**. Não preservar a afirmação antiga de cookie novo em ambos os fluxos.
- Rotas públicas de auth têm limitadores específicos em `routes/auth.ts`; não generalizar para toda API pública. Limite por IP depende de configuração/topologia, não presumida: [segurança operacional](../operacao/seguranca-consistencia.md).

Fontes: `server/src/controllers/auth.ts`, `adminTenants.ts` (`resetarSenha`), `routes/auth.ts`, `middleware/requireAdminAuth.ts`, `lib/auth.ts`, `passwordReset.ts`, `tenantGuards.ts`.

## E-mail transacional

`server/src/lib/email/EmailService.ts` depende da interface `EmailProvider`, nunca do SDK concreto. `providers/ResendEmailProvider.ts` concentra o import de `resend`; `provider.ts` resolve a implementação. Ausência de `EMAIL_PROVIDER` apenas loga/não envia, sem fingir sucesso; `resend` sem `RESEND_API_KEY`/`EMAIL_FROM` falha na inicialização. Controllers de cadastro/reset enviam best-effort com `.catch(...)`, sem aguardar/bloquear o fluxo por falha de envio. Não confundir essa capacidade com e-mail da régua, ainda indisponível; nenhuma variável foi lida nesta missão.

Os quatro e-mails (recuperação de senha, convite, boas-vindas e alertas de trial) usam o HTML de `lib/email/templates/layout.ts`. Os templates entregam só texto puro e o layout faz o escape; o CTA só vira link se a URL começar com `http://` ou `https://`. A versão texto é montada em cada template. Não incluir imagens, fontes ou recursos externos, rastreio, nem convite para responder ao remetente. Os estilos de mobile e modo escuro são reforço: cada cliente aplica o seu próprio modo escuro, e a renderização em Gmail, Outlook e iOS não é coberta por teste automatizado.

## Billing e licenciamento Asaas

- `/api/billing/*`: tenant exclusivamente da sessão; `requireEscritaConfiguracao` mantém ADMIN/SUPER_ADMIN inclusive para leitura, fora da personalização CONFIGURACOES. Tenant dedicado de onboarding é bloqueado em todas essas rotas por `bloquearBillingTenantInterno`.
- **Observação de uso (USO-01):** `GET /api/billing/uso` (mesmos guards; sem parâmetros, sem Asaas, sem escrita), separado de `/situacao`. Conta linhas **persistidas hoje** em `eventos_campanha/tour/jornada/usuario` no mês calendário UTC `[início, próximo mês)`; não é consumo faturável, não conta feedback à parte, e `limite_eventos_mes` (null = sem limite; 0 = zero) é só referência, sem enforcement. Acessos = ativos + convites pendentes, contra o limite efetivo (downgrade agendado). White label é apenas "previsto no plano". Sem índice por data para essas consultas: o custo cresce com o histórico do tenant, lidas em um único snapshot `RepeatableRead`, limitado por `statement_timeout` de 2 s por consulta, 5 s para a transação e 1 s de espera por conexão (falha = erro só no painel). Desempenho em volume real não foi medido.
- Contratação/regularização usa página hospedada do Asaas (sem Asaas Checkout nem dados de cartão no UserPulse). Cartão renova automaticamente; Pix requer pagamento manual de cada cobrança, sem Pix Automático. TRIAL/ACTIVE/EXPIRED podem regularizar; SUSPENDED/CANCELED leem situação, mas não executam ações financeiras. Não existe reativação self-service: origem da suspensão não é confiavelmente distinguida.
- Planos disponíveis não são públicos: `interno:false`, `eh_plano_trial:false`, `ativo:true`, preço Asaas preenchido. Servidor recarrega Plano/preço, nunca aceita preço do cliente. Contratação/upgrade grava `plano_pendente_id`, não aplica `plano_id` imediatamente.
- Webhook com token próprio confirma pagamentos via `tratarWebhookAsaas`/`calcularAtualizacaoTenant`: PAYMENT_CONFIRMED/RECEIVED só ativa/renova com `asaas_status` de assinatura confiavelmente ACTIVE e tenant não SUSPENDED/CANCELED. Aplicar plano pendente depende também da correspondência do pagamento esperado (`pagamentoConfirmaPendencia`); renovação diversa não libera upgrade pendente. Limpeza dos campos e sincronização da assinatura seguem o serviço, não o preview do cliente.
- Integridade de licença (PGT-02): a cobrança avulsa proporcional de upgrade (sem `subscription` e com descrição iniciada por `PREFIXO_DESCRICAO_UPGRADE` ou id igual ao pagamento pendente) aplica o plano, mas não altera `licenca_fim`/`proxima_cobranca`. Nas demais confirmações essas duas datas só avançam (condição no próprio `UPDATE`); ciclo antigo, atrasado ou repetido não retrocede, e data manual posterior é preservada. Cobrança avulsa criada manualmente no Asaas **continua** estendendo a licença; mudar isso é decisão comercial pendente.
- Evento antes do vínculo (nenhum tenant, ou pagamento de assinatura ainda não persistida no tenant) responde 2xx e fica `processado=false`. `asaasReprocessamentoScheduler.ts` (boot e a cada 60 s) reprocessa os pendentes, inclusive falhas posteriores, quando a assinatura (ou o customer, se o evento não tem assinatura) está vinculada. Sem vínculo não há tentativa nem chamada ao Asaas. Evento que nunca ganha vínculo permanece pendente, sem expiração; evento sem `id` não é reprocessado.
- Limites da retentativa: até 20 eventos por execução, reservados um a um (`UPDATE ... FOR UPDATE SKIP LOCKED` antes de tentar, seguro entre réplicas); espera 1, 2, 4... min com teto de 6 h; 12 tentativas (~26 h). Estado nas colunas `reprocessamento_*` (ver [banco](banco-de-dados.md)); o `payload` guarda o que foi recebido e não é reescrito. A falha aparece em `erro`, no histórico de eventos da Gestão SaaS, e no log. Esgotado, o evento continua `processado=false` e um reenvio pelo Asaas ainda o processa. Não há alerta ativo nem reprocessamento manual na interface. A reserva vale só para a varredura: um reenvio do Asaas do mesmo evento, durante a tentativa, é processado em paralelo; o efeito local não duplica, mas o `PUT` da assinatura pode repetir com o mesmo valor. **PGT-04 (sandbox, 28/12/2026):** dois `PUT` sucessivos de mesmo valor com `updatePendingPayments=true` preservaram as 5 cobranças; chamadas simultâneas não foram provadas no sandbox.
- Legado (recebido antes da migration): `reprocessamento_proxima_em` nulo, nunca recuperado automaticamente. Reenvio do Asaas é processado pelo webhook, idempotente; só entra na fila se esse reenvio for respondido com 2xx ainda sem vínculo, porque o Asaas deixa de reenviar. A decisão sobre os demais legados pendentes continua em aberto.
- PAYMENT_OVERDUE não muda diretamente status/licença/`asaas_status`. SUBSCRIPTION_DELETED/INACTIVATED marca INACTIVE e SUSPENDED (exceto quando há cancelamento voluntário pedido para essa assinatura, ver PGT-03B), mas nunca rebaixa CANCELED nem reativa acesso. A frase antiga “SUSPENDED nunca é alterado pelo webhook” era ampla demais: metadados podem ser atualizados; pagamento não o reativa. `asaas_status` é só status de assinatura, nunca de pagamento.
- `adminTenantsAsaas.sincronizar()` só atualiza espelho de assinatura/sincronização, não licença/status. Cancelamento definitivo e edições administrativas de licença continuam SUPER_ADMIN; não afirmar que toda mudança de plano é manual: conversão/upgrade são aplicados pelo webhook e downgrade completo por scheduler na data.
- **Sem duplicidade (PGT-03A, `services/contratacao.ts`):** contratação (self-service e Gestão SaaS) e upgrade reivindicam uma operação no banco antes de falar com o Asaas, valendo entre abas e processos. A operação fica em `operacoes_cobranca`, uma ativa por tenant e escopo (ver [banco](banco-de-dados.md)), e seu id vai no `externalReference` enviado (`…|op:<id>`). Antes de criar, o serviço consulta o que já existe: cliente por `externalReference=tenant.id`, assinaturas do cliente e cobranças avulsas de upgrade. Só reaproveita item compatível (assinatura `ACTIVE` com mesmo valor/ciclo; cobrança aberta do mesmo plano e valor); divergência ou mais de um achado vira "conferência" (409), sem cancelar nem substituir nada.
- **Falha x incerteza:** só 401 e 400 de validação (todos os códigos `invalid_*`, exceto `invalid_action`) provam que nada foi criado. 403/404/408/409/422/429, 5xx, rede e timeout (`ASAAS_TIMEOUT_MS`, padrão 15 s) mantêm a operação "incerta".
- **Liberação:** nunca por tempo ou listagem vazia. Só quando a assinatura/cobrança não chegou a ser enviada, quando há recusa inequívoca, ou quando o item criado pela operação aparece excluído no Asaas **e** nada mais pode cobrar ou já cobrou: cobranças do item excluídas ainda `PENDING`/`OVERDUE` e sem `paymentDate`, nenhuma outra assinatura viva nem cobrança conflitante, listagem não truncada (`hasMore`) e nenhum webhook de pagamento confirmado para o item. Caso contrário vira "conferência" e segue bloqueado. Sem prova, o bloqueio permanece apenas para nova contratação/upgrade; não há resolução manual no produto.
- **Retomada:** `POST /api/billing/pendencia/verificar` (mesmos guards de billing; SUSPENDED/CANCELED bloqueados; sem parâmetros do cliente) nunca cria nada: procura o item pela identificação da operação, adota-o e devolve o link da mesma cobrança. Links só saem se forem `https` de domínio `asaas.com`. Na Gestão SaaS, repetir "criar assinatura" sobre operação sem confirmação faz essa verificação, e `GET /api/admin/tenants/:id/asaas` lista os últimos pedidos (referência, escopo, estado, horários). `GET /situacao` expõe só `operacao: {escopo, estado, referencia, iniciadaEm}`.
- **Upgrade x downgrade:** com upgrade ativo, prévia e agendamento de downgrade respondem 409 com orientação; reserva e agendamento travam a linha do tenant. É prevenção de conflito, sem mudar a regra comercial.
- Upgrade pago antes de a cobrança ser registrada: o webhook deixa o evento `processado=false` até o registro; a retentativa conclui. Depois das 12 tentativas vale a regra de esgotamento acima.
- Respostas self-service não repassam mais o erro cru do Asaas. As rotas da Gestão SaaS mantêm o detalhe.
- **PGT-04 (sandbox, 28/12/2026; confirmado pelo mentor):** provas diretas na API, registradas em [testes](../operacao/testes.md#homologação-asaas-sandbox-pgt-04). Valem só para os casos exercitados.
- **Hipóteses da PGT-03A após a PGT-04** (se (1) falhar no futuro, restringir `rejeicaoInequivoca`):
  1. 401 e 400 `invalid_*` não deixam recurso criado: **parcial**. A recusa de assinatura (400 `invalid_object`) deixou zero assinaturas e cobranças; dois `POST` recusados com 400 `invalid_value` não mudaram os IDs.
  2. Erros de validação seguem `invalid_*`: **nos casos vistos** (`invalid_object`, `invalid_value` e, no 401, `invalid_access_token_format`).
  3. `externalReference` preservado e filtrável: **comprovado** para cobranças (5 de 5; referência inexistente, 0), assinatura (1, `ACTIVE`) e cliente (1).
  4. Excluídos voltam nas listagens com `deleted: true`: **depende do recurso e da consulta**. A assinatura excluída aparece com `includeDeleted=true` (1, `INACTIVE`, `deleted: true`). A cobrança excluída individualmente responde ao `GET` por id (200, `deleted: true`), mas a listagem a omite. O código **não envia** `includeDeleted`, e a listagem de assinaturas sem esse parâmetro não tem resultado registrado. Pela leitura do código, se o item não voltar na listagem, a operação sem `provedor_id` (no upgrade) ou de assinatura permanece `incerta` (bloqueia, não cria nada); o upgrade com `provedor_id` consulta por id.
  5. Listagem por cliente inclui cobranças de assinatura excluída: **só a paga/remanescente**. Após o `DELETE` da assinatura mostrou 1 cobrança `RECEIVED`; as 3 `PENDING` e 1 já apagada ficaram ausentes.
- **Cancelamento voluntário (PGT-03B, `services/cancelamento.ts`):** `POST /api/billing/cancelamento` (`{confirmar:true}`) e `/cancelamento/verificar` (nunca inicia um pedido), mesmos guards de billing. Regra do PO: parar renovação e cobranças ainda não adquiridas, manter o período pago até o fim do dia civil de `licenca_fim` (-03:00), preservar débitos; reembolso pelo suporte. Não muda `status`, plano, preço nem `licenca_fim`.
  - **Só pela tela:** `ACTIVE`, licença vigente e sem operação aberta, upgrade pendente ou downgrade agendado. Cobrança de situação indefinida, pagamento ainda não refletido na licença ou listagem truncada recusam sem escrever no Asaas. Demais casos vão ao suporte.
  - **Débito anterior:** `PENDING`/`OVERDUE` vencido antes do dia do pedido e sem `paymentDate` não impede o cancelamento e não é tocado. Seu retrato (id, status, vencimento, valor) é gravado em `operacoes_cobranca.debitos_anteriores` antes da primeira escrita; se sumir ou mudar (exceto `PENDING`→`OVERDUE` ou pago), nada é confirmado, a operação fica em `CONFERENCIA` e o log registra `RISCO cancelamento`.
  - **Provedor:** `PUT /subscriptions/{id}` `status=INACTIVE` (nunca `DELETE` da assinatura) e exclusão somente de cobranças `PENDING`/`OVERDUE` com vencimento a partir do dia do pedido; depois relê assinatura e cobranças. Só a releitura confirma.
  - **Estado:** `cancelamento_solicitado_em` (intenção) e `cancelamento_confirmado_em` (prova), além da operação `CANCELAMENTO`. Falha antes de qualquer escrita libera o pedido; depois dela fica `INCERTA`/`CONFERENCIA`, retomada por `verificar`. Não há retentativa por scheduler.
  - **Enquanto há intenção:** contratação, upgrade, downgrade e pagamento de cobrança não adquirida respondem 409. Webhook `deleted`/`inactivated` da própria assinatura só marca `asaas_status=INACTIVE`; pagamentos confirmados seguem a regra abaixo.
  - **Pagamento após o pedido:** nunca religa renovação, grava `proxima_cobranca` nem aplica plano. Só estende `licenca_fim` (sem retroceder) a cobrança da própria assinatura paga pelo cliente (`clientPaymentDate`, ou `paymentDate`) em dia anterior ao pedido e que não era débito em aberto no retrato. Débito anterior quitado depois não altera status nem licença. Qualquer outro caso (renovação paga no dia do pedido ou depois, sem data, avulsa, data retroativa em débito) também não estende e grava o alerta no `erro` do evento, visível na Gestão SaaS, para o suporte; não há reembolso automático.
  - **Fim do período:** cancelado não tem tolerância de inadimplência (`ASSINATURA_ENCERRADA`). Não há nova assinatura self-service; widget público e MCP seguem as regras anteriores de licença.
  - **PGT-04 (sandbox, 28/12/2026):** comprovado que `INACTIVE` preserva cobranças já geradas (futuras e vencida), que repetir a inativação não as altera, que excluir uma cobrança futura não afeta as demais e que pagar a vencida (confirmação simulada) não reativa a assinatura. A exclusão explícita das cobranças futuras pelo serviço é, portanto, necessária. **Sem prova:** ausência de novas cobranças depois de D+1 ou em ciclos futuros, entrega de webhook, cartão/Pix, exclusão isolada de cobrança vencida e o fluxo executado pelo UserPulse contra o sandbox. Aceitar essas lacunas para o deploy é decisão do mentor.
  - Fora deste fluxo, marcar tenant `CANCELED`/`SUSPENDED` continua mudando só o banco local e o Asaas segue cobrando; `cancelarAssinaturaAsaas` segue sem chamador.
- Upgrade/downgrade têm preview e ações/cancelamentos próprios em `routes/billing.ts`. Downgrade combina capacidade futura apenas com agendamento completo (ver [multi-tenant](multi-tenant.md)); não inferir comportamento só por comentário de fase antigo. Detalhes financeiros novos exigem conferir serviço/controller antes de implementar.

Fontes: `server/src/routes/billing.ts`, `controllers/billing.ts`, `adminTenantsAsaas.ts`, `services/asaasClient.ts`, `downgradeScheduler.ts`, `middleware/requireAsaasWebhookToken.ts`. O Asaas sandbox foi homologado só nos pontos da PGT-04; produção Asaas e entrega real de e-mail não foram homologadas.

**Ambiente (PGT-06, `lib/asaasConfig.ts`):** `ASAAS_ENV` escolhe URL, chave e token de webhook, sem fallback entre ambientes; configuração incompatível falha antes de chamar o Asaas. Em produção, assinatura e cobrança de upgrade novas exigem chave e token válidos e `ASAAS_PRODUCTION_CONTRATACAO_LIBERADA=true` ou o tenant de `ASAAS_PRODUCTION_TENANT_PILOTO`; senão, como em `ASAAS_ENV` inválido, 503 `CONTRATACAO_NAO_LIBERADA` sem reservar operação. Variáveis e roteiro em [deploy](../operacao/deploy.md#asaas-em-produção-pgt-06).

## Suporte do painel (UX-SUP-01A)

Backend e [telas do painel](frontend.md#suporte-do-painel-ux-sup-01b) implementados; sem verificação de publicação. Fontes: `routes/suporte.ts`, `controllers/suporte.ts`, `lib/suporte.ts`, `middleware/suporteGuards.ts`.

| Rota | Quem | Corpo / query |
|---|---|---|
| `GET /api/suporte` | titular | `limite`, `cursor` |
| `POST /api/suporte` | titular | `assunto` (≤120, uma linha), `categoria` (`ERRO`, `DUVIDA`, `SUGESTAO`), `descricao` (≤5000), `chave_criacao` (UUID) |
| `GET /api/suporte/:id` | titular | histórico paginado (`limite`, `cursor`) |
| `POST /api/suporte/:id/mensagens` | titular | `texto` (≤5000), `chave_criacao` |
| `GET /api/admin/suporte` | SUPER_ADMIN | `status`, `prioridade`, `limite`, `cursor` |
| `GET /api/admin/suporte/:id` | SUPER_ADMIN | histórico paginado |
| `POST /api/admin/suporte/:id/mensagens` | SUPER_ADMIN | `texto`, `chave_criacao`, `atualizado_em` |
| `PATCH /api/admin/suporte/:id` | SUPER_ADMIN | `status` e/ou `prioridade`, `atualizado_em` |

- **Respostas:** listas `{ itens, proximo_cursor }`; detalhe `{ chamado, eventos, proximo_cursor }`, mais recentes primeiro; envio `{ chamado, mensagem }` (`201` novo, `200` reenvio); abertura e `PATCH` devolvem `{ chamado }`. Cliente: `id, protocolo, assunto, categoria, status, criado_em`. SaaS acrescenta `prioridade, atualizado_em, cliente, autor`.
- **Erros:** `400` validação/cursor; `401` sessão ou autor desativado; `403` `SENHA_TEMPORARIA`, origem ou papel; `404` inexistente ou alheio; `409` `CHAVE_CRIACAO_REUTILIZADA` ou `EDICAO_CONCORRENTE`; `413` corpo acima de 64 KB; `429` com `Retry-After`.
- **Guards:** sessão, senha atualizada e `Origin` do próprio host nas escritas; sem CORS e sem `requireAcessoOperacional` (trial vencido, inadimplente, suspenso e cancelado continuam com suporte; nenhum outro recurso é liberado). Nunca montar no widget ou no onboarding.
- **Privacidade:** o cliente não recebe prioridade, eventos `PRIORIDADE`, `atualizado_em` nem identidade do atendente (`Equipe UserPulse`). Conteúdo é texto puro e não vai para log.
- **Status:** `ABERTO` na criação; resposta do cliente em `AGUARDANDO_CLIENTE` ou `RESOLVIDO` volta a `EM_ATENDIMENTO`. Resposta do atendente não muda o status.
- **Concorrência e reenvio:** `FOR UPDATE` no chamado; CAS do atendente por `atualizado_em` monotônico. A chave é única por titular (abertura) ou por chamado e autor (mensagem); o reenvio idêntico devolve o registro, mesmo com carimbo antigo. `PATCH` não tem chave: resposta perdida gera `409` e o atendente recarrega.
- **Limites por usuário, em memória e por processo:** 10 aberturas/h; 30 respostas/10 min; 120 escritas de atendente/10 min. Só escrita nova conta.
- **Fora do recorte:** anexos, e-mail, notificações e retenção/exclusão. Em desenvolvimento, o proxy do Vite preserva o `Host` nas rotas de suporte (`changeOrigin: false`) para a checagem de origem.

## Referências

`server/src/index.ts`, diretórios `routes/`, `controllers/`, `middleware/`, `server/src/lib/tenantGuards.ts`, `server/src/services/asaasClient.ts`.

## Dependências e contratos

Express, Prisma, bcryptjs, jsonwebtoken, cookie-parser, CORS, dotenv e Resend. O processo serve também SPA e widget estáticos; rotas admin e widget têm CORS distinto.

## Pontos de atenção

Controllers concentram validação, consulta e mapeamento. Testes incluem lógica pura/estática, VM e integração dirigida; efeitos/limites em [testes](../operacao/testes.md). Rotas públicas de escrita requerem atenção a abuso e validação. CORS administrativo sem configuração permite origem ampla no código; não tratá-lo como proteção suficiente ou confirmação de configuração produtiva.

## Limitações / não confirmado

Não foram feitas chamadas a serviços externos nem iniciada API ou banco. Integrações produtivas não foram confirmadas.
