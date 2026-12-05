# Auditoria de ativação do tenant

## Objetivo e escopo

Complementar a auditoria da jornada com uma definição operacional de ativação: sair do cadastro para uma campanha que foi realmente apresentada a um usuário em um produto integrado. Leitura estática do snapshot `origin/main` SHA `f00247afdd5862fa4a3fb08726476ed4911da3f1`; sem chamadas a ambientes, banco, navegador ou serviços. As propostas abaixo dependem de decisão do PO e revisão do Mentor Técnico.

## Definição proposta para discussão

Não considerar o tenant ativado apenas por criar conta, criar campanha, instalar uma tag ou receber uma chamada HTTP. Proposta de marco observável:

1. tenant cadastrado e ADMIN consegue entrar;
2. sistema/integrador configurado com uma `public_key` válida;
3. campanha publicada e elegível para um contexto real;
4. primeira exibição real persistida pelo evento `visualizacao`.

Esse marco é um candidato de produto, não uma regra aprovada. Feedback/resposta pode ser métrica posterior de valor, mas não deve ser requisito universal de ativação: campanhas podem não pedir avaliação.

## Sinais existentes e o que permitem afirmar

| Sinal/artefato | O que comprova | O que não comprova |
|---|---|---|
| Signup `POST /api/auth/cadastro` (tenant/admin em transação) | Criação bem-sucedida de tenant e primeira conta no caminho da API. | Entrada posterior do ADMIN, setup concluído ou valor percebido. Não há evento de produto de ativação associado identificado. |
| `UserPulse.init()` e log opt-in “Widget carregado / init()” em `widget.js` | Na sessão local, o código cliente executou o init e mostra configuração sanitizada no console quando debug está ligado. | Sinal persistido/consultável pelo painel ou prova de que endpoints retornaram, regra passou ou campanha apareceu. |
| `GET /api/widget/aparencia`, `/campanha`, `/candidatas` e equivalentes | Houve requisição/consulta (se observada em infraestrutura externa); candidatas representam dados retornados para avaliação no cliente. | Exibição. Resposta candidata pode ser rejeitada depois no widget, ser suprimida por histórico/prioridade/DOM, ou não chegar a renderizar. A base não persiste evento de request/elegibilidade por tenant para o dashboard. |
| Resultado no debug do widget | Diagnóstico local de candidatas e motivos de decisão existentes no runtime; modo de debug é opt-in via `?userpulse_debug=1` ou `UserPulse.debug()`. | Telemetria central, instalação permanentemente validada, nem evidência independente de que o elemento ficou visível ao usuário. Logs de console não são eventos do banco. |
| `POST /api/widget/campanhas/:id/testar-elegibilidade` do painel | Uma simulação server-side com os valores informados, critérios retornados e prioridade/conflitos avaliados; controller usa consultas e cálculo. | Payload real do host, instalação, existência do seletor `data-cy` no DOM, renderização ou exposição. É um teste manual/snapshot do instante, não telemetria E2E. |
| `EventoCampanha.tipo_evento = visualizacao` (`POST /api/widget/evento`) | Melhor sinal persistido atual para a campanha ter atingido o caminho de renderização real do widget. O widget o emite em caminhos de renderização (incluindo modal/destaque) e o endpoint grava evento associado à campanha e contexto. | Uma impressão auditada pelo browser/servidor; evento é enviado pelo cliente e pode falhar na rede. Tampouco comprova leitura, atenção, interação ou usuário único real. Sem `usuario_id`, não deduplicar/identificar usuário. |
| `clique_cta`, `dispensa`, `interacao_badge`, `fechamento_manual` em `EventoCampanha` | Interações específicas após renderização (com as semânticas próprias do widget). | Carregamento ou elegibilidade geral; eventos diferentes não devem ser agregados como “exibição”. |
| `Feedback`, `ConfirmacaoLeitura` e `EventoUsuario` | Resposta, confirmação explícita de leitura quando exigida, ou evento de produto enviado pelo host via `track()`. | Instalação inicial ou campanha exibida por si só. `EventoUsuario` é ação reportada pelo integrador, não impressão do UserPulse. |

### Cuidado semântico

Uma sequência plausível de debug/request é `init → request candidatas → regra local → tentativa de render → POST visualizacao`. Só o último ponto corresponde ao evento de exibição atual; nem ele é recibo de entrega ao usuário. Nunca contar requisição ao widget, resposta de candidatas, veredito elegível ou botão “Testar elegibilidade” como campanha exibida. Falhas de envio de `visualizacao` também tornam o registro uma medida observada, possivelmente inferior às exibições reais.

## Lacuna de instrumentação SaaS

- `EventoCampanha` é por campanha e contém `campanha_id`, `tipo_evento`, identidade opcional e contexto; não é uma timeline completa de ativação do tenant.
- `EventoUsuario` representa eventos nomeados do produto hospedeiro, não lifecycle do tenant.
- Não foi identificado evento persistido para `script carregado`, `init executado`, primeira requisição de candidatas, elegibilidade calculada no cliente ou erro de integração.
- Debug oferece evidência local e útil para suporte técnico, mas não é telemetria agregada.
- Cadastro e e-mail de boas-vindas têm registros operacionais próprios, mas não demonstram percurso completo nem ativação.

## Métricas para decisão de produto

Medir funil por coorte de cadastro e tempo entre marcos; reportar numerador, denominador, janela e tenants ainda sem exposição:

1. tenants cadastrados;
2. primeiro login ADMIN (evento hoje não confirmado no domínio de analytics);
3. primeiro sistema/widget configurado;
4. primeira campanha criada e publicada;
5. primeiro sinal de integração (a definir; init/diagnóstico não deve ser confundido com exibição);
6. primeira campanha com `visualizacao` persistida;
7. primeira interação significativa (`feedback`, confirmação, clique conforme objetivo da campanha);
8. mediana/p75 do tempo cadastro → primeira `visualizacao`;
9. abandono por etapa, tenant sem evento em janela configurada e causas explícitas quando conhecidas;
10. taxa de diagnóstico inconclusivo/falha de integração, se instrumentada.

Segmentar por plano/trial, sistema integrador, tipo de campanha e coorte apenas com base legal, finalidade, retenção e controles aprovados. Preferir contagens agregadas e identificadores internos; não enviar email, nome, payload/contexto sensível ou URL completa a analytics sem decisão de privacidade. Definir janela de ativação com PO, não fixar arbitrariamente neste documento.

## Limitações

Auditoria de código, não de uso real. Não se confirmou cobertura de logs, configuração de analytics externa, volume/qualidade dos eventos, consentimento, política de retenção, nem a proporção de `visualizacao` cujo fetch falha. Ver também [`auditoria-primeira-campanha.md`](auditoria-primeira-campanha.md) e [`proposta-onboarding.md`](proposta-onboarding.md).
