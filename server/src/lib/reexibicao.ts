import { chaveRegraExibicao } from './regrasExibicao'

// Política de reexibição de campanhas — REGRAS PURAS (sem Prisma, sem HTTP).
// Extraída de controllers/widget.ts na REF-001 (ARQ-002/M2): era a única fonte da regra e
// também era importada por controllers/campanhas.ts (dependência controller → controller).
// As regras NÃO foram alteradas; o código abaixo é o original, apenas realocado.
// A leitura do histórico no banco vive em ./reexibicaoHistorico.

export type HistoricoResult =
  | { bloqueado: false }
  | { bloqueado: true; motivo: string }

export interface CampanhaReexibicao {
  politica_reexibicao: string
  reexibir_apos_dias: number | null
  intervalo_reexibicao_dias: number | null
  exige_confirmacao_leitura: boolean
  feedback_habilitado: boolean
}

export interface HistoricoReexibicao {
  ultimaVisualizacao: Date | null
  ultimoFeedback: Date | null
  ultimaConfirmacao: Date | null
  // Só usado por 'reexibir_a_cada_24h' (fechamento manual da modal). Opcional
  // de propósito: as demais políticas nunca leem nem buscam este campo.
  ultimoFechamento?: Date | null
}

// "A cada 24 horas" — política EXPLÍCITA, distinta de reexibir_apos_dias=1
// (que muda de âncora conforme o tipo da campanha e conta em dias inteiros).
// Reaproveita as colunas existentes: politica_reexibicao é String (não enum
// de banco), reexibir_apos_dias fica null. Sem migration.
export const POLITICA_REEXIBIR_A_CADA_24H = 'reexibir_a_cada_24h'
export const INTERVALO_REEXIBICAO_24H_MS = 24 * 60 * 60 * 1000
// Evento próprio (e não 'dispensa') para o fechamento manual da modal:
// 'dispensa' já alimenta os KPIs/listagens de destaque_elemento no dashboard,
// e gravar fechamentos de modal nele alteraria essas métricas.
export const TIPO_EVENTO_FECHAMENTO_MANUAL = 'fechamento_manual'

// Fonte única do filtro usado pelo gating de "campanha respondida"
// (reexibição) — só o feedback GERAL (nps/csat, resolvido por
// Campanha.tipo_avaliacao_feedback) conta; utilidade_destaque nunca
// participa aqui, nem bloqueia nem é bloqueado por nps/csat (regra de
// produto: são independentes). Reaproveitada por verificarHistorico
// (widget.ts, gating real do widget público) e pelo diagnóstico/simulação
// de elegibilidade em campanhas.ts, pra nunca divergir entre os dois.
// Função pura, testável sem Prisma real.
export function filtroFeedbackGeralReexibicao(
  campanhaId: string,
  usuarioId: string,
  tipoAvaliacaoFeedback: string
): { campanha_id: string; usuario_id: string; tipo_avaliacao: string } {
  return { campanha_id: campanhaId, usuario_id: usuarioId, tipo_avaliacao: tipoAvaliacaoFeedback }
}

// Qual evento serve de referência para a contagem de "reexibir após X dias".
// A contagem deve reiniciar apenas com uma resposta (feedback/NPS ou confirmação de leitura) —
// visualizar, fechar sem responder, clicar no CTA ou disparar um evento genérico não contam.
export type FonteReferenciaReexibicao = 'confirmacao' | 'feedback' | 'visualizacao'

export function fonteReferenciaReexibicao(campanha: {
  exige_confirmacao_leitura: boolean
  feedback_habilitado: boolean
}): FonteReferenciaReexibicao {
  if (campanha.exige_confirmacao_leitura) return 'confirmacao'
  if (campanha.feedback_habilitado) return 'feedback'
  // Campanha sem resposta/confirmação (ex.: comunicado informativo) — usa a última visualização.
  return 'visualizacao'
}

const MOTIVO_BASE_REEXIBICAO: Record<FonteReferenciaReexibicao, string> = {
  confirmacao: 'Campanha já confirmada.',
  feedback: 'Campanha já respondida.',
  visualizacao: 'Campanha já exibida.',
}

// Função pura: decide se a política "reexibir_apos_dias" bloqueia a exibição,
// dado a referência (data já resolvida pelo caller) e a data atual.
export function avaliarReexibicaoPorDias(
  dias: number | null,
  referencia: Date | null,
  agora: Date,
  fonte: FonteReferenciaReexibicao
): HistoricoResult {
  if (!dias || dias <= 0) return { bloqueado: false }
  if (!referencia) return { bloqueado: false }

  const diasDesde = Math.floor((agora.getTime() - referencia.getTime()) / 86400000)
  if (diasDesde < dias) {
    return {
      bloqueado: true,
      motivo: MOTIVO_BASE_REEXIBICAO[fonte] + ' Disponível novamente em ' + (dias - diasDesde) + ' dia(s).',
    }
  }
  return { bloqueado: false }
}

