import { Prisma, PrismaClient } from '@prisma/client'

// PERF-03: agregados do dashboard de um tour calculados no PostgreSQL. O
// retorno cresce com o nº de passos/origens/valores de feedback, nunca com o
// nº de eventos. Os filtros abaixo ESPELHAM o whereComum (Prisma) de
// buscarDashboard — ao mudar um, mudar o outro e rodar tourDashboard.pgitest.ts.
// O chamador é responsável por ter validado que o tour é do tenant.
export interface FiltrosDashboardTour {
  tourId: string
  origem?: string
  criadoEm?: { gte?: Date; lte?: Date }
  passoOrdem: number | null
  cliente?: string
  usuario?: string
  unidade?: string
}

export interface AgregadosDashboardTour {
  origens: Array<{ origem: string; execucoes: number; iniciados: number; concluidos: number; pulados: number }>
  legado: Array<{ ordem: number; visualizacoes: number; nao_encontrados: number }>
  legado_concluidos: number
  // indice = posição do passo na lista ordenada (ordens podem repetir)
  modernos: Array<{ indice: number; visualizacoes: number; elemento_nao_encontrado: number; avancos_estimados: number; abandonos_estimados: number }>
  feedback: Array<{ valor: string; total: number }>
}

// Mesma tradução dos filtros JSON do Prisma: equals compara o valor jsonb;
// string_contains só casa string e usa LIKE sem escapar curingas.
const igual = (chave: string, termo: string) => Prisma.sql`contexto -> ${chave}::text = ${JSON.stringify(termo)}::jsonb`
const contem = (chave: string, termo: string) =>
  Prisma.sql`(contexto ->> ${chave}::text LIKE ${`%${termo}%`}::text AND jsonb_typeof(contexto -> ${chave}::text) = 'string')`
// criado_em é timestamp sem fuso gravado em UTC; não depender do fuso da sessão.
const instante = (d: Date) => Prisma.sql`(${d.toISOString()}::text::timestamptz AT TIME ZONE 'UTC')`

function condicoes(f: FiltrosDashboardTour): Prisma.Sql {
  const e: Prisma.Sql[] = [Prisma.sql`tour_id = ${f.tourId}`]
  if (f.origem === 'autonomo' || f.origem === 'jornada') e.push(Prisma.sql`origem = ${f.origem}`)
  else if (f.origem === 'desconhecida') e.push(Prisma.sql`(origem IS NULL OR origem NOT IN ('autonomo', 'jornada'))`)
  if (f.criadoEm?.gte) e.push(Prisma.sql`criado_em >= ${instante(f.criadoEm.gte)}`)
  if (f.criadoEm?.lte) e.push(Prisma.sql`criado_em <= ${instante(f.criadoEm.lte)}`)
  if (f.passoOrdem != null) e.push(Prisma.sql`passo_ordem = ${f.passoOrdem}`)
  if (f.cliente) e.push(Prisma.sql`(${igual('cliente_id', f.cliente)} OR ${contem('cliente_nome', f.cliente)})`)
  if (f.usuario) {
    e.push(Prisma.sql`(usuario_id ILIKE ${`%${f.usuario}%`}::text OR ${contem('usuario_nome', f.usuario)} OR ${contem('usuario_email', f.usuario)})`)
  }
  if (f.unidade) {
    e.push(Prisma.sql`(${igual('unidade_id', f.unidade)} OR ${contem('unidade_nome', f.unidade)} OR ${igual('clinica_id', f.unidade)} OR ${contem('clinica_nome', f.unidade)})`)
  }
  return Prisma.join(e, ' AND ')
}

