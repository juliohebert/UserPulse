# Frontend

## Objetivo e escopo

Registrar a estrutura do painel e suas fronteiras com API e widget. DOC-03 recebe detalhes de AGENTS/CLAUDE, na base `a983280` informada pelo mentor; não é auditoria visual/arquitetural geral.

## Comportamento implementado

Painel React 18, TypeScript, Vite 6 e React Router 7 conforme `web/package.json` inspecionado (não Vite 5 da base histórica). Rotas estão em `web/src/App.tsx`; páginas em `web/src/pages/`, componentes em `web/src/components/`, API em `web/src/services/` e tipos manuais em `web/src/types.ts`. `server/` e `web/` têm pacotes, node_modules e tsconfig independentes, sem pacote compartilhado.

## Regras relevantes

- Guards: `RequireAuth` → `RequireSenhaAtualizada` → `Layout` → guards específicos de módulo/config/SUPER_ADMIN.
- Backend é a autoridade de RBAC; guards de UX não substituem middleware.
- Vite usa proxy `/api` em dev. Sessão administrativa é cookie, não token no storage do frontend.
- Build web executa TypeScript/Vite e script de versionamento do widget.

## Rotas e espelho de autorização

- Ordem: `RequireAuth` → `RequireSenhaAtualizada` → `Layout` → guards de módulo/config/SUPER_ADMIN. `/trocar-senha` está fora de `RequireSenhaAtualizada` para evitar loop; a flag de senha temporária não é bloqueio universal de API (ver [auth](backend.md#auth-cadastro-trial-e-senha)).
- `/login`, `/cadastro`, `/esqueci-senha`, `/redefinir-senha` e `/convite/:token` são públicas de topo; não exigir sessão antes de criar/recuperar/aceitar acesso. `/minha-conta` exige sessão sem guard adicional de escrita, para editar apenas a própria senha.
- Conteúdo usa `RequireAcessoModulo` por VISUALIZAR/GERENCIAR; NENHUM impede navegação direta. Páginas CONFIGURACOES exigem VISUALIZAR e controles de edição refletem GERENCIAR. Billing e gestão de usuários usam guard administrativo próprio, sem herdar personalização de CONFIGURACOES; Minha Assinatura também bloqueia tenant interno.
- Atualizar `web/src/utils/permissions.ts` e guards ao mudar regra backend; Sets, níveis personalizados e exceções têm contrato em [multi-tenant](multi-tenant.md#rbac-efetivo-e-exceções). Não usar o antigo `RequireEscritaConteudo` como descrição geral da árvore atual.
- Cookie httpOnly vai pelo cliente HTTP; não armazenar JWT/segredos no frontend. Ao mudar payload Prisma/controller, revisar `types.ts`, serviço, preview e widget quando consumidores, não apenas a página.

## Componentes e responsividade

Reutilizar componentes de `web/src/components/`, estilos de `index.css`, Tailwind e padrões da página antes de criar variantes/dependências. `DESIGN.md` descreve comércio Meta/e-commerce, não especifica o painel; direção visual é do PO.

`Layout`, `Sidebar` e `Topbar` implementam menu móvel, overlay e breakpoints; isso não comprova funcionamento de todos os formulários, modais, tabelas e widgets. Em mudança de UX, verificar viewport estreito/amplo, estados loading/erro/vazio, teclado/foco e ausência de overflow; registrar prova de browser quando pertinente e autorizada, ou a lacuna sem declarar “responsivo” só por classes CSS.

Ajuda interna e notificações reutilizam a sessão com limpeza/invalidação por identidade. Não duplicar contratos: [widget interno](../funcionalidades/widget.md#onboarding-interno-do-painel), [notificações](../funcionalidades/inventario.md#notificações-do-painel). Implementado não implica flag ativa.

## Referências

`web/src/App.tsx`, `web/src/components/auth/`, `web/src/utils/permissions.ts`, `web/src/services/api.ts`, `web/src/types.ts`, `web/src/pages/`, `web/vite.config.ts`, `web/tailwind.config.js`, `web/src/index.css`.

## Dependências e contratos

Payloads JSON do servidor são espelhados manualmente nos tipos da web. Páginas cobrem campanhas, dashboards, tours, jornadas, administração, usuários e assinatura.

## Pontos de atenção

Atualizar `types.ts` e manter espelho de permissões ao alterar API/RBAC. `DESIGN.md` descreve comércio Meta, não é especificação confiável do painel; direção visual cabe ao PO.

## Limitações / não confirmado

Sem build, testes ou inspeção de navegador nesta consolidação. Há arquivos de teste web, mas `web/package.json` não declara runner próprio.
