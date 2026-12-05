# Reexibição e frequência

## Objetivo e escopo

Registrar frequências de campanha e o escopo por usuário/destino.

## Comportamento implementado

Backend verifica histórico de visualização, feedback, confirmação e fechamento manual; usuário anônimo depende de `localStorage` em políticas que o especificam. Há `uma_vez_apos_visualizacao`, `ate_responder_ou_confirmar`, `reexibir_apos_dias`, intervalo legado e `reexibir_a_cada_24h`.

## Regras relevantes

- Usuário identificado: servidor é autoritativo para histórico; usuário anônimo usa storage local.
- Para política 24h, o intervalo é ancorado em exibição/fechamento conforme o fluxo, sem polling; reavalia em init/contexto/navegação.
- Fechamento manual não é resposta, confirmação ou evento de negócio. Supressão transitória na mesma URL evita reabertura imediata; política define elegibilidade futura.
- Histórico pode ser escopado pela regra de destino em campanhas com regras múltiplas.

## Referências

`server/src/controllers/widget.ts` (`avaliarPoliticaReexibicao`, `verificarHistoricoPorRegra`), `server/src/lib/regrasExibicao.ts`, runtime `web/public/widget.js` (`shownKey`, `wasShown`, `doClose`, `handleUrlChange`), testes `reexibicao24h.test.ts` e `widgetCampanhaModalReexibicao.test.ts`.

## Dependências e contratos

Identidade estável do host, histórico do servidor e eventos do widget.

## Pontos de atenção

Controle local anônimo e histórico server-side identificado têm escopos diferentes. Não prometer exatamente “uma vez por usuário” sem identidade confiável.

## Limitações / não confirmado

Lógica e testes existem; não foram executados nem consultado banco real.
