import type { Prisma } from '@prisma/client'
import prisma from './prisma'
import { chaveRegraExibicao } from './regrasExibicao'
import {
  avaliarPoliticaReexibicao, chaveRegraDoContexto, dataMaisRecentePorRegra, filtroFeedbackGeralReexibicao,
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
  // `chaveRegra` (REX-01) restringe feedback/confirmação à regra informada, com a mesma semântica de
  // chaveRegraDoContexto: só NÃO conta a linha cujo marcador é uma string não vazia de OUTRA regra; contexto nulo,
  // JSON null, marcador ausente, vazio ou de tipo não-string contam para todas. O Prisma não expressa isso, então
  // este caminho (e só ele) usa SQL estático parametrizado. Só o chamador que já validou a chave deve passá-la.
  opcoes: { ignorarVisualizacao?: boolean; chaveRegra?: string } = {},
  // A4: permite consultar pelo `tx` da transação que também grava (lock + verificação + insert no mesmo cliente).
  // Sem ele usa o cliente global, exatamente como antes.
  db: Pick<Prisma.TransactionClient, 'eventoCampanha' | 'feedback' | 'confirmacaoLeitura' | '$queryRaw'> = prisma,
): Promise<HistoricoResult> {
  const chaveRegra = opcoes.chaveRegra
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
    chaveRegra
      ? db.$queryRaw<Array<{ criado_em: Date }>>`
          SELECT criado_em FROM feedbacks
          WHERE campanha_id = ${filtroFeedbackGeral.campanha_id} AND usuario_id = ${filtroFeedbackGeral.usuario_id}
            AND tipo_avaliacao = ${filtroFeedbackGeral.tipo_avaliacao}
            AND (jsonb_typeof(contexto->'__up_regra') IS DISTINCT FROM 'string'
                 OR contexto->>'__up_regra' = '' OR contexto->>'__up_regra' = ${chaveRegra})
          ORDER BY criado_em DESC LIMIT 1`.then(linhas => linhas[0] ?? null)
      : db.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } }),
    chaveRegra
      ? db.$queryRaw<Array<{ criado_em: Date }>>`
          SELECT criado_em FROM confirmacoes_leitura
          WHERE campanha_id = ${campanha.id} AND usuario_id = ${uidStr}
            AND (jsonb_typeof(contexto->'__up_regra') IS DISTINCT FROM 'string'
                 OR contexto->>'__up_regra' = '' OR contexto->>'__up_regra' = ${chaveRegra})
          ORDER BY criado_em DESC LIMIT 1`.then(linhas => linhas[0] ?? null)
      : db.confirmacaoLeitura.findFirst({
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

// REX-01: valida a chave de regra que o widget carimba em `contexto.__up_regra` antes de usá-la como escopo de
// gravação. Só é aceita se (1) a campanha tem 2+ regras e uma delas gera exatamente essa chave e (2) há visualização
// persistida deste usuário/campanha com a MESMA chave (e, em sistema_tela, a mesma tela da regra). O servidor não
// prova `data_cy` nem a URL real do host: nesses modos a prova é só a visualização com a mesma chave. Sem prova,
// devolve null e quem chama mantém a guarda por campanha.
// `informado` traz sistema/tela enviados no próprio feedback: o sistema, se vier, precisa bater com a campanha; em
// sistema_tela a tela é obrigatória e precisa bater com a regra (sem ela, guarda global).
export async function resolverChaveRegraFeedback(
  campanha: { id: string; sistema?: string | null },
  uidStr: string,
  contexto: unknown,
  informado: { sistema?: unknown; tela?: unknown } = {},
  db: Pick<Prisma.TransactionClient, 'campanhaRegraExibicao' | 'eventoCampanha'> = prisma,
): Promise<string | null> {
  const chave = chaveRegraDoContexto(contexto)
  if (!chave) return null
  const sistemaInformado = typeof informado.sistema === 'string' ? informado.sistema.trim() : ''
  if (sistemaInformado && campanha.sistema && sistemaInformado !== campanha.sistema.trim()) return null
  const regras = await db.campanhaRegraExibicao.findMany({
    where: { campanha_id: campanha.id },
    select: { modo_identificacao: true, tela: true, url_contem: true, data_cy: true },
  })
  if (regras.length < 2) return null
  const regra = regras.find(r => chaveRegraExibicao(r) === chave)
  if (!regra) return null
  const telaInformada = typeof informado.tela === 'string' ? informado.tela.trim() : ''
  // sistema_tela: sem tela informada não há como conferir a regra → guarda global (o widget atual informa config.tela)
  if (chave.startsWith('st|') && (!telaInformada || telaInformada !== (regra.tela ?? '').trim())) return null
  const viz = await db.eventoCampanha.findFirst({
    where: {
      campanha_id: campanha.id,
      usuario_id: uidStr,
      tipo_evento: 'visualizacao',
      contexto: { path: ['__up_regra'], equals: chave },
      ...(chave.startsWith('st|') ? { tela: (regra.tela ?? '').trim() } : {}),
    },
    select: { id: true },
  })
  return viz ? chave : null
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
  return regrasBloqueadas(campanha, regras, { vizs, fbs, confs, fechs }, agora)
}

type LinhaHistorico = { criado_em: Date; contexto: unknown }

// Decisão por regra a partir das linhas (ordem desc) de UMA campanha; comum à rota individual e ao lote.
function regrasBloqueadas(
  campanha: Parameters<typeof avaliarPoliticaReexibicao>[0],
  regras: Parameters<typeof chaveRegraExibicao>[0][],
  { vizs, fbs, confs, fechs }: { vizs: LinhaHistorico[]; fbs: LinhaHistorico[]; confs: LinhaHistorico[]; fechs: LinhaHistorico[] },
  agora: Date,
): string[] {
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

type CampanhaLote = Parameters<typeof verificarHistoricoPorRegra>[0] & { regras: Parameters<typeof verificarHistoricoPorRegra>[1] }
type LinhaLote = { campanha_id: string; tipo: string; regra: string | null; criado_em: Date }

// Mesma decisão de verificarHistoricoPorRegra para várias campanhas, com número FIXO de consultas (3). O banco devolve
// só a data mais recente por campanha + tipo + `__up_regra`, em vez do histórico inteiro. O CASE espelha
// chaveRegraDoContexto: só string não vazia é chave; o resto (null) conta para todas as regras.
// `campanhas` já vem filtrada pelo tenant resolvido no controller; as consultas se limitam a esses IDs e ao usuário.
export async function verificarHistoricoPorRegraEmLote(
  campanhas: CampanhaLote[],
  uidStr: string,
  agora: Date,
): Promise<Map<string, string[]>> {
  if (campanhas.length === 0) return new Map()
  const ids = campanhas.map(c => c.id)
  const tipos = campanhas.map(c => c.tipo_avaliacao_feedback)
  // Só 'reexibir_a_cada_24h' lê fechamentos.
  const ids24h = campanhas.filter(c => c.politica_reexibicao === POLITICA_REEXIBIR_A_CADA_24H).map(c => c.id)

  const [eventos, feedbacks, confirmacoes] = await Promise.all([
    prisma.$queryRaw<LinhaLote[]>`
      SELECT campanha_id, tipo_evento AS tipo,
             CASE WHEN jsonb_typeof(contexto->'__up_regra') = 'string' THEN NULLIF(contexto->>'__up_regra', '') END AS regra,
             MAX(criado_em) AS criado_em
      FROM eventos_campanha
      WHERE usuario_id = ${uidStr}
        AND ((tipo_evento = 'visualizacao' AND campanha_id = ANY(${ids}::text[]))
          OR (tipo_evento = 'fechamento_manual' AND campanha_id = ANY(${ids24h}::text[])))
      GROUP BY 1, 2, 3`,
    prisma.$queryRaw<LinhaLote[]>`
      SELECT f.campanha_id, f.tipo_avaliacao AS tipo,
             CASE WHEN jsonb_typeof(f.contexto->'__up_regra') = 'string' THEN NULLIF(f.contexto->>'__up_regra', '') END AS regra,
             MAX(f.criado_em) AS criado_em
      FROM feedbacks f
      JOIN unnest(${ids}::text[], ${tipos}::text[]) AS alvo(campanha_id, tipo)
        ON f.campanha_id = alvo.campanha_id AND f.tipo_avaliacao = alvo.tipo
      WHERE f.usuario_id = ${uidStr}
      GROUP BY 1, 2, 3`,
    prisma.$queryRaw<LinhaLote[]>`
      SELECT campanha_id, 'confirmacao' AS tipo,
             CASE WHEN jsonb_typeof(contexto->'__up_regra') = 'string' THEN NULLIF(contexto->>'__up_regra', '') END AS regra,
             MAX(criado_em) AS criado_em
      FROM confirmacoes_leitura
      WHERE usuario_id = ${uidStr} AND campanha_id = ANY(${ids}::text[])
      GROUP BY 1, 2, 3`,
  ])

  const porCampanha = (linhas: LinhaLote[]) => {
    const mapa = new Map<string, Array<LinhaHistorico & { tipo: string }>>()
    for (const l of [...linhas].sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())) {
      const lista = mapa.get(l.campanha_id) ?? []
      lista.push({ tipo: l.tipo, criado_em: l.criado_em, contexto: l.regra === null ? null : { __up_regra: l.regra } })
      mapa.set(l.campanha_id, lista)
    }
    return mapa
  }
  const ev = porCampanha(eventos)
  const fb = porCampanha(feedbacks)
  const conf = porCampanha(confirmacoes)

  return new Map(campanhas.map(c => [c.id, regrasBloqueadas(c, c.regras, {
    vizs: (ev.get(c.id) ?? []).filter(l => l.tipo === 'visualizacao'),
    fechs: (ev.get(c.id) ?? []).filter(l => l.tipo === 'fechamento_manual'),
    fbs: fb.get(c.id) ?? [],
    confs: conf.get(c.id) ?? [],
  }, agora)]))
}
