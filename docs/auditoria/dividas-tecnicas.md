# Dívidas técnicas e manutenção

## Situação atual — DOC-04 (26/12/2026)

Base de runtime `a983280`, verificação Git do mentor, guias locais DOC-02/03 e leitura estática dirigida. Este registro organiza manutenção vinculada aos **seis achados** de [riscos técnicos](riscos-tecnicos.md#situação-atual--doc-04-26122026); não cria outras prioridades nem autoriza execução. Sem nova medição de complexidade, testes ou inspeção operacional.

| Vínculo / prioridade proposta | Dívida ou pendência atual | Menor entrega e critério | Preservar |
|---|---|---|---|
| A1 / P1 | Comprovação de controles por origem/IP e superfície pública; configuração efetiva desconhecida | Confirmação operacional autorizada + teste isolado da cadeia proxy/limitação, sem falsos bloqueios; perfil agregado do widget antes de quotas | CORS do embed, sessão, tenant no servidor e ausência de PII em coleta |
| A5 / P1 medição | TTFB autenticado real ainda sem baseline; comentários que equiparam include a uma query não são prova SQL | Separar frio/quente, rede/auth/PG/render; registrar p50/p95, queries, bytes e planos pertinentes | Ganhos já publicados #299/#300; releitura atual de permissões, sem cache que retarde revogação |
| A2 / P2 | Tratamento localizado de corrida no primeiro save default | Reproduzir duas gravações em PG migrado e definir resposta/política de conflito; uma linha por tenant | Índice parcial existente; não criar migration por omissão do schema Prisma |
| A3 / P2 | Paginação local de jornadas transfere a coleção inteira | Medir cardinalidade/plano e, se necessário, desenhar evolução compatível com filtro, ordenação e totais globais | Array atual até aprovação de contrato; sem truncamento silencioso |
| A4 / P2 condicionado | Jobs antigos sem lotes e repetição de scans por réplica; dedup não limita trabalho | Prova com dois workers/retry/reinício, duração e efeitos; lotes/coordenação mínima só se necessário | Claims, idempotency key, unique, update condicional e dia civil financeiro |
| A6 / P2 transversal | Contratos/tipos e espelho RBAC manuais; estado de múltiplos domínios no widget; evidência UX por fluxo | Antes de extrair fronteira, caracterizar o comportamento; selecionar integração/VM/browser por risco, registrar execução real | Pacotes independentes, componentes existentes, IIFE/contratos de init/preview/cache |

**Modularidade avaliada:** backend já separa routes/middleware/controllers/lib/services e handlers widget por domínio; frontend tem services, tipos, guards e UI reutilizável. Controllers ainda orquestram validação/consulta/mapeamento e IIFE compartilha lifecycle. Não há evidência de que mudar o modelo de implantação ou gerar tipos automaticamente seja a próxima entrega de maior valor. Extração pequena em regra alterada pode ser proposta após prova, sem refatoração transversal preventiva.

**Reavaliação do histórico:** D1/D2/D3/D4 continuam cuidados de manutenção, sem migração/remoção aprovada; D5 foi mitigada pelo router/núcleo DOC-02/03, com lacunas registradas no [estado das fontes](lacunas-documentacao.md). D6 e R6 antigos não devem ser lidos como “não existem testes DB/HTTP”: há integração dirigida e concorrência PG. Falta execução/evidência do caminho pertinente, não necessariamente nova ferramenta.

**Ordem para decisão do PO:** A1/A5 → reprodução A2 com prova A6 → A3 se volume justificar → A4 antes de escala/ativação. Nenhum trabalho de código/aplicativo, Git, banco, configuração, infraestrutura ou publicação foi realizado. Prioridade técnica não equivale a aprovação de produto.

## Histórico preservado — auditoria anterior

### Objetivo e escopo históricos

Dívidas observáveis no desenho atual, sem propor refatoração automática.

## Achados históricos — não são uma nova lista de prioridades

### D1 — Tipos de API mantidos manualmente

- **Evidência:** `web/src/types.ts`; `server/` e `web/` são pacotes separados.
- **Impacto:** payload backend/frontend pode divergir sem detectar em compilação conjunta.
- **Prioridade proposta:** P2.
- **Recomendação:** avaliar geração/contrato tipado ou teste de contrato.

### D2 — Widget IIFE concentra múltiplos domínios

- **Evidência:** `web/public/widget.js` implementa campanhas, tours, jornadas, DOM, estado e estilos.
- **Impacto:** regressões cruzadas e contexto de mudança caro.
- **Prioridade:** P2.
- **Recomendação:** documentar fronteiras internas e manter testes comportamentais antes de eventual modularização.

### D3 — Campos legados e formatos atuais coexistem

- **Evidência:** colunas antigas de campanha convivem com regras/conteúdos tabelados e fallback no widget.
- **Impacto:** múltiplos caminhos de leitura/escrita e risco de drift.
- **Prioridade:** P2.
- **Recomendação:** mapear consumidores/backfill antes de remover coluna ou fallback.

### D4 — Slugs de planos oficiais duplicados

- **Evidência:** listas manuais em `server/src/controllers/adminPlanos.ts` e `web/src/pages/admin/Planos.tsx`.
- **Impacto:** alteração unilateral diverge UX e validação.
- **Prioridade:** P2.
- **Recomendação:** avaliar fonte única ou teste de sincronização.

### D5 — Documentação redundante e histórica

- **Evidência:** README RC1, CLAUDE/AGENTS, briefing do mentor, guias Campanhas Only, Render e produção têm estados/escopos diferentes.
- **Impacto:** agentes podem escolher contrato obsoleto.
- **Prioridade:** P1 documental.
- **Recomendação:** usar `docs/README.md` como índice e marcar guias específicos/históricos.

### D6 — Evolução DB sem integração automatizada

- **Evidência:** migrations hand-written e convenção de testes sem banco vivo.
- **Impacto:** drift SQL/schema pode não aparecer em unit tests.
- **Prioridade:** P2.
- **Recomendação:** checklist e ambiente descartável autorizado para validar migrations.

## Limitações históricas

Não foram feitas métricas de complexidade/tamanho ou análise exaustiva de histórico. Prioridades são propostas.
