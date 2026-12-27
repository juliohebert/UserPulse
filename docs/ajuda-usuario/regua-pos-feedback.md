# Configurar a régua pós-feedback e conhecer seus limites

**Categoria:** Feedback e indicadores  
**Para quem:** pessoas com permissão própria para gerenciar Régua pós-feedback.  
**Versão:** 1.2 · 27/12/2026

A régua prepara um pedido de comentário complementar após uma resposta NPS. Por exemplo, pode pedir mais detalhes a quem deu uma nota baixa e não escreveu uma observação.

**Configurar não significa enviar.** Confira o aviso de disponibilidade no topo da tela. Sem canal disponível, as regras só podem ser preparadas como rascunho ou pausadas. E-mail e WhatsApp não estão disponíveis para ativação neste fluxo.

## Criar uma regra em rascunho

1. Abra **Régua pós-feedback** no menu.
2. Leia **Ativação neste ambiente**.
3. Clique em **Nova regra**.
4. Escolha **Campanha NPS**. A campanha precisa ter feedback habilitado.
5. Em **Quem recebe**, escolha o público oferecido pela tela: pessoas sem observação ou todas as pessoas da faixa.
6. Preencha **Nota mínima (0–10)** e **Nota máxima (0–10)**.
7. Escreva **Mensagem para a pessoa**, em texto simples, com até 500 caracteres.
8. Confira **Canal**, **Aguardar antes de exibir (minutos)**, **Validade (horas)**, **Máximo de tentativas** e **Prioridade**.
9. Clique em **Salvar como rascunho**. Novas regras sempre começam assim.

**Exemplo fictício:** notas de 0 a 6, público sem observação, mensagem “O que podemos melhorar na sua experiência?”, espera de 60 minutos, validade de 168 horas e uma tentativa. Esse exemplo é uma configuração, não uma promessa de envio.

## Ativar ou pausar

Somente quando o canal estiver disponível e a utilização tiver sido combinada com sua equipe, abra **Editar**, confira **Situação**, escolha **Ativa** e salve. Se Ativa estiver indisponível, não há ativação por essa tela naquele canal e ambiente.

Use **Pausar** para interromper novas exibições da regra e confirme a ação. Pausar preserva o histórico; não cancela automaticamente tudo o que já foi agendado. Uma mensagem já exibida pode continuar aceitando resposta enquanto estiver válida.

## Limites que precisam ser considerados

| Campo | Limite |
|---|---|
| Notas | Inteiros entre 0 e 10, com mínimo menor ou igual ao máximo. |
| Espera | 0 a 10.080 minutos, até 7 dias. |
| Validade | 1 a 720 horas. |
| Tentativas | 1 a 3; padrão de uma tentativa. |
| Prioridade | 0 a 1.000; a maior tem preferência. |

Quando habilitada, a abordagem dentro do sistema depende da identificação da pessoa, de sua elegibilidade e de uma oportunidade de exibição. Não é disparo imediato garantido: a pessoa precisa estar usando o sistema dentro do prazo válido. Uma nova tentativa respeita intervalo mínimo de 60 minutos e a validade.

Se várias regras corresponderem ao mesmo feedback, uma única abordagem é escolhida. Não espere uma mensagem de cada regra. Novas regras não fazem uma busca retroativa por todas as notas antigas. Respostas dadas dentro de jornadas não geram esse acompanhamento.

## Consultar resultados

Na regra, use **Resultados** e, se necessário, **Atualizar**.

- **Agendadas (total):** total do acompanhamento registrado.
- **Aguardando exibição:** ainda não apresentadas e válidas.
- **Aguardando resposta:** já apresentadas e ainda válidas.
- **Respondidas**, **Expiradas** e **Canceladas:** situações do acompanhamento.
- **Exibidas (acumulado)** e **Esgotadas:** recortes sobrepostos; não devem ser somados ao total.

“Esgotadas” significa que o limite de exibições foi usado; a pessoa ainda pode responder até terminar a validade. Consulte os comentários em **Respostas** e use **Carregar mais** quando disponível.

O comentário complementar fica separado do feedback inicial e **não muda o NPS original**. A régua não abre um ticket nem promete contato externo.

Se um envio de configuração ficar sem confirmação, use **Conferir resultado** ou **Conferir lista**, conforme a tela, antes de tentar novamente. Veja [Feedback com NPS](feedback-nps.md) e [Permissões](permissoes.md).
