/**
 * REG-02 — núcleo PURO da régua pós-feedback (sem Prisma, sem I/O, sem relógio implícito). Nada aqui é importado por
 * app/rotas/widget ainda; REG-03 (config), REG-04 (enqueue transacional) e REG-05..07 (entrega por canal) o usarão.
 * Contrato: docs/produto/regua-pos-feedback.md. Os limites abaixo espelham os CHECKs da migration.
 */

export const CANAIS_REGUA = ['IN_APP', 'EMAIL', 'WHATSAPP'] as const
export type CanalRegua = (typeof CANAIS_REGUA)[number]
export const STATUS_REGRA = ['RASCUNHO', 'ATIVA', 'PAUSADA'] as const
export type StatusRegra = (typeof STATUS_REGRA)[number]
export const PUBLICOS_REGUA = ['SEM_OBSERVACAO', 'TODOS_DA_FAIXA'] as const
export type PublicoRegua = (typeof PUBLICOS_REGUA)[number]

/**
 * CAPACIDADE do canal (decisão de serviço, fail-closed; o banco só valida o enum). IN_APP não precisa de nada externo.
 * Externo só é ativável com provider configurado E consentimento confirmado, informados pelo chamador (REG-06/07).
 * O padrão nega tudo que não for IN_APP: omitir a capacidade nunca habilita um canal.
 */
export type CapacidadesCanal = Partial<Record<Exclude<CanalRegua, 'IN_APP'>, { configurado: boolean; consentimentoConfirmado: boolean }>>
export function canalAtivavel(canal: CanalRegua, capacidades: CapacidadesCanal = {}): boolean {
  if (canal === 'IN_APP') return true
  const c = capacidades[canal]
  return c?.configurado === true && c?.consentimentoConfirmado === true
}

export const LIMITES_REGUA = Object.freeze({
  mensagemMax: 500, atrasoMinutosMax: 10_080, validadeHorasMin: 1, validadeHorasMax: 720,
  tentativasMax: 3, tentativasPadrao: 1, prioridadeMax: 1000, prioridadePadrao: 100, respostaMax: 2000,
})

export interface RegraConfig {
  campanhaTipoAvaliacao: string // Campanha.tipo_avaliacao_feedback (só 'nps' é aceito)
  status: StatusRegra
  canal: CanalRegua
  notaMin: number
  notaMax: number
  publico: PublicoRegua
  mensagem: string
  atrasoMinutos: number
  validadeHoras: number
  maxTentativas: number
  prioridade: number
}

const inteiro = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const TEXTO_SIMPLES_INVALIDO = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|<\s*[a-zA-Z/!?]/

/** Valida a configuração (retorna TODOS os erros; vazio = válida). Mensagens genéricas, sem eco do conteúdo. */
export function validarRegraFeedback(r: RegraConfig, capacidades: CapacidadesCanal = {}, opcoes: { inAppHabilitado?: boolean } = {}): string[] {
  const e: string[] = []
  if (r.campanhaTipoAvaliacao !== 'nps') e.push('A régua só se aplica a campanhas NPS.')
  if (!(STATUS_REGRA as readonly string[]).includes(r.status)) e.push('Status inválido.')
  if (!(CANAIS_REGUA as readonly string[]).includes(r.canal)) e.push('Canal inválido.')
  else if (r.status === 'ATIVA' && !canalAtivavel(r.canal, capacidades)) e.push('Este canal não está disponível para ativação.')
  else if (r.status === 'ATIVA' && r.canal === 'IN_APP' && opcoes.inAppHabilitado !== true) e.push('A ativação do canal in-app ainda não está habilitada neste ambiente.')
  if (!inteiro(r.notaMin, 0, 10) || !inteiro(r.notaMax, 0, 10) || r.notaMin > r.notaMax) e.push('Faixa de notas inválida (inteiros de 0 a 10, mínimo ≤ máximo).')
  if (!(PUBLICOS_REGUA as readonly string[]).includes(r.publico)) e.push('Público inválido.')
  const msg = typeof r.mensagem === 'string' ? r.mensagem.trim() : ''
  if (!msg || msg.length > LIMITES_REGUA.mensagemMax || TEXTO_SIMPLES_INVALIDO.test(msg)) e.push(`Mensagem obrigatória, texto simples, até ${LIMITES_REGUA.mensagemMax} caracteres.`)
  if (!inteiro(r.atrasoMinutos, 0, LIMITES_REGUA.atrasoMinutosMax)) e.push('Atraso fora do limite.')
  if (!inteiro(r.validadeHoras, LIMITES_REGUA.validadeHorasMin, LIMITES_REGUA.validadeHorasMax)) e.push('Validade fora do limite.')
  if (!inteiro(r.maxTentativas, 1, LIMITES_REGUA.tentativasMax)) e.push('Tentativas fora do limite.')
  if (!inteiro(r.prioridade, 0, LIMITES_REGUA.prioridadeMax)) e.push('Prioridade fora do limite.')
  return e
}

