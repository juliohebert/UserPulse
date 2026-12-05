# Lacunas documentais e estado das fontes

## Objetivo e escopo

Status dos documentos preexistentes e referências para distinguir contrato atual de histórico.

## Fontes centrais atuais

- `AGENTS.md`: instruções gerais para agentes, segurança de comandos, tenant, widget e sequência de revisão.
- `CLAUDE.md`: conhecimento operacional complementar; manter alinhado com AGENTS.
- `docs/README.md`: índice de arquitetura, produto, operação e auditoria.
- Código da revisão em tarefa: fonte de verdade; DOC-006 parte de `origin/main` `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb`.

## Documentos preservados e status

| Documento | Status | Observação |
|---|---|---|
| `README.md` | Histórico/parcial | RC1, scripts e roadmap não refletem o SaaS completo; útil para contexto inicial. |
| `docs/campaigns-only-contracts.md` | Específico de extração, parcialmente obsoleto | Bearer/`ADMIN_TOKEN` não corresponde à autenticação SaaS atual por cookie. |
| `docs/deploy-producao.md` | Histórico RC1 | Data e escopo antigos; preservar até decisão de consolidar. |
| `docs/render-deploy.md` | Guia Render, operação não confirmada | Build Command documentado não comprova que serviço Render esteja ativo. |
| `.gitlab-ci.yml` | Configuração versionada com include externo | Conteúdo do pipeline referenciado não está no repo. |
| `DESIGN.md` | Não confiável como especificação do painel | Descreve commerce Meta/PDP; direção visual cabe ao PO. |
| `docs/agente-mentor.md` | Briefing histórico | Preservado e alinhado pontualmente; mantém fases/branches antigos. |
| `docs/integracao-embed.md`, `docs/integracao-quarkclinic.md` | Guias legados ilustrativos | CORS corrigido; snippets antigos podem omitir public key/loader atual e não provam o host instalado. |
| PRDs/planos de redesign | Artefatos específicos de produto/projeto | Não são contratos operacionais gerais.

## Comparação de revisões

- Base documental: `3b70a18`.
- DOC-006 compara com `origin/main` `9dcc9f8`, merge PR #203.
- PR #203 integra `7aa650d`: compatibilidade casing e edição de perfis. GitHub main não comprova deploy.
- Worktree documental original continua em `3b70a18`; DOC-006 cria nova worktree para evitar merge/rebase e preservar os arquivos locais.

## Limitações

Não houve confirmação dos autores, PO ou infraestrutura; plataformas externas e payloads implantados não foram acessados.
