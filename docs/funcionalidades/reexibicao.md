# Reexibição e frequência

## Objetivo e escopo

Registrar frequências de campanha e o escopo por usuário/destino. DOC-02, base `a983280`; contexto da revisão em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Backend verifica histórico de visualização, feedback, confirmação e fechamento manual; usuário anônimo depende de `localStorage` em políticas que o especificam. Há `uma_vez_apos_visualizacao`, `ate_responder_ou_confirmar`, `reexibir_apos_dias`, intervalo legado e `reexibir_a_cada_24h`.

## Regras relevantes

- Usuário identificado: servidor é autoritativo para histórico; usuário anônimo usa storage local.
- Para política 24h, o intervalo é ancorado em exibição/fechamento conforme o fluxo, sem polling; reavalia em init/contexto/navegação.
- Fechamento manual não é resposta, confirmação ou evento de negócio. Supressão transitória na mesma URL evita reabertura imediata; política define elegibilidade futura.
- Histórico pode ser escopado pela regra de destino em campanhas com regras múltiplas.
- Confirmação de leitura identificada: lock por campanha+usuário e consulta/criação na mesma transação. Em `reexibir_apos_dias` com intervalo positivo, fora de jornada, reutiliza a confirmação mais recente enquanto a janela bloqueia; depois permite nova confirmação por ciclo. Nas demais políticas, inclusive 24h, reutiliza a confirmação existente. Reenvio sem contexto de jornada não conclui etapa; com contexto válido (CAMP-AUD01), reaproveitar a confirmação conclui a etapa no mesmo lock, sem nova linha e sem duplicar eventos na mesma execução. Contexto inválido responde 400 e reverte.
- Feedback geral identificado reavalia histórico sob lock no mesmo tx da gravação. Isso serializa concorrentes sem proibir novas respostas que a política já permita; QA/always-show e contexto de jornada têm caminhos próprios. Não generalizar a proteção para todos os endpoints de tracking.

## Referências

`server/src/lib/reexibicao.ts`, `reexibicaoHistorico.ts`, `regrasExibicao.ts` e `server/src/controllers/widget.ts` (gravação e reexports de compatibilidade); runtime `web/public/widget.js` (`shownKey`, `wasShown`, `doClose`, `handleUrlChange`); testes `server/src/controllers/reexibicao24h.test.ts`, `feedback24hMultiAba.test.ts` e `server/src/widgetCampanhaModalReexibicao.test.ts`.

## Dependências e contratos

Identidade estável do host, histórico do servidor e eventos do widget.

## Pontos de atenção

Controle local anônimo e histórico server-side identificado têm escopos diferentes. Não prometer exatamente “uma vez por usuário” sem identidade confiável.

## Limitações / não confirmado

Lógica e testes existem; não foram executados nem consultado banco real.
