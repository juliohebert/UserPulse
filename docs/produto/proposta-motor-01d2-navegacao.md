# MOTOR-01D2 — ida e volta entre telas (PROPOSTA histórica)

Escrita sobre `516fb1a` (#370) + MOTOR-01D1. Não é contrato nem autorização.

**Situação em 29/12/2026:** implementada sobre #375 na branch `feat/motor01d2-navegacao`, sem publicação e com gate desligado por padrão. Vale o [contrato](../integracoes/contratos-widget.md#passo-de-navegação-motor-01d2); o texto abaixo fica como registro. Diferenças: não há campo `tipo` (a forma da `rota` basta); rota indeterminada é `null` e **não é publicável** (não há continuação manual); o passo de navegação não tem "Pular passo"; prazo de 10 min; Jornada entrou no primeiro recorte e é omitida inteira para widget sem `cap=nav1`. Mentor/PO devem confirmar essas escolhas.

**Objetivo:** o autor grava navegando (inclusive voltando) e o tour acompanha a pessoa pelas mesmas telas, sem CSS nem regras. O widget nunca navega nem clica por ninguém.

## Passo de navegação

Campo novo e opcional no passo, nulo nos tours atuais (exige migration autorizada):

```json
{ "navegacao": { "v": 1, "tipo": "caminho" | "hash", "rota": "/pacientes/agenda" } }
```

- O passo pede a ida ("Abra a Agenda para continuar"); o alvo destacado (menu, link) é opcional. Quem age é a pessoa, inclusive com "voltar" do navegador.
- **Concluído só com duas provas:** a rota atual corresponde **e** o alvo do passo seguinte está visível. Sem alvo seguinte, só botão manual.
- "Voltar" não é um tipo à parte nem é deduzido: é um passo cuja rota é a da tela de destino.
- O gravador **sugere** o passo quando há clique gravado seguido de mudança de rota; o autor confirma ou remove na revisão. Navegação por endereço digitado ou voltar não gera sugestão com alvo.

## Rota e privacidade

- Comparação nova, por segmentos inteiros e igualdade (`/agenda` não casa `/agendamentos` nem `/agenda/123`). `url_contem` e gatilhos atuais não mudam.
- Só caminho estático completo com o vocabulário fechado do gravador; sem query, ID, origem ou texto do host. Caminho dinâmico ou ambíguo: sem rota; o passo fica manual.
- Nenhum evento, log ou request novo leva URL ou rota visitada. A verificação é local.
- Com essa comparação, app com hash na raiz (`/#/agenda`), que o D1 deixa em branco, pode receber sugestão exata.

## Estados

| Situação | Comportamento |
|---|---|
| Rota errada | Mantém o passo, mostra a instrução; "Pular passo" e "Fechar". Sem redirecionar |
| Rota certa, alvo ausente | Espera limitada atual (~18 s) e então "Pular passo"/"Concluir" manual |
| Voltar/avançar do navegador | Reavalia o passo atual; não retrocede nem avança o índice sozinho |
| "Voltar" no balão | Muda só o passo mostrado; se a tela não é a dele, mostra a instrução de ida |
| Reload ou carga completa | Retoma pela continuação da aba, com o mesmo dono, após nova consulta ao servidor |
| Expiração | Continuação atual vale 60 s, curto para uma pessoa navegar. **Decisão do PO:** prazo do passo de navegação (sugestão: 10 min, só nele). Vencido, o tour não retoma nem conclui |
| Logout, troca de usuário, tenant ou sistema | Descarta, como hoje |

## Compatibilidade

- Tours sem `navegacao`: nada muda.
- Widget antigo ignoraria o campo e mostraria o passo seguinte na tela errada. Portanto o widget novo declara a capacidade (`cap=nav1`) e o servidor **não entrega** tour com navegação a quem não declara: listagem de candidatos, `GET /tour` por slug e tour embutido em Jornada. Versão `v` desconhecida: mesmo tratamento.
- Painel: editor, `types.ts`, validação (`validarPassos`), duplicação, importação/exportação (`userpulse.tour.v1` sem o campo continua válido; com ele, versão nova), rascunho de prévia/gravador e métricas do passo.
- Widget em cache: publicar servidor antes de permitir salvar o campo.

## Casos de prova

1. Caminho e hash router: ida por link, volta pelo navegador, ida repetida à mesma tela.
2. Rota parecida (`/agendamentos`), com ID ou query: não conclui.
3. Rota certa sem alvo; alvo visível em rota errada.
4. Reload e carga completa dentro e fora do prazo; duas abas.
5. Widget antigo e tour novo; widget novo e tour antigo; Jornada com etapa de tour.
6. Prévia e gravador: nenhum evento real, nenhum clique sintético, nenhuma URL persistida ou enviada.
7. Tenant cruzado e tour de outro sistema.

## A decidir antes de implementar

PO: prazo da continuação; se "Pular passo" vale para navegação obrigatória; se Jornada entra no primeiro recorte. Mentor: migration, forma da capacidade e ordem de publicação.
