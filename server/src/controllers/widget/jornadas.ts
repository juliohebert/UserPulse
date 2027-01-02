import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../../lib/prisma'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { neutralizarUrlsCampanha, temCtaDeJornada, validarUrlExternaHttps } from '../../lib/validacao'
import { passaSegmentacao, SegCtx } from '../../lib/segmentacao'
import { ocultarTenantId } from '../../lib/respostaPublica'
import { passosExecutaveis, temNavegacao, tourEntregavel } from '../../lib/tourNavegacao'
import { alvoEntregavel } from '../../lib/tourAlvo'
import { porPosicao } from '../../lib/centralOrdem'
import {
  TIPO_FEEDBACK_JORNADA, VALORES_FEEDBACK_JORNADA, valorFeedbackDoContexto, registrarFeedbackJornada, usuarioIdFeedback,
  filtroEventosProgressoJornada, estadoFeedbackPorJornada,
} from '../../lib/jornadaFeedback'
import {
  chaveEventoJornada, contextoEventoJornadaCorresponde, sincronizarConclusoesJornadaEmTransacao,
  filtroSistemaJornada, referenciaCompativelComSistema, sistemaInformado,
} from '../../lib/jornadaConclusao'

// Endpoints públicos de Jornada do widget (GET /api/widget/jornadas,
// POST /api/widget/jornada/evento). Extraídos de controllers/widget.ts na REF-005
// (ARQ-002/M6); corpo dos handlers idêntico.

function campanhaPublicaExecutavel(campanha: {
  feedback_habilitado: boolean
  exige_confirmacao_leitura: boolean
  url_botao: string | null
  conteudos: Array<{ url_botao: string | null }>
  destaques: Array<{ url_botao: string | null }>
}): boolean {
  return campanha.feedback_habilitado || campanha.exige_confirmacao_leitura || temCtaDeJornada(campanha)
}

// ─── Jornadas (Onboarding Guiado) ───────────────────────────────────────────
// Diferente de campanhas/tours, Jornada não tem tela/gatilho — é uma central/checklist que o usuário abre
// manualmente (window.UserPulse.abrirJornadas()), nunca disparada automaticamente. Elegibilidade: ativo + segmentação +
// escopo de Sistema opcional (F04: sistema_id NULL = todos os sistemas; escopada só com o sistema ATIVO informado).
// Estrutura: Jornada -> BlocoJornada ("Pacote" na UI/widget) -> EtapaJornada.

const TIPOS_EVENTO_JORNADA = [
  'jornada_aberta', 'jornada_iniciada',
  'bloco_aberto', 'bloco_iniciado', 'bloco_concluido',
  'etapa_aberta', 'etapa_concluida', 'etapa_pulada',
  'jornada_concluida',
  TIPO_FEEDBACK_JORNADA,
]

export async function buscarJornadas(req: Request, res: Response) {
  try {
    // Antes da Fase 2, esta rota devolvia TODAS as jornadas ativas de TODOS os
    // tenants (Jornada não tem campo "sistema" — nunca teve filtro nenhum de
    // isolamento aqui). tenant_id via public_key fecha esse vazamento.
    const resolucao = await resolverTenantPublico(req.query.public_key)
    if (!resolucao.ok) return res.json([])

    res.json(await listarJornadasComProgresso(resolucao.tenantId, req.query))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar jornadas.' })
  }
}

export type ConsultaJornadas = Partial<Record<
  'usuario_id' | 'cliente_id' | 'unidade_id' | 'perfil' | 'usuario_tipo' | 'estado' | 'dominio' | 'sistema' | 'cap' | 'alvo' | 'nav', unknown
>>

