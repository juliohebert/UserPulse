# Auditoria de onboarding SaaS

## Objetivo e escopo

Auditar aquisição inicial e passagem do novo tenant ao primeiro valor. Base `origin/main` `f00247a`; leitura estática, sem executar cadastro, enviar e-mail ou acessar DB.

## Achados

### ONB-01 — Cadastro self-service completo no código

- **Etapa:** descoberta/acesso e cadastro.
- **Evidência:** rotas públicas `GET /api/auth/cadastro/config`, `POST /api/auth/cadastro` em `server/src/routes/auth.ts`; form `web/src/pages/Cadastro.tsx`; controller cria Tenant+Admin numa `$transaction`, valida payload e resolve plano trial no servidor (`controllers/auth.ts:442-588`). Testes `controllers/auth.test.ts`.
- **Impacto cliente:** permite criar conta e entrar sem contato inicial com SUPER_ADMIN, se a configuração do plano trial estiver válida.
- **Impacto negócio:** remove dependência de provisionamento manual no caminho feliz.
- **Severidade/prioridade sugerida:** oportunidade essencial; P1 para validar fluxo em staging.
- **Recomendação:** homologar cadastro, colisão de email/slug e cookie em ambiente descartável.
- **Dependências/limitações:** requer exatamente um plano trial; erros de configuração retornam indisponibilidade genérica; testes disponíveis não executam transação HTTP/DB.
- **Status:** implementado; validação E2E dependente de operação.

### ONB-02 — Cadastro autentica imediatamente

- **Etapa:** criação tenant/admin → primeiro login.
- **Evidência:** `cadastro()` assina sessão e define cookie após a transação; frontend navega ao dashboard (`auth.ts`, `Cadastro.tsx`).
- **Impacto cliente:** evita login duplicado após signup.
- **Impacto negócio:** reduz um passo de ativação.
- **Severidade/prioridade:** positivo implementado; sem prioridade de defeito.
- **Recomendação:** homologar cookies Secure/SameSite, domínio e redirect em cada ambiente.
- **Dependências/limitações:** `ADMIN_JWT_SECRET`, CORS/origem e APP_URL são configuração operacional.
- **Status:** código confirmado, browser/produção não validado.

### ONB-03 — Boas-vindas não são garantia de entrega

- **Etapa:** primeiros minutos após cadastro.
- **Evidência:** envio de boas-vindas em `controllers/auth.ts` é fire-and-forget; provider ausente loga e segue (`lib/email/provider.ts`, `EmailService.ts`). Há testes de template/provider.
- **Impacto cliente:** cadastro pode concluir sem o usuário receber orientação por e-mail.
- **Impacto negócio:** cliente pode não perceber próximos passos, ainda que o tenant exista.
- **Severidade/prioridade sugerida:** média, P1 quando email for canal crítico de onboarding.
- **Recomendação:** definir estado de entrega/observabilidade e validar provider/remetente com PO/ops.
- **Dependências/limitações:** Resend/configuração externa e reputação de domínio; não houve envio real.
- **Status:** mecanismo presente; entrega depende de confirmação operacional.

### ONB-04 — Dashboard oferece primeiro passo, mas não conduz o setup técnico

- **Etapa:** primeiro login/configuração.
- **Evidência:** `web/src/pages/Dashboard.tsx` mostra estado vazio “Vamos começar”, com CTAs para criar campanha, tour e ver integração; também exibe “Ações rápidas”. O estado só aparece quando não há campanhas nem tours (`isEmpty`). O dashboard não confirma instalação do widget, não acompanha etapas de ativação e não indica uma ordem obrigatória; sistemas, aparência, catálogo de telas e integração ficam em páginas separadas (`web/src/App.tsx`). Não existe flag de onboarding persistida no backend/AdminUser (comentário em `Dashboard.tsx:373-380`).
- **Impacto cliente:** há um ponto de partida explícito para criar conteúdo, mas o cliente pode publicar/configurar uma campanha antes de integrar o widget e não recebe um roteiro verificável até a primeira exibição/resposta.
- **Impacto negócio:** atrito potencial entre cadastro concluído e primeiro valor.
- **Severidade/prioridade sugerida:** oportunidade P2, a validar com clientes.
- **Recomendação:** validar se o estado vazio e as ações rápidas são suficientes. Se não, priorizar checklist progressivo com pré-requisitos verificáveis (sistema/telas → integração validada → campanha elegível → primeira exibição/resultado), após medir abandono.
- **Dependências/limitações:** leitura estática não prova ausência de suporte humano/onboarding externo.
- **Status:** estado vazio e CTAs de início implementados; wizard/checklist com progresso e verificação E2E não localizado. Necessidade comercial não confirmada.

