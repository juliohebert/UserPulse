# Lacunas documentais e estado das fontes

## Objetivo e escopo

Status dos documentos preexistentes e referências para distinguir contrato atual de histórico.

## Fontes centrais atuais — DOC-04 (26/12/2026)

- `AGENTS.md`: instruções gerais para agentes, segurança de comandos, tenant, widget e sequência de revisão.
- `CLAUDE.md`: entrada fina que importa AGENTS; detalhes operacionais são consultados nos guias por demanda, não um segundo núcleo.
- `docs/README.md`: índice de arquitetura, produto, operação e auditoria.
- Código da revisão em tarefa: fonte de verdade; DOC-04 usa base de runtime `a983280` informada/verificada em Git pelo mentor e leitura dirigida da worktree documental DOC-02/03. Sem nova conferência de SHA, branch, status/worktrees: Git/comandos proibidos nesta missão. A base DOC-006 abaixo é histórica.

### Prova do mentor sobre DOC-03

Confirmação recebida nesta missão: **Claude reconheceu `userpulse-dev` e consultou o inventário via índice, rotas/controller/teste de notificação, sem edição**. Isso comprova esse exercício relatado de reconhecimento/consulta, não todas as tarefas futuras nem execução de testes do aplicativo.

O mentor informou **4.074 palavras antes em AGENTS+CLAUDE versus 1.037 depois incluindo o agente**. A contagem não foi refeita aqui; mede volume desses arquivos, **não tokens por tarefa**, custo, latência ou qualidade comparativa. Guias carregados por demanda também consomem contexto; não converter essa redução em economia operacional medida.

### Lacunas e correções verificadas nesta auditoria

- **Aparência default — omissão resolvida:** `docs/arquitetura/multi-tenant.md`, seção “Aparência por tenant e sistema”, passou a citar a proteção SQL, conferida por leitura de `server/prisma/migrations/20260811123000_aparencia_widget_default_tenant/migration.sql:7–12`: índice único parcial por tenant onde `sistema_id IS NULL`, garantindo no máximo um default por tenant. O ajuste documental final autorizado distingue essa garantia da possível corrida no primeiro save; a visão geral e A2 registram disputa/500 em `aparenciaWidget.ts:salvarDefault`, não duplicação por falta de unique. Não remover a proteção nem criar migration redundante.
- **Query Prisma:** comentários em `requireAdminAuth.ts:67–79` e `jornadas.ts:listar` equiparam include a SELECT/join único. Leitura do código cliente não prova SQL emitido: PERF-01 informou 10/17 queries nos fluxos locais completos. Registrar query count/planos por fluxo; esses totais também não provam que todos saem do middleware. Correção de comentários/guia dono fica para escopo autorizado, sem alteração de código aqui.
- **Testes:** R6/D6 antigos generalizam ausência de DB/HTTP. [Guia atual](../operacao/testes.md) e `campanhasAtivacaoConcorrencia.pgitest.ts` demonstram integração dirigida; existência não comprova execução nem cobertura integral. A6 substitui essa generalização no parecer atual.
- **Operação e métricas:** `docs/operacao/seguranca-consistencia.md:4–6` mantém aviso antigo de migrations MCP não implantadas. Para o estado datado, prevalece confirmação do mentor no índice (78 migrations sem pendência); o aviso histórico não autoriza mudança de env. TTFB autenticado ainda pendente; baseline PERF-01 e #299/#300 estão separados de tempo de API em [A5](riscos-tecnicos.md#doc04-a5--evidência-de-sql-melhorou-latência-autenticada-ponta-a-ponta-continua-pendente--p1-medição). Não houve inspeção de Render/config/logs nesta missão.
- **Responsividade e contratos:** layout móvel e componentes reutilizados são evidência de implementação, não homologação browser. Tipos API/RBAC continuam manuais; sem prova nova de todos os viewports, integrações, hosts clientes, rollback ou concorrência. Validação mínima por caminho em A6.

DOC-04 atualiza apenas riscos, dívidas, este registro, visão geral e índice. Histórico preservado a seguir; os seis achados atuais e sua ordem de execução estão em [riscos técnicos](riscos-tecnicos.md).

## Documentos preservados e status

| Documento | Status | Observação |
|---|---|---|
| `README.md` | Histórico/parcial | RC1, scripts e roadmap não refletem o SaaS completo; útil para contexto inicial. |
| `docs/campaigns-only-contracts.md` | Específico de extração, parcialmente obsoleto | Bearer/`ADMIN_TOKEN` não corresponde à autenticação SaaS atual por cookie. |
| `docs/deploy-producao.md` | Histórico RC1 | Data e escopo antigos; preservar até decisão de consolidar. |
| `docs/render-deploy.md` | Guia histórico, não comprova configuração atual | Render `a983280` Live foi informado pelo mentor em 26/12/2026 no índice; este guia não prova Build Command/topologia atuais. |
| `.gitlab-ci.yml` | Configuração versionada com include externo | Conteúdo do pipeline referenciado não está no repo. |
| `DESIGN.md` | Não confiável como especificação do painel | Descreve commerce Meta/PDP; direção visual cabe ao PO. |
| `docs/agente-mentor.md` | Briefing histórico | Preservado e alinhado pontualmente; mantém fases/branches antigos. |
| `docs/integracao-embed.md`, `docs/integracao-quarkclinic.md` | Guias legados ilustrativos | CORS corrigido; snippets antigos podem omitir public key/loader atual e não provam o host instalado. |
| PRDs/planos de redesign | Artefatos específicos de produto/projeto | Não são contratos operacionais gerais.

## Comparação de revisões — histórico DOC-006

- Base documental: `3b70a18`.
- DOC-006 compara com `origin/main` `9dcc9f8`, merge PR #203.
- PR #203 integra `7aa650d`: compatibilidade casing e edição de perfis. GitHub main não comprova deploy.
- Worktree documental original continua em `3b70a18`; DOC-006 cria nova worktree para evitar merge/rebase e preservar os arquivos locais.

## Limitações

Nas auditorias antigas, não houve confirmação dos autores, PO ou infraestrutura. DOC-04 incorpora apenas as confirmações recebidas do mentor, com escopo/data; plataformas externas e payloads implantados não foram acessados. Nenhum comando, Git, teste, browser, rede, banco, `.env`/segredo, configuração, Render ou ESIG foi acessado/alterado nesta missão. Não há homologação nova nem medição de tokens por tarefa.
