import type { Prisma } from '@prisma/client'
import prisma from './prisma'
import { chaveRegraExibicao } from './regrasExibicao'
import {
  avaliarPoliticaReexibicao, dataMaisRecentePorRegra, filtroFeedbackGeralReexibicao,
  POLITICA_REEXIBIR_A_CADA_24H, TIPO_EVENTO_FECHAMENTO_MANUAL,
  type HistoricoReexibicao, type HistoricoResult,
} from './reexibicao'

// Leitura do HISTÓRICO do usuário (visualização, feedback, confirmação, fechamento) usada
// pela política de reexibição. Extraída de controllers/widget.ts na REF-001 (ARQ-002/M2);
// consultas, filtros e ordenação são exatamente os originais. As decisões vêm de ./reexibicao.
// Cada função recebe a campanha JÁ validada pelo chamador (tenant resolvido no controller).

export async function verificarHistorico(
  campanha: {
    id: string
    politica_reexibicao: string
    reexibir_apos_dias: number | null
    intervalo_reexibicao_dias: number | null
    exige_confirmacao_leitura: boolean
    feedback_habilitado: boolean
    tipo_avaliacao_feedback: string
  },
  uidStr: string,
  agora: Date,
  opcoes: { ignorarVisualizacao?: boolean } = {},
  // A4: permite consultar pelo `tx` da transação que também grava (lock + verificação + insert no mesmo cliente).
  // Sem ele usa o cliente global, exatamente como antes.
  db: Pick<Prisma.TransactionClient, 'eventoCampanha' | 'feedback' | 'confirmacaoLeitura'> = prisma,
): Promise<HistoricoResult> {
  // Gating de reexibição é só sobre o feedback GERAL da campanha (nps/csat,
  // resolvido por Campanha.tipo_avaliacao_feedback) — utilidade_destaque é
  // independente por definição (avaliar "essa melhoria foi útil?" num
  // destaque nunca conta como "respondeu a campanha", e nunca é bloqueado
  // por já ter respondido NPS/CSAT nem vice-versa). Ver validarAvaliacaoFeedback.
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(campanha.id, uidStr, campanha.tipo_avaliacao_feedback)

  const [ultimaViz, ultimoFb, ultimaConf, ultimoFech] = await Promise.all([
    db.eventoCampanha.findFirst({
      where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: 'visualizacao' },
      orderBy: { criado_em: 'desc' },
    }),
    db.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } }),
    db.confirmacaoLeitura.findFirst({
      where: { campanha_id: campanha.id, usuario_id: uidStr },
      orderBy: { criado_em: 'desc' },
    }),
    // Só a política "A cada 24 horas" lê o fechamento — as demais não pagam
    // a query extra. Com ignorarVisualizacao (validação de uma RESPOSTA, ver
    // registrarFeedback) o fechamento também é ignorado: fechar a campanha
    // em outra aba não pode barrar o envio de uma resposta já iniciada. O
    // fechamento continua valendo normalmente na elegibilidade de EXIBIÇÃO
    // (buscarCandidatas/buscarCampanha, que não passam essa opção).
    campanha.politica_reexibicao === POLITICA_REEXIBIR_A_CADA_24H && !opcoes.ignorarVisualizacao
      ? db.eventoCampanha.findFirst({
          where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: TIPO_EVENTO_FECHAMENTO_MANUAL },
          orderBy: { criado_em: 'desc' },
        })
      : Promise.resolve(null),
  ])

  return avaliarPoliticaReexibicao(campanha, {
    ultimaVisualizacao: opcoes.ignorarVisualizacao ? null : (ultimaViz?.criado_em ?? null),
    ultimoFeedback: ultimoFb?.criado_em ?? null,
    ultimaConfirmacao: ultimaConf?.criado_em ?? null,
    ultimoFechamento: opcoes.ignorarVisualizacao ? null : (ultimoFech?.criado_em ?? null),
  }, agora)
}

