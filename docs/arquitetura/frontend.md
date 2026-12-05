# Frontend

## Objetivo e escopo

Registrar a estrutura do painel e suas fronteiras com API e widget.

## Comportamento implementado

Painel React 18, TypeScript, Vite 5 e React Router. Rotas estão em `web/src/App.tsx`; páginas em `web/src/pages/`, componentes em `web/src/components/`, API em `web/src/services/` e tipos manuais em `web/src/types.ts`.

## Regras relevantes

- Guards: `RequireAuth` → `RequireSenhaAtualizada` → `Layout` → guards específicos de módulo/config/SUPER_ADMIN.
- Backend é a autoridade de RBAC; guards de UX não substituem middleware.
- Vite usa proxy `/api` em dev. Sessão administrativa é cookie, não token no storage do frontend.
- Build web executa TypeScript/Vite e script de versionamento do widget.

## Referências

`web/src/App.tsx`, `web/src/components/auth/`, `web/src/utils/permissions.ts`, `web/src/services/api.ts`, `web/src/types.ts`, `web/src/pages/`, `web/vite.config.ts`, `web/tailwind.config.js`, `web/src/index.css`.

## Dependências e contratos

Payloads JSON do servidor são espelhados manualmente nos tipos da web. Páginas cobrem campanhas, dashboards, tours, jornadas, administração, usuários e assinatura.

## Pontos de atenção

Atualizar `types.ts` e manter espelho de permissões ao alterar API/RBAC. `DESIGN.md` descreve comércio Meta, não é especificação confiável do painel; direção visual cabe ao PO.

## Limitações / não confirmado

Sem build, testes ou inspeção de navegador nesta consolidação. Há arquivos de teste web, mas `web/package.json` não declara runner próprio.
