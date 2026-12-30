import { Request, Response } from 'express'
import { emitirTokenTelefone, verificarTokenTelefone } from '../lib/feedbackTelefoneToken'
import prisma from '../lib/prisma'
import { resolverTenantPublico } from '../lib/tenantGuards'
import { passaSegmentacao, lerCampoContexto, SegCtx } from '../lib/segmentacao'
import { isAlwaysShowUser } from '../lib/usuarioValidacao'
import { buscarCampanha, buscarCandidatas, construirFiltroCandidatas, destaquesRespondidos } from './widget/campanhas'
import { buscarTour, buscarTourCandidatos, registrarEventoTour } from './widget/tours'
import { buscarJornadas, registrarEventoJornada } from './widget/jornadas'
import {
  TIPO_EVENTO_FECHAMENTO_MANUAL, avaliarReexibicaoPorDias,
} from '../lib/reexibicao'
import { verificarHistorico, resolverChaveRegraFeedback } from '../lib/reexibicaoHistorico'
import { avaliarGravacaoCampanha } from '../lib/campanhaGravacao'
import { enfileirarReguaPosFeedback } from '../lib/reguaFeedbackEnqueue'
import { vincularComprovacao } from '../lib/reguaIdentidade'
import { enfileirarEmailRegua } from '../lib/reguaEmail'
import { reguaInAppExposta } from '../lib/reguaFeedback'
import { centralAjudaDoSistema, configCentralPublica } from '../lib/centralAjuda'
import { resolverAparenciaDoSistema } from '../lib/aparenciaResolucao'
import { bloquearPorCampanhaUsuario, NAMESPACE_CONCLUSAO_EVENTO, NAMESPACE_CONFIRMACAO_LEITURA, NAMESPACE_FEEDBACK_GERAL } from '../lib/bloqueioIdempotencia'
import {
  calcularConclusoesJornada, chaveEventoJornada, contextoEventoJornadaCorresponde, extrairContextoCampanhaJornada,
  concluirEtapaCampanhaEmTransacao,
} from '../lib/jornadaConclusao'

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
// Coordenação de conclusão de Jornada (REF-003): implementação em lib/jornadaConclusao; re-exportada para testes legados.
export { calcularConclusoesJornada, chaveEventoJornada, contextoEventoJornadaCorresponde }
// Campanhas públicas (REF-002): handlers em ./widget/campanhas; re-exportados para a rota e testes legados.
export { buscarCampanha, buscarCandidatas, construirFiltroCandidatas, destaquesRespondidos }
// Tours públicos (REF-004): handlers em ./widget/tours e helpers em lib/tourContracts; re-exportados para a rota e testes legados.
export { buscarTour, buscarTourCandidatos, registrarEventoTour }
// Jornadas públicas (REF-005): handlers em ./widget/jornadas; re-exportados para a rota e testes legados.
export { buscarJornadas, registrarEventoJornada }
export { chaveEventoTour, contextoEventoTourCorresponde } from '../lib/tourContracts'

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

