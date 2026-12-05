# Multi-tenancy e autorização

## Objetivo e escopo

Documentar fronteiras tenant e camadas de permissão.

## Comportamento implementado

`Tenant` relaciona dados operacionais. Admin resolve tenant pela sessão; widget público resolve tenant pela `public_key` (`resolverTenantPublico`). No SHA `9dcc9f8`, chave ausente/inválida falha fechado, sem fallback Quark.

## Regras relevantes

- Consultas admin devem escopar pelo `tenant_id` de sessão ou validar o pai antes de acessar tabela filha.
- Filhas como `Feedback`, `EventoCampanha`, `TourPasso`, `BlocoJornada` e confirmações não têm `tenant_id`; itens denormalizados exigem validar tenant e pai.
- `SUPER_ADMIN` também pertence a tenant e não tem bypass operacional genérico.
- Gestão SaaS cross-tenant requer `requireSuperAdmin`; roles e permissões modulares são enforcement no backend.
- Status/limites de plano bloqueiam escritas. `AparenciaWidget` tem unicidades compostas por tenant; default é tratado por controller com `sistema_id: null`.

## Referências

`server/prisma/schema.prisma`, `server/src/lib/tenantGuards.ts`, `requireAdminAuth.ts`, `requireSuperAdmin.ts`, `requireEscritaTenant.ts`, `requireAcessoModulo.ts` e routers.

## Dependências e contratos

Admin obtém tenant do usuário de sessão. Widget recebe `public_key` e contexto não autenticado do host. `web/src/utils/permissions.ts` é espelho de UX; backend é fonte de verdade.

## Pontos de atenção

Falha em escopo pode expor dados cross-tenant. Verificar queries filhas em cada mudança. Testes RBAC atuais inspecionam wiring, sem DB real.

## Limitações / não confirmado

Sem pen-test ou consultas ao banco. Isolamento de deployment também depende de configuração externa não acessada.
