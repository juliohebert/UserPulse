# Build e deploy

## Objetivo e escopo

Registrar caminhos versionados e separar configuração do repositório de deploy efetivamente operado. DOC-03 recebe restrições de publicação de AGENTS/CLAUDE; sem execução, rede ou auditoria geral.

## Comportamento implementado

`Dockerfile` multi-stage compila web/backend em Node 22 Alpine e grava hash de `web/dist/widget.js` em `.widget-version`. `.gitlab-ci.yml` define variáveis Kubernetes e importa pipeline externa GitLab `infraestrutura/gitlab-pipelines`, cujo conteúdo não está neste repo. `docs/render-deploy.md` descreve Web Service Render com build e migrations.

## Regras relevantes

- Em produção usar `prisma migrate deploy`, não `migrate dev`.
- `GET /health` responde status básico da aplicação; não testa DB/Asaas/e-mail.
- Widget usa loader sem cache e `widget.js` immutable por um ano; versão precisa corresponder ao conteúdo de cada build/instância.
- Não alterar infra/configuração sem aprovação de PO/responsável.

## Autorização, produção e artefato

Mentor aprova e integra; Claude executa o escopo aprovado; OpenCode audita/documenta. Sem commit, push, PR, merge ou deploy por iniciativa do agente: exigir autorização expressa compatível com a ação. **Não tocar ESIG sem mentor.** Não alterar outras worktrees, stashes, infra, variáveis/flags ou dados operacionais por conveniência de validação.

Inspecionar comandos e ambiente antes de instalação/build/servidor/chamada externa; migrations e seeds exigem autorização explícita de ambiente e ação. `migrate deploy` também altera banco. Jamais presumir que URL configurada seja descartável; seed demo é proibido em cliente real. Alterar variável no Render pode disparar deploy/migrations: aprovação de documentação não autoriza a mudança (ver [segurança](seguranca-consistencia.md)).

