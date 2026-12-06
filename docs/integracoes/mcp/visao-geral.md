# Discovery MCP — UserPulse e Dots

> **Estado atual (consolidação MCP-012):** Panorama: (1) discovery/especificação (MCP-001/002) — documentos de planejamento; (2) protótipo local stdio sintético (MCP-003) — experimental, **não** publicado no repositório; (3) fachada de leitura com repositório Prisma (MCP-006/007) — validada com PostgreSQL sintético, ainda **não** integrada à `main`; (4) servidor MCP remoto com validação OAuth e correções MCP-010 — implementado e testado só com identidades sintéticas, **não** integrado à `main`, **não** montado em `index.ts`, sem Authorization Server, sem Dots conectado. Pendências de OAuth, Dots e infraestrutura: [`decisoes-oauth.md`](decisoes-oauth.md) e [`riscos-integracao-remota.md`](riscos-integracao-remota.md). SHAs citados neste documento são a base histórica da missão, não o estado atual da `main`.

## Objetivo e status

Discovery da integração de um servidor MCP oficial do UserPulse para leitura segura de dados SaaS por agentes, priorizando os Dots do ChatGPT. Base de código `origin/main` SHA `6af8c70f8fffb0146e2c2ecef8847294e0472585` (PR #205); leitura de código e documentação pública, sem acesso a banco, credenciais, workspace Dots ou ambiente cliente. Esta documentação não implementa nem aprova a integração.

## Conclusão executiva

**Viabilidade técnica: alta, condicionada a autenticação e escopo bem definidos.** OpenAI documenta criação de custom MCP server como plugin de ChatGPT, com OAuth e transporte HTTP MCP, e sua documentação de Dots informa que Dots pode usar plugins já conectados no ChatGPT. Isso fornece um caminho suportado por documentação oficial; não confirma disponibilidade para toda conta/workspace nem foi testado neste Dots específico.

Proposta: endpoint remoto Streamable HTTP, autenticado por OAuth 2.1 com autorização do ADMIN/usuário, ferramentas somente leitura, sem aceitar `tenant_id` do modelo, checando o tenant e permissão do usuário a cada chamada. Começar por metadados e agregados de campanhas, feedback, tours e jornadas. Não expor feedback individual, campos de contato, ferramentas de escrita nem gestão SaaS na primeira fase.

## Evidência técnica no UserPulse

- Backend atual: Express/TypeScript + Prisma/PostgreSQL em `server/`; rotas administrativas e públicas do widget são superfícies distintas.
- Leitura de campanhas: `GET /api/campanhas`, `GET /api/campanhas/:id`, `GET /api/campanhas/:id/respostas.csv`; resultados agregados e registros recentes em `GET /api/dashboard/campanhas/:id`.
- Tours: `GET /api/tours`, `GET /api/tours/:id`, `GET /api/tours/:id/dashboard`; dashboard inclui funil/agregados e eventos recentes, alguns com identidade/contexto.
- Jornadas: `GET /api/jornadas` e `GET /api/jornadas/:id`. Não foi localizado dashboard administrativo de progresso; há `EventoJornada` no schema e endpoints públicos do widget.
- Os controllers administrativos costumam escopar pai por `tenant_id` vindo de `req.adminUser`; tabelas filhas sem `tenant_id` herdam isolamento do pai. O tenant não pode vir de argumentos MCP.
- A autenticação administrativa atual usa cookie `up_admin_session` assinado pela chave da sessão e verificação de `AdminUser` no banco. Não foi identificado OAuth/API token para cliente MCP externo.
- O roteador de dashboard de campanha (`server/src/routes/dashboard.ts`) não declara guard de módulo específico; a rota global exige sessão e acesso operacional, e o controller valida o tenant da campanha. Uma camada MCP deve impor por conta própria `CAMPANHAS:VISUALIZAR`, não presumir que toda rota Express aplica RBAC granular.

## Dots: confirmado versus não confirmado

**Confirmado em fontes oficiais consultadas em 2026-12-05:**

1. OpenAI documenta conectar um custom MCP server ao ChatGPT como plugin/app e informa suporte a SSE e Streamable HTTP, com configuração OAuth, sem auth ou mista conforme as regras do servidor.
2. O FAQ oficial de Dots diz que os plugins configurados no ChatGPT são compartilhados com Dots; a documentação de Dots permite conectar e revogar apps e controlar permissões.
3. Portanto, há caminho documentado para disponibilizar um MCP customizado via plugin conectado à conta/workspace usada pelo Dot.

**Dependente de conta/configuração ou ainda não verificado:**

- Se o workspace específico UserPulse/OpenAI habilita custom MCP, OAuth e compartilhamento do plugin com aquele Dot, país/plano/administrador incluídos.
- Se o fluxo real de criação/seleção do plugin e seleção de ferramentas funciona para os usuários pretendidos do Dots.
- SLA, limites, custos, telemetria disponível para o app e qualquer suporte contratual da OpenAI para esse uso.
- Um protocolo/API separado “Dots MCP” ou conexão direta do Dot a URL MCP fora do mecanismo de plugin não foi confirmado nas fontes consultadas.

O caminho local via computador conectado ao Dots e Codex CLI descrito por terceiro não é requisito nem arquitetura recomendada: depende de máquina ligada, configuração local e artigo não oficial.

## Escopo proposto

### MVP futuro somente leitura

- Perfil autenticado para identificar conexão e conta/tenant sem aceitar identidade arbitrária.
- Lista limitada de campanhas e tours/jornadas, com filtros e paginação.
- Indicadores agregados por campanha: visualizações registradas, feedback por tipo, distribuição NPS/CSAT, CTA e confirmações quando aplicável.
- Agregados de tours; progresso agregado de jornadas fica condicionado a definir/validar a consulta sobre `EventoJornada`.
- Proibir escrita, CRUD, CSV/exportação em massa, busca livre em comentários e acesso a recursos globais de SUPER_ADMIN.

### Princípio semântico

Request de widget/candidatas não significa campanha exibida. `EventoCampanha.visualizacao` é o melhor sinal persistido atual de renderização e pode ser apresentado somente como **visualização registrada**: evento enviado pelo cliente, potencialmente perdido na rede, sem comprovar leitura/atenção/usuário único. Respostas de feedback individuais não entram no MVP.

## Documentos deste discovery

- [`especificacao-mvp.md`](especificacao-mvp.md): contratos normativos MCP-002 das três ferramentas iniciais, política de dados e vínculo OAuth/API.
- [`matriz-autorizacao.md`](matriz-autorizacao.md): RBAC granular e gap confirmado no dashboard de campanha.
- [`plano-testes.md`](plano-testes.md): testes de isolamento, OAuth, abuse e homologação.
- [`arquitetura.md`](arquitetura.md): componentes, transporte, auth, hosting e versionamento.
- [`seguranca.md`](seguranca.md): tenant/RBAC, privacidade, prompt injection e controles.
- [`catalogo-ferramentas.md`](catalogo-ferramentas.md): contratos e limites iniciais.
- [`plano-implementacao.md`](plano-implementacao.md): fases futuras, critérios e decisões PO.

## Fontes externas consultadas

- OpenAI, [Introducing dots](https://openai.com/index/introducing-dots/) e [Dots privacy, security, and safety FAQs](https://help.openai.com/articles/20001529), [Getting started with your dot](https://help.openai.com/articles/20001530).
- OpenAI Developers, [Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server), [Authentication](https://developers.openai.com/plugins/build/auth) e [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).
- Model Context Protocol, [Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) e [Security best practices](https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices).

## Decisões principais pendentes

PO aprova usuários/papéis elegíveis, dados e finalidade, ativação do plugin em Dots, primeiros recursos e política de privacidade. Mentor Técnico/segurança aprova modelo de token, fronteira de execução, queries, logging e threat model. Infra/identidade confirma provedor OAuth, hospedagem, ambiente e suporte operacional. Detalhes em [`plano-implementacao.md`](plano-implementacao.md).