// Histórico completo (sem escopo por regra) para o simulador de
// elegibilidade em campanhas.ts — mesma origem de dados do gating real de
// 'reexibir_a_cada_24h', pra o diagnóstico nunca divergir do widget.
export async function buscarHistoricoReexibicao24h(
  campanha: { id: string; tipo_avaliacao_feedback: string },
  uidStr: string,
): Promise<HistoricoReexibicao> {
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(campanha.id, uidStr, campanha.tipo_avaliacao_feedback)
  const [viz, fb, conf, fech] = await Promise.all([
    prisma.eventoCampanha.findFirst({ where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: 'visualizacao' }, orderBy: { criado_em: 'desc' } }),
    prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } }),
    prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: campanha.id, usuario_id: uidStr }, orderBy: { criado_em: 'desc' } }),
    prisma.eventoCampanha.findFirst({ where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: TIPO_EVENTO_FECHAMENTO_MANUAL }, orderBy: { criado_em: 'desc' } }),
  ])
  return {
    ultimaVisualizacao: viz?.criado_em ?? null,
    ultimoFeedback: fb?.criado_em ?? null,
    ultimaConfirmacao: conf?.criado_em ?? null,
    ultimoFechamento: fech?.criado_em ?? null,
  }
}

// Avalia a política de reexibição para CADA regra e devolve as chaves das
// que estão bloqueadas agora. Campanha de 1 regra -> devolve [chave] ou []
// (idêntico a verificarHistorico). Regras sem chave (valor vazio) são
// ignoradas aqui (o gating cai no client / localStorage anônimo).
export async function verificarHistoricoPorRegra(
  campanha: {
    id: string
    politica_reexibicao: string
    reexibir_apos_dias: number | null
    intervalo_reexibicao_dias: number | null
    exige_confirmacao_leitura: boolean
    feedback_habilitado: boolean
    tipo_avaliacao_feedback: string
  },
  regras: Array<{ modo_identificacao: string; tela: string | null; url_contem: string | null; data_cy: string | null }>,
  uidStr: string,
  agora: Date,
): Promise<string[]> {
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(campanha.id, uidStr, campanha.tipo_avaliacao_feedback)
  const [vizs, fbs, confs, fechs] = await Promise.all([
    prisma.eventoCampanha.findMany({
      where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: 'visualizacao' },
      orderBy: { criado_em: 'desc' },
      select: { criado_em: true, contexto: true },
    }),
    prisma.feedback.findMany({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' }, select: { criado_em: true, contexto: true } }),
    prisma.confirmacaoLeitura.findMany({
      where: { campanha_id: campanha.id, usuario_id: uidStr },
      orderBy: { criado_em: 'desc' },
      select: { criado_em: true, contexto: true },
    }),
    // Só 'reexibir_a_cada_24h' lê fechamentos — demais políticas não pagam a query.
    campanha.politica_reexibicao === POLITICA_REEXIBIR_A_CADA_24H
      ? prisma.eventoCampanha.findMany({
          where: { campanha_id: campanha.id, usuario_id: uidStr, tipo_evento: TIPO_EVENTO_FECHAMENTO_MANUAL },
          orderBy: { criado_em: 'desc' },
          select: { criado_em: true, contexto: true },
        })
      : Promise.resolve([] as Array<{ criado_em: Date; contexto: unknown }>),
  ])
  const bloqueadas: string[] = []
  for (const regra of regras) {
    const chave = chaveRegraExibicao(regra)
    if (!chave) continue
    const resultado = avaliarPoliticaReexibicao(campanha, {
      ultimaVisualizacao: dataMaisRecentePorRegra(vizs, chave),
      ultimoFeedback: dataMaisRecentePorRegra(fbs, chave),
      ultimaConfirmacao: dataMaisRecentePorRegra(confs, chave),
      ultimoFechamento: dataMaisRecentePorRegra(fechs, chave),
    }, agora)
    if (resultado.bloqueado) bloqueadas.push(chave)
  }
  return bloqueadas
}
