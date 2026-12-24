# Régua pós-feedback multicanal (REG-02: núcleo e modelo)

Status: SÓ modelo + regra pura. Nada é montado em rotas, feedback ou widget; nada dispara; sem provider, e-mail ou WhatsApp.
Código: `server/src/lib/reguaFeedback.ts` (puro) · modelos `ReguaFeedbackRegra` e `ReguaFeedbackEntrega` (migration `20260921120000_add_regua_feedback`, aditiva).

## 1. Sequência de sprints

REG-03 config (API+UI) → REG-04 enqueue transacional no gravar-feedback → REG-05 in-app → REG-06 e-mail → REG-07 WhatsApp → REG-08 indicadores.
Cada canal é independente: nenhuma entrega chama provider de outro canal, e a campanha não conhece a entrega.

## 2. Regra (por campanha NPS)

- Notas inteiras 0–10, faixa `nota_min..nota_max`; público `SEM_OBSERVACAO` (padrão) ou `TODOS_DA_FAIXA`; mensagem em texto simples (1–500, sem HTML/controle).
- Atraso 0–7 dias (padrão 60 min); validade 1–720 h (padrão 168 h); tentativas 1–3 (**padrão 1; máximo conservador 3**); retentativa só após 60 min e nunca além da validade.
- `prioridade` 0–1000 (padrão 100). Sobreposição: UMA abordagem por feedback, escolha determinística: maior prioridade → regra mais antiga → menor id. `unique(feedback_id)` na entrega garante uma só, mesmo com enqueue concorrente (`INSERT … ON CONFLICT DO NOTHING`).
- Status padrão `RASCUNHO` (`ATIVA`, `PAUSADA`). Um canal por regra na v1 (`IN_APP`, `EMAIL`, `WHATSAPP`); fallback/sequência entre canais é futuro e, quando existir, será "próximo canal só se o anterior expirou sem resposta" (nunca envio triplo).
- Canais externos: o banco valida só o enum (sem CHECK status⇒canal, para não exigir DDL a cada canal). A **capacidade do canal** é regra de serviço, fail-closed (`canalAtivavel`, padrão só `IN_APP`): EMAIL/WHATSAPP só ativam por API/entrega com provider configurado **e** consentimento confirmado e contato **verificado no servidor**. E-mail/telefone vindo do browser (widget) nunca é autoridade. Nenhum nome/e-mail/telefone é guardado nestas tabelas.

## 3. Entrega (registro por feedback)

- Criada na MESMA transação do `feedback.create` (REG-04), só se `selecionarRegra` escolher uma regra; sem varredura de usuários/campanhas.
- Identidade in-app = tenant + `sistema` + `usuario_id` (ambos não vazios; `sistema` copiado de `Feedback.sistema`, NOT NULL). O A5 não prova identidade externamente.
- Snapshot na criação: canal, `publico`, mensagem, `max_tentativas`, `regra_versao`, `sistema`. A decisão (`situacaoEntrega`) lê o `publico` da entrega, nunca o filtro editado da regra.
- Retentativa: `ENTREGUE` sem resposta pode ser reentregue enquanto houver tentativas e validade (`ENTREGAVEL` após `disponivel_em` reprogramado). `ESGOTADA` = não entregar de novo, mas a resposta continua aceita até `expira_em` (`aceitaResposta`); só a validade expira a entrega.
- **Entrega real ≠ consulta.** Ser "entregável" é só elegibilidade. Exibição/envio só conta (`tentativas`, `primeira_entrega_em`, `ENTREGUE`) após CONFIRMAÇÃO real. Desenho para REG-04/05, a fechar ANTES de ligar qualquer runtime (sem campo especulativo agora): reserva com lease (claim atômico `UPDATE … WHERE estado/tentativas/disponível` com prazo curto para sobreviver a crash de worker/aba) e confirmação pelo widget (ou pelo provider no externo) que consolida a entrega. O estado de claim será definido nesse desenho (pode exigir coluna aditiva na época). Editar a regra não muda o que já foi enfileirado (a edição de conteúdo incrementa `versao`).
- **Pausar** impede entrega por LEITURA do status da regra (`situacaoEntrega` → `PAUSADA`); sem UPDATE em massa. Reativar retoma as pendentes ainda dentro da validade.
- Tempo: `disponivel_em` = resposta + atraso (agendada); `primeira_entrega_em` = quando o usuário de fato viu (voltou ao sistema) — campos distintos. `expira_em` = disponível + validade; expiração é idempotente (marcar `EXPIRADO` quando lida vencida), sem cron.
- `SEM_OBSERVACAO`: se o usuário comentar depois (observação posterior na campanha), a entrega é cancelada na leitura (`CANCELAR_COM_OBSERVACAO`).
- Resposta complementar em `resposta_texto` (≤2000) da própria entrega: **separada do Feedback original**, não altera NPS/métricas; o usuário nunca vê notas anteriores.
- Sem PII de contato copiada. Só `usuario_id` (identificados). Anônimo (sem `usuario_id`) nunca gera entrega, nem in-app.
- Estados: `PENDENTE → ENTREGUE → RESPONDIDO`, ou `EXPIRADO`/`CANCELADO`.

