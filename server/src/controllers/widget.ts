import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import { emitirTokenTelefone, verificarTokenTelefone } from '../lib/feedbackTelefoneToken'
import prisma from '../lib/prisma'
import { resolverTenantPublico } from '../lib/tenantGuards'
import { FREQUENCIAS_TOUR, validarContextoExecucaoTour } from '../lib/tourContracts'
import { verificarTokenPreviewJornada } from '../lib/jornadaPreviewToken'
import { passaSegmentacao, lerCampoContexto, SegCtx } from '../lib/segmentacao'
import { ocultarTenantId } from '../lib/respostaPublica'
import { isAlwaysShowUser } from '../lib/usuarioValidacao'
import { buscarCampanha, buscarCandidatas, construirFiltroCandidatas, destaquesRespondidos } from './widget/campanhas'
import {
  TIPO_EVENTO_FECHAMENTO_MANUAL,
} from '../lib/reexibicao'
import { verificarHistorico } from '../lib/reexibicaoHistorico'

// Compatibilidade: a política de reexibição e a comparação de listas foram extraídas para
// lib/ (REF-001). Estes re-exports preservam a API que testes e consumidores legados
// importam de './widget'; novos consumidores devem importar direto de lib/.
export {
  avaliarPoliticaReexibicao, avaliarReexibicaoA24h, avaliarReexibicaoPorDias, fonteReferenciaReexibicao,
  dataMaisRecentePorRegra, chaveRegraDoContexto, filtroFeedbackGeralReexibicao,
  POLITICA_REEXIBIR_A_CADA_24H, INTERVALO_REEXIBICAO_24H_MS, TIPO_EVENTO_FECHAMENTO_MANUAL,
} from '../lib/reexibicao'
export type { FonteReferenciaReexibicao } from '../lib/reexibicao'
export { buscarHistoricoReexibicao24h } from '../lib/reexibicaoHistorico'
export { listaContemInsensitive, passaSegmentacao, lerCampoContexto } from '../lib/segmentacao'
export { ocultarTenantId } from '../lib/respostaPublica'
// Campanhas públicas (REF-002): handlers em ./widget/campanhas; re-exportados para a rota e testes legados.
export { buscarCampanha, buscarCandidatas, construirFiltroCandidatas, destaquesRespondidos }

interface ContextoCampanhaJornada {
  jornada_id: string
  bloco_id: string
  etapa_id: string
  execucao_jornada_id: string
}

