# Histórico de problemas e correções

## Objetivo e escopo

Rastreabilidade pelo código/testes/commits locais. Comparação DOC-006: base `3b70a18` e `origin/main` atualizado `9dcc9f8` (PR #203). Merge em GitHub não comprova deploy.

## H1 — Reexibição de 24 horas após F5

- **Sintoma:** campanha de 24h podia reaparecer após refresh; não reproduzido ao vivo nesta auditoria.
- **Causa:** causa histórica exata não confirmada por log/reprodução. O F5 elimina estado em memória; a implementação 24h persiste timestamp em `localStorage` para anônimo e `fechamento_manual` no servidor para usuário identificado.
- **Evidência/correção:** `d769207`; `server/src/controllers/widget.ts`, `web/public/widget.js`; testes `reexibicao24h.test.ts`, `widgetCampanhaReexibicao24h.test.ts` incluem refresh.
- **Estado/publicação:** lógica presente desde 3b70a18; testes não executados; Render/Quark sem publicação/homologação confirmada.

## H2 — Cache imutável `/widget.js` sem versão coerente (Missão 015)

- **Sintoma/cause registrado:** `/widget.js` usa `immutable` por 1 ano; `server/src/lib/widgetVersion.ts:8-19` descreve Quark sem `WIDGET_VERSION`, sem `npm_package_version` no processo Node e fallback timestamp distinto por boot/rollout.
- **Limite da evidência:** comentário é diagnóstico registrado, não log independente do incidente.
- **Correção preventiva M015:** PO informa que publicação dessa correção preventiva **ainda não está confirmada**. Presença de código no repo não prova uso em produção.
- **Homologação:** infra deve confirmar artefato e URL versionada por réplica em ambiente autorizado.

## H3 — Versionamento determinístico entre builds/instâncias

- **Evidência:** `60d7d51` implementa resolução via `.widget-version`; `bfe43fc` gera hash do artefato web; Dockerfile calcula hash final. Ambos são ancestrais de 3b70a18.
- **Distinção:** mecanismos de versionamento no código não significam que pipeline Quark/Render os executa; status preventivo M015 segue não confirmado pelo PO.
- **Testes:** `server/src/lib/widgetVersion.test.ts` existe; não executado. Pipeline GitLab importada externamente não foi examinada.
- **Status:** código presente; uso/publicação por ambiente pendentes de confirmação.

## H4 — Contexto de perfil/estado em lowercase

- **Base DOC-001:** widget lia `Perfil`/`Estado`; valores flat `perfil`/`estado` não eram canonicalizados.
- **Correção:** `7aa650d` normaliza casing/trim. PO informa publicação em `origin/fix/segmentacao-perfil-multiplos-valores`; `origin/main` atualizado integrou via PR #203 (`9dcc9f8`).
- **Testes:** commit adiciona `server/src/widgetContextoPerfilEstado.test.ts` e atualiza testes de widget/campanhas; não executados nesta missão.
- **Status:** integrado no GitHub main; deployment/homologação do host não confirmados.

## H5 — Vírgula no campo de perfis desaparecia

- **Base DOC-001:** `CampoListaDock` separava em cada keystroke e remontava com `value.join(', ')`; vírgula terminal era removida junto com item vazio.
- **Correção:** `7aa650d` mantém texto de edição em estado local; testes de campanha/form foram adicionados. Commit está integrado em PR #203.
- **Status:** corrigido no GitHub main; teste de navegador e deploy ainda não confirmados.

## H6 — Caminhos Render e Docker/GitLab/Quark divergentes

- **Evidência:** Render guide descreve Build Command npm e migration; Dockerfile usa Node 22 multi-stage/hash; `.gitlab-ci.yml` importa pipeline externa.
- **Fato vs hipótese:** coexistência de descrições divergentes é confirmada. Qual delas corresponde a cada serviço produtivo é desconhecido; o include CI não foi acessado.
- **Estado:** PO/infra precisa confirmar pipeline, env, migrations, imagem e release por ambiente.

## Referências e limitações

Ver `../integracoes/contratos-widget.md`, `../integracoes/quarkclinic.md`, `../produto/backlog-melhorias.md`. Nenhum teste, browser, DB, Render, GitLab Quark, segredo ou sistema cliente foi consultado.
