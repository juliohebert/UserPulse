# Campanhas

## Objetivo e escopo

Descrever ciclo de vida, configuração e métricas conforme controller, schema e widget. Atualização DOC-02 na base `a983280`; origem e estado operacional informados pelo mentor em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Criação, edição, duplicação, reordenação, encerramento, inativação, simulação de elegibilidade, CSV e dashboard. Destinos tela/URL/`data_cy`, prioridades, gatilhos, datas; conteúdo simples/rich text, SCROLL/SLIDES e destaques.

## Regras relevantes

- Status persistido: `RASCUNHO`, `ATIVA`, `INATIVA`. Transições `RASCUNHO→ATIVA`, `ATIVA→INATIVA`, `INATIVA→ATIVA`.
- `DELETE /api/campanhas/:id` inativa; `POST /:id/encerrar` ajusta vigência sem trocar status.
- `ativo` é legado/compatibilidade; `status` é fonte do ciclo de vida.
- Datas de vigência não criam status separado `agendada`/`encerrada`.
- Regras/conteúdo novos coexistem com campos legados para compatibilidade.
- Leitura/CSV/simulação exigem CAMPANHAS/VISUALIZAR; escrita exige `requireEscritaConteudo('CAMPANHAS')`, sensível à personalização por módulo. A simulação usa POST, mas não escreve. Reordenação recebe o grupo concorrente inteiro, não todos os IDs do tenant.
- Tenant vem da sessão no admin; limites/status e bloqueio operacional são camadas adicionais (incluindo leitura quando aplicável), não substituídas por esconder botões.

## Alterações não salvas no editor (UXR-01, etapa 1)

Proteção **parcial**, só no frontend (`CampanhaForm.tsx`); sem autosave ou rascunho local.

- Base de comparação: campanha carregada (edição) ou formulário inicial com o sistema padrão (nova). Sem base durante carga ou erro. A reordenação de prioridade, já persistida, atualiza a base.
- "Descartar alterações" (edição) e "Limpar" (nova) restauram a base, com confirmação; ficam desabilitados sem alterações. Não chamam a API.
- Com alterações, "Ver outras campanhas" e os três atalhos "Gerenciar sistemas" pedem confirmação; fechar/recarregar usa o aviso do navegador, que pode não aparecer em alguns dispositivos. Durante o salvamento essas saídas internas ficam bloqueadas.
- **Sem proteção:** menu lateral, topo, logout, voltar/avançar e demais navegações internas (fase posterior).
- O destino só é limpo automaticamente quando o catálogo o tem em outro sistema e não no atual; a ordem dos itens não interfere (`destinoPertenceAOutroSistema`).
- **Evidência posterior à correção dessa limpeza:** 352 testes web e build passaram. No Chrome, com dados fictícios (390/820/1366, edição e nova), foram confirmados: confirmação, Escape, sair sem salvar, `beforeunload` (evento cancelado só com alterações), restauração e a colisão de destino no catálogo, revertida ao final (`CATALOGO DUPLO true false`).
- **Prova extra, só em desktop:** texto rico e segmentação restaurados; "Gerenciar sistemas" cancelado; erro ao salvar preserva a edição, sucesso navega e a saída fica bloqueada durante o salvamento; o preenchimento assíncrono do padrão preserva a edição.
- **Limite da prova:** nem todas as variantes foram testadas.

## Eventos e avaliações

- `/api/widget/evento` registra eventos de campanha; `visualizacao`, clique CTA, interação de badge, dispensa e fechamento manual têm semânticas distintas. Rascunho/início futuro recusam gravação; campanha inativa/vencida só admite os fluxos com prova de exibição anterior previstos em `lib/campanhaGravacao.ts`. Evento sem essa prova pode retornar sucesso silencioso sem persistir; não interpretar todo HTTP 201 como nova linha.
- `/api/widget/eventos` registra evento de negócio do usuário (`track`) com tenant+sistema+usuário; não é visualização da campanha. A deduplicação por consulta dos últimos 5 segundos não é garantia atômica contra concorrência. Chave inválida produz no-op silencioso.
- Feedback geral NPS/CSAT, utilidade de destaque, confirmação de leitura e conclusão por evento têm endpoints próprios. Feedback identificado revalida histórico sob lock na transação; confirmação tem tratamento por ciclo em [reexibição](reexibicao.md). Não há uma garantia única de idempotência para todos os eventos.
- Clique CTA, resposta, confirmação ou evento configurado podem concluir etapa de jornada, validando tenant, referência e contexto na mesma transação. O cliente não conclui diretamente etapa de tour/campanha pelo endpoint genérico da jornada.
- A [régua](../produto/regua-pos-feedback.md) pode enfileirar follow-up no mesmo tx do feedback elegível quando habilitada; resposta complementar fica separada e não altera NPS original. PATCH de telefone exige token específico de curta duração/uso único, não só UUID do feedback.

## Referências

`server/src/controllers/campanhas.ts`, `server/src/routes/campanhas.ts`, `server/src/controllers/widget.ts`, `server/src/lib/{regrasExibicao,campanhaGravacao,jornadaConclusao,feedbackTelefoneToken}.ts`, schema `Campanha`, `CampanhaRegraExibicao`, `CampanhaConteudoItem`, `CampanhaDestaqueItem`; `web/src/pages/campanhas/`; runtime `web/public/widget.js`.

## Dependências e contratos

Widget consome `/api/widget/campanha` e `/api/widget/candidatas`; eventos/feedback alimentam dashboard e CSV.

## Pontos de atenção

Atualizar `web/src/types.ts`, widget, preview e testes em alterações de payload. SCROLL/SLIDES têm runtime; tracking por clique em conteúdo não implica métrica de visualização por item.

## Limitações / não confirmado

Suporte de cada campo varia por tipo de campanha. Não houve validação de navegador/queries reais nesta consolidação.