interface ProgressoConclusaoJornada {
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

async function sincronizarConclusoesJornadaEmTransacao(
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

function extrairContextoCampanhaJornada(contexto: unknown): ContextoCampanhaJornada | null {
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

async function concluirEtapaCampanhaEmTransacao(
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

export function chaveEventoTour(input: { execucao_id: string; tipo_evento: string; passo_ordem?: number | null }): string {
  return `${input.execucao_id}:${input.tipo_evento}:${input.passo_ordem ?? ''}`
}

export function contextoEventoTourCorresponde(
  evento: { tour_id: string; tipo_evento: string; passo_ordem: number | null; usuario_id: string | null; execucao_id: string | null; origem: string | null; gatilho: string | null; jornada_id: string | null; bloco_id: string | null; etapa_id: string | null },
  input: { tour_id: string; tipo_evento: string; passo_ordem?: number | null; usuario_id?: string | null; execucao_id: string; origem: string; gatilho?: string | null; jornada_id?: string | null; bloco_id?: string | null; etapa_id?: string | null },
): boolean {
  return evento.tour_id === input.tour_id
    && evento.tipo_evento === input.tipo_evento
    && evento.passo_ordem === (input.passo_ordem ?? null)
    && evento.usuario_id === (input.usuario_id || null)
    && evento.execucao_id === input.execucao_id
    && evento.origem === input.origem
    && evento.gatilho === (input.gatilho || null)
    && evento.jornada_id === (input.jornada_id || null)
    && evento.bloco_id === (input.bloco_id || null)
    && evento.etapa_id === (input.etapa_id || null)
}

function campanhaPublicaExecutavel(campanha: {
  feedback_habilitado: boolean
  exige_confirmacao_leitura: boolean
  url_botao: string | null
  conteudos: Array<{ url_botao: string | null }>
  destaques: Array<{ url_botao: string | null }>
}): boolean {
  return campanha.feedback_habilitado || campanha.exige_confirmacao_leitura || Boolean(
    campanha.url_botao?.trim()
    || campanha.conteudos.some(item => item.url_botao?.trim())
    || campanha.destaques.some(item => item.url_botao?.trim())
  )
}

// Tipos de evento aceitos por /api/widget/evento. Os 2 primeiros já
// existiam (modal_automatica); os 2 últimos são específicos de
// destaque_elemento — o widget manda destaque_item_id junto (ver
// validarDestaqueItemEvento abaixo), nunca os outros dois formatos.
export const TIPOS_EVENTO_CAMPANHA = ['visualizacao', 'clique_cta', 'interacao_badge', 'dispensa', TIPO_EVENTO_FECHAMENTO_MANUAL]

// Decide se um destaque_item_id enviado no evento pode ser aceito — função
// pura (não toca no banco), testável sem DB/tenant de verdade. Quem chama
// busca o item só por id (sem escopar por campanha_id na query, de
// propósito — ver comentário em validarOwnershipDestaques, campanhas.ts,
// mesmo raciocínio): a comparação `itemEncontrado.campanha_id === campanhaId`
// AQUI é que garante ownership + isolamento de tenant (um item de outra
// campanha, mesmo de outro tenant, nunca tem campanha_id igual ao da
// campanha resolvida por public_key). destaque_item_id ausente/vazio é
// válido (eventos de modal_automatica nunca mandam) — só valida quando
// alguma coisa foi de fato enviada.
export function validarDestaqueItemEvento(
  destaqueItemIdBruto: unknown,
  itemEncontrado: { id: string; campanha_id: string } | null,
  campanhaId: string
): { erro: string | null; destaqueItemId: string | null } {
  if (destaqueItemIdBruto === undefined || destaqueItemIdBruto === null || destaqueItemIdBruto === '') {
    return { erro: null, destaqueItemId: null }
  }
  if (typeof destaqueItemIdBruto !== 'string') {
    return { erro: 'destaque_item_id inválido.', destaqueItemId: null }
  }
  if (!itemEncontrado || itemEncontrado.id !== destaqueItemIdBruto || itemEncontrado.campanha_id !== campanhaId) {
    return { erro: 'destaque_item_id não pertence a esta campanha.', destaqueItemId: null }
  }
  return { erro: null, destaqueItemId: destaqueItemIdBruto }
}

// Etapa 3 de analytics por conteúdo — espelha validarDestaqueItemEvento
// acima: mesma decisão pura de ownership/isolamento, só que pro
// conteudo_item_id (atribuir o clique no CTA ao CampanhaConteudoItem que o
// originou, ver data-up-conteudo-id em widget.js). Mecanismo TOTALMENTE
// independente de destaque_item_id — nunca um valida ou substitui o outro,
// os dois podem coexistir nulos no mesmo evento. Quem chama busca o item só
// por id (sem where campanha_id, mesmo raciocínio da função de destaque),
// então a comparação `itemEncontrado.campanha_id === campanhaId` AQUI é o
// único ponto que impede um conteúdo de outra campanha (ou de outro tenant)
// de ser aceito. conteudo_item_id ausente/vazio é válido (clique legado, ou
// fallback do widget que renderiza o CTA sem id, ou qualquer evento que não
// seja clique em conteúdo) — só valida quando algo de fato foi enviado.
export function validarConteudoItemEvento(
  conteudoItemIdBruto: unknown,
  itemEncontrado: { id: string; campanha_id: string } | null,
  campanhaId: string
): { erro: string | null; conteudoItemId: string | null } {
  if (conteudoItemIdBruto === undefined || conteudoItemIdBruto === null || conteudoItemIdBruto === '') {
    return { erro: null, conteudoItemId: null }
  }
  if (typeof conteudoItemIdBruto !== 'string') {
    return { erro: 'conteudo_item_id inválido.', conteudoItemId: null }
  }
  if (!itemEncontrado || itemEncontrado.id !== conteudoItemIdBruto || itemEncontrado.campanha_id !== campanhaId) {
    return { erro: 'conteudo_item_id não pertence a esta campanha.', conteudoItemId: null }
  }
  return { erro: null, conteudoItemId: conteudoItemIdBruto }
}

export async function registrarEvento(req: Request, res: Response) {
  try {
    const { public_key, campanha_id, tipo_evento, destaque_item_id, conteudo_item_id, usuario_id, sistema, tela, navegador, dispositivo, contexto } = req.body

    if (!campanha_id) return res.status(400).json({ erro: 'campanha_id é obrigatório.' })
    if (!tipo_evento) return res.status(400).json({ erro: 'tipo_evento é obrigatório.' })

    if (!TIPOS_EVENTO_CAMPANHA.includes(tipo_evento)) {
      return res.status(400).json({ erro: `tipo_evento inválido. Use: ${TIPOS_EVENTO_CAMPANHA.join(', ')}.` })
    }

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    const campanha = await prisma.campanha.findUnique({ where: { id: campanha_id } })
    // tenant_id do id resolvido precisa bater com o dono real da campanha —
    // sem isso, um campanha_id de outro tenant (vazado/adivinhado) poderia
    // registrar eventos nela usando a public_key errada.
    if (!campanha || campanha.tenant_id !== resolucao.tenantId) {
      return res.status(404).json({ erro: 'Campanha não encontrada.' })
    }

    // Busca só por id (sem where campanha_id) — ownership/isolamento de
    // tenant são decididos por validarDestaqueItemEvento, não pela query.
    const itemDestaque = destaque_item_id
      ? await prisma.campanhaDestaqueItem.findUnique({ where: { id: String(destaque_item_id) } })
      : null
    const { erro: erroItem, destaqueItemId } = validarDestaqueItemEvento(destaque_item_id, itemDestaque, campanha_id)
    if (erroItem) return res.status(400).json({ erro: erroItem })

    // Mesmo raciocínio da busca de destaque acima — só por id, ownership fica
    // com validarConteudoItemEvento. Independente do bloco de destaque: os
    // dois validam/persistem em paralelo e ambos podem terminar null.
    const itemConteudo = conteudo_item_id
      ? await prisma.campanhaConteudoItem.findUnique({ where: { id: String(conteudo_item_id) } })
      : null
    const { erro: erroConteudo, conteudoItemId } = validarConteudoItemEvento(conteudo_item_id, itemConteudo, campanha_id)
    if (erroConteudo) return res.status(400).json({ erro: erroConteudo })

    const resultado = await prisma.$transaction(async tx => {
      const evento = await tx.eventoCampanha.create({
        data: {
          campanha_id,
          tipo_evento,
          destaque_item_id: destaqueItemId,
          conteudo_item_id: conteudoItemId,
          usuario_id: usuario_id || null,
          sistema: sistema || null,
          tela: tela || null,
          navegador: navegador || null,
          dispositivo: dispositivo || null,
          contexto: contexto ?? null,
        },
      })
      const deveConcluir = tipo_evento === 'clique_cta' && usuario_id
      const conclusao = deveConcluir
        ? await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto)
        : { aplicada: false }
      if ('erro' in conclusao && conclusao.erro) throw new Error(conclusao.erro)
      return { evento, conclusao: conclusao.aplicada, progresso: conclusao.progresso }
    })

    res.status(201).json({ ok: true, etapa_concluida: resultado.conclusao, ...(resultado.progresso ?? {}) })
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Contexto de Jornada')) return res.status(400).json({ erro: err.message })
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar evento.' })
  }
}

export async function registrarConfirmacao(req: Request, res: Response) {
  try {
    const { public_key, campanha_id, usuario_id, usuario_nome, usuario_email, contexto } = req.body

    if (!campanha_id) return res.status(400).json({ erro: 'campanha_id é obrigatório.' })
    if (!usuario_id) return res.status(400).json({ erro: 'usuario_id é obrigatório.' })

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    const campanha = await prisma.campanha.findUnique({ where: { id: campanha_id } })
    if (!campanha || campanha.tenant_id !== resolucao.tenantId) {
      return res.status(404).json({ erro: 'Campanha não encontrada.' })
    }
    if (!campanha.exige_confirmacao_leitura) {
      return res.status(400).json({ erro: 'Esta campanha não exige confirmação de leitura.' })
    }

    const resultado = await prisma.$transaction(async tx => {
      const confirmacao = await tx.confirmacaoLeitura.create({
        data: {
          campanha_id,
          usuario_id: String(usuario_id),
          usuario_nome: usuario_nome || null,
          usuario_email: usuario_email || null,
          contexto: contexto ?? null,
        },
      })
      const conclusao = await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto)
      if (conclusao.erro) throw new Error(conclusao.erro)
      return { confirmacao, conclusao: conclusao.aplicada, progresso: conclusao.progresso }
    })

    res.status(201).json({ ...resultado.confirmacao, etapa_concluida: resultado.conclusao, ...(resultado.progresso ?? {}) })
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Contexto de Jornada')) return res.status(400).json({ erro: err.message })
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar confirmação.' })
  }
}

// Tipos de avaliação suportados por Feedback.tipo_avaliacao. nps/csat são o
// feedback GERAL da campanha (POST /api/widget/feedback, registrarFeedback,
// tipo sempre resolvido por Campanha.tipo_avaliacao_feedback).
// utilidade_destaque é a avaliação por CampanhaDestaqueItem ("Essa melhoria
// foi útil?", POST /api/widget/feedback/utilidade-destaque,
// registrarUtilidadeDestaque) — independente do feedback geral por design,
// nunca participa do gating de reexibição dele (ver
// filtroFeedbackGeralReexibicao).
export const TIPOS_AVALIACAO_FEEDBACK = ['nps', 'csat', 'utilidade_destaque'] as const

export interface AvaliacaoValidada {
  erro: string | null
  nota: number | null
  util: boolean | null
  destaqueItemId: string | null
}

// Regra pura e centralizada por tipo de avaliação — quem chama SEMPRE
// resolve `tipoAvaliacao` a partir de Campanha.tipo_avaliacao_feedback
// (feedback geral) ou de um tipo fixo (utilidade_destaque), nunca de um
// campo enviado pelo cliente; esta função só decide se o valor recebido é
// válido PRO tipo já resolvido, nunca decide o tipo em si. Cada tipo produz
// só os campos que faz sentido (nota XOR util, nunca os dois), garantindo
// que nps/csat nunca gravam util/destaque_item_id e que utilidade_destaque
// nunca grava nota — sem precisar de validação extra pra rejeitar campos
// "emprestados" do outro formato, porque eles simplesmente nunca são lidos
// fora do branch certo.
// destaqueItemEncontrado só é relevante (e obrigatório) em
// utilidade_destaque — mesmo padrão de ownership/isolamento de tenant que
// validarDestaqueItemEvento já usa pra eventos: busca por id sozinho, e a
// comparação campanha_id aqui é que garante que um item de outra campanha
// (ou de outro tenant) nunca é aceito.
export function validarAvaliacaoFeedback(
  tipoAvaliacao: string,
  dados: { nota?: unknown; util?: unknown; destaque_item_id?: unknown },
  destaqueItemEncontrado: { id: string; campanha_id: string } | null,
  campanhaId: string
): AvaliacaoValidada {
  if (tipoAvaliacao === 'nps' || tipoAvaliacao === 'csat') {
    const faixa = tipoAvaliacao === 'csat' ? { min: 1, max: 5 } : { min: 0, max: 10 }
    if (dados.nota === undefined || dados.nota === null) {
      return { erro: 'nota é obrigatória.', nota: null, util: null, destaqueItemId: null }
    }
    const notaNum = Number(dados.nota)
    if (!Number.isInteger(notaNum) || notaNum < faixa.min || notaNum > faixa.max) {
      return { erro: `nota deve ser um inteiro entre ${faixa.min} e ${faixa.max}.`, nota: null, util: null, destaqueItemId: null }
    }
    return { erro: null, nota: notaNum, util: null, destaqueItemId: null }
  }

  if (tipoAvaliacao === 'utilidade_destaque') {
    if (typeof dados.util !== 'boolean') {
      return { erro: 'util é obrigatório e deve ser um boolean.', nota: null, util: null, destaqueItemId: null }
    }
    const destaqueItemIdBruto = dados.destaque_item_id
    if (typeof destaqueItemIdBruto !== 'string' || !destaqueItemIdBruto) {
      return { erro: 'destaque_item_id é obrigatório.', nota: null, util: null, destaqueItemId: null }
    }
    if (!destaqueItemEncontrado || destaqueItemEncontrado.id !== destaqueItemIdBruto || destaqueItemEncontrado.campanha_id !== campanhaId) {
      return { erro: 'destaque_item_id não pertence a esta campanha.', nota: null, util: null, destaqueItemId: null }
    }
    return { erro: null, nota: null, util: dados.util, destaqueItemId: destaqueItemIdBruto }
  }

  return { erro: `tipo_avaliacao inválido: ${tipoAvaliacao}.`, nota: null, util: null, destaqueItemId: null }
}

export async function registrarFeedback(req: Request, res: Response) {
  try {
    const {
      public_key, campanha_id, nota, observacao,
      usuario_id, usuario_nome, usuario_email,
      sistema, tela, navegador, dispositivo, contexto,
    } = req.body

    if (!campanha_id) {
      return res.status(400).json({ erro: 'campanha_id é obrigatório.' })
    }

    if (!usuario_id) {
      return res.status(400).json({ erro: 'usuario_id é obrigatório.' })
    }

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) {
      return res.status(400).json({ erro: 'Campanha não encontrada.' })
    }

    const campanha = await prisma.campanha.findUnique({ where: { id: campanha_id } })
    if (!campanha || campanha.tenant_id !== resolucao.tenantId) {
      return res.status(400).json({ erro: 'Campanha não encontrada.' })
    }

    // A escrita aplica a mesma regra autoritativa das candidatas: conhecer
    // campanha_id e usuario_id não permite antecipar uma nova resposta.
    const contextoJornada = extrairContextoCampanhaJornada(contexto)
    if (!contextoJornada && !isAlwaysShowUser(String(usuario_id))) {
      // A visualização da exibição atual já foi registrada antes do submit e
      // não pode bloquear a primeira resposta legítima. Feedback/confirmação
      // persistidos continuam sendo considerados normalmente.
      const reexibicao = await verificarHistorico(campanha, String(usuario_id), new Date(), { ignorarVisualizacao: true })
      if (reexibicao.bloqueado) return res.status(409).json({ erro: reexibicao.motivo })
    }

    // Fonte da verdade do tipo de avaliação é sempre a campanha — nunca um
    // campo vindo do widget. Toda campanha existente (e toda nova, até a
    // fase de UI de seleção existir) resolve 'nps' pelo @default do schema +
    // backfill da migration, preservando 100% o comportamento atual.
    const tipoAvaliacao = campanha.tipo_avaliacao_feedback

    // Esta rota (POST /api/widget/feedback, feedback "geral" da campanha)
    // só cobre nps/csat por enquanto — utilidade_destaque ainda não tem
    // endpoint/UI própria, por isso destaqueItemEncontrado é sempre null
    // aqui (nunca chega no branch que precisaria dele).
    const { erro: erroAvaliacao, nota: notaValidada, util, destaqueItemId } = validarAvaliacaoFeedback(
      tipoAvaliacao,
      { nota },
      null,
      campanha_id
    )
    if (erroAvaliacao) return res.status(400).json({ erro: erroAvaliacao })

    if (campanha.observacao_obrigatoria && !observacao?.toString().trim()) {
      return res.status(400).json({ erro: 'Observação é obrigatória para esta campanha.' })
    }

    const resultado = await prisma.$transaction(async tx => {
      const feedback = await tx.feedback.create({
        data: {
          campanha_id,
          tipo_avaliacao: tipoAvaliacao,
          nota: notaValidada,
          util,
          destaque_item_id: destaqueItemId,
          observacao: observacao?.toString().trim() || null,
          usuario_id: String(usuario_id),
          usuario_nome: usuario_nome || null,
          usuario_email: usuario_email || null,
          sistema: sistema || null,
          tela: tela || null,
          navegador: navegador || null,
          dispositivo: dispositivo || null,
          contexto: contexto ?? null,
        },
      })
      const conclusao = await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto)
      if (conclusao.erro) throw new Error(conclusao.erro)
      return { feedback, conclusao: conclusao.aplicada, progresso: conclusao.progresso }
    })

    // Token de curta duração que autoriza SOMENTE o PATCH de telefone deste feedback
    // (SAAS-006). Sem segredo configurado, nenhum token é emitido (falha fechada).
    const tokenTelefone = emitirTokenTelefone({ feedbackId: resultado.feedback.id, tenantId: resolucao.tenantId })
    res.status(201).json({
      ...resultado.feedback,
      ...(tokenTelefone ? { telefone_token: tokenTelefone.token, telefone_token_expira_em: tokenTelefone.expira_em } : {}),
      etapa_concluida: resultado.conclusao, ...(resultado.progresso ?? {}),
    })
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Contexto de Jornada')) return res.status(400).json({ erro: err.message })
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar feedback.' })
  }
}

