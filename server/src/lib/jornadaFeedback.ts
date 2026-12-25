import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'

// JORNADA-E04 — feedback opcional da Jornada (opt-in por Jornada.feedback_habilitado, desligado por padrão).
// Gravado como EventoJornada(tipo 'feedback_jornada') SEM bloco/etapa/execução: a Jornada acumula progresso por
// usuário (não por ciclo), então vale NO MÁXIMO 1 resposta por usuario_id+jornada — garantido pelo unique existente
// (jornada_id, chave_idempotencia) com chave DERIVADA aqui (nunca aceita do cliente). Sem texto livre nem PII além do
// próprio usuario_id que todo evento de Jornada já guarda. Sem Express: o controller cuida de HTTP/tenant/sistema.

export const TIPO_FEEDBACK_JORNADA = 'feedback_jornada'

// Mesmos 3 valores do feedback de Tour (TOUR_FEEDBACK_INFO/FEEDBACK_TOUR_INFO); rótulos ficam no widget/painel.
export const VALORES_FEEDBACK_JORNADA = ['nao_ajudou', 'ajudou', 'muito_util'] as const
export type ValorFeedbackJornada = typeof VALORES_FEEDBACK_JORNADA[number]

export const ROTULO_FEEDBACK_JORNADA: Record<ValorFeedbackJornada, string> = {
  nao_ajudou: 'Não ajudou',
  ajudou: 'Ajudou',
  muito_util: 'Muito útil',
}

// Allowlist estrita: o contexto recebido só pode ser { feedback_valor: <um dos 3> }. Qualquer outra chave (ou valor
// fora da lista) invalida — o que é salvo é sempre o objeto reconstruído, nunca o contexto do cliente.
export function valorFeedbackDoContexto(contexto: unknown): ValorFeedbackJornada | null {
  if (!contexto || typeof contexto !== 'object' || Array.isArray(contexto)) return null
  const chaves = Object.keys(contexto)
  if (chaves.length !== 1 || chaves[0] !== 'feedback_valor') return null
  const valor = (contexto as Record<string, unknown>).feedback_valor
  return typeof valor === 'string' && (VALORES_FEEDBACK_JORNADA as readonly string[]).includes(valor) ? valor as ValorFeedbackJornada : null
}

// Determinística e por usuário (o hash evita o usuario_id em claro na chave e padroniza o tamanho). A jornada já faz
// parte do unique (jornada_id, chave_idempotencia), então não entra na chave.
export function chaveFeedbackJornada(usuarioId: string): string {
  return `feedback_jornada:${createHash('sha256').update(usuarioId).digest('hex')}`
}

// Mesma regra de identidade dos demais eventos de Jornada (String(usuario_id) nas consultas): string não vazia ou número
// finito, preservado EXATAMENTE (sem trim/normalização que altere a identificação). Vazio/branco/outros tipos → null.
export function usuarioIdFeedback(valor: unknown): string | null {
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : null
  return typeof valor === 'string' && valor.trim() !== '' ? valor : null
}

// Códigos estáveis do 409 (o widget decide pela chave, nunca pelo texto).
export const CODIGO_JORNADA_NAO_CONCLUIDA = 'jornada_nao_concluida'
export const CODIGO_FEEDBACK_JA_REGISTRADO = 'feedback_ja_registrado'

export type ResultadoFeedbackJornada =
  | { status: 201 | 200; deduplicado: boolean; valor: ValorFeedbackJornada }
  | { status: 409; codigo: typeof CODIGO_JORNADA_NAO_CONCLUIDA; erro: string }
  // valorAnterior: resposta já gravada (autoritativa, só o valor da allowlist; sem usuário/PII).
  | { status: 409; codigo: typeof CODIGO_FEEDBACK_JA_REGISTRADO; erro: string; valorAnterior: ValorFeedbackJornada | null }

type DbFeedback = Pick<Prisma.TransactionClient, 'eventoJornada'>

