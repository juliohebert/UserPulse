OBS-001 — métricas agregadas do tráfego do widget (`/api/widget`)

Objetivo: coletar dados reais de volume, status, latência e tamanho por rota pública do widget para dimensionar
limites de requisição (A6) depois. É só observação: não bloqueia, não trunca, não altera resposta nem contrato, não
consulta o banco e não cria timer, processo ou dependência. Código: `server/src/lib/metricasWidget.ts`.

Como ativar

- `WIDGET_METRICAS=1` (ou `true`) liga a medição. Sem a variável, ou com qualquer outro valor, nada é montado no
  Express (zero overhead) e nada é emitido. Mudança exige reinício do processo.
- `WIDGET_METRICAS_JANELA_S` (opcional): janela de agregação em segundos, inteiro de 10 a 3600, padrão 60. Valor
  inválido volta ao padrão com um aviso no log. Só vale com a medição ligada.
- Recomendação para a primeira medição: janela de 60 s por pelo menos uma semana útil, incluindo horário de pico.

O que é medido (somente `/api/widget/*`; admin, auth, billing e webhooks não passam pelo medidor)

O middleware entra antes do `express.json()`, então enxerga também respostas do próprio parser (por exemplo 413 de
corpo acima de 100 kB). Por rota:

- `total` de requisições concluídas ou abortadas;
- `status`: contagem por classe (`2xx`, `3xx`, `4xx`, `5xx`, `outro`) e `abortada` (conexão fechada antes de a resposta
  terminar); `status_413` à parte;
- `latencia_ms`: `soma`, `max` e `buckets` (histograma fixo), medidos do início da requisição até o fim da resposta;
- `tamanho_declarado_bytes` (só POST/PUT/PATCH): tamanho DECLARADO no cabeçalho `Content-Length`, não o corpo lido.
  `com_valor` (com `soma`, `max` e `buckets`), `ausente` (sem `Content-Length`, por exemplo transferência em chunks) e
  `invalido`. O corpo nunca é lido nem guardado pelo medidor. Num 413 o valor declarado é o que o cliente anunciou.

Cardinalidade: as chaves de rota são fixas: as 18 rotas públicas conhecidas (`GET /campanha`, `GET /candidatas`,
`POST /evento`, `POST /feedback`, `PATCH /feedback/:id/telefone`, `POST /feedback/utilidade-destaque`,
`POST /confirmacao`, `POST /conclusao-evento`, `POST /eventos`, `GET /tour`, `GET /aparencia`, `GET /tour/candidatas`,
`POST /tour/evento`, `GET /jornadas`, `POST /jornada/evento`, `POST /autorizacao/tour`,
`POST /autorizacao/tour/retomar`, `POST /autorizacao/jornada`), mais `OPTIONS` (preflight CORS,
sem caminho) e `outras` (qualquer outro método/caminho, inclusive 404). Nenhum path, query, parâmetro, header,
corpo, IP, tenant, usuário, token ou e-mail é guardado ou emitido.

Formato de saída

Uma linha JSON no stdout por janela com tráfego (não há log por requisição), por exemplo:

    {"evento":"widget_metricas","versao":1,"janela_inicio":"2026-01-01T12:00:00.000Z","janela_fim":"2026-01-01T12:01:00.000Z",
     "buckets_latencia_ms":[10,25,50,100,250,500,1000,2500,5000],"buckets_tamanho_bytes":[512,1024,4096,16384,65536,102400],
     "rotas":{"POST /evento":{"total":120,"status":{"2xx":118,"3xx":0,"4xx":2,"5xx":0,"outro":0,"abortada":0},"status_413":0,
     "latencia_ms":{"soma":2400,"max":310,"buckets":[60,40,12,5,3,0,0,0,0,0]},
     "tamanho_declarado_bytes":{"com_valor":120,"ausente":0,"invalido":0,"soma":48000,"max":900,"buckets":[110,10,0,0,0,0,0]}}}}

`buckets` tem um elemento a mais que a lista de limites: o último é "acima do maior limite". Cada limite é inclusivo
(≤). Latência média = `soma / total` (descontando `abortada` se necessário); volume por segundo = `total / janela`.

Como interpretar por réplica

Cada processo mantém e emite os próprios contadores; não há agregação entre réplicas. Para o total, some os registros
de todas as réplicas na mesma janela (os inícios de janela de cada processo não são alinhados entre si: some por
intervalo de tempo aproximado, não por igualdade de `janela_inicio`). Para dimensionar o pior caso, olhe `total` por
janela da réplica mais carregada e o `max` de latência, e use os buckets para percentis aproximados.

Limitações

- Medição real em produção ainda pendente: nada aqui foi validado com tráfego operacional (só testes sintéticos).
- Janelas preguiçosas, sem timer: a janela só é emitida quando chega uma requisição depois do fim dela. A última
  janela de um processo ocioso ou encerrado pode nunca ser emitida, e janelas sem tráfego não geram registro.
- Estado em memória: reinício do processo zera a janela corrente.
- Tamanho é o declarado em `Content-Length`; requisições em chunks entram como `ausente`.
- Não mede identidade, tenant ou conteúdo, então não permite análise por cliente (decisão deliberada; seria a A5).
- Não substitui limite de taxa nem proteção contra abuso; só informa o dimensionamento.