// Fluxo dedicado de utilidade_destaque — separado de registrarFeedback de
// propósito (regra de produto: feedback geral da campanha e utilidade do
// destaque são independentes; Campanha.tipo_avaliacao_feedback só
// representa nps/csat, nunca utilidade_destaque). Backend fixa o tipo
// sempre como 'utilidade_destaque' aqui, nunca aceita um tipo vindo do
// cliente.
export async function registrarUtilidadeDestaque(req: Request, res: Response) {
  try {
    const {
      public_key, campanha_id, destaque_item_id, util, observacao,
      usuario_id, usuario_nome, usuario_email,
      sistema, tela, navegador, dispositivo, contexto,
    } = req.body

    if (!campanha_id) {
      return res.status(400).json({ erro: 'campanha_id é obrigatório.' })
    }

    if (!usuario_id) {
      return res.status(400).json({ erro: 'usuario_id é obrigatório.' })
    }

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) {
      return res.status(400).json({ erro: 'Campanha não encontrada.' })
    }

    const campanha = await prisma.campanha.findUnique({ where: { id: campanha_id } })
    if (!campanha || campanha.tenant_id !== resolucao.tenantId) {
      return res.status(400).json({ erro: 'Campanha não encontrada.' })
    }

    // Busca só por id (sem where campanha_id) — ownership/isolamento de
    // tenant são decididos por validarAvaliacaoFeedback, mesmo padrão de
    // validarDestaqueItemEvento (registrarEvento acima).
    const itemDestaque = destaque_item_id
      ? await prisma.campanhaDestaqueItem.findUnique({ where: { id: String(destaque_item_id) } })
      : null

    const { erro: erroAvaliacao, util: utilValidado, destaqueItemId } = validarAvaliacaoFeedback(
      'utilidade_destaque',
      { util, destaque_item_id },
      itemDestaque,
      campanha_id
    )
    if (erroAvaliacao) return res.status(400).json({ erro: erroAvaliacao })

    const usuarioIdStr = String(usuario_id)
    const observacaoNormalizada = observacao?.toString().trim() || null

    // "Uma resposta atual" por campanha_id + destaque_item_id + usuario_id +
    // tipo_avaliacao (índice único, ver Feedback em schema.prisma) — um novo
    // envio do mesmo usuário pro mesmo item ATUALIZA a resposta existente em
    // vez de duplicar. upsert() compila pra um único INSERT ... ON CONFLICT
    // DO UPDATE atômico no Postgres — não é um findFirst + create/update
    // vulnerável a race entre dois envios concorrentes do mesmo usuário
    // (ex.: duplo clique, ou trocar Sim -> Não rapidamente).
    const feedback = await prisma.feedback.upsert({
      where: {
        campanha_id_destaque_item_id_usuario_id_tipo_avaliacao: {
          campanha_id,
          // Não-nulos aqui sempre: validarAvaliacaoFeedback já garantiu os
          // dois acima (erroAvaliacao teria retornado antes, se não).
          destaque_item_id: destaqueItemId as string,
          usuario_id: usuarioIdStr,
          tipo_avaliacao: 'utilidade_destaque',
        },
      },
      create: {
        campanha_id,
        tipo_avaliacao: 'utilidade_destaque',
        nota: null,
        util: utilValidado,
        destaque_item_id: destaqueItemId,
        observacao: observacaoNormalizada,
        usuario_id: usuarioIdStr,
        usuario_nome: usuario_nome || null,
        usuario_email: usuario_email || null,
        sistema: sistema || null,
        tela: tela || null,
        navegador: navegador || null,
        dispositivo: dispositivo || null,
        contexto: contexto ?? null,
      },
      update: {
        util: utilValidado,
        observacao: observacaoNormalizada,
        usuario_nome: usuario_nome || null,
        usuario_email: usuario_email || null,
        sistema: sistema || null,
        tela: tela || null,
        navegador: navegador || null,
        dispositivo: dispositivo || null,
        contexto: contexto ?? null,
      },
    })

    res.status(201).json(feedback)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar utilidade do destaque.' })
  }
}

