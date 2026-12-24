import type { Campanha } from '@prisma/client'
import prisma from './prisma'
import {
  avaliarPoliticaReexibicao, filtroFeedbackGeralReexibicao, fonteReferenciaReexibicao, POLITICA_REEXIBIR_A_CADA_24H,
  type FonteReferenciaReexibicao,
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

// Devolve null quando a política não é uma das quatro conhecidas (nenhum critério é produzido nem consulta feita).
export async function decidirReexibicao(
  campanha: CampanhaReexibicao & Parameters<typeof avaliarPoliticaReexibicao>[0] & Parameters<typeof buscarHistoricoReexibicao24h>[0],
  uid: string,
  agora: Date,
): Promise<DecisaoReexibicao | null> {
  const id = campanha.id
  const policy = campanha.politica_reexibicao || 'uma_vez_apos_visualizacao'
  // Só o feedback GERAL (nps/csat, Campanha.tipo_avaliacao_feedback) conta como "já respondida"; utilidade_destaque
  // é independente (espelha verificarHistorico do widget).
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(id, uid, campanha.tipo_avaliacao_feedback)

  if (policy === 'uma_vez_apos_visualizacao') {
    const jaViu = await prisma.eventoCampanha.findFirst({ where: { campanha_id: id, usuario_id: uid, tipo_evento: 'visualizacao' } })
    if (jaViu) return { status: 'bloqueado', motivo: 'ja_visualizou' }
    if (campanha.exige_confirmacao_leitura) {
      const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid } })
      return jaConf ? { status: 'bloqueado', motivo: 'ja_confirmou' } : { status: 'liberado', motivo: 'nao_viu_nem_confirmou' }
    }
    const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } })
    return uf ? { status: 'bloqueado', motivo: 'ja_respondeu' } : { status: 'liberado', motivo: 'nao_viu_nem_respondeu' }
  }

  if (policy === 'ate_responder_ou_confirmar') {
    if (campanha.exige_confirmacao_leitura) {
      const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid } })
      return jaConf ? { status: 'bloqueado', motivo: 'ja_confirmou' } : { status: 'liberado', motivo: 'nao_confirmou' }
    }
    const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } })
    return uf ? { status: 'bloqueado', motivo: 'ja_respondeu' } : { status: 'liberado', motivo: 'nao_respondeu' }
  }

  if (policy === POLITICA_REEXIBIR_A_CADA_24H) {
    // Mesma decisão pura e mesmas fontes do gating real (widget.ts).
    const resultado = avaliarPoliticaReexibicao(campanha, await buscarHistoricoReexibicao24h(campanha, uid), agora)
    return resultado.bloqueado
      ? { status: 'bloqueado', motivo: 'janela_24h', motivo24h: resultado.motivo }
      : { status: 'liberado', motivo: 'janela_24h_transcorrida' }
  }

  if (policy === 'reexibir_apos_dias') {
    // Mesmos dias (com fallback legado) e mesma âncora do gating real (avaliarPoliticaReexibicao): a contagem só
    // reinicia com confirmação, resposta ou, sem nenhuma das duas, visualização — não com a interação mais recente.
    const dias = campanha.reexibir_apos_dias ?? campanha.intervalo_reexibicao_dias
    if (!dias || dias <= 0) return { status: 'aviso', motivo: 'dias_nao_definido' }
    const [ultimaViz, ultimoFb, ultimaConf] = await Promise.all([
      prisma.eventoCampanha.findFirst({ where: { campanha_id: id, usuario_id: uid, tipo_evento: 'visualizacao' }, orderBy: { criado_em: 'desc' } }),
      prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } }),
      prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid }, orderBy: { criado_em: 'desc' } }),
    ])
    const fonte = fonteReferenciaReexibicao(campanha)
    const referencia = (fonte === 'confirmacao' ? ultimaConf : fonte === 'feedback' ? ultimoFb : ultimaViz)?.criado_em
    const ultima = ultimaInteracaoEmDias([referencia], agora)
    if (!ultima) return { status: 'liberado', motivo: 'sem_interacao', fonte }
    return ultima.diasDesde < dias
      ? { status: 'bloqueado', motivo: 'intervalo_em_curso', intervalo: { dias, diasDesde: ultima.diasDesde, maisRecente: ultima.maisRecente, fonte } }
      : { status: 'liberado', motivo: 'intervalo_transcorrido', intervalo: { dias, diasDesde: ultima.diasDesde }, fonte }
  }

  return null
}