Widget: versão determinística por build/instância deve corresponder ao `widget.js` servido; validar loader `?v=`, headers e artefato real apenas em ambiente autorizado. Ordem de resolução e comportamento: [contratos](../integracoes/contratos-widget.md#cache-e-versionamento). Hash em arquivo local, merge ou healthcheck não comprovam conteúdo no cliente.

Antes de solicitar publicação, relatar arquivos, verificações realmente executadas, estado Git disponível, riscos, hipóteses e pendências; distinguir revisão inspecionada, integração e publicação. Se Git/infra estiverem inacessíveis ou fora do escopo, marcar “não verificado” em vez de inferir estado limpo/live.

## Carregamento sob demanda do painel

As telas pesadas do painel são carregadas por rota, mantendo entrada, dashboard e páginas públicas no carregamento inicial. Uma falha de importação (por exemplo, arquivo de uma versão anterior indisponível após deploy) mostra mensagem de recuperação e permite navegar pelo menu; recarregamento é explícito, com aviso sobre dados não salvos. Não há recarga automática. As permissões e o widget permanecem independentes da divisão de arquivos.

Validação local de 31/12/2026: bundle inicial 1.138,82 kB → 432,26 kB (gzip 296,30 → 127,69 kB); build, acessos fictícios e navegação nas rotas de campanhas, tours, jornadas, configurações, usuários, assinatura e gestão SaaS. Simulação de arquivo ausente com recuperação após restauração; widget idêntico. Sem alteração de API ou migration nesta missão.

## Navegação em tour (MOTOR-01D2)

Não publicado. `TOUR_NAVEGACAO_ENABLED` desligada por padrão. Ordem: migration, servidor, widget/painel; flag só após provas. Voltar ao servidor anterior só sem nenhuma navegação gravada; depois disso, desligar a flag e manter o servidor novo. Detalhes em [contratos](../integracoes/contratos-widget.md#passo-de-navegação-motor-01d2).

Navegações consecutivas (MOTOR-01D3, não publicado): sem migration nem flag novas. Servidor antes do widget/painel; depois de gravar passo `v: 2`, não voltar a um servidor anterior. [Contrato](../integracoes/contratos-widget.md#navegações-consecutivas-motor-01d3).

## Alvo único em tour (MOTOR-01C2)

Não publicado. `TOUR_ALVO_UNICO_ENABLED` desligada por padrão. Ordem: migration, servidor, widget/painel; flag só após provas. Depois de persistir a política, **sem rollback de servidor**: desligar a flag e manter o servidor novo. Detalhes em [contratos](../integracoes/contratos-widget.md#alvo-único-do-passo-motor-01c2).

## Retorno direto da gravação (TOUR-RET01)

Não publicado. `TOUR_RETORNO_DIRETO_ENABLED` desligada por padrão. Ordem: migration `20270104120000_add_tour_gravacao_entrega` (aditiva), servidor, widget/painel; ligar a flag só com **todas** as instâncias no servidor novo (uma anterior recusa token com `entrega_id`, claims estritos). Desligar a flag volta ao copiar/colar; a limpeza continua. [Contrato](../integracoes/contratos-widget.md#retorno-direto-da-gravação-tour-ret01).

## Asaas em produção (PGT-06)

Não publicado. Cada passo em ambiente publicado exige autorização específica; alterar variável no Render pode disparar deploy/migrations.

| Variável | Valor para produção |
|---|---|
| `ASAAS_ENV` | `production` (vazio = `sandbox`; outro valor recusa chamadas e webhook) |
| `ASAAS_PRODUCTION_API_KEY` | chave gerada na conta de produção, prefixo `$aact_prod_` |
| `ASAAS_PRODUCTION_WEBHOOK_TOKEN` | valor novo (`openssl rand -hex 32`), diferente do sandbox e de qualquer chave |
| `ASAAS_PRODUCTION_CONTRATACAO_LIBERADA` | ausente até a decisão; só o texto `true` libera para todos |
| `ASAAS_PRODUCTION_TENANT_PILOTO` | opcional: `id` de um único tenant que contrata com o gate geral fechado |

`ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` continuam sendo os do sandbox e não são lidos em produção. Em arquivo `.env` lido por Compose/shell, proteger o `$` da chave com aspas simples.

**Corte** (os IDs do Asaas no banco não guardam o ambiente)

1. Publicar o código ainda com `ASAAS_ENV=sandbox`; conferir preços e ciclos dos planos.
2. Desativar o webhook no painel **sandbox**.
3. Trocar para produção com o gate fechado e **sem** piloto. A partir daqui nenhum vínculo novo de assinatura nasce, nem no Sandbox. Não usar as ações de cobrança da Gestão SaaS até o passo 6.
4. Rodar [`sql/pgt06-confirmar-vinculos.sql`](sql/pgt06-confirmar-vinculos.sql) (só leitura). Esperado: dois tenants, sem pendência nem operação aberta. Conferir no painel Sandbox que os dois IDs existem lá; o host das faturas é apenas indício.
5. Somente se confirmados: rodar [`sql/pgt06-desvincular-sandbox.sql`](sql/pgt06-desvincular-sandbox.sql) com `fim=ROLLBACK`, revisar, repetir com `fim=COMMIT` e guardar o script de desfazer fora do repositório. Qualquer divergência aborta; não ajustar o script para passar.
6. Preflight: repetir o passo 4; nenhum tenant listado.

**Efeitos do desvínculo** (autorizado pelo PO só para esses dois): licença, plano, valor e status ficam como estão, mas não há renovação automática e a licença vence em `licenca_fim`. Upgrade, downgrade e cancelamento ficam indisponíveis sem assinatura. Se o tenant puder contratar (piloto ou gate aberto), a nova assinatura tem a primeira cobrança com vencimento no dia, mesmo com licença vigente.

**Desfazer:** só com `ASAAS_ENV=sandbox` e antes de o tenant ganhar vínculo de produção: `psql "$URL" --single-transaction -v ON_ERROR_STOP=1 -f <script>` e exigir `UPDATE 1` nas duas linhas.

**Webhook (painel de produção):** `https://<domínio que atende o app>/api/webhooks/asaas`, com o token acima e os eventos `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED`.

**Verificações sem cobrança, com o gate fechado:** `GET /health` responde; `POST` no webhook sem token ou com o token do sandbox responde 401 (503 = token ausente/incompatível); contratar em Minha Assinatura (tenant que não seja o piloto) mostra "ainda não está disponível" sem criar registro em `operacoes_cobranca`; o motivo sai no log do servidor. Isso **não valida a chave**: a primeira chamada autenticada à produção faz parte do teste real.

**O gate só cobre assinatura e cobrança de upgrade novas.** Webhook, consultas, pagamento de cobrança existente, downgrade, cancelamento e cadastro/edição de cliente (inclusive pela Gestão SaaS, sem cobrança) continuam chamando a produção.

**Teste real:** exige autorização específica do PO, definindo tenant, plano, valor, meio de pagamento e estorno/cancelamento. Manter `ASAAS_PRODUCTION_CONTRATACAO_LIBERADA` ausente e definir `ASAAS_PRODUCTION_TENANT_PILOTO` com um tenant sem vínculo de sandbox. Conferir entrega do webhook (200) e licença; remover o piloto ao terminar.

**Rollback:** remover `ASAAS_PRODUCTION_CONTRATACAO_LIBERADA` e `ASAAS_PRODUCTION_TENANT_PILOTO` interrompe novas contratações e mantém as confirmações. Voltar a `ASAAS_ENV=sandbox` só se não houver cobrança real viva: o webhook de produção passaria a receber 401. Assinaturas já criadas continuam cobrando no Asaas até serem canceladas lá. Antes de voltar para uma versão anterior do código, definir `ASAAS_ENV=sandbox`.

## Domínio próprio (DOM-01)

Autorizado pelo PO: `userpulse.com.br` no mesmo serviço Render Free, sem custo novo, mantendo `userpulse-866c.onrender.com` para painel, widget e MCP OAuth existentes. **O código não comprova domínio, DNS ou TLS configurados.**

- O redirect de `www` para o apex é configuração do Render; o servidor não redireciona.
- O cookie de sessão é host-only (sem `Domain`): o login em um endereço não vale no outro.
- Os links de e-mail (redefinição de senha, convite, boas-vindas e trial) vêm de `APP_URL`, não do endereço acessado. Apontar `APP_URL` para `https://userpulse.com.br` só depois do TLS validado; é mudança de variável, com autorização própria. O envio depende ainda do DNS do Resend, à parte.
- O comportamento da raiz e dos snippets está em [frontend](../arquitetura/frontend.md#página-pública-de-apresentação-mkt-01).

## Referências

`Dockerfile`, `.dockerignore`, `.gitlab-ci.yml`, `docs/render-deploy.md`, `docs/deploy-producao.md`, `server/src/index.ts`, `server/src/lib/widgetVersion.ts`, `web/scripts/gerar-widget-version.mjs`.

## Estado histórico e confirmação operacional

DOC-006 comparou `3b70a18` com `origin/main` `9dcc9f8`: PR #203 integra `7aa650d`. Fetch não consulta nem comprova Render, pipeline externa GitLab ou produção Quark. O diagnóstico de cache/versionamento do código é registro técnico, não prova da configuração atualmente implantada.

Confirmação recebida na DOC-02: Render `a983280` Live em 26/12/2026 às 10h09 (Natal), 78 migrations sem pendência. Flags/recursos conhecidos e origem dessa informação permanecem centralizados no [índice](../README.md#base-e-escopo). DOC-03 não a revalidou nem generaliza para GitLab, ESIG, QuarkClinic ou outros hosts.

## Pontos de atenção

Render e Docker/GitLab apresentam mecanismos de build/versionamento e migrations diferentes. Render tem confirmação datada acima; pipeline externa e runbook completo continuam não validados. Confirmar o fluxo da ação específica com mentor/infra antes de executar.

## Limitações / não confirmado

Sem acesso a GitLab Quark, Render, cluster, secrets, pipeline resolvida, logs, URL, banco ou artefato servido. Nenhum deploy foi executado.
