# Auditoria da primeira campanha

## Objetivo e escopo

Avaliar o percurso do ADMIN e do integrador até a primeira campanha em funcionamento, distinguindo configuração, integração, elegibilidade e exibição. Base `origin/main` SHA `f00247afdd5862fa4a3fb08726476ed4911da3f`; leitura estática sem executar aplicação, request, DB ou host.

## Percurso encontrado

1. **Começo no painel:** `web/src/pages/Dashboard.tsx` apresenta “Vamos começar” quando não existem campanhas nem tours; oferece “Criar campanha”, “Criar tour guiado” e “Ver integração”. A condição `isEmpty` deixa de valer após existir conteúdo, sem depender da instalação do widget.
2. **Configuração:** ADMIN (ou papel com permissão `GERENCIAR` de CAMPANHAS) cria a campanha, define sistema/destino, gatilho, conteúdo, período, segmentação e política de reexibição. Campanha nova é rascunho até publicação explícita. O dashboard expõe ações rápidas e integrações em áreas distintas.
3. **Pré-visualização:** `/campanhas/:id/preview` simula aparência/conteúdo no painel e declara que não registra feedback. Pode testar interações simuladas e mostra resumo/código de integração. Não roda no DOM real do host.
4. **Diagnóstico de elegibilidade:** formulário da prévia envia sistema, tela/URL, evento, usuário e critérios de contexto preenchidos manualmente a `POST /api/campanhas/:id/testar-elegibilidade`. Resposta detalha bloqueios/avisos, histórico e concorrência/prioridade. O controller consulta campanha do tenant autenticado e histórico; não persiste evento de ativação. Regras `data-cy` dependem do DOM e são declaradas não verificáveis pelo painel.
5. **Integração:** `Integracao.tsx` apresenta loader, `UserPulse.init()`, public key, identidade/contexto, updateContext e track. O integrador precisa adaptar placeholders e localizar os pontos de ciclo de vida do sistema hospedeiro. Não há confirmação do host no painel.
6. **Execução:** widget solicita campanhas candidatas e aplica lógica cliente/runtime (incluindo modo, contexto, histórico, fila/prioridade e renderização). Requisição de candidatas não é impressão. Ao atingir o caminho de renderização, envia `visualizacao` a `/api/widget/evento`; depois, eventos separados podem registrar clique/dispensa/fechamento e feedback/confirmacao.
7. **Resultado:** dashboard de campanhas e relatórios exibem contagens de feedback/interações existentes. Não há indicador de integração conectada nem prova geral de que uma campanha publicada foi renderizada no host.

## Estados que não devem ser fundidos

| Estado | Evidência atual | Leitura correta | Próxima informação útil |
|---|---|---|---|
| Configuração | Sistema/campanha presentes, campanha RASCUNHO/ATIVA, regras e conteúdo no painel. | Configurada/publicada não significa integrada. | Checklist de campos e ação para corrigir validação; status de publicação/vigência. |
| Integração | Snippet e chave apresentados; init e logs debug locais no browser do host. | Código mostrado ou init local não equivale a conexão persistida pelo UserPulse. | Diagnóstico local de versão, public key mascarada/tenant reconhecido, sistema e endpoint alcançável, com última tentativa/resultado se coleta for aprovada. |
| Elegibilidade | Diagnóstico manual no painel; decisões locais do widget observáveis em debug. | Elegível quer dizer que os critérios avaliados passaram para um contexto; não prova renderização. Há limites para `data-cy` e estado do host. | Mostrar regra avaliada e origem dos valores; diferenciar teste manual vs decisão de runtime. |
| Exibição | `EventoCampanha.visualizacao` persistido pelo endpoint público no caminho de renderização. | Melhor proxy existente de exibição, não confirmação visual/atenção com recibo, nem usuário único garantido. | Mostrar data, campanha, contexto não sensível e ressalva de que depende do envio cliente-side. |
| Resultado/interação | Feedback, confirmação e eventos de CTA/dispensa/fechamento. | Ação subsequente, com denominadores diferentes. | Métricas separadas por evento e campanha, sem misturar com views ou eventos `track()` do host. |

## Eventos e dados existentes

`EventoCampanha` permite contar `visualizacao`, `clique_cta`, `interacao_badge`, `dispensa` e `fechamento_manual`, por campanha e tempo, com `usuario_id` opcional, sistema/tela e dados de contexto. `Feedback` e `ConfirmacaoLeitura` indicam interação; `EventoUsuario` contém `track(evento)` reportado pelo host. Rotas de busca de candidatas/slug e consulta de configuração não geram, por si, evento persistido de carregamento ou elegibilidade.

`visualizacao` é enviado pelo widget em ramificações de renderização efetiva, e é por isso sinal melhor que uma request de candidatas. Continua sendo evento client-side: falha de rede pode omiti-lo; cliente modificado pode em princípio forjá-lo; sem identidade, não representa pessoa única. Para “exposição observada” usar contagem de eventos; deduplicação/unique reach exige definição de identidade, janela e privacidade.

## Atritos e recomendações candidatas

- O dashboard incentiva primeiro a campanha antes da integração, embora a instalação seja dependência técnica do valor. Reaproveitar o bloco “Vamos começar” como ponto de entrada persistente até o primeiro marco real, sem bloquear criação nem forçar ordem.
- Preview é claro quanto ao feedback simulado, mas é fácil confundir testar apresentação, testar elegibilidade e provar integração. Preservar rótulos próprios e explicar escopo/limites junto ao resultado.
- Teste de elegibilidade manual não reaproveita necessariamente payload real; oferecer meios para comparar os nomes/valores configurados com o ambiente real sem capturar dados sensíveis.
- `data-cy` precisa de inspeção no host; declarar como verificação pelo integrador, não um bloqueio de publicação no painel.
- Persistência e telemetria de init/elegibilidade real são lacunas, não eventos atualmente disponíveis. Propor separadamente com minimização de dados, rate limit, tenant attribution e opt-in/retention definidos.
- Relatórios devem chamar `visualizacao` de “exibições registradas”/“visualizações registradas” e não prometer entrega comprovada.

## Limitações

Não validado em um host real, não medido com tenants, nem observado por browser. O debug atual é local e não foi tratado como analytics persistente. Ver [`auditoria-ativacao.md`](auditoria-ativacao.md) e [`proposta-onboarding.md`](proposta-onboarding.md).