### ONB-05 — Instalação do widget é documentada, mas não verificada no host

- **Etapa:** integração inicial.
- **Evidência:** página `web/src/pages/Integracao.tsx` gera snippet/public key; loader `web/public/widget-loader.js`; endpoints públicos usam `resolverTenantPublico`.
- **Impacto cliente:** instalação depende de desenvolvedor do sistema hospedeiro e de payload compatível.
- **Impacto negócio:** configuração de campanha sem instalação não gera exposição/retorno de valor.
- **Severidade/prioridade sugerida:** P1 para onboarding técnico.
- **Recomendação:** oferecer checklist de validação (loader, public key, tela, identidade, CORS/CSP) após decisão do PO.
- **Dependências/limitações:** UserPulse não confirma que script foi instalado; código QuarkClinic não foi inspecionado.
- **Status:** snippet existe; instalação real depende do host e não está confirmada.

### ONB-06 — Sistema/contexto do cliente é configuração externa

- **Etapa:** cadastrar sistemas, telas, domínios e atributos de usuário.
- **Evidência:** `Sistemas.tsx`, `catalogo/Index.tsx`, `Integracao.tsx`; widget recebe sistema/tela/contexto do hospedeiro.
- **Impacto cliente:** termos e valores precisam ser coordenados entre painel e código do cliente; divergências podem tornar campanha inelegível.
- **Impacto negócio:** suporte/integrador vira dependência para first value.
- **Prioridade sugerida:** P2.
- **Recomendação:** validar onboarding por integração genérica; separar defaults gerais de exemplos Quark.
- **Dependências/limitações:** valores reais de tenants/clientes não foram consultados.
- **Status:** configuração implementada; facilidade de setup não homologada.

### ONB-07 — Preview e teste de elegibilidade ajudam a validar conteúdo e regras, não a instalação

- **Etapa:** validação antes/depois da publicação.
- **Evidência:** `web/src/pages/campanhas/Preview.tsx` identifica explicitamente o modo teste sem registrar feedback; o formulário do teste envia os campos do host à rota `/campanhas/:id/testar-elegibilidade`. `server/src/controllers/campanhas.ts:testarElegibilidade` carrega a campanha pelo tenant autenticado, avalia critérios/prioridade e consulta histórico; as operações observadas são leituras. Para regras `data-cy`, UI e API informam que a correspondência depende do DOM hospedeiro e não pode ser validada no painel.
- **Impacto cliente:** há diagnóstico útil de configuração e simulação segura de interação, mas resultado positivo representa elegibilidade com os valores informados, não prova que o script carregou, que o seletor existe ou que a campanha foi de fato exibida no sistema integrado.
- **Prioridade sugerida:** positivo implementado; oportunidade P2 para complementar com validação assistida no host.
- **Recomendação:** preservar distinção visível entre simulação do painel, teste de elegibilidade com payload manual e validação real no host; avaliar ferramenta de diagnóstico do widget após integração.
- **Dependências/limitações:** não foi executado contra DB nem browser; conclusão de somente leitura se baseia no corpo do controller e não é validação dinâmica.
- **Status:** capacidades de preview/elegibilidade identificadas; verificação de instalação e exposição real não encontrada.

## Referências

`web/src/App.tsx`, `web/src/pages/Cadastro.tsx`, `Integracao.tsx`, `Sistemas.tsx`, `server/src/routes/auth.ts`, `server/src/controllers/auth.ts`, `server/src/lib/email/`, `server/src/lib/tenantGuards.ts`.

## Limitações / não confirmado

Não executado signup, login, email, CSP ou widget; não consultado analytics de conversão, tickets, suporte ou ambientes de clientes.
