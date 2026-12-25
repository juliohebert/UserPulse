# Tours guiados e jornadas

## Objetivo e escopo

Distinguir tours passo a passo de jornadas/checklists.

## Comportamento implementado

Tours têm passos ligados a seletores, ações de avanço, gravação/edição, preview, import/export, eventos e dashboards. Jornadas são centrais/checklists em blocos e etapas, que referenciam tours, campanhas ou links externos e registram progresso.

## Regras relevantes

- Tour usa segmentação JSON; jornada usa filtros de contexto/domínio próprios.
- Importação/hard delete de tours e hard delete de jornadas têm guardas; DELETE de campanha é inativação.
- Jornada tem `sistema_id` opcional (F04): NULL = todos os sistemas (legadas inalteradas); preenchido = só aparece e só aceita evento (direto, de Tour ou de Campanha) para esse Sistema ATIVO informado/da referência; sistema omitido ou desconhecido só vê jornadas globais; Sistema inativo (soft-delete) esconde a jornada sem torná-la global. Tour/Campanha das etapas precisam ser do mesmo sistema. O vínculo não muda se a jornada já tem eventos (409). Migration `20260926120000_add_sistema_jornada` (aditiva).
- Progresso de jornada usa eventos idempotentes e usuário identificado.
- Planos podem bloquear recursos/limites de tours e jornadas.

## Referências

`server/src/controllers/tours.ts`, `jornadas.ts`, `widget.ts`; `server/src/routes/tours.ts`, `jornadas.ts`; models no `schema.prisma`; `web/src/pages/tours/`, `web/src/pages/jornadas/`, `web/public/widget.js`.

## Dependências e contratos

Tours dependem de seletores e navegação SPA do host. Jornadas dependem de IDs válidos de conteúdos referenciados e tracking.

## Pontos de atenção

Runtime de tours e jornadas compartilha o IIFE do widget. Remoção de conteúdo referenciado pode deixar etapa sem alvo, devendo ser sinalizada.

## Limitações / não confirmado

Não foram testadas navegação real, importação browser ou telemetria do sistema cliente.
