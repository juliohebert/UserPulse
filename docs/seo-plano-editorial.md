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

## Backlog (depende de decisão ou material real)

- Capturas de tela do produto com dados fictícios: funil de tour, dashboard de NPS, Central.
- Vídeo curto gravando um tour, com transcrição na página de tours.
- Exemplo real de cliente, somente com autorização por escrito.
- Links legítimos: citar o produto em perfis e diretórios próprios, documentação de integração pública e artigos assinados em comunidades de produto. Sem compra ou troca de links.
- Ligar as páginas públicas aos guias de uso pertinentes, se os guias passarem a ter canonical próprio.
- Índice `/recursos`, quando houver artigos suficientes.
