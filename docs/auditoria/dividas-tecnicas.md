# Dívidas técnicas e manutenção

## Objetivo e escopo

Dívidas observáveis no desenho atual, sem propor refatoração automática.

## Achados

### D1 — Tipos de API mantidos manualmente

- **Evidência:** `web/src/types.ts`; `server/` e `web/` são pacotes separados.
- **Impacto:** payload backend/frontend pode divergir sem detectar em compilação conjunta.
- **Prioridade proposta:** P2.
- **Recomendação:** avaliar geração/contrato tipado ou teste de contrato.

### D2 — Widget IIFE concentra múltiplos domínios

- **Evidência:** `web/public/widget.js` implementa campanhas, tours, jornadas, DOM, estado e estilos.
- **Impacto:** regressões cruzadas e contexto de mudança caro.
- **Prioridade:** P2.
- **Recomendação:** documentar fronteiras internas e manter testes comportamentais antes de eventual modularização.

### D3 — Campos legados e formatos atuais coexistem

- **Evidência:** colunas antigas de campanha convivem com regras/conteúdos tabelados e fallback no widget.
- **Impacto:** múltiplos caminhos de leitura/escrita e risco de drift.
- **Prioridade:** P2.
- **Recomendação:** mapear consumidores/backfill antes de remover coluna ou fallback.

### D4 — Slugs de planos oficiais duplicados

- **Evidência:** listas manuais em `server/src/controllers/adminPlanos.ts` e `web/src/pages/admin/Planos.tsx`.
- **Impacto:** alteração unilateral diverge UX e validação.
- **Prioridade:** P2.
- **Recomendação:** avaliar fonte única ou teste de sincronização.

### D5 — Documentação redundante e histórica

- **Evidência:** README RC1, CLAUDE/AGENTS, briefing do mentor, guias Campanhas Only, Render e produção têm estados/escopos diferentes.
- **Impacto:** agentes podem escolher contrato obsoleto.
- **Prioridade:** P1 documental.
- **Recomendação:** usar `docs/README.md` como índice e marcar guias específicos/históricos.

### D6 — Evolução DB sem integração automatizada

- **Evidência:** migrations hand-written e convenção de testes sem banco vivo.
- **Impacto:** drift SQL/schema pode não aparecer em unit tests.
- **Prioridade:** P2.
- **Recomendação:** checklist e ambiente descartável autorizado para validar migrations.

## Limitações

Não foram feitas métricas de complexidade/tamanho ou análise exaustiva de histórico. Prioridades são propostas.