// Jornadas elegíveis (sistema + segmentação) com o progresso do usuário, já sem tenant_id. `tenantId` vem SEMPRE resolvido
// pelo servidor; reaproveitada pela abertura inicial da Central interna.
export async function listarJornadasComProgresso(tenantId: string, consulta: ConsultaJornadas) {
  const { usuario_id, cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio, sistema, cap, alvo, nav } = consulta

  // UX-HELP-02: marca (nunca filtra) a jornada escondida da Central deste sistema. O legado, a retomada de tour e os
  // eventos usam a lista completa; só a apresentação da Central no widget a omite.
  const identificadorCentral = sistemaInformado(sistema)
  const jornadas = await prisma.jornada.findMany({
    // F04: sistema informado (ativo, mesmo tenant pela FK) + globais; omitido/desconhecido só devolve globais.
    where: { tenant_id: tenantId, ativo: true, ...filtroSistemaJornada(sistema) },
    orderBy: { criado_em: 'desc' },
    include: {
      ...(identificadorCentral
        ? {
            centralOcultacoes: { where: { sistema: { is: { ativo: true, identificador: identificadorCentral } } }, select: { sistema_id: true } },
            // Ordem manual só para sistema com a Central ativada; sem opt-in o legado não muda.
            centralOrdens: { where: { sistema: { is: { ativo: true, identificador: identificadorCentral, central_ajuda: true } } }, select: { posicao: true } },
          }
        : {}),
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

  type ComCentral = (typeof jornadas)[number] & { centralOcultacoes?: unknown[]; centralOrdens?: { posicao: number }[] }
  const marcadas = porPosicao(jornadas as ComCentral[], j => j.centralOrdens?.[0]?.posicao).map(j => {
    const { centralOcultacoes, centralOrdens: _centralOrdens, ...jornada } = j
    return centralOcultacoes?.length ? { ...jornada, oculta_na_central: true } : jornada
  })

  // MOTOR-01D2: decidido ANTES do corte de etapas. Tour com navegação que este widget não pode executar (sem a
  // capacidade, rota não verificável, sequência inválida ou outro sistema) omite a jornada INTEIRA: cortar só a etapa
  // falsearia o progresso. Tour sem navegação segue a regra anterior.
  const entregaveis = marcadas.filter(j => j.blocos.every(b => !b.ativo || b.etapas.every(e => {
    if (e.tipo !== 'tour' || !e.tour) return true
    // MOTOR-01C2: mesma omissão inteira para widget que ignoraria a política de alvo.
    if (!alvoEntregavel(e.tour.passos, alvo)) return false
    if (!temNavegacao(e.tour.passos)) return true
    const sistemaJornada = j.sistema_id ? sistemaInformado(sistema) : null
    return referenciaCompativelComSistema(sistemaJornada, e.tour.sistema) && tourEntregavel(e.tour.passos, cap, nav)
  })))

  const publicaveis = entregaveis.map(j => ({
    ...j,
    blocos: j.blocos.filter(b => b.ativo).map(b => ({
      ...b,
      etapas: b.etapas.filter(e => {
        // F04: em jornada escopada, referência que passou a ser de outro sistema deixa de ser executável.
        const sistemaJornada = j.sistema_id ? sistemaInformado(sistema) : null
        if (e.tipo === 'tour') return Boolean(e.tour && referenciaCompativelComSistema(sistemaJornada, e.tour.sistema) && passosExecutaveis(e.tour.passos))
        if (e.tipo === 'campanha') return Boolean(e.campanha && referenciaCompativelComSistema(sistemaJornada, e.campanha.sistema) && campanhaPublicaExecutavel(e.campanha))
        return e.tipo === 'link' && Boolean(e.url?.trim())
        // SEC-CTA-01: depois da elegibilidade, a campanha sai sem URL inválida (vale para os dois retornos abaixo).
      }).map(e => (e.campanha ? { ...e, campanha: neutralizarUrlsCampanha(e.campanha) } : e)),
    })).filter(b => b.etapas.length > 0),
  })).filter(j => j.blocos.length > 0)
  const elegiveis = publicaveis.filter(j => passaSegmentacao(j, ctx))

  // Sem usuario_id não há como calcular progresso — tudo volta pendente (o
  // widget não registra eventos de progresso sem usuario_id).
  if (!usuario_id || elegiveis.length === 0) {
    return ocultarTenantId(elegiveis.map(j => ({
      ...j,
      blocos: j.blocos.map(b => ({
        ...b,
        etapas: b.etapas.map(e => ({ ...e, status: 'pendente' as const })),
         progresso: { concluido: false, etapas_concluidas: 0, etapas_total: b.ativo ? b.etapas.length : 0 },
      })),
       progresso: { concluida: false, blocos_concluidos: 0, blocos_total: j.blocos.filter(b => b.ativo).length },
    })))
  }

  const uidStr = String(usuario_id)
  const jornadaIds = elegiveis.map(j => j.id)

  // E04: nenhuma jornada com feedback → consulta idêntica à antiga. Com opt-in, a MESMA consulta (sem N+1) também traz
  // jornada_concluida/feedback_jornada, só das jornadas habilitadas.
  const habilitadasIds = elegiveis.filter(j => j.feedback_habilitado).map(j => j.id)
  const eventos = await prisma.eventoJornada.findMany({
    where: filtroEventosProgressoJornada(uidStr, jornadaIds, habilitadasIds),
  })
  const feedbackPorJornada = habilitadasIds.length > 0 ? estadoFeedbackPorJornada(eventos, habilitadasIds) : null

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
      ...(feedbackPorJornada?.has(j.id) && { feedback: feedbackPorJornada.get(j.id) }),
    }
  })

  return ocultarTenantId(resultado)
}

