# SEO — plano editorial e métricas

Recorte de 31/12/2026, sobre #420. Implementado nesta branch; não publicado. Conteúdo e URLs têm fonte única em `web/src/data/paginasPublicas.ts`.

## Uma intenção por URL

| Intenção | URL | Neste recorte |
|---|---|---|
| Onboarding de usuários em SaaS (conhecer a solução) | `/produto/onboarding-de-usuarios` | aprimorada |
| Como planejar o onboarding | `/recursos/onboarding-saas` | mantida |
| Tours guiados, tutoriais interativos | `/produto/tours-guiados` | aprimorada |
| Como criar um tour | `/recursos/criar-tours-sem-codigo` | mantida |
| Pesquisa NPS in-app | `/produto/feedback` | aprimorada |
| Quando e a quem pedir feedback | `/recursos/como-coletar-feedback-in-app` | mantida |
| Como medir satisfação no software | `/recursos/como-medir-satisfacao-no-software` | nova |
| Central de ajuda dentro do produto | `/produto/central-de-ajuda` | aprimorada |
| Reduzir chamados com tours | `/recursos/reduzir-chamados-de-suporte` | aprimorada |
| Jornadas; campanhas in-app | `/produto/jornadas`; `/produto/campanhas-in-app` | mantidas |

Antes de criar uma URL, conferir esta tabela: termo já coberto vira seção na página existente. Os guias estáticos em `web/public/guias/` são ajuda de uso do painel, fora do sitemap, e tratam de temas vizinhos.

## Search Console (após publicação, ação do PO)

1. Enviar o sitemap e inspecionar as URLs novas ou alteradas.
2. Registrar a linha de base das URLs que já existiam antes de publicar (28 dias).
3. A cada 28 dias, por URL: páginas indexadas e canonical escolhido pelo Google; impressões, cliques, CTR e posição média; consultas, separando marca (`userpulse`) das demais.
4. Canibalização: uma mesma consulta alternando entre duas URLs da tabela. Ajustar título e links antes de criar ou remover página.
5. `/produto/feedback` mudou de título e H1: comparar especificamente as consultas sobre feedback e NPS.

Cadastro originado da busca não é medido pelo Search Console; hoje não há essa medição neste recorte. Posição e indexação não são garantidas.

## Recorte SEO05 (01/01/2027): campanhas, NPS e feedback

Implementado em branch; não publicado. Rotas, canonicals, identidade e sitemap sem mudança. Não foi criado `/recursos/como-criar-campanha-nps`: cálculo, frequência, amostra e tratamento ficaram em `/produto/feedback`, porque uma URL separada disputaria a mesma intenção. Reavaliar se o Search Console mostrar consultas de “como criar” sem atendimento por essa página.

Observação manual informada pelo PO (Google Brasil, não é métrica e varia por usuário): `userpulse` em 1º orgânico; campanhas in-app na primeira página, mais abaixo; NPS e feedback in-app fora da primeira; o AI Overview confunde homônimos. Search Console ainda sem métricas consolidadas. Não há garantia de posição.

| URL | Termos a acompanhar (não marca) | Mudança |
|---|---|---|
| `/produto/campanhas-in-app` | campanhas in-app; comunicação in-app; avisos no sistema | exemplos; título e H1 preservados |
| `/produto/feedback` | campanha de NPS; NPS in-app; como calcular NPS | título, H1, meta e conteúdo |
| `/recursos/como-coletar-feedback-in-app` | coletar feedback in-app; feedback in-app | roteiro prático |
| `/recursos/como-medir-satisfacao-no-software` | pesquisa de satisfação dentro do software | título, H1 e meta |

### Registro de medição

Comparar 7 dias (sinal inicial, ruidoso) e 28 dias (decisão) com o período anterior equivalente. Filtrar Brasil e registrar uma linha por URL e termo, separando **marca** (consultas com `userpulse` ou `user pulse`) de **não marca**. “—” significa sem dado, não zero.

| Data | Janela | URL | Termo | Marca? | Impressões | Cliques | CTR | Posição média |
|---|---|---|---|---|---|---|---|---|
| — | 7d / 28d | — | — | — | — | — | — | — |

### Autoridade legítima

Perfis próprios com nome, descrição e domínio idênticos (ajuda a distinguir de homônimos), diretórios de software pertinentes, documentação pública de integração, artigos assinados e caso real somente com autorização. Sem compra ou troca de links, spam ou avaliações fabricadas.

## Recorte SEO06: “campanha de NPS”, 30 dias (01 a 31/01/2027)

Meta: 1º lugar no Brasil para o termo. É objetivo, não promessa. SEO05 está publicada (#433); o recorte SEO06 está só em branch.

Linha de base informada pelo PO: `/produto/feedback` indexada (rastreio em 01/01, 17:20), sitemap e canonical corretos; 131 impressões e 2 cliques **gerais** de 29 a 31/12, sem dados por consulta; fora do top 10 para NPS.

Os resultados atuais são guias de pesquisa NPS com modelos e cálculo. Nosso ângulo é a aplicação in-app em SaaS. SEO06 acrescenta exemplos operacionais, modelos neutros de pergunta e erros de avaliação.

| Quando | Ação |
|---|---|
| Publicação | `/produto/feedback` é a única página prioritária. Solicitar nova inspeção no Search Console. |
| Dia 7 (após publicar) | Sinal inicial: impressões e consultas não-marca por página. Não decidir por ele. |
| Dias 8 a 21 | Captura real com massa sintética (etapa futura, com autorização). Perfis próprios com mesmo nome e domínio, para distinguir de homônimos. Documentação pública que cite a página, sem disparo de contatos, spam ou compra de links. |
| Dia 28 | Decidir pelos dados: consultas não-marca (“campanha de NPS”, “como fazer campanha de NPS”, “NPS in-app”, “NPS para SaaS”), páginas, impressões, cliques, CTR e posição média no Brasil. Sem dado, registrar “—”. |

Regras de decisão: impressões com CTR baixo, revisar título e descrição; duas URLs alternando na mesma consulta, ajustar links; novo guia só com consulta observada que esta página não atenda. Fontes externas citadas no conteúdo devem ser verificáveis.

## Backlog (depende de decisão ou material real)

- Capturas de tela do produto com dados fictícios: funil de tour, dashboard de NPS, Central.
- Vídeo curto gravando um tour, com transcrição na página de tours.
- Exemplo real de cliente, somente com autorização por escrito.
- Links legítimos: citar o produto em perfis e diretórios próprios, documentação de integração pública e artigos assinados em comunidades de produto. Sem compra ou troca de links.
- Ligar as páginas públicas aos guias de uso pertinentes, se os guias passarem a ter canonical próprio.
- Índice `/recursos`, quando houver artigos suficientes.