export async function registrarConclusaoEvento(req: Request, res: Response) {
  try {
    const { public_key, evento, sistema, usuario_id, contexto, dominio } = req.body

    if (!evento || !sistema || !usuario_id) {
      return res.status(400).json({ erro: 'evento, sistema e usuario_id são obrigatórios.' })
    }

    // Sem tenant_id aqui, a busca abaixo por "sistema" poderia concluir
    // campanhas de OUTRO tenant que usa o mesmo nome de sistema.
    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(201).json({ ok: true, campanhas_concluidas: 0 })

    const eventoStr = String(evento).trim()
    const sistemaStr = String(sistema).trim()
    const uidStr = String(usuario_id).trim()

    // Build segmentation context from the user's current session state
    const ctx: SegCtx = {
      cliente_id: contexto?.cliente_id ? String(contexto.cliente_id) : undefined,
      unidade_id: contexto?.unidade_id ? String(contexto.unidade_id) : undefined,
      perfil: lerCampoContexto(contexto, 'perfil'),
      usuario_tipo: contexto?.usuario_tipo ? String(contexto.usuario_tipo) : undefined,
      estado: lerCampoContexto(contexto, 'estado'),
      dominio: dominio ? String(dominio) : (contexto?.dominio ? String(contexto.dominio) : undefined),
    }

    // Limitation: only campaigns active at the time of track() are concluded here.
    // Campaigns created after this event fire are not retroactively blocked.
    // Fase 1 dos 3 status — ver comentário equivalente em buscarCampanha.
    const campanhas = await prisma.campanha.findMany({
      where: { tenant_id: resolucao.tenantId, status: 'ATIVA', sistema: sistemaStr, encerrar_apos_evento: true, evento_conclusao: eventoStr },
      select: {
        id: true,
        segmentar_cliente_ids: true,
        segmentar_unidade_ids: true,
        segmentar_perfis: true,
        segmentar_usuario_tipos: true,
        segmentar_estados: true,
        segmentar_dominios: true,
      },
    })

    // Apply segmentation — only conclude campaigns that match the user's context
    const elegiveis = campanhas.filter(c => passaSegmentacao(c, ctx))

    for (const c of elegiveis) {
      const jaExiste = await prisma.eventoCampanha.findFirst({
        where: { campanha_id: c.id, usuario_id: uidStr, tipo_evento: 'conclusao' },
      })
      if (!jaExiste) {
        await prisma.eventoCampanha.create({
          data: {
            campanha_id: c.id,
            tipo_evento: 'conclusao',
            usuario_id: uidStr,
            sistema: sistemaStr,
          },
        })
      }
    }

    res.status(201).json({ ok: true, campanhas_concluidas: elegiveis.length })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar conclusão de evento.' })
  }
}

export async function registrarEventoUsuario(req: Request, res: Response) {
  try {
    const { public_key, evento, sistema, usuario_id, contexto,
      cliente_id, unidade_id, perfil, usuario_tipo, estado } = req.body

    const eventoStr   = evento    ? String(evento).trim()    : ''
    const sistemaStr  = sistema   ? String(sistema).trim()   : ''
    const uidStr      = usuario_id ? String(usuario_id).trim() : ''

    if (!eventoStr || !sistemaStr || !uidStr) {
      return res.status(400).json({ erro: 'evento, sistema e usuario_id são obrigatórios.' })
    }

    // Fase 2 do widget multi-tenant: sem tenant_id aqui, este histórico
    // (lido por verificarConclusaoGlobal pra encerrar campanha após evento)
    // não distinguia dois tenants usando o mesmo "sistema" (ver comentário de
    // EventoUsuario em schema.prisma). public_key inválida/tenant bloqueado:
    // no-op silencioso — mesma resposta de sucesso de sempre, já que
    // track() no widget é fire-and-forget e nunca deve revelar se uma chave
    // existe.
    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(201).json({ ok: true })

    const ctx = (contexto && typeof contexto === 'object' && !Array.isArray(contexto))
      ? contexto as Record<string, unknown>
      : {}

    // Accept segmentation fields from direct body params or nested contexto object
    const resolve = (direct: unknown, key: string) =>
      direct ? String(direct) : (ctx[key] ? String(ctx[key]) : null)
    // perfil/estado: contexto aceita Perfil/Estado (widget) além de perfil/estado.
    const resolveCtx = (direct: unknown, campo: 'perfil' | 'estado') =>
      direct ? String(direct) : (lerCampoContexto(ctx, campo) ?? null)

    const clienteId  = resolve(cliente_id,  'cliente_id')
    const unidadeId  = resolve(unidade_id,  'unidade_id')
    const perfilStr  = resolveCtx(perfil, 'perfil')
    const usuTipo    = resolve(usuario_tipo, 'usuario_tipo')
    const estadoStr  = resolveCtx(estado, 'estado')

    // Deduplicate: skip if identical event was registered in the last 5 seconds
    // (escopado por tenant_id — dois tenants não devem deduplicar um evento
    // do outro).
    const cincoSegundosAtras = new Date(Date.now() - 5000)
    const jaExiste = await prisma.eventoUsuario.findFirst({
      where: {
        tenant_id: resolucao.tenantId,
        sistema: sistemaStr,
        usuario_id: uidStr,
        evento: eventoStr,
        cliente_id: clienteId,
        unidade_id: unidadeId,
        criado_em: { gte: cincoSegundosAtras },
      },
    })
    if (jaExiste) {
      return res.status(200).json({ ok: true, deduplicado: true })
    }

    await prisma.eventoUsuario.create({
      data: {
        tenant_id: resolucao.tenantId,
        sistema: sistemaStr,
        usuario_id: uidStr,
        evento: eventoStr,
        cliente_id: clienteId,
        unidade_id: unidadeId,
        perfil: perfilStr,
        usuario_tipo: usuTipo,
        estado: estadoStr,
        contexto: contexto ?? null,
      },
    })

    res.status(201).json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar evento do usuário.' })
  }
}