// Prévia mostra também itens inativos. Compartilhado com a prévia autorizada (controllers/widget/autorizacao.ts).
export const INCLUDE_PREVIEW_JORNADA = {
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
} satisfies Prisma.JornadaInclude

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

    // F04: where único estendido com o filtro de sistema (jornada escopada só aceita evento do sistema ativo informado).
    const jornada = await prisma.jornada.findUnique({ where: { id: jornada_id, ...filtroSistemaJornada(sistema) } })
    if (!jornada || jornada.tenant_id !== resolucao.tenantId || !jornada.ativo) {
      return res.status(404).json({ erro: 'Jornada não encontrada.' })
    }

    const bloco = bloco_id ? await prisma.blocoJornada.findFirst({ where: { id: String(bloco_id), jornada_id, ativo: true } }) : null
    const etapa = etapa_id ? await prisma.etapaJornada.findFirst({ where: { id: String(etapa_id), ativo: true, bloco: { jornada_id, ativo: true } } }) : null
    const nivelJornada = ['jornada_aberta', 'jornada_iniciada', 'jornada_concluida', TIPO_FEEDBACK_JORNADA].includes(String(tipo_evento))
    const nivelBloco = ['bloco_aberto', 'bloco_iniciado', 'bloco_concluido'].includes(String(tipo_evento))
    const nivelEtapa = ['etapa_aberta', 'etapa_concluida', 'etapa_pulada'].includes(String(tipo_evento))
    if ((nivelJornada && (bloco_id || etapa_id)) || (nivelBloco && (!bloco_id || etapa_id)) || (nivelEtapa && (!bloco_id || !etapa_id)) || (!nivelJornada && !nivelBloco && !nivelEtapa)) {
      return res.status(400).json({ erro: 'IDs não correspondem ao nível do evento.' })
    }
    // E04: feedback da Jornada tem contrato próprio — chave derivada no servidor (chave_idempotencia/execucao do cliente
    // são ignoradas), contexto em allowlist estrita, opt-in e conclusão autoritativa. Jornada já validada acima
    // (tenant, ativa, escopo de sistema); preview nunca chega aqui (o widget não envia eventos em modo teste).
    if (tipo_evento === TIPO_FEEDBACK_JORNADA) {
      if (!jornada.feedback_habilitado) return res.status(403).json({ erro: 'Esta jornada não coleta avaliações.' })
      const usuarioId = usuarioIdFeedback(usuario_id)
      if (!usuarioId) return res.status(400).json({ erro: 'usuario_id é obrigatório para avaliar a Jornada.' })
      const valor = valorFeedbackDoContexto(contexto)
      if (!valor) return res.status(400).json({ erro: `contexto inválido. Use { feedback_valor: ${VALORES_FEEDBACK_JORNADA.join(' | ')} }.` })
      const resultado = await registrarFeedbackJornada(prisma, { jornadaId: String(jornada_id), usuarioId, valor })
      if (resultado.status === 409) {
        return res.status(409).json({
          erro: resultado.erro, codigo: resultado.codigo,
          ...(resultado.codigo === 'feedback_ja_registrado' && { feedback_valor: resultado.valorAnterior }),
        })
      }
      return res.status(resultado.status).json({ ok: true, deduplicado: resultado.deduplicado, feedback_valor: resultado.valor })
    }
    if (bloco_id && !bloco) return res.status(404).json({ erro: 'Pacote não encontrado.' })
    if (etapa_id && (!etapa || etapa.bloco_id !== bloco_id)) return res.status(404).json({ erro: 'Etapa não encontrada.' })
    if (tipo_evento === 'etapa_concluida' && etapa && (etapa.tipo === 'tour' || etapa.tipo === 'campanha')) {
      return res.status(400).json({ erro: 'A conclusão desta etapa deve ser registrada pelo endpoint do conteúdo.' })
    }
    // HELP-02: link legado inválido nunca abre no widget, então a conclusão forjada não avança o progresso (histórico intocado).
    if (tipo_evento === 'etapa_concluida' && etapa?.tipo === 'link' && validarUrlExternaHttps(etapa.url)) {
      return res.status(400).json({ erro: 'Este link está indisponível.' })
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
