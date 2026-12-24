import prisma from './prisma'

// A3 — integridade das gravações públicas de campanha (evento, confirmação, feedback, utilidade do destaque).
// Distinta da elegibilidade de EXIBIÇÃO: aqui só se decide se uma gravação pode ser aceita para a campanha.
//  - RASCUNHO ou início futuro: nunca foi exibível, então nenhuma gravação é aceita (histórico não faz bypass).
//  - ATIVA em vigência: comportamento de sempre, sem consulta extra (anônimo inclusive).
//  - INATIVA ou vencida: nada de nova visualização nem de interação que não tenha começado; só a CONCLUSÃO de uma
//    exibição anterior, por usuário identificado com visualização prévia da mesma campanha registrada dentro da vigência,
//    não futura e até 24h antes (limite inclusivo).
// Limite: o usuario_id é autodeclarado pelo host (A5); a "prova" de exibição reduz gravação indevida, não a impede de forma
// absoluta contra quem forja usuário e campanha.

export const JANELA_CONCLUSAO_MS = 24 * 60 * 60 * 1000

export type ResultadoGravacao = 'permitida' | 'indisponivel' | 'sem_exibicao'

export interface CampanhaGravacao {
  id: string
  status: string
  data_inicio: Date | null
  data_fim: Date | null
}

type ClasseCampanha = 'vigente' | 'indisponivel' | 'encerrada'

// Pura: classifica pelo status e pela vigência (início/fim inclusivos, como no filtro público).
export function classificarCampanhaParaGravacao(c: Pick<CampanhaGravacao, 'status' | 'data_inicio' | 'data_fim'>, agora: Date): ClasseCampanha {
  if (c.status === 'RASCUNHO') return 'indisponivel'
  if (c.data_inicio && c.data_inicio > agora) return 'indisponivel'
  if (c.status === 'ATIVA' && !(c.data_fim && c.data_fim < agora)) return 'vigente'
  return 'encerrada'
}

// Pura: intervalo em que a visualização precisa ter sido registrada para provar a exibição (null = janela vazia).
export function janelaProvaExibicao(c: Pick<CampanhaGravacao, 'data_inicio' | 'data_fim'>, agora: Date): { gte: Date; lte: Date } | null {
  const limiteInferior = agora.getTime() - JANELA_CONCLUSAO_MS
  const gte = new Date(Math.max(limiteInferior, c.data_inicio ? c.data_inicio.getTime() : limiteInferior))
  const lte = new Date(Math.min(agora.getTime(), c.data_fim ? c.data_fim.getTime() : agora.getTime()))
  return gte > lte ? null : { gte, lte }
}

// `novaVisualizacao`: a gravação é uma nova impressão (tipo_evento 'visualizacao'); em campanha inativa/vencida nunca persiste,
// para que uma exibição inelegível não renove a janela de prova. Só consulta o banco no caso inativa/vencida.
export async function avaliarGravacaoCampanha(
  campanha: CampanhaGravacao,
  opcoes: { usuarioId?: string | null; novaVisualizacao?: boolean },
  agora: Date,
): Promise<ResultadoGravacao> {
  const classe = classificarCampanhaParaGravacao(campanha, agora)
  if (classe === 'indisponivel') return 'indisponivel'
  if (classe === 'vigente') return 'permitida'

  if (opcoes.novaVisualizacao || !opcoes.usuarioId) return 'sem_exibicao'
  const janela = janelaProvaExibicao(campanha, agora)
  if (!janela) return 'sem_exibicao'
  const prova = await prisma.eventoCampanha.findFirst({
    where: { campanha_id: campanha.id, usuario_id: opcoes.usuarioId, tipo_evento: 'visualizacao', criado_em: { gte: janela.gte, lte: janela.lte } },
    select: { id: true },
  })
  return prova ? 'permitida' : 'sem_exibicao'
}