// ─── Tours guiados ──────────────────────────────────────────────────────────

export async function buscarTour(req: Request, res: Response) {
  try {
    const { public_key, slug } = req.query
    if (!slug) return res.status(400).json({ erro: 'Informe slug.' })

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(404).json({ erro: 'Nenhum tour guiado ativo encontrado.' })

    // Tour.ativo controla só o uso autônomo (autoabertura/busca por slug) —
    // um tour usado apenas dentro de Jornada continua podendo ficar inativo
    // aqui (ver buscarJornadas, que embute o tour inteiro na etapa sem
    // passar por esta rota).
    const tour = await prisma.tourGuiado.findFirst({
      where: {
        tenant_id: resolucao.tenantId, slug: String(slug), ativo: true, permite_autonomo: true,
        gatilhos: { array_contains: [{ tipo: 'manual' }] },
      },
      include: { passos: { orderBy: { ordem: 'asc' } } },
    })
    if (!tour) return res.status(404).json({ erro: 'Nenhum tour guiado ativo encontrado.' })
    res.json(ocultarTenantId(tour))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar tour guiado.' })
  }
}

// Aparência do widget (cor principal + logo do runtime de Tours) — pública,
// sem auth, mesmo padrão de buscarTour. Sempre 200, mesmo sem configuração
// pra esse sistema: o runtime trata { cor_principal: null, logo_url: null }
// como "sem configuração", caindo no fallback visual atual (nunca quebra um
// cliente que não configurou nada).
export async function buscarAparencia(req: Request, res: Response) {
  try {
    const { public_key, sistema } = req.query
    if (!sistema) return res.json({ cor_principal: null, logo_url: null })

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.json({ cor_principal: null, logo_url: null })

    const sistemaConfig = await prisma.sistema.findFirst({
      where: { tenant_id: resolucao.tenantId, identificador: String(sistema) },
    })
    const aparenciaEspecifica = sistemaConfig
      ? await prisma.aparenciaWidget.findUnique({
        where: { tenant_id_sistema_id: { tenant_id: resolucao.tenantId, sistema_id: sistemaConfig.id } },
      })
      : await prisma.aparenciaWidget.findUnique({
        where: { tenant_id_sistema: { tenant_id: resolucao.tenantId, sistema: String(sistema) } },
      })
    const aparenciaDefault = aparenciaEspecifica
      ? null
      : await prisma.aparenciaWidget.findFirst({ where: { tenant_id: resolucao.tenantId, sistema_id: null } })
    const aparencia = aparenciaEspecifica ?? aparenciaDefault
    res.json({
      cor_principal: aparencia?.cor_principal ?? null,
      logo_url: aparencia?.logo_url ?? null,
    })
  } catch {
    res.json({ cor_principal: null, logo_url: null })
  }
}

export async function buscarTourCandidatos(req: Request, res: Response) {
  try {
    const { public_key, sistema, tela, usuario_id } = req.query
    if (!sistema) return res.status(400).json({ erro: 'Informe sistema.' })

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.json([])

    const tours = await prisma.tourGuiado.findMany({
      // `gatilhos` pode conter vários destinos e é avaliado no widget. As
      // colunas de identificação ficam apenas como fallback para dados antigos.
      where: { tenant_id: resolucao.tenantId, ativo: true, permite_autonomo: true, sistema: String(sistema) },
      orderBy: [{ prioridade: 'desc' }, { criado_em: 'desc' }],
      include: { passos: { orderBy: { ordem: 'asc' } } },
    })

    if (!usuario_id || tours.length === 0) {
      return res.json(ocultarTenantId(tours))
    }

    const uidStr = String(usuario_id)

    // Usuários de validação (mesma lista usada pelas campanhas) sempre veem o
    // tour de novo, mesmo já tendo concluído/pulado — usado para QA repetir o fluxo.
    if (isAlwaysShowUser(uidStr)) {
      return res.json(ocultarTenantId(tours.map(t => ({ ...t, always_show_user: true }))))
    }

    // Reexibição mínima (MVP): não reabrir automaticamente um tour que este
    // usuário já concluiu ou pulou. iniciarTour(slug) manual ignora este filtro
    // (busca o tour direto por slug, não passa por aqui).
    const historico = await prisma.eventoTour.findMany({
      where: {
        usuario_id: uidStr,
        tour_id: { in: tours.map(t => t.id) },
        tipo_evento: { in: ['inicio', 'concluido', 'pulado'] },
        origem: 'autonomo',
      },
      select: { tour_id: true, tipo_evento: true, criado_em: true },
    })
    const agora = Date.now()
    const bloqueados = new Set<string>()
    for (const tour of tours) {
      const eventos = historico.filter(e => e.tour_id === tour.id)
      const inicio = eventos.filter(e => e.tipo_evento === 'inicio').sort((a, b) => b.criado_em.getTime() - a.criado_em.getTime())[0]
      const concluido = eventos.some(e => e.tipo_evento === 'concluido')
      const encerrado = eventos.some(e => e.tipo_evento === 'pulado' || e.tipo_evento === 'concluido')
      if (tour.frequencia === 'uma_vez_por_usuario' && inicio) bloqueados.add(tour.id)
      else if (tour.frequencia === 'ate_concluir' && concluido) bloqueados.add(tour.id)
      else if (tour.frequencia === 'intervalo_dias' && inicio && agora - inicio.criado_em.getTime() < (tour.frequencia_intervalo_dias || 0) * 86400000) bloqueados.add(tour.id)
      else if (!tour.frequencia || !FREQUENCIAS_TOUR.includes(tour.frequencia as typeof FREQUENCIAS_TOUR[number])) bloqueados.add(tour.id)
      void encerrado
    }

    res.json(ocultarTenantId(tours.filter(t => !bloqueados.has(t.id))))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar tours candidatos.' })
  }
}

