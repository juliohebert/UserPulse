# Documentação do UserPulse

## Base e escopo

Índice para humanos e agentes. Consolidação baseada no GitHub `origin/main` SHA `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb`. A PR #203/commit `7aa650d` está integrada no GitHub main; isso não confirma deploy. Documentação oriunda da worktree DOC-001 foi reconciliada sem transportar aplicação.

## Comece por aqui

- [`../AGENTS.md`](../AGENTS.md): agente, segurança, tenant, widget e workflow.
- [`../CLAUDE.md`](../CLAUDE.md): orientação complementar para Claude Code.
- [`arquitetura/visao-geral.md`](arquitetura/visao-geral.md): componentes e fronteiras.
- [`funcionalidades/inventario.md`](funcionalidades/inventario.md): módulos implementados.
- [`produto/maturidade-saas.md`](produto/maturidade-saas.md): maturidade por dez dimensões SaaS.
- [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md): estado dos documentos antigos.

## Arquitetura

- [`arquitetura/frontend.md`](arquitetura/frontend.md)
- [`arquitetura/backend.md`](arquitetura/backend.md)
- [`arquitetura/banco-de-dados.md`](arquitetura/banco-de-dados.md)
- [`arquitetura/multi-tenant.md`](arquitetura/multi-tenant.md)

## Funcionalidades

- [`funcionalidades/campanhas.md`](funcionalidades/campanhas.md)
- [`funcionalidades/segmentacao.md`](funcionalidades/segmentacao.md)
- [`funcionalidades/widget.md`](funcionalidades/widget.md)
- [`funcionalidades/reexibicao.md`](funcionalidades/reexibicao.md)
- [`funcionalidades/tours-jornadas.md`](funcionalidades/tours-jornadas.md)

## Integrações

- [`integracoes/contratos-widget.md`](integracoes/contratos-widget.md): API, init/contexto, aliases, frequência e cache.
- [`integracoes/quarkclinic.md`](integracoes/quarkclinic.md): QuarkClinic como integrador; separa dados do PO do que foi verificado no código UserPulse.
- [`integracao-embed.md`](integracao-embed.md) e [`integracao-quarkclinic.md`](integracao-quarkclinic.md): guias preexistentes, preservados como exemplos/histórico.

## Operação

- [`operacao/ambiente-local.md`](operacao/ambiente-local.md)
- [`operacao/testes.md`](operacao/testes.md)
- [`operacao/deploy.md`](operacao/deploy.md): não afirma qual plataforma está ativa.

## Auditoria e produto

- [`auditoria/riscos-tecnicos.md`](auditoria/riscos-tecnicos.md)
- [`auditoria/dividas-tecnicas.md`](auditoria/dividas-tecnicas.md)
- [`auditoria/historico-problemas.md`](auditoria/historico-problemas.md)
- [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md)
- [`produto/oportunidades.md`](produto/oportunidades.md): propostas não aprovadas.
- [`produto/backlog-melhorias.md`](produto/backlog-melhorias.md): triagem proposta ao PO.

## Documentos históricos preservados

`README.md` descreve RC1; `campaigns-only-contracts.md` é escopo de extração e mantém auth Bearer antiga; `deploy-producao.md`/`render-deploy.md` descrevem caminhos não confirmados; PRDs/redesigns são específicos de produto. Consultar [`auditoria/lacunas-documentacao.md`](auditoria/lacunas-documentacao.md) antes de tratá-los como contrato atual.

## Regras de leitura

1. Conferir a revisão do código antes de implementar.
2. Fatos de repositório, informação fornecida pelo PO e hipótese devem permanecer distinguíveis.
3. GitHub main não prova publicação; confirmar plataforma com PO/infra.
4. Produto/prioridades pertencem ao PO; revisão técnica cabe ao Mentor.

## Limitações

Não houve acesso a DB, Render, GitLab Quark ou host cliente. A única consulta externa GitHub foi fetch e inspeção do histórico/diff; sem API/browser.
