# Proposta de onboarding progressivo

## Objetivo

Propor evolução incremental da ativação sem tornar wizard obrigatório, impedir uso do produto ou assumir que uma chamada ao widget equivale à exibição. É uma proposta para decisão do PO, não requisito aprovado.

## Princípios

- Reaproveitar o estado vazio “Vamos começar” do dashboard como primeira superfície, em vez de criar um fluxo separado que substitua a página.
- Manter ações acessíveis e opcionais; cliente pode configurar conteúdo antes/depois de integrar.
- Exibir estado baseado em evidência com origem e limitações; separar confirmado, informado pelo usuário e ainda não verificado.
- Só chamar campanha de exibida quando houver `EventoCampanha.visualizacao`; mesmo assim usar “registrada/observada”, não garantia de entrega/atenção.
- Oferecer contexto específico a ADMIN e integrador/desenvolvedor, sem duplicar passos nem armazenar payloads sensíveis.
- Medir cada etapa e abandono com eventos mínimos, documentados, escopados por tenant e sujeitos à revisão de privacidade/segurança.

## Reuso do dashboard

### Estado sem conteúdo

Preservar título, explicação e CTA atual. Tornar o bloco uma lista compacta de marcos opcionais, incluindo “Criar primeira campanha” e “Configurar integração”, com linguagem que deixe claro que são caminhos possíveis. Um usuário sem permissão de escrita recebe orientação para pedir acesso, sem CTA que leve a ação bloqueada.

### Estado com conteúdo, sem primeira visualização registrada

Não esconder a orientação só porque existe campanha ou tour. Reusar o mesmo card numa variante discreta “Ative a primeira campanha”, com link para integração, lista de campanhas/publicação e um “Como verificar” para integrador. Estado “ainda sem visualização registrada” deve dizer exatamente isso, sem afirmar widget desconectado: ausência de evento também pode ser tráfego inexistente, evento não enviado ou contexto nunca elegível.

### Depois da primeira visualização registrada

Trocar o CTA por resumo do marco com campanha/data e ações úteis (ver relatório, criar campanha). Exibir ressalva “visualização registrada pelo widget; não confirma leitura”. Não exigir feedback como condição de conclusão.

### Persistência

Preferir derivar progresso dos dados já existentes (campanha/status e eventos) quando semanticamente suficiente. Se um marco não tem fonte confiável, mostrar “não verificado”/ação de diagnóstico; não persistir um falso estado concluído. Um estado dismissível pode ser avaliado depois, com escopo tenant/usuário e sem sobrepor fatos calculados. Não criar flag de “onboarding concluído” que impeça retomar etapas relevantes.

## Experiência por público

| Público | Necessidade | Informação/ação proposta |
|---|---|---|
| ADMIN/gestor de produto | Saber se há conteúdo utilizável e qual próximo passo é relevante. | Estado de rascunho/publicação, sistema e destino configurados, janela de vigência, resumo do diagnóstico manual e contagem/data de visualizações registradas; CTA para campanha/relatório/integração. Não mostrar detalhes técnicos excessivos nem chamar integração de conectada sem evidência. |
| Integrador/desenvolvedor | Instalar, adaptar ao host e diagnosticar divergências. | Snippet atualizado, versão do loader, configuração esperada, identidade/contexto, sistema/tela/evento e segmentação, etapas de SPA/`updateContext`, instrução de debug local e distinção entre teste manual, decisão local e `visualizacao` persistida. Mascarar chave/PII nos logs centralizados e nunca coletar valores sensíveis por padrão. |
| Usuário sem permissão de gestão | Entender quem pode seguir com setup. | Explicar necessidade de permissão e identificar papel responsável (se disponível); não exibir botão de escrita inoperante. |

Não se pressupõe que ADMIN e integrador sejam pessoas diferentes; a interface pode manter instruções técnicas expansíveis/copiáveis.

## Melhorias sem wizard obrigatório