export async function registrarEventoTour(req: Request, res: Response) {
  try {
    const { public_key, tour_id, tipo_evento, passo_ordem, usuario_id, sistema, tela, navegador, dispositivo, contexto,
      execucao_id, origem, gatilho, jornada_id, bloco_id, etapa_id, execucao_jornada_id, modo_teste } = req.body

    if (!tour_id) return res.status(400).json({ erro: 'tour_id é obrigatório.' })
    if (!tipo_evento) return res.status(400).json({ erro: 'tipo_evento é obrigatório.' })

    // feedback_tour: clique numa das opções da tela final (ver tourFeedback
    // em widget.js) — valor/label/emoji escolhidos vão dentro de contexto
    // (Json? já existente, sem migration nova).
    const TIPOS_VALIDOS = ['inicio', 'passo_visualizado', 'elemento_nao_encontrado', 'pulado', 'concluido', 'feedback_tour']
    if (!TIPOS_VALIDOS.includes(tipo_evento)) {
      return res.status(400).json({ erro: `tipo_evento inválido. Use: ${TIPOS_VALIDOS.join(', ')}.` })
    }

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(404).json({ erro: 'Tour guiado não encontrado.' })

    const tour = await prisma.tourGuiado.findUnique({ where: { id: tour_id } })
    if (!tour || tour.tenant_id !== resolucao.tenantId) {
      return res.status(404).json({ erro: 'Tour guiado não encontrado.' })
    }

    if (modo_teste === true) return res.status(200).json({ ok: true, modo_teste: true })
    if (!execucao_id || (origem !== 'autonomo' && origem !== 'jornada')) return res.status(400).json({ erro: 'execucao_id e origem válidos são obrigatórios.' })
    const erroContextoExecucao = validarContextoExecucaoTour({
      origem, gatilho, ativo: tour.ativo, permite_autonomo: tour.permite_autonomo,
      permite_jornada: tour.permite_jornada, gatilhos: tour.gatilhos,
    })
    if (erroContextoExecucao) return res.status(400).json({ erro: erroContextoExecucao })
    if (origem === 'autonomo' && (jornada_id || bloco_id || etapa_id || execucao_jornada_id)) return res.status(400).json({ erro: 'Contexto de Jornada só pode ser enviado para origem jornada.' })
    if (origem === 'jornada') {
      if (!jornada_id || !bloco_id || !etapa_id || !execucao_jornada_id || !usuario_id) return res.status(400).json({ erro: 'Contexto de Jornada incompleto.' })
      const etapa = await prisma.etapaJornada.findFirst({
        where: {
          id: String(etapa_id), bloco_id: String(bloco_id), ativo: true,
          bloco: { jornada_id: String(jornada_id), ativo: true, jornada: { tenant_id: resolucao.tenantId, ativo: true } },
        },
      })
      if (!etapa || etapa.tour_id !== tour.id) return res.status(404).json({ erro: 'Contexto de Jornada não encontrado.' })
    }

    const passoOrdem = passo_ordem != null ? Number(passo_ordem) : null
    if (passoOrdem !== null && (!Number.isInteger(passoOrdem) || passoOrdem < 0)) {
      return res.status(400).json({ erro: 'passo_ordem deve ser um inteiro não negativo.' })
    }
    const chave = chaveEventoTour({ execucao_id: String(execucao_id), tipo_evento: String(tipo_evento), passo_ordem: passoOrdem })
    const resultado = await prisma.$transaction(async tx => {
      await tx.eventoTour.create({
        data: {
        tour_id,
        tipo_evento,
         passo_ordem: passoOrdem,
        usuario_id: usuario_id || null,
        sistema: sistema || null,
        tela: tela || null,
        navegador: navegador || null,
        dispositivo: dispositivo || null,
        contexto: contexto ?? null,
        execucao_id: String(execucao_id),
        origem: String(origem),
        gatilho: gatilho || null,
        jornada_id: origem === 'jornada' ? String(jornada_id) : null,
        bloco_id: origem === 'jornada' ? String(bloco_id) : null,
        etapa_id: origem === 'jornada' ? String(etapa_id) : null,
        chave_idempotencia: chave,
        },
      })
       if (origem === 'jornada' && tipo_evento === 'concluido') {
         const chave = `tour:${execucao_id}:etapa:${etapa_id}:concluida`
        const eventoJornada = await tx.eventoJornada.upsert({
          where: { jornada_id_chave_idempotencia: { jornada_id: String(jornada_id), chave_idempotencia: chave } },
          create: { jornada_id: String(jornada_id), bloco_id: String(bloco_id), etapa_id: String(etapa_id), tipo_evento: 'etapa_concluida', usuario_id: usuario_id || null, execucao_jornada_id: execucao_jornada_id ? String(execucao_jornada_id) : null, chave_idempotencia: chave },
          update: {},
        })
        if (!contextoEventoJornadaCorresponde(eventoJornada, {
          jornada_id: String(jornada_id), bloco_id: String(bloco_id), etapa_id: String(etapa_id),
          tipo_evento: 'etapa_concluida', usuario_id: usuario_id || null,
          execucao_jornada_id: execucao_jornada_id ? String(execucao_jornada_id) : null,
         })) throw new Error('Contexto de Jornada do Tour conflita com uma conclusão existente.')
         const progresso = await sincronizarConclusoesJornadaEmTransacao(
           tx, String(jornada_id), String(bloco_id), String(usuario_id), String(execucao_jornada_id),
         )
         return { etapa_concluida: true, ...progresso }
       }
       return { etapa_concluida: false, bloco_concluido: false, jornada_concluida: false }
    })

    res.status(201).json({ ok: true, ...resultado })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const execucaoId = typeof req.body.execucao_id === 'string' ? req.body.execucao_id : ''
      const passoOrdem = req.body.passo_ordem != null ? Number(req.body.passo_ordem) : null
      const chave = execucaoId && req.body.tipo_evento
        ? chaveEventoTour({ execucao_id: execucaoId, tipo_evento: String(req.body.tipo_evento), passo_ordem: passoOrdem })
        : ''
      const existente = chave ? await prisma.eventoTour.findUnique({ where: { tour_id_chave_idempotencia: { tour_id: String(req.body.tour_id), chave_idempotencia: chave } } }) : null
      const contexto = existente && contextoEventoTourCorresponde(existente, {
        tour_id: String(req.body.tour_id), tipo_evento: String(req.body.tipo_evento), passo_ordem: passoOrdem,
        usuario_id: req.body.usuario_id || null, execucao_id: execucaoId, origem: String(req.body.origem),
        gatilho: req.body.gatilho || null,
        jornada_id: req.body.origem === 'jornada' ? String(req.body.jornada_id) : null,
        bloco_id: req.body.origem === 'jornada' ? String(req.body.bloco_id) : null,
        etapa_id: req.body.origem === 'jornada' ? String(req.body.etapa_id) : null,
      })
      if (!contexto) return res.status(409).json({ erro: 'Chave de idempotência do Tour já utilizada em outro contexto.' })
      return res.status(200).json({ ok: true, deduplicado: true })
    }
    if (err instanceof Error && err.message.startsWith('Contexto de Jornada')) return res.status(409).json({ erro: err.message })
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar evento do tour.' })
  }
}

// ─── Jornadas (Onboarding Guiado) ───────────────────────────────────────────
// Diferente de campanhas/tours, Jornada não tem sistema/tela/gatilho — é uma
// central/checklist que o usuário abre manualmente (window.UserPulse.abrirJornadas()),
// nunca disparada automaticamente. Elegibilidade é só ativo + segmentação.
// Estrutura: Jornada -> BlocoJornada ("Pacote" na UI/widget) -> EtapaJornada.