// Conclusão AUTORITATIVA: só o evento jornada_concluida gravado pelo servidor (sincronizarConclusoesJornadaEmTransacao)
// habilita avaliar — o cliente nunca declara que concluiu. Mesma resposta repetida → 200 (deduplicada); outra → 409,
// sem sobrescrever. Corrida entre requisições resolve no unique (P2002), nunca por leitura-depois-escrita.
export async function registrarFeedbackJornada(
  db: DbFeedback,
  input: { jornadaId: string; usuarioId: string; valor: ValorFeedbackJornada },
): Promise<ResultadoFeedbackJornada> {
  const { jornadaId, usuarioId, valor } = input
  const concluida = await db.eventoJornada.findFirst({
    where: { jornada_id: jornadaId, usuario_id: usuarioId, tipo_evento: 'jornada_concluida' },
    select: { id: true },
  })
  if (!concluida) return { status: 409, codigo: CODIGO_JORNADA_NAO_CONCLUIDA, erro: 'Conclua a jornada antes de avaliar.' }

  const chave = chaveFeedbackJornada(usuarioId)
  try {
    await db.eventoJornada.create({
      data: { jornada_id: jornadaId, tipo_evento: TIPO_FEEDBACK_JORNADA, usuario_id: usuarioId, chave_idempotencia: chave, contexto: { feedback_valor: valor } },
    })
    return { status: 201, deduplicado: false, valor }
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') throw err
    const existente = await db.eventoJornada.findUnique({
      where: { jornada_id_chave_idempotencia: { jornada_id: jornadaId, chave_idempotencia: chave } },
      select: { contexto: true, tipo_evento: true, usuario_id: true },
    })
    const valorExistente = existente && existente.tipo_evento === TIPO_FEEDBACK_JORNADA && existente.usuario_id === usuarioId
      ? valorFeedbackDoContexto(existente.contexto) : null
    if (valorExistente === valor) return { status: 200, deduplicado: true, valor }
    return { status: 409, codigo: CODIGO_FEEDBACK_JA_REGISTRADO, erro: 'Você já avaliou esta jornada.', valorAnterior: valorExistente }
  }
}

// Filtro de eventos do GET público. Sem jornada habilitada devolve EXATAMENTE a consulta antiga (progresso por etapa);
// com habilitadas acrescenta, na MESMA consulta, só jornada_concluida/feedback_jornada das jornadas habilitadas.
export function filtroEventosProgressoJornada(usuarioId: string, jornadaIds: string[], habilitadasIds: string[]): Prisma.EventoJornadaWhereInput {
  const progresso: Prisma.EventoJornadaWhereInput = { jornada_id: { in: jornadaIds }, tipo_evento: { in: ['etapa_concluida', 'etapa_pulada'] } }
  if (habilitadasIds.length === 0) return { usuario_id: usuarioId, ...progresso }
  return {
    usuario_id: usuarioId,
    OR: [progresso, { jornada_id: { in: habilitadasIds }, tipo_evento: { in: ['jornada_concluida', TIPO_FEEDBACK_JORNADA] } }],
  }
}

export interface FeedbackPublicoJornada { pode_avaliar: boolean; valor: ValorFeedbackJornada | null }

// Sinal autoritativo por jornada habilitada, calculado dos eventos já lidos (sem consulta extra).
export function estadoFeedbackPorJornada(
  eventos: Array<{ jornada_id: string; tipo_evento: string; contexto: unknown }>,
  habilitadasIds: string[],
): Map<string, FeedbackPublicoJornada> {
  const habilitadas = new Set(habilitadasIds)
  const concluidas = new Set<string>()
  const valores = new Map<string, ValorFeedbackJornada>()
  for (const ev of eventos) {
    if (!habilitadas.has(ev.jornada_id)) continue
    if (ev.tipo_evento === 'jornada_concluida') concluidas.add(ev.jornada_id)
    else if (ev.tipo_evento === TIPO_FEEDBACK_JORNADA) {
      const valor = valorFeedbackDoContexto(ev.contexto)
      if (valor) valores.set(ev.jornada_id, valor)
    }
  }
  const resultado = new Map<string, FeedbackPublicoJornada>()
  for (const id of habilitadas) {
    const valor = valores.get(id) ?? null
    resultado.set(id, { pode_avaliar: concluidas.has(id) && !valor, valor })
  }
  return resultado
}

export interface ResumoFeedbackJornada {
  total: number
  por_valor: Array<{ valor: ValorFeedbackJornada; rotulo: string; total: number }>
}

// Agregado do painel a partir de linhas já agrupadas no banco ({ valor, total }): só conta valores da allowlist e devolve
// os 3 valores sempre (zeros incluídos); sem usuário/PII.
export function resumirFeedbackJornada(linhas: Array<{ valor: unknown; total: number }>): ResumoFeedbackJornada {
  const por: Record<string, number> = {}
  for (const { valor, total } of linhas) {
    if (typeof valor === 'string' && (VALORES_FEEDBACK_JORNADA as readonly string[]).includes(valor)) por[valor] = (por[valor] ?? 0) + total
  }
  const por_valor = VALORES_FEEDBACK_JORNADA.map(valor => ({ valor, rotulo: ROTULO_FEEDBACK_JORNADA[valor], total: por[valor] ?? 0 }))
  return { total: por_valor.reduce((soma, item) => soma + item.total, 0), por_valor }
}
