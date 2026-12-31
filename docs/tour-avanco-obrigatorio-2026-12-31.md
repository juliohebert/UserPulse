# Avanço obrigatório nos tours (2026-12-31)

**Relato do PO:** Jornada ativa no Clinic TESTES. Passo 1 (`ao_clicar` em `btn-novo-agendamento`) avançou por "Próximo" sem o clique; o passo 2 ficou em "Aguardando próximo elemento".

**Causa (leitura de código):** o rodapé só retirava "Próximo" com `acao_ao_avancar: clicar_elemento`, e mesmo assim oferecia "Pular passo". Os modos `ao_clicar`, `ao_alterar_valor` e de confirmação mantinham o botão, também no estado de espera.

**Correção:** somente `web/public/widget.js`, sem dados, schema ou backend. Regra em [contratos do widget](integracoes/contratos-widget.md), item "Interação obrigatória". Base `d8692ce`, branch `fix/tour-avanco-obrigatorio`.

**Mudanças de comportamento a aprovar**
- Teste real, prévia de usuário final e teste de Jornada deixam de ter botão de simulação em passo de interação (antes havia, desde #419). Só a revisão do gravador e "Testar passo" simulam.
- "Pular passo"/"Pular este passo" saem dos passos de interação. Se o alvo não existir, restam Tentar novamente, Voltar e encerrar.

**Riscos**
- Depois de "Voltar", a ação precisa ser refeita. Em `ao_alterar_valor`, escolher de novo o mesmo valor pode não emitir `change`.
- `ao_alterar_valor` em componente com campo interno que não emite `input`/`change` fica sem "Próximo".
- `ao_sumir_elemento` revisitado com o item já ausente não libera "Próximo".

**Verificação informada pelo mentor:** servidor 3285/3285; `motor01-browser.mjs` 25/25; `motor01c3-browser.mjs` aprovado; `motor-aceite01-browser.mjs` 5/6, porque o caso "Testar tour" ainda esperava "Próximo" (semântica da #419, corrigida aqui). O executor não teve acesso ao log.

**Fixture atualizado depois disso, ainda não executado:** `motor-aceite01-browser.mjs` passou a exigir, no "Testar tour" e na Jornada, ausência de "Próximo"/"Concluir" antes da ação, inclusive após tentativa por teclado; na Jornada, também "Voltar" pedindo a ação de novo, refeita por toque emulado. Pendentes:

```
node web/scripts/motor-aceite01-browser.mjs
node web/scripts/tour-popup-browser.mjs
```

`tour-popup-browser.mjs` não mudou: usa só passos manuais, que mantêm "Próximo". Sem homologação em navegador ou no host real. Sem commit, push ou publicação.
