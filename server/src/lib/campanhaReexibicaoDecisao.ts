import type { Campanha } from '@prisma/client'
import prisma from './prisma'
import {
  avaliarPoliticaReexibicao, dataMaisRecentePorRegra, filtroFeedbackGeralReexibicao, fonteReferenciaReexibicao,
  POLITICA_REEXIBIR_A_CADA_24H, TIPO_EVENTO_FECHAMENTO_MANUAL, type FonteReferenciaReexibicao,
} from './reexibicao'
import { buscarHistoricoReexibicao24h } from './reexibicaoHistorico'
import { ultimaInteracaoEmDias } from './campanhaElegibilidadeRegras'

// Decisão de reexibição de uma campanha para um usuário na simulação de elegibilidade (REF-013). Só leitura.
// Antes escrita duas vezes (campanha avaliada, com mensagens; concorrentes, só booleana). Aqui fica só a DECISÃO
// tipada e as consultas, na ordem original; as mensagens de cada motivo são montadas por quem apresenta o resultado
// (campanhaElegibilidade). O chamador trata "sem usuário" e "always-show" antes de chamar.

export type MotivoLiberado =
  | 'nao_viu_nem_confirmou' | 'nao_viu_nem_respondeu'    // uma_vez_apos_visualizacao
  | 'nao_confirmou' | 'nao_respondeu'                    // ate_responder_ou_confirmar
  | 'janela_24h_transcorrida'                            // reexibir_a_cada_24h
  | 'sem_interacao' | 'intervalo_transcorrido'           // reexibir_apos_dias

export type MotivoBloqueio =
  | 'ja_visualizou' | 'ja_confirmou' | 'ja_respondeu'
  | 'janela_24h'                                         // detalhe em `motivo24h`
  | 'intervalo_em_curso'                                 // detalhes em `intervalo`

export type DecisaoReexibicao =
  | { status: 'liberado'; motivo: MotivoLiberado; intervalo?: { dias: number; diasDesde: number }; fonte?: FonteReferenciaReexibicao }
  | { status: 'bloqueado'; motivo: Exclude<MotivoBloqueio, 'janela_24h' | 'intervalo_em_curso'> }
  | { status: 'bloqueado'; motivo: 'janela_24h'; motivo24h: string }
  | { status: 'bloqueado'; motivo: 'intervalo_em_curso'; intervalo: { dias: number; diasDesde: number; maisRecente: Date; fonte: FonteReferenciaReexibicao } }
  | { status: 'aviso'; motivo: 'dias_nao_definido' }

type CampanhaReexibicao = Pick<Campanha, 'id' | 'politica_reexibicao' | 'exige_confirmacao_leitura' | 'tipo_avaliacao_feedback' | 'reexibir_apos_dias'>

type LinhaHistorico = { criado_em: Date; contexto: unknown }

// Sem chave: a consulta única de sempre (campanha inteira). Com chave (campanha multi-regra): todas as linhas, só com
// criado_em/contexto, e vale a mais recente da regra ou legada (dataMaisRecentePorRegra, como verificarHistoricoPorRegra).
async function ultimaPorRegra(
  chave: string | null, primeira: () => Promise<{ criado_em: Date } | null>, todas: () => Promise<LinhaHistorico[]>,
): Promise<Date | null> {
  if (!chave) return (await primeira())?.criado_em ?? null
  return dataMaisRecentePorRegra(await todas(), chave)
}

