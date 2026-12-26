# AGENTS.md

## Núcleo autoritativo

UserPulse é SaaS multi-tenant de mensagens in-app: Express/Prisma/PostgreSQL em `server/`, React/Vite em `web/`, widget vanilla em `web/public/widget.js`. Pacotes server/web são independentes, sem tipos compartilhados gerados.

Este é o único núcleo de instruções. Detalhes e destino de **todas as seções antigas** estão no [router e mapa de migração](docs/README.md); carregar somente o guia pertinente, não todo o acervo. Código da revisão da tarefa prevalece sobre descrição antiga; divergência comprovada exige correção documental, nunca remoção silenciosa de proteção.

## Papéis e comunicação

PO decide produto/prioridades. Claude é executor; mentor aprova e integra; OpenCode audita/documenta. Não delegar ou ampliar missão sem autorização. Usar PT-BR conciso em documentação/UI/comunicação; código/comentários seguem estilo local. Títulos Git em inglês são costume, não obrigação.

Separar fato de código, condição de flag/opt-in, confirmação operacional datada, hipótese, proposta e histórico. Merge não prova Live; default de flag não prova estado do ambiente. QuarkClinic é integrador, não regra geral; MCP/Dots não é parte implícita do onboarding.

## Segurança e arquitetura obrigatórias

- Toda operação deve respeitar tenant resolvido no servidor; validar pai antes de acessar filhas. Gestão SaaS cross-tenant exige SUPER_ADMIN; não transportar esse alcance aos recursos do tenant.
- Backend é autoridade de RBAC. Preservar níveis modulares, teto de exclusão/importação, exceções SUPER_ADMIN e bloqueios comerciais; **não** resumir em “papel autoriza tudo” ou “só escrita é bloqueada”. Regras completas: [multi-tenant](docs/arquitetura/multi-tenant.md).
- Separar admin por sessão, widget externo por chave pública, onboarding interno autenticado e MCP não montado. Chave/contexto do host não autenticam usuário final; sem fallback Quark. Não colocar segredo em init, resposta pública, código cliente ou logs. Preview tem token próprio; não generalizar essa exceção.
- Preservar auth fail-closed, projeções seguras, senha/reset atômicos e sem enumeração; billing não aceita tenant/preço do cliente, não reativa SUSPENDED/CANCELED por pagamento. Consultar [backend](docs/arquitetura/backend.md) antes de tocar nesses contratos, inclusive e-mail/trial.
- Preservar plano interno não comercial/não removível, oficiais protegidos e limites/transações; regras e migrations em [banco](docs/arquitetura/banco-de-dados.md).
- Ao mudar API/schema, revisar `web/src/types.ts`, consumidores, preview/widget e espelho RBAC. Widget é IIFE sem imports/dependências, fora do bundler/tsc: validar sintaxe e versionamento determinístico/cache/artefato servido conforme [contratos](docs/integracoes/contratos-widget.md).

## Execução e produção

Preservar trabalho local, outras worktrees e stashes. Não ler `.env`/segredos sem necessidade e autorização específica, nem expor valores. Inspecionar comandos antes de testes, instalação, build, Docker, servidores ou chamadas externas; só executar efeitos autorizados. `dev` da raiz migra e executa seeds; build gera artefatos; teste pode usar DB/rede/subprocessos. Referências: [ambiente](docs/operacao/ambiente-local.md) e [testes](docs/operacao/testes.md).

Migration/seed exige autorização explícita de **ambiente e ação**; nunca presumir conexão descartável nem executar demo em cliente real. Produção usa migrate deploy, não dev. Fetch altera refs/acessa rede e exige autorização. Sem commit/push/PR/merge/deploy, infra, flags ou ESIG sem autorização expressa do mentor e escopo aprovado. Efeito incerto: parar e consultar. [Publicação](docs/operacao/deploy.md) detalha restrições.

## Qualidade e prova

Menor diff necessário, padrões/componentes existentes e UX responsiva; `DESIGN.md` não especifica o painel. Unitários novos somente para regras de negócio, não para espelhar markup/implementação. Provar integração/performance quando a mudança exigir; escalabilidade SaaS requer evidência de consultas, índices, paginação/cardinalidade e concorrência, não promessa. Registrar ausência de prova. Não inventar homologação ou testes executados.

## Sequência obrigatória

1. Identificar escopo, branch/SHA/worktree, alterações locais, `git status` e `git worktree list` quando permitidos; se bloqueados, registrar limite, sem contornar restrição.
2. Consultar o router e só o guia/seção do módulo; localizar símbolos via grep e ler trechos necessários.
3. Verificar contratos, consumidores, tenant/RBAC, APIs/tipos, dependências e efeitos de migrations/cache.
4. Identificar testes/provas pertinentes, lista explícita e efeitos; não executar por suposição.

   **Checkpoint obrigatório (decisão do PO Júlio):** toda demanda começa com levantamento dirigido somente leitura pelo Claude (passos 1–4). Antes de implementar, apresentar o que existe e pode ser reutilizado, regras/contratos e RBAC frontend+backend, impactos e riscos de escala, alternativas, recomendação mínima e provas necessárias. Mentor revisa; PO decide escolhas relevantes. Só seguir ao passo 5 após autorização explícita do recorte, preservando as exigências de autorização existentes; não refatorar nem criar infraestrutura por suposição.

5. Implementar somente o autorizado, preservando regras e mínimo diff.
6. Atualizar guia dono, tipos/testes aplicáveis; preservar histórico, registrar evidência, risco e incerteza. Seguir manutenção após PR no índice.
7. Relatar arquivos, verificações reais, estado Git disponível e pendências em resumo curto ao mentor; distinguir implementação, integração e publicação.
