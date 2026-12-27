# Tours guiados e jornadas

## Objetivo e escopo

Distinguir tours passo a passo de jornadas/checklists. DOC-02, base `a983280`; confirmações operacionais e histórico da revisão em [`../README.md`](../README.md#base-e-escopo).

## Comportamento implementado

Tours têm passos ligados a seletores, ações de avanço, gravação/edição, preview, import/export, eventos e dashboards. Jornadas são centrais/checklists em blocos e etapas, que referenciam tours, campanhas ou links externos e registram progresso.

Tours também expõem dependências e duplicação. Jornadas têm duplicação como cópia inativa (revalida sistema, referências e links HTTPS, sem copiar progresso), preview com token, resultados acumulados e avaliação opcional após conclusão.

## Regras relevantes

- Tour usa segmentação JSON; jornada usa filtros de contexto/domínio próprios.
- Importação/hard delete de tours e hard delete de jornadas têm guardas; DELETE de campanha é inativação.
- Jornada tem `sistema_id` opcional (F04): NULL = todos os sistemas (legadas inalteradas); preenchido = só aparece e só aceita evento (direto, de Tour ou de Campanha) para esse Sistema ATIVO informado/da referência; sistema omitido ou desconhecido só vê jornadas globais; Sistema inativo (soft-delete) esconde a jornada sem torná-la global. Tour/Campanha das etapas precisam ser do mesmo sistema. O vínculo não muda se a jornada já tem eventos (409). Migration `20260926120000_add_sistema_jornada` (aditiva).
- Alterar o sistema de uma jornada exige também que ela esteja inativa e sem eventos; atualização condicionada protege contra mudança concorrente. Não converter sistema inativo em jornada global.
- Progresso de jornada exige usuário identificado e, nos eventos comuns, `execucao_jornada_id` + chave correspondente ao contexto; duplicatas são verificadas contra o evento persistido. Etapas de tour/campanha são concluídas pelos endpoints do conteúdo, não por `etapa_concluida` enviado diretamente. Conclusão de blocos/jornada é sincronizada no servidor. Etapa de campanha com confirmação já feita antes (avulsa ou outra execução) conclui ao confirmar de novo dentro da etapa, sem segunda linha de confirmação ([reexibição](reexibicao.md)); etapas já pendentes não são reprocessadas sozinhas.
- Etapa de campanha no widget (CAMP-AUD02): confirmação, feedback e CTA capturam etapa, execução e conta antes do envio. A resposta atrasada atualiza o progresso em memória só da etapa de origem, na mesma chave pública/sistema/usuário e execução; não fecha nem redesenha outra campanha. Se conta ou execução mudaram, a tela ignora o retorno e o servidor segue autoritativo (estado vem na próxima carga da Central). Essa guarda não cobre conclusão de etapas de tour ou link, nem as respostas de `/jornada/evento`. Ver [widget](widget.md#regras-relevantes).
- `feedback_jornada` tem contrato próprio: opt-in, usuário e conclusão autoritativa; contexto só com valor permitido, chave derivada no servidor. Não altera NPS de campanha nem o funil de progresso.
- Preview: admin com JORNADAS/VISUALIZAR emite token por `POST /api/jornadas/:id/preview-token`; `GET /api/widget/jornadas/preview?token=...` verifica token/tenant/jornada e devolve modo teste. Runtime não envia eventos de progresso nesse modo; token é capacidade temporária de preview, não chave pública de integração.
- Planos podem bloquear recursos/limites de tours e jornadas.

## Proteção do editor (CONS-01A)

Só frontend, nos editores de Tour e Jornada. Aprovado pelo PO; mecânica em [frontend](../arquitetura/frontend.md#proteção-de-saída-dos-editores-cons-01a).

- O formulário pertence a um registro (ou a uma entrada "novo"), usuário, tenant, papel e nível no módulo. Mudou um deles, rascunho, erros e estado de tela são descartados. "+ Novo" abre vazio (com os defaults do sistema).
- Na edição, o formulário só aparece e salva depois da leitura daquele id. Falha mostra erro com "Tentar novamente", sem formulário.
- Há alteração quando o que seria persistido difere do lido ou salvo. Jornada: formulário e pacotes. Tour: corpo do `POST`/`PUT`, sem contar a ordem das regras de segmentação. Aba, seleção, URL do gravador e JSON colado ainda não aplicado não contam.
- Confirmam antes de sair: "+ Novo", busca global, Cancelar, voltar do editor e, no Tour, Guia, Testar tour e Dashboard. Durante salvamento ou criação inline, essas saídas e um segundo envio ficam bloqueados.

## Edição concorrente da Jornada (CONS-02A)

Vale só para `PUT /api/jornadas/:id`. Sem migration: o token é o próprio `atualizado_em`.

**Problema reproduzido** (PG descartável, via HTTP autenticado, informado pelo mentor): dois admins leram a mesma versão; o save antigo recebeu 200, reativou a jornada, substituiu o título, apagou a etapa nova e zerou o vínculo do evento (`SetNull`).

**Contrato**
- `atualizado_em` é opcional no corpo. Só a forma ISO UTC canônica devolvida pela API (`2026-12-27T10:00:00.123Z`); `null` ou outro formato dá 400.
- Token diferente da versão do tenant: 409 `{ codigo: "EDICAO_CONCORRENTE", erro }`, antes das validações de conteúdo. O 409 de troca de sistema não tem esse código.
- A primeira escrita da transação é um update condicional (id, tenant e carimbo), antes de pacotes e etapas. Zero linhas: 404 se a jornada sumiu, senão 409. Falha posterior desfaz tudo, inclusive o carimbo.
- Todo save avança o carimbo (`max(agora, anterior + 1 ms)`), mesmo mudando só etapas; a resposta sai da própria transação.
- **Sem token** (consumidor legado): saves em sequência continuam como antes (o último vence). Só há 409 se outra escrita acontecer durante a própria requisição.
- O token cobre escritas por este `PUT`. Exclusão de Tour/Campanha referenciados não muda o carimbo.

**Editor:** envia o token da carga e o troca só pela resposta de um save. No conflito, o rascunho permanece editável, Salvar fica bloqueado e há "Abrir versão atual em nova aba" e "Descartar e recarregar" (com confirmação; se a leitura falhar, nada é descartado). A recarga tem timeout de 15 s: sem resposta, falha e o rascunho é preservado. Não há sobrescrever nem merge. Se um save for gravado mas a resposta se perder na rede, a nova tentativa acusa conflito.

**Rollout:** enquanto houver instância antiga do servidor, ela aceita `PUT` sem conferir o token. A proteção só vale com todas atualizadas; reverter o código a remove.

Provas: `server/src/lib/edicaoConcorrente.test.ts`, `web/src/utils/edicaoConcorrente.test.ts` e `server/src/controllers/jornadasEdicaoConcorrencia.pgitest.ts` (`CONS02_PG_URL`, banco local descartável).

**Evidência** (validação concluída, confirmada pelo mentor; registrada em 27/12/2026):
- `npm` no server: 2.599 testes. Suíte completa server+web: 3.009/3.009. TypeScript de server e web e build concluídos.
- PG descartável, 9 testes: 20 rodadas simultâneas, sempre um vencedor (200/409); rollback, outro tenant, save sem token e exclusão.
- Reprodução do problema reexecutada: status 409, com título, ativo, etapa e evento de A preservados.
- Navegador real em 390, 820 e 1366 px, com dois admins, sem rolagem horizontal: novo save de A usa o token novo; B é bloqueado com o rascunho intacto; outra aba; cancelar; GET 500 com nova tentativa; novo save de B.

## Resultados e Central

`GET /api/jornadas/:id/resultados` exige JORNADAS/VISUALIZAR e escopo da sessão. Funil acumulado por usuários distintos: abriram, iniciaram, concluíram e interseção de início/conclusão; taxa = iniciaram e concluíram / iniciaram (sem denominador: `null`, UI “n/d”). “Ainda não concluíram” não significa abandono. Conclusões sem início e pacotes removidos são apresentados sem inventar histórico. Avaliação fica separada. PRs #299/#300 são otimizações sem mudança de regras, segundo o mentor (ver índice).

A [Central de Ajuda](../produto/central-ajuda-mvp.md) reutiliza jornadas e tours manuais; documentos/novidades são catálogo independente, não etapas nem eventos de conclusão. O [onboarding interno](widget.md#onboarding-interno-do-painel) reutiliza o motor por uma fronteira autenticada, distinta do embed público e da proposta de onboarding progressivo SaaS.

## Referências

`server/src/controllers/tours.ts`, `jornadas.ts`, `controllers/widget/{tours,jornadas}.ts`; `server/src/lib/jornada{Conclusao,Duplicacao,Resultados,Feedback,PreviewToken}.ts`, `tourContracts.ts`; `server/src/routes/tours.ts`, `jornadas.ts`; models no `schema.prisma`; `web/src/pages/tours/`, `web/src/pages/jornadas/`, `web/public/widget.js`.

## Dependências e contratos

Tours dependem de seletores e navegação SPA do host. Jornadas dependem de IDs válidos de conteúdos referenciados e tracking.

## Pontos de atenção

Runtime de tours e jornadas compartilha o IIFE do widget. Remoção de conteúdo referenciado pode deixar etapa sem alvo, devendo ser sinalizada.

## Limitações / não confirmado

Não foram testadas navegação real, importação browser ou telemetria do sistema cliente.