const TIPOS_EVENTO_JORNADA = [
  'jornada_aberta', 'jornada_iniciada',
  'bloco_aberto', 'bloco_iniciado', 'bloco_concluido',
  'etapa_aberta', 'etapa_concluida', 'etapa_pulada',
  'jornada_concluida',
]

export async function buscarJornadas(req: Request, res: Response) {
  try {
    const { public_key, usuario_id, cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio } = req.query

    // Antes da Fase 2, esta rota devolvia TODAS as jornadas ativas de TODOS os
    // tenants (Jornada não tem campo "sistema" — nunca teve filtro nenhum de
    // isolamento aqui). tenant_id via public_key fecha esse vazamento.
    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.json([])

    const jornadas = await prisma.jornada.findMany({
      where: { tenant_id: resolucao.tenantId, ativo: true },
      orderBy: { criado_em: 'desc' },
      include: {
        blocos: {
          orderBy: { ordem: 'asc' },
          include: {
            etapas: {
              where: { ativo: true },
              orderBy: { ordem: 'asc' },
              include: {
                tour: { where: { permite_jornada: true }, include: { passos: { orderBy: { ordem: 'asc' } } } },
                campanha: {
                  where: { status: 'ATIVA', ativo: true },
                  include: {
                    regras: { orderBy: { ordem: 'asc' } },
                    destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } },
                    conteudos: { orderBy: { ordem: 'asc' } },
                  },
                },
              },
            },
          },
        },
      },
    })

    const ctx: SegCtx = {
      cliente_id: cliente_id ? String(cliente_id) : undefined,
      unidade_id: unidade_id ? String(unidade_id) : undefined,
      perfil: perfil ? String(perfil) : undefined,
      usuario_tipo: usuario_tipo ? String(usuario_tipo) : undefined,
      estado: estado ? String(estado) : undefined,
      dominio: dominio ? String(dominio) : undefined,
    }

    const publicaveis = jornadas.map(j => ({
      ...j,
      blocos: j.blocos.filter(b => b.ativo).map(b => ({
        ...b,
        etapas: b.etapas.filter(e => {
          if (e.tipo === 'tour') return Boolean(e.tour && e.tour.passos.length > 0 && e.tour.passos.every(p => p.seletor.trim()))
          if (e.tipo === 'campanha') return Boolean(e.campanha && campanhaPublicaExecutavel(e.campanha))
          return e.tipo === 'link' && Boolean(e.url?.trim())
        }),
      })).filter(b => b.etapas.length > 0),
    })).filter(j => j.blocos.length > 0)
    const elegiveis = publicaveis.filter(j => passaSegmentacao(j, ctx))

    // Sem usuario_id não há como calcular progresso — tudo volta pendente (o
    // widget não registra eventos de progresso sem usuario_id).
    if (!usuario_id || elegiveis.length === 0) {
      return res.json(ocultarTenantId(elegiveis.map(j => ({
        ...j,
        blocos: j.blocos.map(b => ({
          ...b,
          etapas: b.etapas.map(e => ({ ...e, status: 'pendente' as const })),
           progresso: { concluido: false, etapas_concluidas: 0, etapas_total: b.ativo ? b.etapas.length : 0 },
        })),
         progresso: { concluida: false, blocos_concluidos: 0, blocos_total: j.blocos.filter(b => b.ativo).length },
      }))))
    }

    const uidStr = String(usuario_id)
    const jornadaIds = elegiveis.map(j => j.id)

    const eventos = await prisma.eventoJornada.findMany({
      where: {
        usuario_id: uidStr,
        jornada_id: { in: jornadaIds },
        tipo_evento: { in: ['etapa_concluida', 'etapa_pulada'] },
      },
    })

    const statusPorEtapa = new Map<string, 'concluida' | 'pulada'>()
    for (const ev of eventos) {
      if (!ev.etapa_id) continue
      // "concluida" tem prioridade sobre "pulada", independente da ordem dos
      // eventos — uma vez concluída, não regride para pulada.
      const atual = statusPorEtapa.get(ev.etapa_id)
      if (atual !== 'concluida') {
        statusPorEtapa.set(ev.etapa_id, ev.tipo_evento === 'etapa_concluida' ? 'concluida' : 'pulada')
      }
    }

    const resultado = elegiveis.map(j => {
      const blocosComStatus = j.blocos.map(b => {
        const etapasComStatus = b.etapas.map(e => ({
          ...e,
          status: statusPorEtapa.get(e.id) ?? 'pendente' as const,
        }))
        const concluidas = etapasComStatus.filter(e => e.status === 'concluida').length
        const obrigatoriasPendentes = etapasComStatus.filter(e => e.obrigatoria && e.status !== 'concluida')
        const blocoConcluido = obrigatoriasPendentes.length === 0
        return {
          ...b,
          etapas: etapasComStatus,
          progresso: { concluido: blocoConcluido, etapas_concluidas: concluidas, etapas_total: etapasComStatus.length },
        }
      })

       const blocosObrigatoriosPendentes = blocosComStatus.filter(b => b.ativo && b.obrigatorio && !b.progresso.concluido)
      const jornadaConcluida = blocosObrigatoriosPendentes.length === 0

      return {
        ...j,
        blocos: blocosComStatus,
        progresso: {
          concluida: jornadaConcluida,
          blocos_concluidos: blocosComStatus.filter(b => b.progresso.concluido).length,
          blocos_total: blocosComStatus.length,
        },
      }
    })

    res.json(ocultarTenantId(resultado))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar jornadas.' })
  }
}

export async function buscarPreviewJornada(req: Request, res: Response) {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : ''
    const payload = verificarTokenPreviewJornada(token)
    if (!payload) return res.status(404).json({ erro: 'Preview de Jornada inválido ou expirado.' })
    const jornada = await prisma.jornada.findFirst({
    where: { id: payload.jornada_id, tenant_id: payload.tenant_id },
    include: {
      blocos: {
        orderBy: { ordem: 'asc' },
        include: {
          etapas: {
            orderBy: { ordem: 'asc' },
            include: {
              tour: { include: { passos: { orderBy: { ordem: 'asc' } } } },
              campanha: { include: { regras: { orderBy: { ordem: 'asc' } }, destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } }, conteudos: { orderBy: { ordem: 'asc' } } } },
            },
          },
        },
      },
    },
    })
    if (!jornada) return res.status(404).json({ erro: 'Preview de Jornada não encontrado.' })
    res.json({ modo_teste: true, jornada: ocultarTenantId(jornada), expira_em: payload.exp ? new Date(payload.exp * 1000).toISOString() : null })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar preview da Jornada.' })
  }
}

