import type { NextFunction, Request, Response } from 'express'

// OBS-001 — métricas AGREGADAS e locais das rotas públicas /api/widget, para dimensionar limites (A6) com dados
// reais. Opt-in (desligado por padrão), só observa: nunca bloqueia, trunca ou altera resposta. Sem consulta ao
// banco, sem timer, sem processo extra. Documentação: docs/operacao/metricas-widget.md.
//
// O que NÃO é guardado: path/query/parâmetros, headers, corpo, IP, tenant, usuário, tokens. Só contadores e
// somas por ROTA CONHECIDA (lista fixa abaixo + 'OPTIONS' + 'outras'), então a cardinalidade é limitada.

export const ROTAS_CONHECIDAS = [
  'GET /campanha', 'GET /candidatas', 'POST /evento', 'POST /feedback', 'PATCH /feedback/:id/telefone',
  'POST /feedback/utilidade-destaque', 'POST /confirmacao', 'POST /conclusao-evento', 'POST /eventos', 'GET /tour',
  'GET /aparencia', 'GET /tour/candidatas', 'POST /tour/evento', 'GET /jornadas', 'POST /jornada/evento',
  'POST /autorizacao/tour', 'POST /autorizacao/tour/retomar', 'POST /autorizacao/jornada',
] as const
const CONHECIDAS = new Set<string>(ROTAS_CONHECIDAS)
const ROTA_OPTIONS = 'OPTIONS' // preflight CORS: contado à parte, sem path
const ROTA_OUTRAS = 'outras' // qualquer método/caminho fora da lista (inclusive 404)

// Buckets fixos (limite superior inclusivo; o último é "acima"). Latência em ms; tamanho declarado em bytes
// (100 kB = 102400 é o limite atual do parser JSON).
export const BUCKETS_LATENCIA_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000] as const
export const BUCKETS_TAMANHO_B = [512, 1024, 4096, 16384, 65536, 102400] as const

const JANELA_PADRAO_S = 60
const JANELA_MIN_S = 10
const JANELA_MAX_S = 3600

export interface ConfigMetricasWidget { ativo: boolean; janelaMs: number }

// WIDGET_METRICAS=1|true liga (qualquer outro valor, ou ausente, mantém desligado).
// WIDGET_METRICAS_JANELA_S: inteiro de 10 a 3600 (padrão 60); inválido → padrão, com aviso.
export function resolverConfigMetricasWidget(env: Record<string, string | undefined>): ConfigMetricasWidget {
  const ativo = ['1', 'true'].includes((env.WIDGET_METRICAS ?? '').trim().toLowerCase())
  let janelaS = JANELA_PADRAO_S
  const bruto = env.WIDGET_METRICAS_JANELA_S?.trim()
  if (ativo && bruto) {
    const n = Number(bruto)
    if (/^\d+$/.test(bruto) && Number.isSafeInteger(n) && n >= JANELA_MIN_S && n <= JANELA_MAX_S) janelaS = n
    else console.warn(`WIDGET_METRICAS_JANELA_S inválido (inteiro ${JANELA_MIN_S}–${JANELA_MAX_S}); usando ${JANELA_PADRAO_S}.`)
  }
  return { ativo, janelaMs: janelaS * 1000 }
}

// Rótulo limitado: "MÉTODO /caminho" só se estiver na lista; o único caminho com parâmetro é normalizado.
export function rotuloRotaWidget(metodo: string, caminho: string): string {
  const m = metodo.toUpperCase()
  if (m === 'OPTIONS') return ROTA_OPTIONS
  let p = caminho.length > 1 && caminho.endsWith('/') ? caminho.slice(0, -1) : caminho
  if (m === 'PATCH' && /^\/feedback\/[^/]+\/telefone$/.test(p)) p = '/feedback/:id/telefone'
  const rotulo = `${m} ${p}`
  return CONHECIDAS.has(rotulo) ? rotulo : ROTA_OUTRAS
}

type ClasseStatus = '2xx' | '3xx' | '4xx' | '5xx' | 'outro' | 'abortada'
function classeDeStatus(status: number): ClasseStatus {
  if (status >= 200 && status < 300) return '2xx'
  if (status >= 300 && status < 400) return '3xx'
  if (status >= 400 && status < 500) return '4xx'
  if (status >= 500 && status < 600) return '5xx'
  return status === 0 ? 'abortada' : 'outro'
}

// Content-Length é só o tamanho DECLARADO pelo cliente (corpo não é lido nem guardado aqui). Ausente (ex.:
// transferência em chunks) e inválido são contados à parte.
export function lerTamanhoDeclarado(valor: unknown): { tipo: 'ok'; bytes: number } | { tipo: 'ausente' } | { tipo: 'invalido' } {
  if (valor === undefined) return { tipo: 'ausente' }
  if (typeof valor !== 'string' || !/^\d+$/.test(valor.trim())) return { tipo: 'invalido' }
  const n = Number(valor.trim())
  return Number.isSafeInteger(n) ? { tipo: 'ok', bytes: n } : { tipo: 'invalido' }
}

