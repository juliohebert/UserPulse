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

## Navegação em tour (MOTOR-01D2)

Não publicado. `TOUR_NAVEGACAO_ENABLED` desligada por padrão. Ordem: migration, servidor, widget/painel; flag só após provas. Voltar ao servidor anterior só sem nenhuma navegação gravada; depois disso, desligar a flag e manter o servidor novo. Detalhes em [contratos](../integracoes/contratos-widget.md#passo-de-navegação-motor-01d2).

Navegações consecutivas (MOTOR-01D3, não publicado): sem migration nem flag novas. Servidor antes do widget/painel; depois de gravar passo `v: 2`, não voltar a um servidor anterior. [Contrato](../integracoes/contratos-widget.md#navegações-consecutivas-motor-01d3).

## Alvo único em tour (MOTOR-01C2)

Não publicado. `TOUR_ALVO_UNICO_ENABLED` desligada por padrão. Ordem: migration, servidor, widget/painel; flag só após provas. Depois de persistir a política, **sem rollback de servidor**: desligar a flag e manter o servidor novo. Detalhes em [contratos](../integracoes/contratos-widget.md#alvo-único-do-passo-motor-01c2).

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