const MOTIVO_GRAVACAO_SEM_EXIBICAO = 'Esta campanha não está mais disponível para novas respostas.'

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

    // A3: rascunho/início futuro recusa (404, como campanha inexistente). Inativa/vencida só aceita conclusão de
    // exibição anterior provada; nova visualização e evento sem prova não persistem e respondem 201 silencioso
    // (o widget trata evento como fire-and-forget, sem retentativa útil).
    const gravacao = await avaliarGravacaoCampanha(
      campanha, { usuarioId: usuario_id ? String(usuario_id) : null, novaVisualizacao: tipo_evento === 'visualizacao' }, new Date(),
    )
    if (gravacao === 'indisponivel') return res.status(404).json({ erro: 'Campanha não encontrada.' })
    if (gravacao === 'sem_exibicao') return res.status(201).json({ ok: true, etapa_concluida: false })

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
        ? await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto, { sistemaCampanha: campanha.sistema, sistemaInformado: sistema })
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
    // A3: ver registrarEvento. Sem prova de exibição, 409 com mensagem (o widget exibe `erro` ao usuário).
    const gravacao = await avaliarGravacaoCampanha(campanha, { usuarioId: String(usuario_id) }, new Date())
    if (gravacao === 'indisponivel') return res.status(404).json({ erro: 'Campanha não encontrada.' })
    if (gravacao === 'sem_exibicao') return res.status(409).json({ erro: MOTIVO_GRAVACAO_SEM_EXIBICAO })
    if (!campanha.exige_confirmacao_leitura) {
      return res.status(400).json({ erro: 'Esta campanha não exige confirmação de leitura.' })
    }

    const resultado = await prisma.$transaction(async tx => {
      // A4: uma confirmação por usuário e campanha. Lock + consulta + create no mesmo tx; reenvio/concorrência
      // devolve a existente (mesmo 201), sem nova linha. Com contexto de Jornada, a etapa é concluída mesmo assim
      // (upsert idempotente por execução); contexto inválido recusa pelo contrato abaixo.
      await bloquearPorCampanhaUsuario(tx, NAMESPACE_CONFIRMACAO_LEITURA, campanha_id, String(usuario_id))
      // REX-01: só com `reexibir_apos_dias` positivo (e fora de Jornada) a confirmação é por CICLO: a mais recente é
      // reutilizada enquanto a regra pura de dias ainda bloqueia; passada a janela, uma nova confirmação é legítima.
      // Demais políticas (inclusive 24h explícita e sem reexibição) seguem com uma única confirmação (A4).
      const dias = campanha.reexibir_apos_dias ?? campanha.intervalo_reexibicao_dias
      const porCiclo = campanha.politica_reexibicao === 'reexibir_apos_dias' && !!dias && dias > 0 && !extrairContextoCampanhaJornada(contexto)
      const existente = await tx.confirmacaoLeitura.findFirst({
        where: { campanha_id, usuario_id: String(usuario_id) },
        ...(porCiclo ? { orderBy: { criado_em: 'desc' as const } } : {}),
      })
      const reaproveitar = existente && (!porCiclo || avaliarReexibicaoPorDias(dias, existente.criado_em, new Date(), 'confirmacao').bloqueado)
      const confirmacao = reaproveitar ? existente : await tx.confirmacaoLeitura.create({
        data: {
          campanha_id,
          usuario_id: String(usuario_id),
          usuario_nome: usuario_nome || null,
          usuario_email: usuario_email || null,
          contexto: contexto ?? null,
        },
      })
      // /confirmacao não envia sistema: fallback explícito pelo sistema da própria campanha (sem exigir cliente novo).
      const conclusao = await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto, { sistemaCampanha: campanha.sistema, usarSistemaDaCampanha: true })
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

    // A3: ver registrarEvento/registrarConfirmacao (400 mantém o contrato de "não encontrada" desta rota).
    const gravacao = await avaliarGravacaoCampanha(campanha, { usuarioId: String(usuario_id) }, new Date())
    if (gravacao === 'indisponivel') return res.status(400).json({ erro: 'Campanha não encontrada.' })
    if (gravacao === 'sem_exibicao') return res.status(409).json({ erro: MOTIVO_GRAVACAO_SEM_EXIBICAO })

    // A escrita aplica a mesma regra autoritativa das candidatas: conhecer
    // campanha_id e usuario_id não permite antecipar uma nova resposta.
    const contextoJornada = extrairContextoCampanhaJornada(contexto)
    const aplicaGuardaHistorico = !contextoJornada && !isAlwaysShowUser(String(usuario_id))
    // REX-01: o escopo por regra só vale com chave de regra configurada da campanha E visualização persistida do
    // usuário com a mesma chave. Sem prova, a guarda segue por campanha e a marca não é gravada.
    let chaveRegra: string | null = null
    let contextoGravado = contexto
    if (aplicaGuardaHistorico) {
      chaveRegra = await resolverChaveRegraFeedback(campanha, String(usuario_id), contexto, { sistema, tela })
      // marcador não comprovado (qualquer tipo, inclusive vazio/não-string) sai do contexto; o resto fica intacto
      if (!chaveRegra && contexto && typeof contexto === 'object' && !Array.isArray(contexto) && Object.prototype.hasOwnProperty.call(contexto, '__up_regra')) {
        const { __up_regra: _semProva, ...resto } = contexto
        contextoGravado = resto
      }
    }
    const opcoesHistorico = { ignorarVisualizacao: true, ...(chaveRegra ? { chaveRegra } : {}) }
    if (aplicaGuardaHistorico) {
      // A visualização da exibição atual já foi registrada antes do submit e
      // não pode bloquear a primeira resposta legítima. Feedback/confirmação
      // persistidos continuam sendo considerados normalmente.
      const reexibicao = await verificarHistorico(campanha, String(usuario_id), new Date(), opcoesHistorico)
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
      // A4: a verificação acima é só um corte rápido. Sob a política existente, duas respostas simultâneas passariam
      // juntas por ela. Aqui o histórico é reavaliado com o lock (campanha+usuário) tomado, pelo mesmo `tx` que grava,
      // então a segunda vê a primeira já commitada e recebe o mesmo 409 de hoje. Políticas que permitem nova resposta
      // seguem permitindo (a decisão continua sendo de verificarHistorico); só a ordem das concorrentes é serializada.
      if (aplicaGuardaHistorico) {
        await bloquearPorCampanhaUsuario(tx, NAMESPACE_FEEDBACK_GERAL, campanha_id, String(usuario_id))
        const reexibicao = await verificarHistorico(campanha, String(usuario_id), new Date(), opcoesHistorico, tx)
        if (reexibicao.bloqueado) return { bloqueio: reexibicao.motivo }
      }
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
          contexto: contextoGravado ?? null,
        },
      })
      const conclusao = await concluirEtapaCampanhaEmTransacao(tx, resolucao.tenantId, campanha_id, String(usuario_id), contexto, { sistemaCampanha: campanha.sistema, sistemaInformado: sistema })
      if (conclusao.erro) throw new Error(conclusao.erro)
      // REG-04: enqueue da régua no MESMO tx (flag off = retorno imediato). QA/always-show e Jornada ficam de fora.
      if (aplicaGuardaHistorico) await enfileirarReguaPosFeedback(tx, resolucao.tenantId, feedback)
      return { feedback, conclusao: conclusao.aplicada, progresso: conclusao.progresso }
    })
    if ('bloqueio' in resultado) return res.status(409).json({ erro: resultado.bloqueio })

    // REG-06A: fora do tx de propósito. Falha aqui não desfaz o feedback; ele só não fica elegível a e-mail.
    // REG-06C: `sistema` vem do navegador; a prova de um sistema não se vincula a feedback de campanha de outro.
    if (aplicaGuardaHistorico && resultado.feedback.sistema === campanha.sistema) {
      try {
        // REG-06B: só quem vinculou comprovação faz consulta extra; falha no enqueue é retomada pelo scheduler.
        if (await vincularComprovacao(prisma, resolucao.tenantId, resultado.feedback, req.body.comprovacao)) await enfileirarEmailRegua(resultado.feedback.id)
      } catch (err) {
        console.error('Comprovação/e-mail da régua não processados:', err instanceof Error ? err.name : 'erro')
      }
    }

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

    // A3: ver registrarFeedback.
    const gravacao = await avaliarGravacaoCampanha(campanha, { usuarioId: String(usuario_id) }, new Date())
    if (gravacao === 'indisponivel') return res.status(400).json({ erro: 'Campanha não encontrada.' })
    if (gravacao === 'sem_exibicao') return res.status(409).json({ erro: MOTIVO_GRAVACAO_SEM_EXIBICAO })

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
    // A3: também só em vigência (mesmo filtro de buscarCampanha/buscarCandidatas), inclusive nas bordas.
    const agora = new Date()
    const campanhas = await prisma.campanha.findMany({
      where: {
        tenant_id: resolucao.tenantId, status: 'ATIVA', sistema: sistemaStr, encerrar_apos_evento: true, evento_conclusao: eventoStr,
        AND: [
          { OR: [{ data_inicio: null }, { data_inicio: { lte: agora } }] },
          { OR: [{ data_fim: null }, { data_fim: { gte: agora } }] },
        ],
      },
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

    // A4: uma conclusão por usuário e campanha, inclusive sob concorrência entre réplicas. Uma transação curta
    // por campanha (sem aninhar), em ordem de id determinística, com lock + consulta + create no mesmo tx.
    const ordenadas = [...elegiveis].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    for (const c of ordenadas) {
      await prisma.$transaction(async tx => {
        await bloquearPorCampanhaUsuario(tx, NAMESPACE_CONCLUSAO_EVENTO, c.id, uidStr)
        const jaExiste = await tx.eventoCampanha.findFirst({
          where: { campanha_id: c.id, usuario_id: uidStr, tipo_evento: 'conclusao' },
        })
        if (!jaExiste) {
          await tx.eventoCampanha.create({
            data: {
              campanha_id: c.id,
              tipo_evento: 'conclusao',
              usuario_id: uidStr,
              sistema: sistemaStr,
            },
          })
        }
      })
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
        perfil: perfilStr,
        usuario_tipo: usuTipo,
        estado: estadoStr,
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

    res.json(await montarAparenciaPublica(resolucao, String(sistema)))
  } catch {
    res.json({ cor_principal: null, logo_url: null })
  }
}

// Corpo público da aparência de um tenant já resolvido (reaproveitado pela abertura inicial da Central interna).
export async function montarAparenciaPublica(
  resolucao: { tenantId: string; reguaFeedbackOptin: boolean; interno?: boolean },
  sistema: string,
) {
  const { sistemaConfig, aparencia } = await resolverAparenciaDoSistema(resolucao.tenantId, sistema)
  // UX-AJUDA-04: posição/abas só valem na Central externa confirmada (o modo interno não tem botão flutuante).
  const interno = resolucao.interno === true
  const configCentral = !interno && sistemaConfig && centralAjudaDoSistema(sistemaConfig) ? configCentralPublica(sistemaConfig) : {}
  return {
    cor_principal: aparencia?.cor_principal ?? null,
    logo_url: aparencia?.logo_url ?? null,
    ...(reguaInAppExposta(resolucao.reguaFeedbackOptin) ? { regua_feedback: true } : {}),
    ...(centralAjudaDoSistema(sistemaConfig, interno) ? { central_ajuda: true } : {}),
    ...configCentral,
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
