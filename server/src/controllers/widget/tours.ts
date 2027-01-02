import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../../lib/prisma'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { FREQUENCIAS_TOUR, validarContextoExecucaoTour, chaveEventoTour, contextoEventoTourCorresponde } from '../../lib/tourContracts'
import { ocultarTenantId } from '../../lib/respostaPublica'
import { tourEntregavel } from '../../lib/tourNavegacao'
import { alvoEntregavel } from '../../lib/tourAlvo'
import { isAlwaysShowUser } from '../../lib/usuarioValidacao'
import { contextoEventoJornadaCorresponde, filtroSistemaJornada, sincronizarConclusoesJornadaEmTransacao, sistemaEfetivoConclusao } from '../../lib/jornadaConclusao'

// Endpoints públicos de Tour do widget (GET /api/widget/tour e /tours/candidatos,
// POST /api/widget/tour/evento). Extraídos de controllers/widget.ts na REF-004
// (ARQ-002/M5); corpo dos handlers idêntico.

export async function buscarTour(req: Request, res: Response) {
  try {
    const { public_key, slug, cap, alvo, nav } = req.query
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
    if (!tour || !tourEntregavel(tour.passos, cap, nav) || !alvoEntregavel(tour.passos, alvo)) return res.status(404).json({ erro: 'Nenhum tour guiado ativo encontrado.' })
    res.json(ocultarTenantId(tour))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar tour guiado.' })
  }
}

export async function buscarTourCandidatos(req: Request, res: Response) {
  try {
    const { public_key, sistema, tela, usuario_id, cap, alvo, nav } = req.query
    if (!sistema) return res.status(400).json({ erro: 'Informe sistema.' })

    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.json([])

    const encontrados = await prisma.tourGuiado.findMany({
      // `gatilhos` pode conter vários destinos e é avaliado no widget. As
      // colunas de identificação ficam apenas como fallback para dados antigos.
      where: { tenant_id: resolucao.tenantId, ativo: true, permite_autonomo: true, sistema: String(sistema) },
      orderBy: [{ prioridade: 'desc' }, { criado_em: 'desc' }],
      include: { passos: { orderBy: { ordem: 'asc' } } },
    })
    const tours = encontrados.filter(t => tourEntregavel(t.passos, cap, nav) && alvoEntregavel(t.passos, alvo))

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
          // F04: jornada escopada só aceita quando o sistema informado coincide com o do próprio Tour (e o sistema está ativo);
          // omitido/divergente só alcança jornadas globais (iguais a antes).
          bloco: { jornada_id: String(jornada_id), ativo: true, jornada: { tenant_id: resolucao.tenantId, ativo: true, ...filtroSistemaJornada(sistemaEfetivoConclusao({ sistemaCampanha: tour.sistema, sistemaInformado: sistema })) } },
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
      // Reenvio de conclusão em Jornada (resposta anterior perdida): o widget só confirma com etapa_concluida.
      // Evento e etapa foram gravados na mesma transação; relê a etapa e devolve o progresso, sem novo evento de Tour.
      if (req.body.origem === 'jornada' && req.body.tipo_evento === 'concluido') {
        try {
          const { jornada_id, bloco_id, etapa_id, execucao_jornada_id, usuario_id } = req.body
          const progresso = await prisma.$transaction(async tx => {
            const etapaConcluida = await tx.eventoJornada.findUnique({
              where: { jornada_id_chave_idempotencia: { jornada_id: String(jornada_id), chave_idempotencia: `tour:${execucaoId}:etapa:${etapa_id}:concluida` } },
            })
            if (!etapaConcluida || !contextoEventoJornadaCorresponde(etapaConcluida, {
              jornada_id: String(jornada_id), bloco_id: String(bloco_id), etapa_id: String(etapa_id),
              tipo_evento: 'etapa_concluida', usuario_id: usuario_id || null,
              execucao_jornada_id: String(execucao_jornada_id),
            })) return null
            return sincronizarConclusoesJornadaEmTransacao(
              tx, String(jornada_id), String(bloco_id), String(usuario_id), String(execucao_jornada_id),
            )
          })
          if (!progresso) return res.status(409).json({ erro: 'Contexto de Jornada do Tour conflita com uma conclusão existente.' })
          return res.status(200).json({ ok: true, deduplicado: true, etapa_concluida: true, ...progresso })
        } catch (erroReenvio) {
          console.error(erroReenvio)
          return res.status(500).json({ erro: 'Erro ao registrar evento do tour.' })
        }
      }
      return res.status(200).json({ ok: true, deduplicado: true })
    }
    if (err instanceof Error && err.message.startsWith('Contexto de Jornada')) return res.status(409).json({ erro: err.message })
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar evento do tour.' })
  }
}
