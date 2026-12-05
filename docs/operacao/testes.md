# Testes e verificações

## Objetivo e escopo

Documentar estratégia e limites de teste observados no snapshot atualizado.

## Comportamento implementado

Server usa `node:test`, `node:assert/strict`, `tsx --test` e lista explícita em `server/package.json`. Há lógica pura, introspecção estática de RBAC e testes de widget em VM. Widget não passa por TypeScript/build.

## Regras relevantes

- Novo teste do servidor deve ser incluído na lista explícita de `npm test`.
- Teste isolado: `npx tsx --test caminho/arquivo.test.ts` no diretório server.
- Widget: `node --check web/public/widget.js` e loader quando aplicável.
- Antes de executar teste, inspecionar possíveis efeitos externos; não usar DB/serviços reais sem autorização.
- Type-check/build podem gerar artefatos e não são comandos de leitura.

## Referências

`server/package.json`, tsconfigs, `server/src/**/*.test.ts`, `web/src/**/*.test.ts`, `AGENTS.md`.

## Pontos de atenção

Lista explícita pode omitir arquivos. Testes puros/VM não exercitam Prisma/HTTP real, CORS em browser, configuração Asaas/Resend ou pipeline. `web/package.json` não declara runner próprio, apesar de arquivos de teste.

## Limitações / não confirmado

DOC-006 não executou testes, type-check ou syntax checks; não reporta resultado de passagem.
