import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { TIPO_FEEDBACK_JORNADA, resumirFeedbackJornada, type ResumoFeedbackJornada } from './jornadaFeedback'

// JORNADA-F05 — resultados acumulados por Jornada (sem filtro de período). Só contagens de usuários DISTINTOS
// (usuario_id), nunca a lista de usuários/contexto. "Ainda não concluíram" = iniciaram e não concluíram
// (não é abandono: o usuário pode simplesmente voltar depois).

export interface ContagemFunil {
  abriram: number
  iniciaram: number
  concluiram: number
  iniciaram_e_concluiram: number
}

export interface LinhaGeral extends ContagemFunil { concluiram_sem_inicio: number }
export interface LinhaBloco { bloco_id: string | null, iniciaram: number, concluiram: number, iniciaram_e_concluiram: number }
export interface BlocoCatalogo { id: string, titulo: string, ordem: number, ativo: boolean }

export interface ResultadosJornada {
  // Metadados mínimos (a jornada já é lida para validar o tenant) — evita buscar a jornada completa só para o título.
  jornada: { id: string, titulo: string, ativo: boolean }
  usuarios: {
    abriram: number
    iniciaram: number
    concluiram: number
    iniciaram_e_concluiram: number
    ainda_nao_concluiram: number
    // Concluíram sem evento de início registrado (histórico anterior ao evento / eventos fora de ordem) — informado, nunca inventado.
    concluiram_sem_inicio_registrado: number
    // null = sem denominador (ninguém iniciou) → a UI mostra "n/d".
    taxa_conclusao: number | null
  }
  pacotes: Array<{
    bloco_id: string
    titulo: string
    ordem: number
    ativo: boolean
    iniciaram: number
    concluiram: number
    iniciaram_e_concluiram: number
    ainda_nao_concluiram: number
    taxa_conclusao: number | null
  }>
  // Eventos de pacotes que já foram excluídos (bloco_id nulo no histórico): preservados, sem título.
  pacotes_removidos: { iniciaram: number, concluiram: number, iniciaram_e_concluiram: number, ainda_nao_concluiram: number } | null
}

// E04: avaliação opcional ao concluir; fora do funil. `habilitado` informa se a coleta está ligada hoje (histórico fica visível).
export interface ResultadosJornadaComFeedback extends ResultadosJornada { feedback: { habilitado: boolean } & ResumoFeedbackJornada }

/** Taxa em % (1 casa) = quem iniciou E concluiu / quem iniciou; null se ninguém iniciou. */
export function taxaConclusao(iniciaramEConcluiram: number, iniciaram: number): number | null {
  if (!(iniciaram > 0)) return null
  return Math.round((iniciaramEConcluiram / iniciaram) * 1000) / 10
}

const naoNegativo = (n: number) => Math.max(0, n)

export function montarResultadosJornada(
  geral: LinhaGeral | undefined, porBloco: LinhaBloco[], blocos: BlocoCatalogo[],
  jornada: ResultadosJornada['jornada'] = { id: '', titulo: '', ativo: false },
): ResultadosJornada {
  const g = geral ?? { abriram: 0, iniciaram: 0, concluiram: 0, iniciaram_e_concluiram: 0, concluiram_sem_inicio: 0 }
  const mapa = new Map<string | null, LinhaBloco>(porBloco.map(l => [l.bloco_id, l]))

  const pacotes = [...blocos].sort((a, b) => a.ordem - b.ordem).map(b => {
    const l = mapa.get(b.id)
    const iniciaram = l?.iniciaram ?? 0
    const ambos = l?.iniciaram_e_concluiram ?? 0
    return {
      bloco_id: b.id, titulo: b.titulo, ordem: b.ordem, ativo: b.ativo,
      iniciaram, concluiram: l?.concluiram ?? 0, iniciaram_e_concluiram: ambos,
      ainda_nao_concluiram: naoNegativo(iniciaram - ambos),
      taxa_conclusao: taxaConclusao(ambos, iniciaram),
    }
  })

  const removidos = mapa.get(null)
  return {
    jornada,
    usuarios: {
      abriram: g.abriram, iniciaram: g.iniciaram, concluiram: g.concluiram,
      iniciaram_e_concluiram: g.iniciaram_e_concluiram,
      ainda_nao_concluiram: naoNegativo(g.iniciaram - g.iniciaram_e_concluiram),
      concluiram_sem_inicio_registrado: g.concluiram_sem_inicio,
      taxa_conclusao: taxaConclusao(g.iniciaram_e_concluiram, g.iniciaram),
    },
    pacotes,
    pacotes_removidos: removidos
      ? {
        iniciaram: removidos.iniciaram, concluiram: removidos.concluiram,
        iniciaram_e_concluiram: removidos.iniciaram_e_concluiram,
        ainda_nao_concluiram: naoNegativo(removidos.iniciaram - removidos.iniciaram_e_concluiram),
      }
      : null,
  }
}

