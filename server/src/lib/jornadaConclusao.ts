import { Prisma } from '@prisma/client'

// Coordenação evento → conclusão de Jornada: avanço de etapa/pacote/jornada a partir de
// campanhas (evento, confirmação, feedback) e tours, sempre dentro da transação do chamador
// (`tx` injetado). Extraída de controllers/widget.ts na REF-003 (ARQ-002/M4); corpo idêntico
// ao original. Não depende de Express nem de controllers: o controller segue responsável por
// HTTP/status e por abrir a transação.

export interface ContextoCampanhaJornada {
  jornada_id: string
  bloco_id: string
  etapa_id: string
  execucao_jornada_id: string
}

export interface ProgressoConclusaoJornada {
  bloco_concluido: boolean
  jornada_concluida: boolean
}

export function calcularConclusoesJornada(
  blocos: Array<{ id: string; ativo: boolean; obrigatorio: boolean; etapas: Array<{ id: string; obrigatoria: boolean }> }>,
  etapasConcluidas: ReadonlySet<string>,
  blocoId: string,
): ProgressoConclusaoJornada {
  const bloco = blocos.find(item => item.id === blocoId && item.ativo)
  const blocoConcluido = Boolean(bloco) && bloco!.etapas.every(etapa => !etapa.obrigatoria || etapasConcluidas.has(etapa.id))
  const jornadaConcluida = blocos
    .filter(item => item.ativo && item.obrigatorio)
    .every(item => item.etapas.every(etapa => !etapa.obrigatoria || etapasConcluidas.has(etapa.id)))
  return { bloco_concluido: blocoConcluido, jornada_concluida: jornadaConcluida }
}

export async function sincronizarConclusoesJornadaEmTransacao(
  tx: Prisma.TransactionClient,
  jornadaId: string,
  blocoId: string,
  usuarioId: string,
  execucaoJornadaId: string,
): Promise<ProgressoConclusaoJornada> {
  const blocos = await tx.blocoJornada.findMany({
    where: { jornada_id: jornadaId, ativo: true },
    select: { id: true, ativo: true, obrigatorio: true, etapas: { where: { ativo: true }, select: { id: true, obrigatoria: true } } },
  })
  const eventos = await tx.eventoJornada.findMany({
    where: { jornada_id: jornadaId, usuario_id: usuarioId, tipo_evento: 'etapa_concluida' },
    select: { etapa_id: true },
  })
  const concluidas = new Set(eventos.flatMap(evento => evento.etapa_id ? [evento.etapa_id] : []))
  const progresso = calcularConclusoesJornada(blocos, concluidas, blocoId)

  if (progresso.bloco_concluido) {
    const chave = chaveEventoJornada({ execucao_jornada_id: execucaoJornadaId, jornada_id: jornadaId, bloco_id: blocoId, tipo_evento: 'bloco_concluido' })
    await tx.eventoJornada.upsert({
      where: { jornada_id_chave_idempotencia: { jornada_id: jornadaId, chave_idempotencia: chave } },
      create: { jornada_id: jornadaId, bloco_id: blocoId, tipo_evento: 'bloco_concluido', usuario_id: usuarioId, execucao_jornada_id: execucaoJornadaId, chave_idempotencia: chave },
      update: {},
    })
  }
  if (progresso.jornada_concluida) {
    const chave = chaveEventoJornada({ execucao_jornada_id: execucaoJornadaId, jornada_id: jornadaId, tipo_evento: 'jornada_concluida' })
    await tx.eventoJornada.upsert({
      where: { jornada_id_chave_idempotencia: { jornada_id: jornadaId, chave_idempotencia: chave } },
      create: { jornada_id: jornadaId, tipo_evento: 'jornada_concluida', usuario_id: usuarioId, execucao_jornada_id: execucaoJornadaId, chave_idempotencia: chave },
      update: {},
    })
  }
  return progresso
}

