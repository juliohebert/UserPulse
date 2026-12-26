# MCP remoto — decisões de OAuth (MCP-P02)

Status DOC-02, base `a983280`: transporte de leitura, persistência e OAuth próprio **local** implementados; piloto local concluído e **remoto desligado**, segundo o mentor em 26/12/2026 (ver [registro operacional](../../README.md#base-e-escopo)). `server/src/index.ts` não monta o módulo. Nenhuma homologação remota/ChatGPT/Dots é inferida dessa confirmação; DOC-02 não executou testes nem acessou provedores.

## Estado atual e como ler a evolução

- Contrato comum de leitura: seção 1. Código e composição: [README do módulo](../../../server/src/mcp/README.md).
- Caminho de vínculo externo: P03..P05 têm adapters/serviço persistentes; não há fluxo externo de produção montado. A proposta inicial de modelo está preservada na seção 6, explicitamente histórica.
- Caminho próprio local: P07b persiste artefatos OIDC; P07c implementa login/consentimento/PKCE em loopback; P07d consulta Grant vivo por chamada e revoga acesso. Esse modo usa `sub = AdminUser.id` e não precisa de vínculo externo redundante. Não é um Authorization Server publicado.
- Piloto P07e existente em `server/src/mcp/mcpOidcP07d.pgitest.test.ts`: harness faz OAuth e fornece token temporário ao Claude Code real; **não** comprova OAuth interativo no cliente. Resultado local informado pelo mentor; não reexecutado aqui.
- `MCP_REMOTE_ENABLED` é default off; flag isolada não monta endpoint. Escolha/composição remota, operação de chaves, limites compartilhados e validação do cliente exigem decisão e escopo próprios.

Seções P02 e notas P03..P07 preservam decisões por etapa. Frases como “futuro”/“não existe” nas notas históricas se referem àquela etapa; estado atual é o resumo acima e as notas posteriores. As consultas externas citadas a seguir pertencem ao histórico do mentor.

## 1. Contrato provider-neutral

- Fluxo: OAuth 2.1 authorization code + PKCE (S256). Sem API key, sem client credentials, sem repasse do token (token passthrough) a outras APIs.
- Recurso/audience: exatamente `https://<host>/mcp` (= `MCP_OAUTH_AUDIENCE`; metadata RFC 9728 em `/.well-known/oauth-protected-resource/mcp`).
- Issuer: valor exato (= `MCP_OAUTH_ISSUER`), sem normalização. JWKS em `MCP_OAUTH_JWKS_URI`.
- Access token: JWT RFC 9068, header `typ: at+jwt`; claims `iss`, `aud` (string ou array contendo só o recurso), `sub`, `client_id`, `exp`, `iat`, `scope` (string separada por espaço), `jti` se o provedor suportar (hoje opcional no validador).
- `scp`/arrays de scope são rejeitados (403 `insufficient_scope`).
- Scopes (somente leitura, já existentes em `config.ts`): `userpulse:connection:read`, `userpulse:campaigns:read`, `userpulse:campaigns:metrics:read`. Nenhum scope de escrita; nenhuma PII nas respostas.
- Autorização de negócio nunca vem do token: tenant, RBAC (`CAMPANHAS:VISUALIZAR`) e acesso operacional são resolvidos no banco pela facade.

## 2. Registro do cliente (ChatGPT) — referências históricas P02

- Segundo a documentação da OpenAI consultada pelo mentor (`developers.openai.com/plugins/build/auth` e `/api/docs/guides/custom-mcp-server`), o ChatGPT aceita cliente estático, CIMD ou DCR; CIMD é preferido quando suportado.
- Segundo a especificação MCP (`modelcontextprotocol.io/specification/2026-07-28/basic/authorization`), o servidor de autorização define o mecanismo aceito.
- NÃO assumimos disponibilidade de nenhum desses modos no plano/ambiente (Dot). Nenhuma compatibilidade real é prometida sem teste ponta a ponta.
- O `client_id` do token é registrado em log pseudonimizado e entra na chave de revogação; allowlist de `client_id` é decisão do IdP escolhido.

## 3. IdP — decisão histórica P02/P05; provedor próprio local veio no P07

- Diretriz do PO (reforçada após o P05): zero contratação e zero serviço pago; o MCP é do próprio UserPulse. O IdP real é decisão FUTURA, sem dependência de fornecedor pago e sem cadastro/conta externa. Auth0 (blog oficial sobre profile RFC 9068; `auth0.com/ai/docs/mcp/overview`) foi citado só como referência inicial do formato e NÃO é proposta nem escolha.
- Qualquer IdP serve se cumprir a seção 1, inclusive um emissor próprio/auto-hospedado, a avaliar quando for decidido. Nada disso é validado com ChatGPT.

## 4. Piloto sintético inicial — histórico anterior ao OAuth próprio P07

- IdP sintético local, só nos testes existentes (`mcpRemoto.test.ts`): chaves e tokens gerados em memória.
- Sem endpoint exposto, sem servidor OAuth de produção inventado, sem montar o handler em `index.ts`, `MCP_REMOTE_ENABLED` ausente (fail-closed).
- Dados: tenant e admin fictícios provisionados de forma controlada (seed/fixture local descartável), nunca dados reais.

## 5. Vínculo externo (iss, sub) → AdminUser

Porta existente: `VinculoIdentidadeStore.resolver(issuer, subject) → AdminUser.id | null`.

Contrato do caminho externo, distinto do modo próprio local P07 descrito abaixo. “Tela/rota futura” não significa ausência do serviço persistente P04/P05.

- O vínculo só nasce por aprovação de um admin autenticado do tenant (sessão `requireAdminAuth`, papel ADMIN), numa tela/rota própria futura.
- O `sub` nunca é digitado pelo admin. Ele vem de um fluxo de prova das duas identidades: (a) o admin está logado no UserPulse; (b) no mesmo fluxo completa o login no IdP e consente; o `sub` e o `iss` são extraídos do ID/access token validado pelo servidor, associados a um `state`/nonce de uso único ligado à sessão do admin.
- Proibido mapear por e-mail ou por qualquer claim que não seja `(iss, sub)`. Proibido auto-vínculo no primeiro uso.
- `AdminUser` e tenant são lidos sempre do banco a cada requisição (usuário inativo, tenant suspenso ou perda de RBAC derrubam o acesso imediatamente). Sem vínculo ativo → 403 fail-closed.
- No piloto: vínculos fictícios por provisionamento controlado. O fluxo real de aprovação só entra após a prova das duas identidades, com consentimento registrado.
- Piloto: o admin vincula apenas a SI MESMO, provando as duas sessões (UserPulse e IdP) no mesmo fluxo; não existe escolher outro `AdminUser`. Convite a outro usuário é futuro: o alvo comprova as duas identidades e um admin do tenant autoriza.
- Vínculo revogado nunca é reativado por token antigo nem por novo login; reautorização fica fora do piloto (novo vínculo exige novo fluxo futuro).

## 6. Modelo mínimo proposto — histórico P02, superado pelas notas P03..P07

- Opção minimalista: não duplicar `tenant_id` se a FK `admin_user_id` já resolve o tenant (join no banco, evita divergência); duplicar só se auditoria/índice exigir, com FK composta. Abaixo, `tenant_id` é opcional por essa razão.
- `mcp_vinculos_identidade`: `id`, `tenant_id` (opcional, ver acima), `admin_user_id` (FK), `issuer`, `subject`, `status` (PENDENTE/ATIVO/REVOGADO), `aprovado_por_admin_user_id`, `consentimento_em`, `criado_em`, `revogado_em`, `revogado_motivo`. Único `(issuer, subject)` entre vínculos não revogados; índice `(tenant_id, admin_user_id)`. `tenant_id` é derivado do `AdminUser` no banco, nunca do token.
- `mcp_revogacoes`: `id`, `escopo` (SUBJECT | JTI | CLIENT), `issuer`, `subject?`, `jti?`, `client_id?`, `admin_user_id` (FK, quem revogou; define o tenant), `criado_em`, `expira_em?`, `motivo`. Escopos mutuamente exclusivos: SUBJECT exige só `subject`; JTI só `jti`; CLIENT só `client_id`; CHECK no banco rejeita linha sem alvo ou com mais de um. Unicidade por `(escopo, issuer, alvo)`. Consulta por `{issuer, subject, jti, clientId}` (porta `RevogacaoStore.estaRevogado`). Revogar o vínculo implica revogação SUBJECT de `(issuer, subject)`.
- Isolamento: admin de um tenant só revoga subject/client/jti vinculado a `AdminUser` do próprio tenant; nunca client/subject de outro tenant.
- Piloto: persistência em PostgreSQL (fonte única entre réplicas), sem cache nem TTL; revogação vale imediatamente em todas as réplicas.
- Falha do store (erro/timeout) → negar (fail-closed, 503), nunca permitir.
- Sem token, refresh token ou segredo armazenado.

### Nota P03 (implementado: persistência + adapters somente leitura, sem endpoints)

- Divergências do modelo acima, por simplicidade no piloto: `(issuer, subject)` é único em TODOS os status (sem índice parcial); não há `PENDENTE` nem `expira_em`/TTL; `tenant_id` não é duplicado (vem do `AdminUser`); CHECK de aprovação própria (`aprovado_por = admin_user_id`).
- `mcp_revogacoes`: escopo SUBJECT/JTI/CLIENT com alvo exclusivo e `IS NOT NULL` explícito no CHECK. `issuer` sempre obrigatório. CLIENT é global e exclusivo do operador (`admin_user_id` NULL); SUBJECT/JTI exigem `admin_user_id`.
- FKs para `admin_users` são `ON DELETE RESTRICT`: não é possível apagar um `AdminUser` com vínculo/revogação (auditoria preservada); o produto só inativa usuários.
- Revogação de vínculo é futura: exigirá API de escrita própria (status `REVOGADO` + `revogado_em`, transacional, sem regravar `ATIVO`). Os adapters só leem; o banco hoje NÃO impede um UPDATE direto de `REVOGADO` → `ATIVO`, então a garantia de não reativação depende dessa API futura (ou de trigger, não incluído).
- Limitação: o isolamento entre tenants na escrita de revogação SUBJECT/JTI também fica para essa API.

### Nota P04 (serviço de vínculo próprio/revogação, sem rota montada)

- `services/mcpVinculoService.ts` (regras), `services/mcpVinculoPrismaRepository.ts` (persistência, transação com `updateMany` condicional + SUBJECT idempotente). Não há rota, UI nem IdP; o principal (admin + id da sessão) deve vir do middleware de sessão, nunca do corpo.
- `state`/nonce: aleatório, só o hash é guardado, uso único, preso a admin + sessão, expira (5 min). A prova externa entra por porta `VerificadorProvaIdentidade` SEM implementação de produção (depende do IdP, ainda não escolhido).
- O store de `state` é uma porta; a implementação real (PostgreSQL, multi-réplica) chegou no P05. Os testes unitários usam um store em memória só como mock, e o E2E PG exercita o store real (state criado por uma instância, concluído por outra).
- Vincular exige `AdminUser` ativo com role ADMIN (EDITOR/VIEWER/SUPER_ADMIN negados no piloto). A sessão virá de middleware futuro, ainda não montado.
- Revogação: ADMIN ativo do mesmo tenant ou o próprio dono (que ainda revoga após perder o papel, desde que ativo); outro tenant responde `nao_encontrado`. Re-vínculo do mesmo `(iss, sub)` sempre negado.
- Testado só com identidades/tokens sintéticos e PG descartável (`src/mcp/mcpVinculoE2e.pgitest.test.ts`); nada valida OAuth real nem ChatGPT.

### Nota P05 (state de uso único compartilhado entre réplicas)

- Tabela aditiva `mcp_estados_vinculo` (migration `20260919120000_add_mcp_estado_vinculo`) e `services/mcpEstadoVinculoPrismaStore.ts` (`EstadoVinculoPrismaStore`, implementa `EstadoVinculoStore`). Mesmo PostgreSQL; sem Redis, infra, dependência ou rota.
- Só hashes sha256 são persistidos: o serviço hasheia o `state` e agora também a sessão (com prefixo de domínio); o store recusa qualquer valor que não seja sha256 hex. Nunca token, cookie ou state bruto. FK para `AdminUser` (CASCADE, estado é efêmero); índice em `expira_em`; CHECKs de formato e `expira_em > criado_em`.
- Consumo = `DELETE ... RETURNING` parametrizado: 1 vencedor entre réplicas; inexistente → `null`; erro de banco propaga (503 no transporte futuro). A expiração é verificada no consumo pelo serviço (relógio injetável); state expirado é consumido e negado.
- TTL fixo de 5 min; override só inteiro positivo até 15 min (senão o serviço nem é criado).
- Limpeza: `limparExpirados(agora, limite)` é explícita e limitada (1–1000, padrão 200), apaga só expirados e reafirma a condição no DELETE. Nada a chama automaticamente: sem cron no app e sem custo no widget. Operação futura = job externo/manual; sem limpeza, linhas expiradas só ocupam espaço (não dão acesso, pois o serviço nega).
- P06 (opcional, só local): caso extra no E2E PG (`MCP_PILOTO_CLAUDE=1`) em que o Claude Code real, em subprocesso, chama `listar_campanhas` neste MCP via loopback com token sintético, config temporário 0600 e sem builtins; o vínculo é revogado ao final. Não valida OAuth, IdP nem ChatGPT.
- Pendências antes de qualquer fluxo real: decidir o IdP (futuro, sem fornecedor pago); implementar `VerificadorProvaIdentidade` (validar assinatura/issuer/audience/exp e o nonce); fluxo authorization code + PKCE (code_verifier/challenge, redirect URI, client registration); middleware de sessão que forneça `PrincipalAutenticado` (com `sessaoId` estável) e transporte/rotas com RBAC, rate limit e HTTPS; job de limpeza; revisão de segurança. Nada disso existe nem foi validado com ChatGPT.

### Nota P07b (adapter de persistência do oidc-provider; só persistência)

- Escopo: tabela `mcp_oidc_artefatos` (migration `20260920120000_add_mcp_oidc_artefatos`) e `services/mcpOidcPrismaAdapter.ts` (`ArmazenamentoOidc` + `criarAdapterOidcPrisma`, factory aceita pelo provider v9). Sem mount, login/consentimento, endpoint ou flag. Não usa as tabelas P03/P05 no modo próprio; nenhuma tabela de consentimento ou de chaves foi criada (consentimento = Grant do provider, cifrado na própria tabela; chaves de assinatura virão de env futuro).
- Contrato seguido (`lib/adapters/memory_adapter.js`): `upsert/find/findByUid/findByUserCode/destroy/consume/revokeByGrantId`. Modelos persistidos (allowlist e CHECK no banco): Session, Interaction, Grant, AuthorizationCode, AccessToken (opaco). Fora do MVP: RefreshToken, DeviceCode, Client dinâmico/DCR, ReplayDetection e demais; `upsert`/`consume` neles falham, leituras devolvem "não encontrado". Tokens JWT não são armazenados.
- Confidencialidade: id, grantId, uid e userCode viram HMAC-SHA256 (chave de lookup) e não são recuperáveis. O payload, porém, NÃO é só hash: fica cifrado com AES-256-GCM (AAD = modelo + id_hash; cifrado movido de linha ou adulterado falha) e é recuperável por quem tiver a chave mestra, logo vazamento de banco + chave expõe os dados. As chaves derivam por HKDF de UMA chave mestra de 32 bytes INJETADA (sem fallback; o adapter não lê env nem registra segredos). Rotação da chave mestra é trabalho futuro (precisará de versão de chave no cifrado): hoje trocar a chave invalida os artefatos existentes (todos efêmeros).
- Expiração e consumo usam o relógio do banco (UTC), igual para todas as réplicas. TTL é obrigatório (0 < s ≤ 400 dias): todos os modelos permitidos o recebem do provider; não há caso não expirável. Leitura de expirado = não encontrado (fail-closed). Limpeza: `limparExpirados(limite)` explícita, 1–1000, sem cron.
- `consume` é um UPDATE condicional atômico (1 vencedor; inexistente/expirado/repetido → erro). `consumed` é lido do banco e preservado; `upsert` sobre linha consumida falha (não reativa).
- `revokeByGrantId` apaga só AuthorizationCode e AccessToken daquele grant (o provider destrói o Grant à parte). Limite: um JWT já emitido continua válido até `exp`, e uma corrida entre emissão e revogação do grant é possível; o futuro handler MCP deve checar o Grant vivo a cada chamada. Esta etapa NÃO promete revogação imediata de JWT.
- Teste: `src/services/mcpOidcPrismaAdapter.pgitest.ts` (PG descartável, 2 instâncias, inclui compatibilidade com `Provider` real sem montar app).

### Nota P07c (login + consentimento próprios, só local; nada montado)

- Escopo: `services/mcpOidcProviderLocal.ts` (factory do `oidc-provider` real, CJS/Node 22) e `routes/mcpOidcInteracao.ts` (router de interação). Nenhum dos dois é importado por `index.ts`/app; sem UI nova, sem login alternativo, sem dependência ou migration novas. A factory recusa issuer/redirect fora de loopback http, então não sobe em produção por engano.
- Provider: um cliente estático público (sem segredo), `authorization_code` apenas, PKCE obrigatório, sem DCR/refresh/client_credentials/devInteractions/userinfo, `resource`/`aud` exatamente `<origem>/mcp`, escopos só de leitura, AT em JWT RFC 9068 (`typ at+jwt`, RS256, TTL 300 s) com `grant_id` via `extraTokenClaims`. JWKS, chaves de cookie do provider e chave de CSRF são injetadas e independentes de `ADMIN_JWT_SECRET`.
- Login: o `login` do provider é SEMPRE forçado e o grant só é reaproveitado se vier do consentimento da própria interação; sessão/grant OAuth antigos não valem sem sessão UserPulse atual e consentimento novo. O `sub` é `req.adminUser.id` de `requireAdminAuth` real (+ `requireAcessoOperacional`), exigindo role ADMIN ativo e sem senha temporária; nunca vem do body.
- Consentimento: `GET /interaction/:uid` devolve JSON com escopos e token CSRF; `POST /interaction/:uid/confirm` exige Origin exato, CSRF ligado a uid + admin + cookie de sessão, `consentimento` booleano e admin igual ao do login. Negar ou omitir não cria Grant. O Grant vivo do Provider (cifrado na tabela P07b) é o único estado; não há tabela de vínculo externo.
- Limites: JWT já emitido vale até `exp`; checagem de Grant vivo + revogação imediata por chamada é a P07d (handler não alterado). Sem rotação de chaves, sem tela de consentimento, sem rate limit próprio, nada montado. Não validado com ChatGPT, Claude ou IdP real.
- Escopos: a metadata do cliente NÃO tem `scope` (v9 valida `client.scope` contra escopos globais do servidor, e os nossos são de recurso); a allowlist é `getResourceServerInfo` + checagem no router (qualquer escopo fora dos 3 de leitura, como escrita ou `openid`, é negado). `offline_access` junto com leitura NÃO é guard nosso: o v9 (`scopes.js`) o remove quando o cliente não tem `refresh_token`; sobra só a leitura, com consentimento explícito, sem refresh_token e sem `offline_access` no JWT.
- Sessão OIDC anterior: se a sessão do provider é de OUTRO admin, o login é negado (`access_denied`, sem code/grant) em vez de abrir a página de logout/troca de conta; o novo admin usa nova sessão OIDC. `prompt=none` devolve `interaction_required` (login forçado) ou `login_required`, nunca code.
- Decisão única (TOCTOU): o POST de consentimento reivindica a Interaction com `adapter.consume(uid)` (UPDATE condicional atômico da P07b) antes de criar o Grant; POSTs simultâneos → 1 vence, os demais 409, sem grant extra (vale também para negar). Ajuste no adapter: o upsert de uma Interaction JÁ consumida é permitido (o provider precisa gravar o resultado); o carimbo `consumido_em` não muda, e AuthorizationCode/AccessToken/Grant/Session consumidos continuam sem reativação. Se o consume ocorrer e o grant falhar, a interação fica queimada (fail-closed; recomeçar).
- Nota P07d (grant vivo + revogação imediata, só local, nada montado): modo próprio é OPT-IN. `criarValidadorToken({exigirGrantId:true})` exige `grant_id` em JWT já verificado (issuer/aud/typ/escopos como antes); o handler repassa `grantId`/`scopes` à porta `RevogacaoStore` só nesse modo (legado: argumentos idênticos). `services/mcpOidcGrantService.ts` (fora de `src/mcp`, `import type`): `criarRevogacaoOidcProprio` consulta `Provider.Grant.find` em TODA chamada (adapter P07b, sem cache; expira/revogado = ausente) e nega (401) se faltar grant, `accountId`≠sub, client≠estático, recurso exato sem escopo ou escopos do token ⊄ grant; falha de DB/integridade propaga → 503. `criarVinculoOidcProprio`: só issuer exato, `sub` = AdminUser.id; tenant/RBAC/atividade seguem na fachada a cada chamada (sem vínculo externo redundante). `revogarGrantOidcProprio(config, {adminId}, grantId)`: só grant do próprio ator e do client estático (outro = "não encontrado"); destrói o Grant antes de limpar AuthorizationCode/AccessToken; grant ids são aleatórios, então reautorizar não reativa token antigo. Limites: SEM rota/UI de revogação nem listagem (o serviço espera ator já validado; rota futura = requireAdminAuth + Origin/CSRF/vínculo de sessão, owner rebaixado ainda revoga); `jti`/`mcp_revogacoes` não são usados no modo próprio; token expira em 300 s de qualquer forma; cliente real (Claude/ChatGPT) = P07e.
- Teste: `src/mcp/mcpOidcP07c.pgitest.test.ts` (PG descartável `mcp_p07c_descartavel`, fora do `npm test`) e `src/services/mcpOidcProviderLocal.test.ts` (validação de config, no `npm test`).

### Nota REMOTO-01A (base backend do modo remoto; flag desligada, não publicado, não testado neste registro)

Atualiza, só para este modo, as afirmações anteriores de “nada montado”, “só loopback” e TTL de 300 s. O modo local não muda.

- Montagem única em `server/src/mcpRemotoMontagem.ts`, chamada por `index.ts` antes dos parsers. Sem `MCP_REMOTE_ENABLED=true` nada é registrado. Ligada com configuração inválida, o app sobe normalmente e só as rotas MCP respondem 503 genérico.
- Variáveis: `MCP_OAUTH_ISSUER` (`https://<host>/oidc`), `MCP_OAUTH_AUDIENCE` (`https://<host>/mcp`), `MCP_OAUTH_CLIENT_ID`, `MCP_OAUTH_REDIRECT_URI` (loopback com porta fixa, comparada de forma exata), `MCP_PILOT_TENANT_ID` (um UUID), `MCP_OIDC_SIGNING_JWK` (RSA privada) e, cada uma com 32 bytes em hex e distintas, `MCP_OIDC_COOKIE_KEY`, `MCP_OIDC_CSRF_KEY`, `MCP_OIDC_MASTER_KEY`, `MCP_CURSOR_SECRET`. Sem JWKS remoto.
- Access token 1 h, Grant 24 h, sem refresh/DCR/PAR/logout/DPoP. A cada chamada: Grant vivo, tenant piloto, `ADMIN` ativo sem senha temporária, acesso operacional, `CAMPANHAS:VISUALIZAR` e Grant posterior a `senha_alterada_em`.
- **Nome de campanha só no piloto remoto** (aprovação do PO): a montagem liga `incluirNomeCampanha`; local/delegado não selecionam a coluna nem devolvem o campo. `nome` é `nome_interno`, texto livre que **pode conter PII digitada pelo time** e é entregue ao cliente MCP (e ao modelo usado por ele). A tela de consentimento (etapa C) deve avisar isso antes da autorização; até lá, não cadastrar dados pessoais no nome. O nome não é registrado em log. Observação, pessoa e contato continuam fora das respostas.
- Custo por chamada de tool: uma leitura do Grant, uma do AdminUser (elegibilidade) e outra do AdminUser na fachada, sem cache entre requisições. Unificar exigiria mudar o contrato entre handler e fachada; adiado.
- Perda de papel/permissão/acesso bloqueia sem revogar: restaurado o acesso dentro das 24 h, o Grant volta a valer.
- Proxy: `trust proxy` global inalterado. O Host deve ser o do issuer; `x-forwarded-*` é descartado e o esquema é `https` por configuração. **Premissa não comprovada:** a borda termina TLS, preserva o Host e não expõe HTTP direto. Sem IP confiável, o limite pré-autenticação é global (um abusivo pode esgotar o limite de todos).
- Pendências: etapa C (tela de consentimento e retorno do login), prova com o CLI real, limpeza de artefatos expirados e rotação de chaves.

### Nota REMOTO-01B (conexões próprias; API para a UI da etapa C)

API same-origin em `/api/mcp` (cookie de sessão, sem CORS, `cache-control: no-store`). Usuário e tenant vêm só da sessão.

| Rota | Resposta |
|---|---|
| `GET /api/mcp/disponibilidade` | `{ disponivel }`: MCP ligado, montado e tenant do piloto. Não informa configuração. |
| `GET /api/mcp/conexoes?limite=&cursor=` | `{ itens: [{ id, cliente, escopos, criada_em, expira_em, estado, revogavel }], proximo_cursor }`. `limite` 1–50 (padrão 20). Página pode vir menor que o limite; seguir `proximo_cursor` até `null`. 404 se indisponível; 400 em parâmetro inválido. |
| `DELETE /api/mcp/conexoes/:id` | 204; 404 para alheia, expirada ou inexistente. Exige `Origin` do próprio host (403). |

- `estado`: `ativa`; `bloqueada` (acesso atual não permite; volta se restaurado); `invalidada` (anterior à troca/reset de senha). Expiradas não são listadas.
- Listar exige tenant piloto, sem exigir papel. Revogar exige só ser dono, sem bloqueio operacional. Usuário inativo não tem sessão e não revoga; com a flag desligada a API fica indisponível e os Grants não expirados voltam a valer se ela for religada nas 24 h.
- Schema: migration `20261002120000_add_mcp_oidc_account_hash` (coluna nullable + índice; só Grant novo; sem backfill). HMAC com chave derivada da mestra em domínio próprio. **Aplicar antes de rodar qualquer código OIDC desta versão**, inclusive o modo local, pois o adapter grava a coluna.
- A tela, o consentimento e o retorno do login ficaram para a etapa C (nota abaixo).

### Nota REMOTO-01C (tela do painel, consentimento e retorno do login; flag desligada, não publicado, sem testes executados neste registro)

- **Painel:** `/configuracoes/integracao/mcp`, para qualquer sessão autenticada com senha definitiva, fora do guard de `CONFIGURACOES` (quem foi rebaixado continua revogando) e sem abrir o submenu dessas configurações. Entradas em Integração e em Minha conta, visíveis só com o MCP disponível; cada uma consulta `disponibilidade` ao abrir a página, sem polling.
- **Instruções:** `disponibilidade` passa a devolver `conexao: { url, client_id, porta, redirect_uri }` somente a quem pode autorizar (ADMIN ativo, tenant piloto, `CAMPANHAS:VISUALIZAR`, operacional, sem senha temporária). Só dados públicos; calculado com o admin da sessão, sem consultar Grants.
- **Consentimento:** `GET /interaction/:uid` com `Accept: text/html` entrega tela renderizada no servidor, sem JavaScript; o formulário faz `POST` urlencoded para `/interaction/:uid/confirm`, com as mesmas checagens do contrato JSON (Origin, CSRF, sessão, uid, decisão única). Fica no servidor porque o cookie da interação só vale nesse caminho, reservado. O modo local e o JSON não mudam.
- **Login:** sem sessão, o servidor redireciona para `/login?retorno=/interaction/<uid>`, montado a partir do uid validado; a SPA aceita somente esse formato exato e navega por completo. Com senha temporária o retorno é descartado: trocar a senha e reiniciar a conexão no cliente.
- A CSP da tela libera `form-action` para a própria origem e a origem do callback configurado (o navegador a aplica também aos redirecionamentos do envio).
- Pendências: navegador real (CSP, cookies, retorno e layout responsivo não exercitados), premissa do proxy, CLI real (descoberta, client_id, porta, caminho do callback, scopes, `resource`), limpeza de artefatos e rotação de chaves. Respostas 429/503 anteriores à interação continuam em JSON.

### Nota REMOTO-01D (QA opt-in com o CLI real, **HTTP loopback**)

**Execução informada pelo mentor (Claude Code 2.1.356):** `login --no-browser` com saída 0; PKCE S256, `client_id`, `state`, `resource` e redirect `http://localhost:PORTA/callback` exatos; o CLI pediu os 3 escopos **mais `offline_access`**; consentimento e troca do `code` sem segredo (HTTP 200). `mcp get` fez `server/discover` e `tools/list` autenticados (200), sem `initialize`. A primeira rodada parou na asserção que exigia `initialize`. Após ajustar o harness, a segunda execução passou (1/1): negociação `server/discover`, `tools/list` real, JWT com exatamente os três escopos de leitura, nenhum `RefreshToken`, isolamento e revogação imediata do mesmo token; a CLI recebeu 401 após revogação.

Isso vale para o cliente em HTTP loopback com o provider local. **Não é prova do HTTPS no Render.**

`server/src/mcp/mcpOidcCli.pgitest.test.ts`, fora do `npm test`. O Claude Code real faz `mcp add` (`--client-id`, `--callback-port`) e `mcp login --no-browser`; o harness só faz o papel do navegador (sessão UserPulse sintética e formulário com CSRF). HOME, configuração e cwd temporários; sem chamada de modelo; banco descartável (o mesmo do P07d; não rodar os dois ao mesmo tempo).

```
cd server
MCP_QA_CLI=1 REF009_PG_URL='postgresql://USUARIO:SENHA@127.0.0.1:PORTA/mcp_p07d_descartavel' npx tsx --test src/mcp/mcpOidcCli.pgitest.test.ts
```

- Se passar, prova: URL gerada pelo cliente com PKCE S256 e redirect `http://localhost:PORTA/callback` exato, troca do code sem segredo, negociação (`server/discover` ou `initialize`) e `tools/list` autenticados pelo cliente, JWT só com os 3 escopos de leitura, nenhum `RefreshToken` no banco e revogação.
- Os nomes e anotações das 3 tools e a identidade são conferidos pelo harness **com o token que o CLI obteve**. Listagem vista pelo usuário: `/mcp` numa sessão interativa (manual).
- Não prova TLS, proxy, `mcpRemotoMontagem`, TTL de 1 h nem reconexão. Isso fica para prova manual após ativação controlada no Render: `mcp add` com URL, client_id e porta da tela; `mcp login`; `/mcp` lista as 3 tools; revogar na tela e confirmar a perda de acesso; `mcp logout` e `mcp remove`.

## 7. Critérios por modo (não declaração de homologação remota)

- Token com `typ`, `iss`, `aud`, `exp`/`nbf`/`iat`, `client_id` ou `scope` inválidos → 401/403 (já coberto; manter).
- `(iss, sub)` sem vínculo ativo, vínculo revogado, `jti`/`client_id` revogado → negado.
- Dois `sub` com o mesmo e-mail não compartilham vínculo; `sub` não pode ser informado manualmente.
- Revogação feita numa réplica vale na outra imediatamente (teste PG real, 2 instâncias do store).
- Falha do store de vínculo/revogação → negado.
- Tools retornam só dados do tenant do vínculo, sem PII, e só com scope de leitura.
- Nenhum import de `src/mcp/` fora do módulo até a montagem autorizada (teste existente).

No modo próprio local, os critérios de vínculo/revogação externos são substituídos por issuer exato, `sub` derivado da sessão e Grant vivo com account/client/recurso/escopos correspondentes (P07d). O caso P07e faz leitura pelo Claude e verifica por HTTP que o mesmo token passa a 401 após revogar o Grant; não valida login OAuth interativo do cliente.

## 8. Ameaças principais

- Confused deputy / token de outro recurso: mitigado por `aud` exato e proibição de passthrough.
- Vínculo forjado (sub digitado, e-mail igual): mitigado por prova das duas identidades e `(iss, sub)` apenas.
- Token vazado: expiração curta, revogação por `jti`/`sub`/`client_id`, rate e concorrência limitados.
- Escalada de escopo: só scopes de leitura; RBAC e tenant sempre do banco.
- Issuer trocado/token de IdP não configurado: `iss` exato e JWKS fixo por configuração. IdP confiável comprometido NÃO é mitigado por `iss`/JWKS (ele assina tokens válidos): resposta por incidente = desativar `MCP_REMOTE_ENABLED`, revogar vínculos e rotacionar JWKS/config/`MCP_CURSOR_SECRET` conforme o caso.
- Réplicas divergentes: estado de vínculo e revogação só no PostgreSQL.
- Vazamento em log/erro: pseudonimização e mensagens genéricas já existentes.

## 9. Próximas tarefas originais — histórico P02

1. MCP-P03: migration + implementação Prisma das portas (`VinculoIdentidadeStore`, `RevogacaoStore`) com teste PG real em banco descartável (réplicas, fail-closed, unicidade). Sem montar handler.
2. MCP-P04: rota admin autenticada de aprovação/revogação do vínculo (prova das duas identidades, consentimento, auditoria) e piloto controlado atrás da flag com IdP sintético; só depois, decisão do PO sobre IdP real e teste de compatibilidade com ChatGPT.

P03 e os serviços P04/P05 já existem; a lista acima não é backlog atual. Antes de exposição remota, falta decisão autorizada de composição/implantação (factory atual do provider é restrita a loopback), fluxo/UI de consentimento e revogação apropriados ao cliente alvo, operação/rotação de chaves e limpeza, limites compartilhados e revisão de segurança. Escopo e prioridades pertencem ao PO; piloto local não autoriza montar o módulo ou ligar flags.