/** Flag de capacidade do backend (REG-03): ativar regra IN_APP só com REGUA_FEEDBACK_ENABLED=true (padrão: desligada; REG-05 conclui). */
export function reguaFeedbackHabilitada(env: Record<string, string | undefined> = process.env): boolean {
  return env.REGUA_FEEDBACK_ENABLED === 'true'
}

/** Capacidade in-app exposta ao cliente: exige a flag global E o opt-in persistido do tenant. */
export function reguaInAppExposta(tenantOptin: boolean, env: Record<string, string | undefined> = process.env): boolean {
  return tenantOptin === true && reguaFeedbackHabilitada(env)
}

const ESCALAS: Record<string, { min: number; max: number }> = { nps: { min: 0, max: 10 }, csat: { min: 1, max: 5 } }

/** Nota original com a escala do tipo; tipo sem escala ou nota fora dela = null (nada inventado). */
export function avaliacaoComEscala(tipoAvaliacao: string, nota: number | null): { nota: number; min: number; max: number } | null {
  const escala = ESCALAS[tipoAvaliacao]
  return escala && nota !== null && nota >= escala.min && nota <= escala.max ? { nota, ...escala } : null
}

/** Resposta complementar: texto simples não vazio, até 2000 (CHECK da entrega); devolve o texto aparado. */
export function validarRespostaComplementar(texto: unknown): string | null {
  const t = typeof texto === 'string' ? texto.trim() : ''
  return t && t.length <= LIMITES_REGUA.respostaMax && !TEXTO_SIMPLES_INVALIDO.test(t) ? t : null
}

const CAMPOS_REGRA: Array<[string, keyof RegraConfig, 'texto' | 'numero']> = [
  ['status', 'status', 'texto'], ['canal', 'canal', 'texto'], ['publico', 'publico', 'texto'], ['mensagem', 'mensagem', 'texto'],
  ['nota_min', 'notaMin', 'numero'], ['nota_max', 'notaMax', 'numero'], ['atraso_minutos', 'atrasoMinutos', 'numero'],
  ['validade_horas', 'validadeHoras', 'numero'], ['max_tentativas', 'maxTentativas', 'numero'], ['prioridade', 'prioridade', 'numero'],
]

/**
 * Sobrepõe o corpo da requisição (snake_case) sobre a base (defaults na criação / regra atual na edição). Só os campos da
 * lista branca são lidos (tenant_id/campanha_id/versao nunca entram aqui); tipo errado vira erro. A validação de
 * negócio continua em `validarRegraFeedback` (única fonte; o frontend só espelha por UX).
 */
export function aplicarCorpoRegra(base: Partial<RegraConfig>, body: unknown): { config: RegraConfig; erros: string[] } {
  const corpo = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const config: Record<string, unknown> = { ...base }
  const erros: string[] = []
  for (const [chave, campo, tipo] of CAMPOS_REGRA) {
    if (!Object.prototype.hasOwnProperty.call(corpo, chave) || corpo[chave] === undefined) continue
    if (typeof corpo[chave] !== (tipo === 'texto' ? 'string' : 'number')) erros.push(`Campo ${chave} com tipo inválido.`)
    else config[campo] = corpo[chave]
  }
  return { config: config as unknown as RegraConfig, erros }
}

export interface RegraParaSelecao extends Pick<RegraConfig, 'status' | 'canal' | 'notaMin' | 'notaMax' | 'publico' | 'prioridade'> {
  id: string
  criadoEm: Date
}
export interface FeedbackParaRegua {
  tipoAvaliacao: string
  nota: number | null
  observacao: string | null
  usuarioId: string | null
  /** Feedback.sistema: a identidade in-app é tenant + sistema + usuário (A5 não a prova externamente). */
  sistema: string | null
}

const preenchido = (v: unknown) => typeof v === 'string' && v.trim() !== ''

/** Uma regra atinge este feedback? (status ATIVA, canal ativável, NPS, nota na faixa, público, usuário+sistema identificados) */
export function regraSeAplica(r: RegraParaSelecao, f: FeedbackParaRegua, capacidades: CapacidadesCanal = {}): boolean {
  if (r.status !== 'ATIVA' || !canalAtivavel(r.canal, capacidades)) return false
  if (f.tipoAvaliacao !== 'nps' || f.nota === null || !Number.isInteger(f.nota) || f.nota < r.notaMin || f.nota > r.notaMax) return false
  if (!preenchido(f.usuarioId) || !preenchido(f.sistema)) return false // anônimo/sem sistema nunca recebe follow-up (nem in-app)
  if (r.publico === 'SEM_OBSERVACAO' && (f.observacao ?? '').trim() !== '') return false
  return true
}

