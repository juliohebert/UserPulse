# Build e deploy

## Objetivo e escopo

Registrar caminhos versionados e separar configuração do repositório de deploy efetivamente operado.

## Comportamento implementado

`Dockerfile` multi-stage compila web/backend em Node 22 Alpine e grava hash de `web/dist/widget.js` em `.widget-version`. `.gitlab-ci.yml` define variáveis Kubernetes e importa pipeline externa GitLab `infraestrutura/gitlab-pipelines`, cujo conteúdo não está neste repo. `docs/render-deploy.md` descreve Web Service Render com build e migrations.

## Regras relevantes

- Em produção usar `prisma migrate deploy`, não `migrate dev`.
- `GET /health` responde status básico da aplicação; não testa DB/Asaas/e-mail.
- Widget usa loader sem cache e `widget.js` immutable por um ano; versão precisa corresponder ao conteúdo de cada build/instância.
- Não alterar infra/configuração sem aprovação de PO/responsável.

## Referências

`Dockerfile`, `.dockerignore`, `.gitlab-ci.yml`, `docs/render-deploy.md`, `docs/deploy-producao.md`, `server/src/index.ts`, `server/src/lib/widgetVersion.ts`, `web/scripts/gerar-widget-version.mjs`.

## Estado GitHub confirmado

DOC-006 comparou `3b70a18` com `origin/main` `9dcc9f8`: PR #203 integra `7aa650d`. Fetch não consulta nem comprova Render, pipeline externa GitLab ou produção Quark. O diagnóstico de cache/versionamento do código é registro técnico, não prova da configuração atualmente implantada.

## Pontos de atenção

Render e Docker/GitLab apresentam mecanismos de build/versionamento e migrations diferentes. Confirmar com PO/infra qual fluxo é oficial antes de consolidar runbook de produção.

## Limitações / não confirmado

Sem acesso a GitLab Quark, Render, cluster, secrets, pipeline resolvida, logs, URL, banco ou artefato servido. Nenhum deploy foi executado.