export async function agregarDashboardTour(
  db: Pick<PrismaClient, '$queryRaw'>,
  filtros: FiltrosDashboardTour,
  ordensDosPassos: number[],
  valoresFeedback: string[],
): Promise<AgregadosDashboardTour> {
  const [linha] = await db.$queryRaw<Array<{ dados: AgregadosDashboardTour }>>`
    WITH base AS (
      SELECT id, tipo_evento, passo_ordem,
             NULLIF(execucao_id, '') AS exec,
             CASE WHEN origem IN ('autonomo', 'jornada') THEN origem ELSE 'desconhecida' END AS origem,
             CASE WHEN tipo_evento = 'feedback_tour' AND jsonb_typeof(contexto -> 'feedback_valor') = 'string'
                  THEN contexto ->> 'feedback_valor' END AS feedback
      FROM eventos_tour
      WHERE ${condicoes(filtros)}
    ),
    passos AS (
      SELECT (idx - 1)::int AS indice, valor::int AS ordem, LEAD(valor::int) OVER (ORDER BY idx) AS proxima
      FROM jsonb_array_elements_text(${JSON.stringify(ordensDosPassos)}::text::jsonb) WITH ORDINALITY AS t(valor, idx)
    ),
    chaves AS (
      SELECT origem,
             bool_or(tipo_evento = 'inicio') AS iniciou,
             bool_or(tipo_evento = 'concluido') AS concluiu,
             bool_or(tipo_evento = 'pulado') AS pulou
      FROM base
      GROUP BY origem, COALESCE(exec, 'legado:' || id)
    ),
    origens AS (
      SELECT origem,
             COUNT(*)::int AS execucoes,
             (COUNT(*) FILTER (WHERE iniciou))::int AS iniciados,
             (COUNT(*) FILTER (WHERE concluiu))::int AS concluidos,
             (COUNT(*) FILTER (WHERE pulou))::int AS pulados
      FROM chaves GROUP BY origem
    ),
    legado AS (
      SELECT passo_ordem AS ordem,
             (COUNT(*) FILTER (WHERE tipo_evento = 'passo_visualizado'))::int AS visualizacoes,
             (COUNT(*) FILTER (WHERE tipo_evento = 'elemento_nao_encontrado'))::int AS nao_encontrados
      FROM base
      WHERE exec IS NULL AND passo_ordem IN (SELECT ordem FROM passos)
      GROUP BY passo_ordem
    ),
    execucoes AS (
      SELECT exec,
             bool_or(tipo_evento = 'concluido') AS concluiu,
             bool_or(tipo_evento = 'pulado') AS pulou,
             MAX(passo_ordem) FILTER (WHERE tipo_evento = 'passo_visualizado') AS ultima,
             array_agg(DISTINCT passo_ordem) FILTER (WHERE tipo_evento = 'passo_visualizado' AND passo_ordem IS NOT NULL) AS vistas,
             array_agg(DISTINCT passo_ordem) FILTER (WHERE tipo_evento = 'elemento_nao_encontrado' AND passo_ordem IS NOT NULL) AS ausentes,
             array_agg(DISTINCT passo_ordem) FILTER (WHERE tipo_evento IN ('passo_visualizado', 'elemento_nao_encontrado') AND passo_ordem IS NOT NULL) AS envolvidas
      FROM base WHERE exec IS NOT NULL GROUP BY exec
    ),
    modernos AS (
      SELECT p.indice,
             (COUNT(*) FILTER (WHERE p.ordem = ANY(e.vistas)))::int AS visualizacoes,
             (COUNT(*) FILTER (WHERE p.ordem = ANY(e.ausentes)))::int AS elemento_nao_encontrado,
             (COUNT(*) FILTER (WHERE p.ordem = ANY(e.vistas) AND CASE WHEN p.proxima IS NULL THEN e.concluiu ELSE p.proxima = ANY(e.vistas) END))::int AS avancos_estimados,
             (COUNT(*) FILTER (WHERE NOT e.concluiu AND e.pulou AND e.ultima = p.ordem))::int AS abandonos_estimados
      FROM execucoes e
      CROSS JOIN LATERAL unnest(e.envolvidas) AS v(ordem)
      JOIN passos p ON p.ordem = v.ordem
      GROUP BY p.indice
    ),
    feedback AS (
      SELECT feedback AS valor, COUNT(*)::int AS total FROM base
      WHERE feedback IN (${Prisma.join(valoresFeedback)})
      GROUP BY feedback
    )
    SELECT json_build_object(
      'origens', COALESCE((SELECT json_agg(origens) FROM origens), '[]'::json),
      'legado', COALESCE((SELECT json_agg(legado) FROM legado), '[]'::json),
      'legado_concluidos', (SELECT COUNT(*)::int FROM base WHERE exec IS NULL AND tipo_evento = 'concluido'),
      'modernos', COALESCE((SELECT json_agg(modernos) FROM modernos), '[]'::json),
      'feedback', COALESCE((SELECT json_agg(feedback) FROM feedback), '[]'::json)
    ) AS dados
  `
  return linha.dados
}