/** Escolha determinística de UMA regra por feedback: maior prioridade; empate → criada antes; empate → menor id. */
export function selecionarRegra<T extends RegraParaSelecao>(regras: readonly T[], f: FeedbackParaRegua, capacidades: CapacidadesCanal = {}): T | null {
  const candidatas = regras.filter((r) => regraSeAplica(r, f, capacidades))
  if (candidatas.length === 0) return null
  return candidatas.slice().sort((a, b) =>
    b.prioridade - a.prioridade || a.criadoEm.getTime() - b.criadoEm.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
}

/** Janela da entrega a partir do instante da resposta persistida (determinística; expira = disponível + validade). */
export function calcularJanelaEntrega(feedbackCriadoEm: Date, r: Pick<RegraConfig, 'atrasoMinutos' | 'validadeHoras'>): { disponivelEm: Date; expiraEm: Date } {
  const disponivelEm = new Date(feedbackCriadoEm.getTime() + r.atrasoMinutos * 60_000)
  return { disponivelEm, expiraEm: new Date(disponivelEm.getTime() + r.validadeHoras * 3_600_000) }
}

export interface EntregaParaDecisao {
  estado: 'PENDENTE' | 'ENTREGUE' | 'RESPONDIDO' | 'EXPIRADO' | 'CANCELADO'
  /** Snapshot do público da regra na criação: a decisão NUNCA lê o filtro atual (editado) da regra. */
  publico: PublicoRegua
  tentativas: number
  maxTentativas: number
  disponivelEm: Date
  expiraEm: Date
}
export type SituacaoEntrega =
  | 'FINALIZADA' // respondida/expirada/cancelada: nada a fazer
  | 'EXPIRADA' // passou da validade: marcar EXPIRADO (idempotente)
  | 'PAUSADA' // regra não está ATIVA: não entregar (sem tocar na linha)
  | 'CANCELAR_COM_OBSERVACAO' // SEM_OBSERVACAO e o usuário já comentou depois
  | 'AGUARDANDO' // ainda não chegou disponivel_em (inclui retentativa reprogramada)
  | 'ESGOTADA' // sem tentativas restantes: NÃO entregar de novo, mas segue podendo ser respondida até expirar
  | 'ENTREGAVEL' // PENDENTE ou ENTREGUE sem resposta (retentativa dentro da validade)

/**
 * Decide o que fazer com UMA entrega agora. Pura e idempotente: mesma entrada → mesma saída. A leitura do status da
 * regra substitui qualquer UPDATE em massa ao pausar. `observacaoPosterior` = existe observação do mesmo usuário na
 * campanha depois da resposta original (só importa quando o público SNAPSHOT da entrega é SEM_OBSERVACAO).
 * "Entregável" é só ELEGIBILIDADE: contar entrega/exibição exige confirmação real (claim/lease, REG-04/05), nunca a consulta.
 */
export function situacaoEntrega(
  e: EntregaParaDecisao,
  ctx: { agora: Date; regraStatus: StatusRegra; observacaoPosterior: boolean },
): SituacaoEntrega {
  if (e.estado === 'RESPONDIDO' || e.estado === 'EXPIRADO' || e.estado === 'CANCELADO') return 'FINALIZADA'
  if (ctx.agora.getTime() >= e.expiraEm.getTime()) return 'EXPIRADA'
  if (ctx.regraStatus !== 'ATIVA') return 'PAUSADA'
  if (e.publico === 'SEM_OBSERVACAO' && ctx.observacaoPosterior) return 'CANCELAR_COM_OBSERVACAO'
  if (e.tentativas >= e.maxTentativas) return 'ESGOTADA'
  if (ctx.agora.getTime() < e.disponivelEm.getTime()) return 'AGUARDANDO'
  return 'ENTREGAVEL'
}

/** A resposta complementar é aceita só em entrega já ENTREGUE e ainda dentro da validade (esgotada de tentativas continua valendo). */
export function aceitaResposta(e: Pick<EntregaParaDecisao, 'estado' | 'expiraEm'>, agora: Date): boolean {
  return e.estado === 'ENTREGUE' && agora.getTime() < e.expiraEm.getTime()
}

/** Intervalo mínimo entre tentativas de uma mesma entrega (retentativa só após este tempo; nunca em laço). */
export const INTERVALO_RETENTATIVA_MINUTOS = 60

/** Próxima disponibilidade após uma tentativa sem resposta; null se não há mais tentativas (a entrega deve expirar). */
export function proximaDisponibilidade(e: Pick<EntregaParaDecisao, 'tentativas' | 'maxTentativas' | 'expiraEm'>, agora: Date): Date | null {
  if (e.tentativas + 1 >= e.maxTentativas) return null // a tentativa que acabou de ocorrer era a última
  const prox = new Date(agora.getTime() + INTERVALO_RETENTATIVA_MINUTOS * 60_000)
  return prox.getTime() < e.expiraEm.getTime() ? prox : null
}