## 4. Integridade e índices

- Entrega → regra por chave composta `(regra_id, tenant_id)` (unique `(id, tenant_id)` só na tabela NOVA): a entrega não pode ter tenant diferente da regra. Entrega → `feedbacks` FK com `ON DELETE CASCADE` (apagar o feedback apaga o follow-up; histórico segue a FK). Regra → campanha `CASCADE`.
- Invariantes validadas na aplicação (não dá para impor sem indexar tabela antiga, decisão deliberada): regra.tenant == campanha.tenant (REG-03) e `usuario_id`/campanha da entrega == do feedback (REG-04, mesma transação). Nenhum índice novo em `campanhas`/`feedbacks`.
- Índices: regra `(campanha_id, status)` (busca no enqueue, 1 consulta por feedback) e `(tenant_id, campanha_id)` (listagem admin); entrega `(canal, estado, disponivel_em)` (fila "devida" para worker multitenant, REG-06/07; tenant só como filtro quando preciso), `(tenant_id, sistema, usuario_id, estado, disponivel_em)` (in-app por identidade, REG-05) e `(regra_id)` (cascata/relatórios).
- CHECKs: faixa, limites, enums (regra e entrega), `publico`, mensagem, usuário e sistema não vazios, tentativas ≤ máximo, janela `expira > disponível`, e resposta: `RESPONDIDO` exige horário e texto não vazio (trim, ≤2000); qualquer outro estado não tem texto nem horário. Nada disso toca NPS.

## 5. In-app (REG-05) e limites

- Só identidade já existente (tenant + sistema + `usuario_id` identificado). **A5**: o limite de exibição simultânea/ordem do widget continua valendo; a régua entra como candidata e não muda regras atuais. Caminho quente do widget: nenhuma consulta nova nesta etapa; REG-05 deve decidir entre reaproveitar a consulta de candidatas já feita (preferido) ou um endpoint próprio chamado só no retorno do usuário.
- Pico: o custo extra por resposta é uma leitura indexada das regras da campanha e um INSERT; retenção das entregas vencidas por limpeza em lote futura (REG-08), sem cron pesado.

## 6. Decisões em aberto (recomendação)

Pendentes de aprovação do PO (nada é apagado até decidir):
1. Política de retenção das entregas finalizadas (sugestão: 90 dias; hoje não há limpeza).
2. Texto ao usuário "por que estou vendo isto" (sugestão: copy fixa neutra, sem citar a nota).
3. Fallback/sequência entre canais (sugestão: adiar até REG-06/07 estarem estáveis).

## 7. Testes

Unitários da regra pura (`src/lib/reguaFeedback.test.ts`). Concorrência/SQL (enqueue sob 20 POSTs, CHECKs, chave composta) serão prova PG dirigida em REG-04, não aqui.