const num = (v: unknown) => Number(v ?? 0)

/**
 * Resultados da Jornada do tenant (2 consultas agregadas parametrizadas + 1 de validação/catálogo de pacotes).
 * Retorna null se a jornada não existir NESTE tenant. As agregações também reaplicam o tenant via join em `jornadas`.
 * Usa o índice existente eventos_jornada(jornada_id).
 */
export async function buscarResultadosJornada(tenantId: string, jornadaId: string): Promise<ResultadosJornadaComFeedback | null> {
  const jornada = await prisma.jornada.findFirst({
    where: { id: jornadaId, tenant_id: tenantId },
    select: { id: true, titulo: true, ativo: true, feedback_habilitado: true, blocos: { select: { id: true, titulo: true, ordem: true, ativo: true } } },
  })
  if (!jornada) return null

  const [geral, porBloco, porFeedback] = await Promise.all([
    prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      WITH u AS (
        SELECT e.usuario_id,
               bool_or(e.tipo_evento = 'jornada_aberta') AS aberta,
               bool_or(e.tipo_evento = 'jornada_iniciada') AS iniciada,
               bool_or(e.tipo_evento = 'jornada_concluida') AS concluida
        FROM eventos_jornada e
        JOIN jornadas j ON j.id = e.jornada_id
        WHERE e.jornada_id = ${jornada.id} AND j.tenant_id = ${tenantId}
          AND e.usuario_id IS NOT NULL
          AND e.tipo_evento IN ('jornada_aberta', 'jornada_iniciada', 'jornada_concluida')
        GROUP BY e.usuario_id
      )
      SELECT COUNT(*) FILTER (WHERE aberta) AS abriram,
             COUNT(*) FILTER (WHERE iniciada) AS iniciaram,
             COUNT(*) FILTER (WHERE concluida) AS concluiram,
             COUNT(*) FILTER (WHERE iniciada AND concluida) AS iniciaram_e_concluiram,
             COUNT(*) FILTER (WHERE concluida AND NOT iniciada) AS concluiram_sem_inicio
      FROM u`),
    prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      WITH u AS (
        SELECT e.bloco_id, e.usuario_id,
               bool_or(e.tipo_evento = 'bloco_iniciado') AS iniciado,
               bool_or(e.tipo_evento = 'bloco_concluido') AS concluido
        FROM eventos_jornada e
        JOIN jornadas j ON j.id = e.jornada_id
        WHERE e.jornada_id = ${jornada.id} AND j.tenant_id = ${tenantId}
          AND e.usuario_id IS NOT NULL
          AND e.tipo_evento IN ('bloco_iniciado', 'bloco_concluido')
        GROUP BY e.bloco_id, e.usuario_id
      )
      SELECT bloco_id,
             COUNT(*) FILTER (WHERE iniciado) AS iniciaram,
             COUNT(*) FILTER (WHERE concluido) AS concluiram,
             COUNT(*) FILTER (WHERE iniciado AND concluido) AS iniciaram_e_concluiram
      FROM u GROUP BY bloco_id`),
    // E04: uma consulta fixa (distribuição por valor, sem usuário/contexto bruto). Tipo próprio, então não altera o funil acima.
    prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT e.contexto->>'feedback_valor' AS valor, COUNT(*) AS total
      FROM eventos_jornada e
      JOIN jornadas j ON j.id = e.jornada_id
      WHERE e.jornada_id = ${jornada.id} AND j.tenant_id = ${tenantId} AND e.tipo_evento = ${TIPO_FEEDBACK_JORNADA}
      GROUP BY 1`),
  ])

  const g = geral[0]
  const base = montarResultadosJornada(
    g ? {
      abriram: num(g.abriram), iniciaram: num(g.iniciaram), concluiram: num(g.concluiram),
      iniciaram_e_concluiram: num(g.iniciaram_e_concluiram), concluiram_sem_inicio: num(g.concluiram_sem_inicio),
    } : undefined,
    porBloco.map(l => ({
      bloco_id: (l.bloco_id as string | null) ?? null,
      iniciaram: num(l.iniciaram), concluiram: num(l.concluiram), iniciaram_e_concluiram: num(l.iniciaram_e_concluiram),
    })),
    jornada.blocos,
    { id: jornada.id, titulo: jornada.titulo, ativo: jornada.ativo },
  )
  const feedback = resumirFeedbackJornada(porFeedback.map(l => ({ valor: l.valor, total: num(l.total) })))
  return { ...base, feedback: { habilitado: jornada.feedback_habilitado, ...feedback } }
}