// Devolve null quando a política não é uma das quatro conhecidas (nenhum critério é produzido nem consulta feita).
// `chaveRegra` (chaveEscopoReexibicao) restringe o histórico à regra de exibição casada; null = campanha inteira.
export async function decidirReexibicao(
  campanha: CampanhaReexibicao & Parameters<typeof avaliarPoliticaReexibicao>[0] & Parameters<typeof buscarHistoricoReexibicao24h>[0],
  uid: string,
  agora: Date,
  chaveRegra: string | null = null,
): Promise<DecisaoReexibicao | null> {
  const id = campanha.id
  const policy = campanha.politica_reexibicao || 'uma_vez_apos_visualizacao'
  // Só o feedback GERAL (nps/csat, Campanha.tipo_avaliacao_feedback) conta como "já respondida"; utilidade_destaque
  // é independente (espelha verificarHistorico do widget).
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(id, uid, campanha.tipo_avaliacao_feedback)
  const whereViz = { campanha_id: id, usuario_id: uid, tipo_evento: 'visualizacao' }
  const whereConf = { campanha_id: id, usuario_id: uid }
  const desc = { orderBy: { criado_em: 'desc' as const } }
  const campos = { select: { criado_em: true, contexto: true } }
  const dataViz = (ordenar: boolean) => ultimaPorRegra(chaveRegra,
    () => prisma.eventoCampanha.findFirst({ where: whereViz, ...(ordenar && desc) }),
    () => prisma.eventoCampanha.findMany({ where: whereViz, ...desc, ...campos }))
  const dataConf = (ordenar: boolean) => ultimaPorRegra(chaveRegra,
    () => prisma.confirmacaoLeitura.findFirst({ where: whereConf, ...(ordenar && desc) }),
    () => prisma.confirmacaoLeitura.findMany({ where: whereConf, ...desc, ...campos }))
  const dataFeedback = () => ultimaPorRegra(chaveRegra,
    () => prisma.feedback.findFirst({ where: filtroFeedbackGeral, ...desc }),
    () => prisma.feedback.findMany({ where: filtroFeedbackGeral, ...desc, ...campos }))

  if (policy === 'uma_vez_apos_visualizacao') {
    if (await dataViz(false)) return { status: 'bloqueado', motivo: 'ja_visualizou' }
    if (campanha.exige_confirmacao_leitura) {
      return await dataConf(false) ? { status: 'bloqueado', motivo: 'ja_confirmou' } : { status: 'liberado', motivo: 'nao_viu_nem_confirmou' }
    }
    return await dataFeedback() ? { status: 'bloqueado', motivo: 'ja_respondeu' } : { status: 'liberado', motivo: 'nao_viu_nem_respondeu' }
  }

  if (policy === 'ate_responder_ou_confirmar') {
    if (campanha.exige_confirmacao_leitura) {
      return await dataConf(false) ? { status: 'bloqueado', motivo: 'ja_confirmou' } : { status: 'liberado', motivo: 'nao_confirmou' }
    }
    return await dataFeedback() ? { status: 'bloqueado', motivo: 'ja_respondeu' } : { status: 'liberado', motivo: 'nao_respondeu' }
  }

  if (policy === POLITICA_REEXIBIR_A_CADA_24H) {
    // Mesma decisão pura e mesmas fontes do gating real (widget.ts).
    let historico
    if (chaveRegra) {
      const [ultimaVisualizacao, ultimoFeedback, ultimaConfirmacao, fechamentos] = await Promise.all([
        dataViz(true), dataFeedback(), dataConf(true),
        prisma.eventoCampanha.findMany({ where: { ...whereConf, tipo_evento: TIPO_EVENTO_FECHAMENTO_MANUAL }, ...desc, ...campos }),
      ])
      historico = { ultimaVisualizacao, ultimoFeedback, ultimaConfirmacao, ultimoFechamento: dataMaisRecentePorRegra(fechamentos, chaveRegra) }
    } else {
      historico = await buscarHistoricoReexibicao24h(campanha, uid)
    }
    const resultado = avaliarPoliticaReexibicao(campanha, historico, agora)
    return resultado.bloqueado
      ? { status: 'bloqueado', motivo: 'janela_24h', motivo24h: resultado.motivo }
      : { status: 'liberado', motivo: 'janela_24h_transcorrida' }
  }

  if (policy === 'reexibir_apos_dias') {
    // Mesmos dias (com fallback legado) e mesma âncora do gating real (avaliarPoliticaReexibicao): a contagem só
    // reinicia com confirmação, resposta ou, sem nenhuma das duas, visualização — não com a interação mais recente.
    const dias = campanha.reexibir_apos_dias ?? campanha.intervalo_reexibicao_dias
    if (!dias || dias <= 0) return { status: 'aviso', motivo: 'dias_nao_definido' }
    const [ultimaViz, ultimoFb, ultimaConf] = await Promise.all([dataViz(true), dataFeedback(), dataConf(true)])
    const fonte = fonteReferenciaReexibicao(campanha)
    const referencia = fonte === 'confirmacao' ? ultimaConf : fonte === 'feedback' ? ultimoFb : ultimaViz
    const ultima = ultimaInteracaoEmDias([referencia], agora)
    if (!ultima) return { status: 'liberado', motivo: 'sem_interacao', fonte }
    return ultima.diasDesde < dias
      ? { status: 'bloqueado', motivo: 'intervalo_em_curso', intervalo: { dias, diasDesde: ultima.diasDesde, maisRecente: ultima.maisRecente, fonte } }
      : { status: 'liberado', motivo: 'intervalo_transcorrido', intervalo: { dias, diasDesde: ultima.diasDesde }, fonte }
  }

  return null
}
