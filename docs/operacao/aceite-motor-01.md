# Aceite do motor de Tours e Jornadas — MOTOR-ACEITE-01

Validação do pacote #364–373 em 29/12/2026, base GitHub `5203a1772b0faf52e05498b497f7e68e4f9aed43`. Não é homologação de produção.

## Como reproduzir

Na raiz do projeto, com as dependências locais já instaladas e Chrome/Chromium disponível:

```sh
node web/scripts/motor-aceite01-browser.mjs
```

O teste usa o painel React/Vite real, o widget real, host e APIs fictícios em loopback. O validador de passos do servidor é real, com Prisma e guardas substituídos. Não usa `.env`, banco, credencial, cliente, dados reais ou serviço externo. A origem externa de fonte foi bloqueada no navegador. O código de saída é 0 quando os seis casos passam, 1 em falha, 2 se indisponível. A prova da limitação no último caso não significa que esse recurso funcione.

## Matriz executada

| Cenário | Resultado |
|---|---|
| Gravar por clique, preencher campo fictício, abrir outra tela e retornar pelo botão do próprio host; revisar, copiar e colar, salvar seis passos na API simulada | Aprovado |
| Valor digitado e dados do host não são incluídos nos pedidos de gravação/edição; prévia e gravação não são uso real | Aprovado |
| Abrir prévia pelo botão Testar tour; avançar pelo balão sem acionar o host nem registrar eventos reais | Aprovado |
| Associar o tour salvo em uma Jornada, ativar e salvar no servidor simulado | Aprovado |
| Abrir a Jornada no host e seguir até o último passo por cliques reais da pessoa, sem ações automáticas | Aprovado |
| Gravar retorno pela navegação do próprio navegador: passo seguinte fica sem alvo na outra tela, com tentativa/pular/voltar, e não há avanço automático | Limitação demonstrada e esperada na versão atual |

Resultado do teste: **6/6 casos conforme a expectativa**, incluindo a caracterização explícita da limitação. O fluxo baseado em botão de retorno do host funciona; ainda não existe passo de navegação explícito no contrato para o retorno pelo navegador. Ver [proposta D2](../produto/proposta-motor-01d2-navegacao.md).

Evidência complementar do pacote: 2.981 testes da suíte, 18/18 provas do editor leigo e 21/21 regressões de interface em três larguras, 16/16 provas de navegação/layout, 25/25 regressões do motor e builds de servidor e web. Os testes são isolados e não substituem homologação de ambiente real.

## MOTOR-01D2: sexto caso reescrito

O resultado acima vale para a versão anterior. Na branch `feat/motor01d2-navegacao`, o sexto caso passou a exigir sucesso: o passo de navegação espera sem avançar, sobrevive a um reload e segue depois do Voltar do navegador. Os casos 1, 3 e 5 passaram a ter sete passos, porque o botão "Voltar ao início" do host fictício usa `history.back()`. O mentor informou 6/6 na revisão v2; o painel mudou depois e o executor não rodou o script. O script complementar `web/scripts/motor-nav01d2-browser.mjs` ainda não foi executado. [Provas](../integracoes/contratos-widget.md#provas-motor-01d2).

## Avanço obrigatório: casos da prévia e da Jornada revistos

A linha "avançar pelo balão" da tabela vale para a versão anterior. Em `fix/tour-avanco-obrigatorio`, "Testar tour" é teste real: passo de interação não mostra "Próximo" e só o clique da pessoa no host avança, sem evento. O caso da Jornada também confere o bloqueio antes da ação e depois de "Voltar". Execução pendente. [Registro](../tour-avanco-obrigatorio-2026-12-31.md).

## Pontos para próximo recorte

- Navegação explícita de ida e volta, com correspondência de destino segura, compatibilidade com widgets antigos e comportamento de timeout/pular definidos antes da implementação.
- Alvo único em runtime quando o elemento passa a ser duplicado após a gravação, sem quebrar tours antigos; rejeitada convenção escondida em CSS.
- Melhorar largura do editor de passos em desktop intermediário, revisar contenção de campos na revisão do gravador; facilitar a escolha do tipo da primeira etapa da Jornada (hoje o primeiro pacote é iniciado com etapa de link vazia).

Sem deploy nesta prova; o pacote de produto permanece separado da decisão de publicação.
