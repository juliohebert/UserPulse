# Documentação do UserPulse

## Base e escopo

Índice para humanos e agentes. Base histórica da consolidação: `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585` (PR #205 publica a documentação SAAS-001/002); a PR #203/commit `7aa650d` integra a correção de segmentação e a PR #204 integrou a documentação consolidada. Esses merges não confirmam deploy/homologação.

## Comece por aqui

- [`../AGENTS.md`](../AGENTS.md): agente, segurança, tenant, widget e workflow.
- [`../CLAUDE.md`](../CLAUDE.md): orientação complementar para Claude Code.
- [`arquitetura/visao-geral.md`](arquitetura/visao-geral.md): componentes e fronteiras.
- [`funcionalidades/inventario.md`](funcionalidades/inventario.md): módulos implementados.
- [`produto/maturidade-saas.md`](produto/maturidade-saas.md): maturidade por dez dimensões SaaS.
- [`produto/saas/jornada-cliente.md`](produto/saas/jornada-cliente.md): mapa da jornada cliente do cadastro à retenção.
- Auditorias SaaS: [`onboarding`](produto/saas/auditoria-onboarding.md), [`ativação`](produto/saas/auditoria-ativacao.md), [`primeira campanha`](produto/saas/auditoria-primeira-campanha.md), [`proposta de onboarding`](produto/saas/proposta-onboarding.md), [`trial/conversão`](produto/saas/auditoria-trial-conversao.md), [`billing`](produto/saas/auditoria-billing.md), [`retenção`](produto/saas/auditoria-retencao.md) e [`backlog`](produto/saas/backlog-saas.md).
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

### MCP (discovery e preparação; nada implantado)

Estado: discovery/especificação, protótipo local experimental, fachada de leitura validada com PostgreSQL sintético e base de MCP remoto com validação OAuth existem **fora da `main`**; o endpoint não está montado e não há Authorization Server nem Dots conectado. Ver o panorama em cada documento.

- Discovery e segurança: [`visao-geral`](integracoes/mcp/visao-geral.md), [`arquitetura`](integracoes/mcp/arquitetura.md), [`segurança`](integracoes/mcp/seguranca.md), [`especificação MVP`](integracoes/mcp/especificacao-mvp.md), [`matriz de autorização`](integracoes/mcp/matriz-autorizacao.md), [`catálogo futuro`](integracoes/mcp/catalogo-ferramentas.md), [`plano de implementação`](integracoes/mcp/plano-implementacao.md) e [`plano de testes`](integracoes/mcp/plano-testes.md).
- Protótipo e integração real: [`revisão do protótipo`](integracoes/mcp/revisao-prototipo.md) e [`plano de integração real`](integracoes/mcp/plano-integracao-real.md).
- Base remota e auditoria: [`base OAuth/MCP remoto`](integracoes/mcp/base-oauth-mcp-remoto.md), [`auditoria MCP-008`](integracoes/mcp/auditoria-mcp-008.md), [`riscos`](integracoes/mcp/riscos-integracao-remota.md) e [`decisões OAuth pendentes`](integracoes/mcp/decisoes-oauth.md).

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