export async function registrarEventoJornada(req: Request, res: Response) {
  try {
    const { public_key, jornada_id, bloco_id, etapa_id, tipo_evento, usuario_id, sistema, tela, navegador, dispositivo, contexto, execucao_jornada_id, chave_idempotencia } = req.body

    if (!jornada_id) return res.status(400).json({ erro: 'jornada_id é obrigatório.' })
    if (!tipo_evento) return res.status(400).json({ erro: 'tipo_evento é obrigatório.' })
    if (!TIPOS_EVENTO_JORNADA.includes(tipo_evento)) {
      return res.status(400).json({ erro: `tipo_evento inválido. Use: ${TIPOS_EVENTO_JORNADA.join(', ')}.` })
    }

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.status(404).json({ erro: 'Jornada não encontrada.' })

    const jornada = await prisma.jornada.findUnique({ where: { id: jornada_id } })
    if (!jornada || jornada.tenant_id !== resolucao.tenantId || !jornada.ativo) {
      return res.status(404).json({ erro: 'Jornada não encontrada.' })
    }

    const bloco = bloco_id ? await prisma.blocoJornada.findFirst({ where: { id: String(bloco_id), jornada_id, ativo: true } }) : null
    const etapa = etapa_id ? await prisma.etapaJornada.findFirst({ where: { id: String(etapa_id), ativo: true, bloco: { jornada_id, ativo: true } } }) : null
    const nivelJornada = ['jornada_aberta', 'jornada_iniciada', 'jornada_concluida'].includes(String(tipo_evento))
    const nivelBloco = ['bloco_aberto', 'bloco_iniciado', 'bloco_concluido'].includes(String(tipo_evento))
    const nivelEtapa = ['etapa_aberta', 'etapa_concluida', 'etapa_pulada'].includes(String(tipo_evento))
    if ((nivelJornada && (bloco_id || etapa_id)) || (nivelBloco && (!bloco_id || etapa_id)) || (nivelEtapa && (!bloco_id || !etapa_id)) || (!nivelJornada && !nivelBloco && !nivelEtapa)) {
      return res.status(400).json({ erro: 'IDs não correspondem ao nível do evento.' })
    }
    if (bloco_id && !bloco) return res.status(404).json({ erro: 'Pacote não encontrado.' })
    if (etapa_id && (!etapa || etapa.bloco_id !== bloco_id)) return res.status(404).json({ erro: 'Etapa não encontrada.' })
    if (tipo_evento === 'etapa_concluida' && etapa && (etapa.tipo === 'tour' || etapa.tipo === 'campanha')) {
      return res.status(400).json({ erro: 'A conclusão desta etapa deve ser registrada pelo endpoint do conteúdo.' })
    }

    const execucaoId = typeof execucao_jornada_id === 'string' && execucao_jornada_id.trim() ? execucao_jornada_id.trim() : null
    const chave = typeof chave_idempotencia === 'string' && chave_idempotencia.trim() ? chave_idempotencia.trim() : null
    if (!execucaoId || !chave) {
      return res.status(400).json({ erro: 'execucao_jornada_id e chave_idempotencia são obrigatórios.' })
    }
    if (!usuario_id) return res.status(400).json({ erro: 'usuario_id é obrigatório para eventos de Jornada.' })
    if (chave && (!execucaoId || chave !== chaveEventoJornada({ execucao_jornada_id: execucaoId, jornada_id: String(jornada_id), bloco_id, etapa_id, tipo_evento: String(tipo_evento) }))) {
      return res.status(400).json({ erro: 'chave_idempotencia não corresponde ao contexto do evento.' })
    }

    if (tipo_evento === 'bloco_concluido' || tipo_evento === 'jornada_concluida') {
      const blocoReferencia = tipo_evento === 'bloco_concluido'
        ? String(bloco_id)
        : (await prisma.blocoJornada.findFirst({ where: { jornada_id, ativo: true }, select: { id: true } }))?.id
      if (!blocoReferencia) return res.status(409).json({ erro: 'Jornada não possui progresso obrigatório concluível.' })
      const progresso = await prisma.$transaction(tx => sincronizarConclusoesJornadaEmTransacao(
        tx, String(jornada_id), blocoReferencia, String(usuario_id), execucaoId,
      ))
      const confirmado = tipo_evento === 'bloco_concluido' ? progresso.bloco_concluido : progresso.jornada_concluida
      if (!confirmado) return res.status(409).json({ erro: 'Progresso obrigatório ainda não foi concluído.', ...progresso })
      return res.status(200).json({ ok: true, deduplicado: true, execucao_jornada_id: execucaoId, ...progresso })
    }
    const dadosEvento = {
        jornada_id,
        bloco_id: bloco_id || null,
        etapa_id: etapa_id || null,
        tipo_evento,
        usuario_id: usuario_id || null,
        sistema: sistema || null,
        tela: tela || null,
        navegador: navegador || null,
        dispositivo: dispositivo || null,
        contexto: contexto ?? null,
        execucao_jornada_id: execucaoId,
        chave_idempotencia: chave,
    }
    try {
      const progresso = await prisma.$transaction(async tx => {
        await tx.eventoJornada.create({ data: dadosEvento })
        if (tipo_evento !== 'etapa_concluida') return null
        return sincronizarConclusoesJornadaEmTransacao(tx, String(jornada_id), String(bloco_id), String(usuario_id), execucaoId)
      })
      return res.status(201).json({ ok: true, execucao_jornada_id: execucaoId, etapa_concluida: tipo_evento === 'etapa_concluida', ...(progresso ?? {}) })
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002' || !chave) throw err
      const existente = await prisma.eventoJornada.findUnique({
        where: { jornada_id_chave_idempotencia: { jornada_id: String(jornada_id), chave_idempotencia: chave } },
      })
      if (!existente || !contextoEventoJornadaCorresponde(existente, dadosEvento)) {
        return res.status(409).json({ erro: 'Chave de idempotência já utilizada em outro contexto.' })
      }
      const progresso = tipo_evento === 'etapa_concluida'
        ? await prisma.$transaction(tx => sincronizarConclusoesJornadaEmTransacao(
            tx, String(jornada_id), String(bloco_id), String(usuario_id), execucaoId,
          ))
        : null
      return res.status(200).json({ ok: true, deduplicado: true, execucao_jornada_id: execucaoId, etapa_concluida: tipo_evento === 'etapa_concluida', ...(progresso ?? {}) })
    }

  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar evento da jornada.' })
  }
}

// PATCH /api/widget/feedback/:id/telefone — exige o token emitido por
// registrarFeedback (lib/feedbackTelefoneToken). O UUID sozinho NÃO autoriza.
// Toda recusa de autorização responde o mesmo 403 genérico (sem revelar se o
// feedback existe, de qual tenant é, ou se o token expirou/foi adulterado).
// Só telefone_contato é gravado; uso único via UPDATE condicional (atômico).
const ERRO_NAO_AUTORIZADO = { erro: 'Não autorizado a alterar este feedback.' }

export async function atualizarTelefone(req: Request, res: Response) {
  try {
    const id = String(req.params.id)
    const { telefone_contato, telefone_token } = req.body ?? {}

    const verificacao = verificarTokenTelefone(telefone_token, id)
    if (!verificacao.ok) return res.status(403).json(ERRO_NAO_AUTORIZADO)

    const telefone = String(telefone_contato ?? '').trim()
    if (telefone.length > 20) {
      return res.status(400).json({ erro: 'Telefone deve ter no máximo 20 caracteres.' })
    }
    if (!telefone) {
      return res.status(400).json({ erro: 'telefone_contato é obrigatório.' })
    }

    // O tenant do token precisa ser o dono real do feedback (via campanha).
    const feedback = await prisma.feedback.findUnique({
      where: { id },
      select: { id: true, campanha: { select: { tenant_id: true } } },
    })
    if (!feedback || feedback.campanha.tenant_id !== verificacao.tenantId) {
      return res.status(403).json(ERRO_NAO_AUTORIZADO)
    }

    // Uso único e seguro contra concorrência: só grava se ainda não há telefone.
    const { count } = await prisma.feedback.updateMany({
      where: { id, telefone_contato: null },
      data: { telefone_contato: telefone },
    })
    if (count === 0) return res.status(409).json({ erro: 'Telefone já informado para este feedback.' })

    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao salvar telefone.' })
  }
}