export function extrairContextoCampanhaJornada(contexto: unknown): ContextoCampanhaJornada | null {
  if (!contexto || typeof contexto !== 'object' || Array.isArray(contexto)) return null
  const bruto = (contexto as Record<string, unknown>).__up_jornada
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return null
  const valor = bruto as Record<string, unknown>
  const campos = ['jornada_id', 'bloco_id', 'etapa_id', 'execucao_jornada_id']
  if (campos.some(campo => typeof valor[campo] !== 'string' || !valor[campo])) return null
  return {
    jornada_id: String(valor.jornada_id),
    bloco_id: String(valor.bloco_id),
    etapa_id: String(valor.etapa_id),
    execucao_jornada_id: String(valor.execucao_jornada_id),
  }
}

export async function concluirEtapaCampanhaEmTransacao(
  tx: Prisma.TransactionClient,
  tenantId: string,
  campanhaId: string,
  usuarioId: string,
  contexto: unknown,
): Promise<{ aplicada: boolean; erro?: string; progresso?: ProgressoConclusaoJornada }> {
  const jornada = extrairContextoCampanhaJornada(contexto)
  if (!jornada) return { aplicada: false }

  const etapa = await tx.etapaJornada.findFirst({
    where: {
      id: jornada.etapa_id,
      bloco_id: jornada.bloco_id,
      campanha_id: campanhaId,
      tipo: 'campanha',
      bloco: { jornada_id: jornada.jornada_id, jornada: { tenant_id: tenantId, ativo: true }, ativo: true },
    },
    select: { id: true, bloco_id: true },
  })
  if (!etapa) return { aplicada: false, erro: 'Contexto de Jornada da Campanha inválido.' }

  const chave = `campanha:${jornada.execucao_jornada_id}:etapa:${etapa.id}:concluida`
  const evento = await tx.eventoJornada.upsert({
    where: { jornada_id_chave_idempotencia: { jornada_id: jornada.jornada_id, chave_idempotencia: chave } },
    create: {
      jornada_id: jornada.jornada_id,
      bloco_id: etapa.bloco_id,
      etapa_id: etapa.id,
      tipo_evento: 'etapa_concluida',
      usuario_id: usuarioId,
      execucao_jornada_id: jornada.execucao_jornada_id,
      chave_idempotencia: chave,
      contexto: { origem: 'campanha', campanha_id: campanhaId },
    },
    update: {},
  })
  if (!contextoEventoJornadaCorresponde(evento, {
    jornada_id: jornada.jornada_id,
    bloco_id: etapa.bloco_id,
    etapa_id: etapa.id,
    tipo_evento: 'etapa_concluida',
    usuario_id: usuarioId,
    execucao_jornada_id: jornada.execucao_jornada_id,
  })) return { aplicada: false, erro: 'Contexto de Jornada da Campanha conflita com uma conclusão existente.' }
  const progresso = await sincronizarConclusoesJornadaEmTransacao(
    tx, jornada.jornada_id, etapa.bloco_id, usuarioId, jornada.execucao_jornada_id,
  )
  return { aplicada: true, progresso }
}

export function chaveEventoJornada(input: {
  execucao_jornada_id: string
  jornada_id: string
  bloco_id?: string | null
  etapa_id?: string | null
  tipo_evento: string
}): string {
  return `${input.execucao_jornada_id}:${input.jornada_id}:${input.bloco_id || ''}:${input.etapa_id || ''}:${input.tipo_evento}`
}

export function contextoEventoJornadaCorresponde(
  evento: { jornada_id: string; bloco_id: string | null; etapa_id: string | null; tipo_evento: string; usuario_id: string | null; execucao_jornada_id: string | null },
  input: { jornada_id: string; bloco_id?: string | null; etapa_id?: string | null; tipo_evento: string; usuario_id?: string | null; execucao_jornada_id?: string | null },
): boolean {
  return evento.jornada_id === input.jornada_id
    && evento.bloco_id === (input.bloco_id || null)
    && evento.etapa_id === (input.etapa_id || null)
    && evento.tipo_evento === input.tipo_evento
    && evento.usuario_id === (input.usuario_id || null)
    && evento.execucao_jornada_id === (input.execucao_jornada_id || null)
}
