# Campanhas

## Objetivo e escopo

Descrever ciclo de vida, configuração e métricas conforme controller, schema e widget.

## Comportamento implementado

Criação, edição, duplicação, reordenação, encerramento, inativação, simulação de elegibilidade, CSV e dashboard. Destinos tela/URL/`data_cy`, prioridades, gatilhos, datas; conteúdo simples/rich text, SCROLL/SLIDES e destaques.

## Regras relevantes

- Status persistido: `RASCUNHO`, `ATIVA`, `INATIVA`. Transições `RASCUNHO→ATIVA`, `ATIVA→INATIVA`, `INATIVA→ATIVA`.
- `DELETE /api/campanhas/:id` inativa; `POST /:id/encerrar` ajusta vigência sem trocar status.
- `ativo` é legado/compatibilidade; `status` é fonte do ciclo de vida.
- Datas de vigência não criam status separado `agendada`/`encerrada`.
- Regras/conteúdo novos coexistem com campos legados para compatibilidade.

## Referências

`server/src/controllers/campanhas.ts`, `server/src/routes/campanhas.ts`, `server/src/lib/regrasExibicao.ts`, schema `Campanha`, `CampanhaRegraExibicao`, `CampanhaConteudoItem`, `CampanhaDestaqueItem`; `web/src/pages/campanhas/`; runtime `web/public/widget.js`.

## Dependências e contratos

Widget consome `/api/widget/campanha` e `/api/widget/candidatas`; eventos/feedback alimentam dashboard e CSV.

## Pontos de atenção

Atualizar `web/src/types.ts`, widget, preview e testes em alterações de payload. SCROLL/SLIDES têm runtime; tracking por clique em conteúdo não implica métrica de visualização por item.

## Limitações / não confirmado

Suporte de cada campo varia por tipo de campanha. Não houve validação de navegador/queries reais nesta consolidação.