1. **P1 candidata — texto e CTA contextual no dashboard:** “campanha criada” vs “campanha publicada”, link direto ao teste e integração; estado permanece acessível após criar conteúdo.
2. **P1 candidata — nomenclatura/ajuda no preview:** distinguir “prévia visual”, “simulação de elegibilidade (dados informados)” e “exibições registradas no host”; reiterar limite de `data-cy`.
3. **P1 candidata — checklist opcional e não bloqueante:** sistema/destino, trecho aplicado pelo integrador, campanha publicada e primeira `visualizacao` observada. Cada item deve indicar fonte (configuração, confirmação local, evento existente, não verificado).
4. **P2 candidata — diagnóstico local acionado pelo integrador:** aproveitar `UserPulse.debug()`/`?userpulse_debug=1`, sumarizar versão, init e decisões com motivo em console/painel local; evitar mandar dados do host ao SaaS por default.
5. **P2 candidata — comparação de configuração:** exportar/mostrar os critérios que o integrador precisa alinhar e permitir colar valores de teste, sem persistir payload em claro.
6. **P2 candidata — “último evento observado”:** usar `visualizacao` existente por tenant/campanha, respeitando falhas de telemetria e controles de privacidade; nunca inferir desconexão só pela ausência.
7. **Futura decisão — instrumentar marcos ausentes:** decidir se init e decisão de elegibilidade devem ser eventos remotos; caso afirmativo, definir schema, finalidade, consentimento, atribuição tenant, deduplicação, retenção e segurança antes de especificar UI.

Nenhum item exige fluxo passo-a-passo que bloqueie navegação, publicação ou criação de conteúdo. Perguntas/contextual help podem aparecer no próprio dashboard e nas páginas de integração/campanha.

## Modelo de estados e texto recomendado

1. **Configuração:** “Campanha em rascunho/publicada; sistema e regra definidos.” Fonte: banco do painel. Não implica instalação.
2. **Integração:** “O painel fornece snippet. Validação do script/init ocorre no host; último sinal, se coletado, terá timestamp/escopo e pode não representar disponibilidade atual.”
3. **Elegibilidade:** “Neste teste, os valores informados passam/não passam os critérios. Se `data-cy`, confirme seletor no DOM do sistema.”
4. **Exibição:** “Há N visualizações registradas pelo widget”, timestamp/período e contexto limitado. Não chamar de “usuários alcançados” sem identidade e definição de deduplicação.
5. **Interação:** contagens separadas de feedback, confirmação e CTA, segundo o tipo de campanha.

Evitar frases definitivas como “widget instalado”, “campanha entregue” ou “usuário viu” com base em request, estado de configuração ou apenas evento cliente-side.

## Métricas de ativação propostas

- Conversão entre cadastro, primeiro login ADMIN, configuração de sistema, campanha publicada, primeira `visualizacao` e primeira interação.
- Tempo mediano/p75 de cadastro à primeira visualização registrada e à primeira resposta/interação; explicitar que são tempos de observação.
- Percentual de tenants por coorte em cada marco, ainda sem marco após janelas acordadas pelo PO; segmentar por sistema/plano somente se útil e permitido.
- Taxa de testes manuais de elegibilidade bloqueados e categorias de motivo — sem confundir com taxa de inelegibilidade real no host.
- Para integrações instrumentadas futuramente: taxa de init confirmado, falha de carregamento/configuração e relação init → exibição. Definições devem distinguir retry, usuário identificado/anônimo, reinit SPA e chamadas repetidas.
- Adoção de onboarding opcional: abertura dos detalhes, clique em CTA e retomada; não otimizar apenas cliques se o marco de produto não ocorre.

Definir evento, denominador, timezone, janela, deduplicação, privacidade/retention e owner de métricas antes de implementar. Eventos atuais não cobrem todo o funil SaaS.

## Decisões pendentes do PO

1. Qual marco constitui ativação comercialmente relevante e qual janela de avaliação?
2. O dashboard deve manter o bloco depois que existe conteúdo? Quais permissões/roles devem ver cada CTA?
3. O produto deve registrar init/integração e decisões de elegibilidade remotamente ou manter diagnóstico local opt-in?
4. Quais dados de identidade/contexto podem alimentar métricas, por quanto tempo e com que controles?
5. “Visualização registrada” é suficiente para o primeiro valor ou requer interação posterior? Recomendação: medir os dois separadamente.
6. Quem é responsável pelo passo técnico, qual suporte esperado e quais integrações genéricas precisam ser homologadas?
7. Que mensagem exibir quando não há eventos registrados sem concluir que integração falhou?

## Fora desta proposta

Esta proposta não é wizard obrigatório, implementação, decisão de privacidade, validação real de host ou telemetria já disponível. A futura integração MCP oficial com Dots é uma oportunidade separada no planejamento de produto e não faz parte do onboarding. Ver [`auditoria-ativacao.md`](auditoria-ativacao.md) e [`auditoria-primeira-campanha.md`](auditoria-primeira-campanha.md).