// Função pura: "A cada 24 horas". A referência é o instante MAIS RECENTE entre
// fechamento manual, visualização, resposta e confirmação — assim:
//  - fechou manualmente -> 24h contadas do fechamento (visualização anterior
//    é sempre mais antiga, nunca prevalece);
//  - fechou sem responder/confirmar -> pode voltar em 24h (feedback e
//    confirmação nunca são exigidos por esta política);
//  - foi interrompida por navegação sem fechar -> a própria visualização
//    protege contra reabertura imediata (24h da exibição).
// Intervalo em milissegundos exatos (nunca virada de calendário): bloqueia
// com delta < 24h, libera com delta >= 24h.
export function avaliarReexibicaoA24h(historico: HistoricoReexibicao, agora: Date): HistoricoResult {
  const datas = [
    historico.ultimoFechamento,
    historico.ultimaVisualizacao,
    historico.ultimoFeedback,
    historico.ultimaConfirmacao,
  ].filter((d): d is Date => !!d)
  if (datas.length === 0) return { bloqueado: false }

  const referencia = Math.max(...datas.map(d => d.getTime()))
  const restanteMs = INTERVALO_REEXIBICAO_24H_MS - (agora.getTime() - referencia)
  if (restanteMs <= 0) return { bloqueado: false }

  const horas = Math.ceil(restanteMs / 3600000)
  return {
    bloqueado: true,
    motivo: 'Campanha exibida recentemente. Disponível novamente em até ' + horas + ' hora(s).',
  }
}

// Decisão autoritativa e pura das políticas de reexibição. O campo
// intervalo_reexibicao_dias antecede reexibir_apos_dias; continua valendo
// como fallback para campanhas legadas que já o tinham preenchido.
export function avaliarPoliticaReexibicao(
  campanha: CampanhaReexibicao,
  historico: HistoricoReexibicao,
  agora: Date
): HistoricoResult {
  const policy = campanha.politica_reexibicao || 'uma_vez_apos_visualizacao'

  if (policy === POLITICA_REEXIBIR_A_CADA_24H) return avaliarReexibicaoA24h(historico, agora)

  if (policy === 'uma_vez_apos_visualizacao') {
    if (historico.ultimaVisualizacao) return { bloqueado: true, motivo: 'Campanha já exibida para este usuário.' }
    if (campanha.exige_confirmacao_leitura && historico.ultimaConfirmacao) {
      return { bloqueado: true, motivo: 'Campanha já confirmada por este usuário.' }
    }
    if (!campanha.exige_confirmacao_leitura && historico.ultimoFeedback) {
      return { bloqueado: true, motivo: 'Campanha já respondida por este usuário.' }
    }
  }

  if (policy === 'ate_responder_ou_confirmar') {
    if (campanha.exige_confirmacao_leitura && historico.ultimaConfirmacao) {
      return { bloqueado: true, motivo: 'Campanha já confirmada por este usuário.' }
    }
    if (!campanha.exige_confirmacao_leitura && historico.ultimoFeedback) {
      return { bloqueado: true, motivo: 'Campanha já respondida por este usuário.' }
    }
  }

  if (policy === 'reexibir_apos_dias') {
    const dias = campanha.reexibir_apos_dias ?? campanha.intervalo_reexibicao_dias
    const fonte = fonteReferenciaReexibicao(campanha)
    const referencia = fonte === 'confirmacao'
      ? historico.ultimaConfirmacao
      : fonte === 'feedback'
        ? historico.ultimoFeedback
        : historico.ultimaVisualizacao
    return avaliarReexibicaoPorDias(dias, referencia, agora, fonte)
  }

  return { bloqueado: false }
}

// ─── Escopo de reexibição POR REGRA (destino) ─────────────────────────────
// A política de "mostrar uma vez" / reexibição é aplicada por CAMPANHA +
// REGRA de exibição, não pela campanha inteira: ver/dispensar/responder em
// /app/home não pode suprimir a campanha em /app/profissional-saude. O
// widget carimba `contexto.__up_regra` (chaveRegraExibicao) em
// visualização/feedback/confirmação SÓ quando a campanha tem 2+ regras.
// Linhas SEM essa chave (legado, ou campanha de 1 regra) contam para TODAS
// as regras — nunca "reabrem" o que já estava bloqueado.

// Lê a chave de regra carimbada no contexto de um evento/feedback/confirmação.
export function chaveRegraDoContexto(ctx: unknown): string | null {
  if (ctx && typeof ctx === 'object' && !Array.isArray(ctx)) {
    const v = (ctx as Record<string, unknown>).__up_regra
    return typeof v === 'string' && v ? v : null
  }
  return null
}

// Data mais recente, dentre `linhas` já ordenadas desc por criado_em, de uma
// linha cujo `__up_regra` é EXATAMENTE `chave` OU está ausente (conta pra
// qualquer regra). Função pura, testável sem Prisma.
export function dataMaisRecentePorRegra(
  linhas: Array<{ criado_em: Date; contexto: unknown }>,
  chave: string,
): Date | null {
  for (const l of linhas) {
    const k = chaveRegraDoContexto(l.contexto)
    if (k === null || k === chave) return l.criado_em
  }
  return null
}

// A campanha continua elegível se ALGUMA regra estiver "aberta": chave nula
// (não escopável -> gating fica no client) OU não presente em `bloqueadas`.
export function algumaRegraAberta(
  regras: Array<{ modo_identificacao: string; tela: string | null; url_contem: string | null; data_cy: string | null }>,
  bloqueadas: string[],
): boolean {
  return regras.some(r => {
    const k = chaveRegraExibicao(r)
    return k === null || !bloqueadas.includes(k)
  })
}