function indiceBucket(limites: readonly number[], v: number): number {
  const i = limites.findIndex(l => v <= l)
  return i === -1 ? limites.length : i
}

interface AgregadoRota {
  total: number
  status: Record<ClasseStatus, number>
  status_413: number
  latencia_ms: { soma: number; max: number; buckets: number[] }
  tamanho_declarado_bytes?: { com_valor: number; ausente: number; invalido: number; soma: number; max: number; buckets: number[] }
}

function novoAgregado(): AgregadoRota {
  return {
    total: 0,
    status: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, outro: 0, abortada: 0 },
    status_413: 0,
    latencia_ms: { soma: 0, max: 0, buckets: new Array(BUCKETS_LATENCIA_MS.length + 1).fill(0) },
  }
}

export interface RegistroJanela {
  evento: 'widget_metricas'
  versao: 1
  janela_inicio: string
  janela_fim: string
  buckets_latencia_ms: readonly number[]
  buckets_tamanho_bytes: readonly number[]
  rotas: Record<string, AgregadoRota>
}

export interface ColetorMetricasWidget {
  registrar(rota: string, status: number, latenciaMs: number, tamanho?: ReturnType<typeof lerTamanhoDeclarado>): void
}

// Janela por RELÓGIO preguiçoso: ao chegar uma requisição depois do fim da janela, emite a janela anterior (se teve
// tráfego) e abre outra — sem setInterval. Consequência: a última janela de um processo ocioso só é emitida na
// próxima requisição (ou nunca, se o processo encerrar antes).
export function criarColetorMetricasWidget(opcoes: { janelaMs: number; agora?: () => number; emitir?: (r: RegistroJanela) => void }): ColetorMetricasWidget {
  const agora = opcoes.agora ?? Date.now
  const emitir = opcoes.emitir ?? ((r: RegistroJanela) => console.log(JSON.stringify(r)))
  let inicio = agora()
  let rotas = new Map<string, AgregadoRota>()

  function fechar(fim: number) {
    if (rotas.size === 0) return
    emitir({
      evento: 'widget_metricas', versao: 1,
      janela_inicio: new Date(inicio).toISOString(), janela_fim: new Date(fim).toISOString(),
      buckets_latencia_ms: BUCKETS_LATENCIA_MS, buckets_tamanho_bytes: BUCKETS_TAMANHO_B,
      rotas: Object.fromEntries(rotas),
    })
  }

  return {
    registrar(rota, status, latenciaMs, tamanho) {
      const t = agora()
      if (t - inicio >= opcoes.janelaMs) {
        fechar(inicio + opcoes.janelaMs)
        rotas = new Map()
        inicio = t
      }
      let a = rotas.get(rota)
      if (!a) { a = novoAgregado(); rotas.set(rota, a) }
      a.total++
      a.status[classeDeStatus(status)]++
      if (status === 413) a.status_413++
      const l = Math.max(0, latenciaMs)
      a.latencia_ms.soma += l
      if (l > a.latencia_ms.max) a.latencia_ms.max = l
      a.latencia_ms.buckets[indiceBucket(BUCKETS_LATENCIA_MS, l)]++
      if (tamanho) {
        const s = a.tamanho_declarado_bytes ??= { com_valor: 0, ausente: 0, invalido: 0, soma: 0, max: 0, buckets: new Array(BUCKETS_TAMANHO_B.length + 1).fill(0) }
        if (tamanho.tipo === 'ok') {
          s.com_valor++; s.soma += tamanho.bytes
          if (tamanho.bytes > s.max) s.max = tamanho.bytes
          s.buckets[indiceBucket(BUCKETS_TAMANHO_B, tamanho.bytes)]++
        } else s[tamanho.tipo]++
      }
    },
  }
}

const METODOS_COM_CORPO = new Set(['POST', 'PUT', 'PATCH'])

// Middleware de medição; deve vir ANTES do express.json() para também ver 413/400 do parser. Só lê método, caminho
// relativo (sem query), Content-Length, status e tempo; qualquer falha da medição é engolida.
export function criarMiddlewareMetricasWidget(coletor: ColetorMetricasWidget) {
  return function medirWidget(req: Request, res: Response, next: NextFunction) {
    const t0 = process.hrtime.bigint()
    try {
      const rota = rotuloRotaWidget(req.method, req.path)
      const tamanho = METODOS_COM_CORPO.has(req.method.toUpperCase()) ? lerTamanhoDeclarado(req.headers['content-length']) : undefined
      res.once('close', () => {
        try {
          coletor.registrar(rota, res.writableFinished ? res.statusCode : 0, Number(process.hrtime.bigint() - t0) / 1e6, tamanho)
        } catch { /* medição nunca interfere na resposta */ }
      })
    } catch { /* idem */ }
    next()
  }
}

// Ponto de entrada do index.ts: devolve null (nada montado, zero overhead) quando desligado.
export function middlewareMetricasWidgetSeAtivo(env: Record<string, string | undefined>) {
  const cfg = resolverConfigMetricasWidget(env)
  return cfg.ativo ? criarMiddlewareMetricasWidget(criarColetorMetricasWidget({ janelaMs: cfg.janelaMs })) : null
}
