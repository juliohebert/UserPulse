# Banco de dados e migrations

## Objetivo e escopo

Registrar schema relacional, migrations e cuidados com persistência. DOC-03 recebe detalhes de AGENTS/CLAUDE na base `a983280` informada pelo mentor; sem banco ou auditoria geral de schema nesta missão.

## Comportamento implementado

Prisma/PostgreSQL em `server/prisma/schema.prisma`. Modelos abrangem tenants, planos, admins, permissões modulares, campanhas, feedbacks, eventos, sistemas, aparência, tours, jornadas, Ajuda, régua, notificações, MCP/OIDC, billing, convites, tokens de senha e webhook. Contagem/migrations aplicadas no Render são confirmação datada do mentor no [índice](../README.md#base-e-escopo), não inferência do schema.

## Regras relevantes

- Script raiz usa `prisma migrate deploy`; script `server` também tem `prisma migrate dev`, que pode criar migrations.
- Migrations manuais aparecem no histórico; seguir estilo Prisma SQL/comentários (`-- AlterTable` etc.) e conferir índices, constraints e backfill contra schema. Quando dado persistido precisa ficar correto imediatamente, incluir data-fix no SQL, sem depender de seed posterior; não usar falta de banco local como autorização para aplicá-la em outro ambiente.
- Seed de demonstração não deve ser executado em banco de cliente real. Seed admin e planos são comandos separados.
- Mudança de payload derivada de schema pode exigir ajuste em `web/src/types.ts`.

## Planos oficiais, interno e personalizados

- `Plano.interno` marca o plano interno Quark, fora da oferta e hierarquia comercial; nunca oferecer em dropdown de cliente nem remover. Tenant dedicado de onboarding reutiliza plano interno e não entra no billing self-service; não criar plano/cobrança novos por conveniência.
- Slugs oficiais `teste-gratis`, `starter`, `growth`, `scale`, `enterprise` são duplicados manualmente em `server/src/controllers/adminPlanos.ts` e `web/src/pages/admin/Planos.tsx`; manter em sincronia. Oficial não implica contratável: trial/interno/inativo ou sem preço Asaas não entram no catálogo de contratação.
- Oficiais podem ser editados/inativados, nunca hard-deletados. Só plano não interno, não oficial e sem vínculos pode ser removido; o controller verifica tenants com plano atual, pendente **e** downgrade (não apenas atuais). Não contornar essa proteção por mudança de slug/flag.
- `nivel` comercial não é inferido de preço; plano interno fica fora dessa hierarquia. Limites, trial e downgrade efetivo: [multi-tenant](multi-tenant.md#estado-comercial-e-limites). Preço contratado e licença não mudam só por editar catálogo; fluxo financeiro em [backend](backend.md#billing-e-licenciamento-asaas).

Fontes: `adminPlanos.ts` (`remover`, validação), `web/src/pages/admin/Planos.tsx`, `tenantGuards.ts`, `routes/billing.ts`, `schema.prisma`. Configuração real do plano interno/limites e dados de clientes não foram consultados.

## Seeds, geração e migrations

`db:seed` insere demo/catálogo: proibido em banco real de cliente. `db:seed:admin` faz bootstrap idempotente por e-mail, sem sobrescrever admin existente; parâmetros são `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_ROLE`, `ADMIN_TENANT_SLUG` (somente nomes, nunca valores em docs/logs). `db:seed:planos` faz upsert por slug dos oficiais e data-fix do interno; idempotência não torna execução em produção autorizada.

Raiz `db:migrate` delega a `server db:migrate:deploy` (`prisma migrate deploy`); `server db:migrate` é `prisma migrate dev` interativo e pode criar migrations. `db:migrate:dev` citado no CLAUDE antigo não existe no manifesto inspecionado. Produção usa deploy, nunca dev. Mesmo deploy altera banco e exige autorização explícita por ambiente/ação; não presumir `DATABASE_URL` descartável.

`prisma generate` gera client/artefatos. Registro operacional histórico: Windows pode dar EPERM se `tsx watch` retiver a DLL do engine; parar o processo local autorizado antes de regenerar, sem encerrar processos alheios. Conferir [ambiente](../operacao/ambiente-local.md) e [deploy](../operacao/deploy.md); nenhum comando foi executado aqui.

## Navegação em passo de tour (MOTOR-01D2)

MOTOR-01D3 (não publicado) guarda o formato `v: 2`, com `origem`, na mesma coluna, sem migration.

`tour_passos.navegacao` (JSONB nulo, sem default nem backfill). Migration `20270102120000_add_tour_passo_navegacao`: sem registro de execução em nenhum banco. Prova preparada: `server/src/controllers/tourNavegacaoMigration.pgitest.ts` (PostgreSQL descartável). Aplicar antes do servidor novo. Rollback e limites em [contratos](../integracoes/contratos-widget.md#passo-de-navegação-motor-01d2).

## Exibição na Central por sistema (UX-HELP-02)

`conteudos_ajuda.oculto_na_central` (default `false`) e `central_jornadas_ocultas` (chave `(sistema_id, jornada_id)`; FKs compostas `(sistema_id, tenant_id)` e `(jornada_id, tenant_id)` com `ON DELETE CASCADE`; índice único novo `jornadas(id, tenant_id)`). Ausência = visível, sem backfill.

- Migration `20261228120000_add_central_visibilidade`: implementada no repositório, sem registro de aplicação em ambiente algum. O índice único em `jornadas` bloqueia escritas na tabela enquanto é criado.
- Aplicar **antes** do código novo. Rollback: voltar o código e manter coluna e tabela, que o código antigo ignora (os itens voltam a aparecer).

## Chaves de criação de campanha (CONS-04A)

`CampanhaCadastroChave` (`campanha_cadastro_chaves`): chave primária `(tenant_id, chave)`, `campanha_id` único com FK `ON DELETE CASCADE`, `hash_pedido` (SHA-256) e `criado_em`. Tabela separada para que chave e hash não entrem em respostas, inclusive a pública do widget. No máximo uma linha por campanha, mantida enquanto ela existir (a aplicação só inativa campanhas); sem job de limpeza.

- Migration `20261227120000_add_campanha_cadastro_chaves`: só cria a tabela, o índice e a FK; sem backfill. Criar a FK bloqueia escritas em `campanhas` por um instante. Implementada no repositório, sem registro de aplicação em ambiente algum.
- Aplicar **antes** de servir o código novo: sem a tabela, pedidos com chave falham com 500 (sem chave seguem iguais).
- Rollback: voltar o código e manter a tabela, que o código antigo ignora. Remover a tabela exige decisão própria e faz perder a proteção dos reenvios pendentes.
- Rollout misto: instância antiga ignora a chave; um reenvio atendido por ela, ou um primeiro envio que ela processou, pode duplicar.

## Chamados de suporte (UX-SUP-01A)

Migration aditiva `20261229120000_add_chamados_suporte` (escrita à mão; não aplicada nem comparada com o schema por ferramenta): `chamados_suporte` e `chamado_suporte_eventos` (mensagens e mudanças de status/prioridade). FK composta `(autor_id, tenant_id)` para `admin_users` e `(chamado_id, tenant_id)` para o chamado; o autor do evento tem FK simples porque o atendente é de outro tenant. Todas `RESTRICT`: não há exclusão de chamado, usuário ou tenant pelo app. Listagens usam `(criado_em, id)` com prefixos de titular, status ou prioridade.

## Operações de cobrança (PGT-03A)

Migration aditiva `20261231120000_add_operacoes_cobranca`: tabela `operacoes_cobranca` e dois enums; nenhuma tabela existente muda e não há backfill. Separa o estado do pedido dos IDs reais (`plano_pendente_payment_id` segue guardando só id de cobrança do Asaas).

- `escopo`: `ASSINATURA` (self-service e Gestão SaaS, `origem_saas`) ou `UPGRADE`. `estado`: `PROCESSANDO`, `INCERTA`, `CONFERENCIA` (ativos ou encerrados), `CONCLUIDA`, `REJEITADA`, `LIBERADA`.
- `ativa` é `true` ou `NULL` (CHECK). O índice único `(tenant_id, escopo, ativa)` garante uma operação ativa por tenant e escopo entre processos; o histórico fica com `NULL`.
- Guarda só IDs (`id`, `plano_id` sem FK, `provedor_id`), marcos de envio e horários; sem dado de cobrança ou URL. FK do tenant com `ON DELETE CASCADE`.
- **Legado:** pendências anteriores não têm linha. Continuam pelos campos do tenant; uma nova contratação só adota item único e compatível já existente no Asaas, senão encerra em `CONFERENCIA` sem enviar nada.
- **Deploy:** aplicar antes do código novo (situação, contratação, upgrade, downgrade e webhook consultam a tabela). O código anterior ignora a tabela, mas perde a proteção. Testada em 28/12/2026 só em PostgreSQL 16 descartável (86→87, diff vazio); não aplicada em ambiente algum.

Para suporte (somente leitura):

```sql
SELECT id, tenant_id, escopo, estado, provedor_id, criado_em, verificado_em
FROM operacoes_cobranca WHERE ativa ORDER BY criado_em;
```

Não há encerramento manual no produto. Escrever nesta tabela em produção exige autorização e conferência prévia no painel do Asaas (o `externalReference` do item contém `op:<id>`).

## Cancelamento voluntário (PGT-03B)

Migration aditiva `20270101120000_add_cancelamento_assinatura`: valor `CANCELAMENTO` em `EscopoOperacaoCobranca`; em `tenants`, `cancelamento_solicitado_em` e `cancelamento_confirmado_em`; em `operacoes_cobranca`, `debitos_anteriores` JSONB (todos nulos, sem backfill). Regras em [backend](backend.md#billing-e-licenciamento-asaas).

- **Deploy:** aplicar antes do código novo.
- **Rollback:** o código anterior ignora as colunas, mas o Prisma dele não conhece `CANCELAMENTO`; consultas que leiam uma linha com esse escopo tendem a falhar. Depois do primeiro pedido real, voltar versão exige conferir essas linhas. Também volta a suspender no webhook de inativação.
- Testada só em PostgreSQL 16 descartável (`cancelamento.migration.test.ts`, dados anteriores preservados, diff vazio); não aplicada em ambiente algum.

## Retentativa de webhooks Asaas (PGT-02)

Migration aditiva `20261230120000_add_asaas_webhook_reprocessamento`: em `asaas_webhook_events`, `reprocessamento_tentativas` (default 0), `reprocessamento_reservado_em` e `reprocessamento_proxima_em` (nulos), sem backfill. `proxima_em` sem default no banco é deliberado: linhas anteriores ficam fora da fila. Índice parcial `asaas_webhook_events_reprocessamento_idx` em `(proxima_em, criado_em)` para `processado=false` e `proxima_em` preenchido; existe só no SQL: o `schema.prisma` não o expressa, e o `migrate diff` do Prisma 6.19.3 não o acusou como diferença. Portanto o diff sem drift também não comprova o índice (conferido em `pg_indexes`); revisar após atualizar o Prisma. Aplicar antes do código novo; o código anterior funciona com as colunas presentes. Testada em 28/12/2026 só em PostgreSQL 16 descartável; não aplicada em ambiente algum.

**Alerta para o deploy:** o índice é criado sem `CONCURRENTLY`, na mesma migration do `ALTER TABLE`; presumir `asaas_webhook_events` bloqueada para leitura e escrita até terminar (webhooks ficam esperando). A duração não foi medida. Antes, com autorização, conferir volume, tamanho e legados pendentes, e escolher a janela:

```sql
SELECT processado, count(*) FROM asaas_webhook_events GROUP BY 1;
SELECT pg_size_pretty(pg_total_relation_size('asaas_webhook_events'));
```

## Gate do deploy PGT-02/03 (`c8c9703` para `3295853`)

Revisão estática de 28/12/2026; são três migrations (85 para 88), aditivas, sem backfill nem alteração de dados existentes.

**Gate incompleto.** O mentor conferiu o log do Render da live `c8c9703` em 28/12/2026: 85 migrations e `All migrations successfully applied` (Neon, banco `neondb`). O banco live não foi consultado: a conferência de volume e locks abaixo aguarda aprovação do PO.

- **Ordem:** migrations antes do código novo, obrigatoriamente: ele lê as colunas novas de `tenants`. O código `c8c9703` segue compatível com o schema novo (leitura estática).
- **Locks:** sem `lock_timeout`. O `ALTER TABLE` de `tenants` é só de catálogo, mas, se esperar uma transação longa, enfileira as consultas seguintes à tabela. A criação da FK nova bloqueia brevemente escritas em `tenants`. Para `asaas_webhook_events`, ver o alerta da PGT-02.
- **Rollback para `c8c9703`:** manter o schema. Esse código não referencia `operacoes_cobranca`, portanto linhas `CANCELAMENTO` **não** quebram suas consultas (a falha de enum vale para voltar à PGT-03A, `b5e69df`). O risco é de regra: ignora o cancelamento (o webhook de inativação suspende antes do fim do período pago; vencida a licença, volta a haver tolerância), perde a proteção contra cobrança duplicada e não reprocessa webhooks pendentes. Depois do primeiro pedido real, preferir correção para a frente.

Conferência prévia no banco do ambiente, com autorização (somente leitura, só contagens e tamanho):

```sql
SELECT current_setting('server_version_num')::int AS pg,
  (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS aplicadas,
  (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS falhas,
  (SELECT count(*) FROM asaas_webhook_events) AS eventos,
  pg_total_relation_size('asaas_webhook_events') AS bytes,
  (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
     AND xact_start < now() - interval '1 minute') AS transacoes_longas;
```

Esperado: `pg` >= 120000, `aplicadas` = 85, `falhas` = 0, `transacoes_longas` = 0. Divergência: parar e avaliar.

## Referências

`server/prisma/schema.prisma`, `server/prisma/migrations/`, `server/prisma/seed.ts`, `seedAdmin.ts`, `seedPlanos.ts`, manifests npm e `docker-compose.yml`.

## Dependências e contratos

Prisma Client/CLI `^6.19.3` no manifesto inspecionado (não `^5.22.0` da base antiga); PostgreSQL 16 Alpine no Compose local; `DATABASE_URL` obrigatória. O registro anterior sobre exemplos Neon/`DIRECT_URL` não é orientação para alterar conexão: conferir datasource na revisão da tarefa, sem ler segredos.

## Pontos de atenção

Prisma não oferece rollback automático de migration. Tabelas filhas sem `tenant_id` dependem de validar o pai. Campos legados/fallback requerem plano de dados antes de remoção.

## Limitações / não confirmado

Nenhum banco foi consultado; o único estado operacional de migrations é o do log citado no [gate do deploy](#gate-do-deploy-pgt-0203-c8c9703-para-3295853). Inventário do repositório não representa produção.
