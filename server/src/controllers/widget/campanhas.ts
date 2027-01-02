import { Request, Response } from 'express'
import prisma from '../../lib/prisma'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { filtroRegrasCandidatas } from '../../lib/regrasExibicao'
import { listaContemInsensitive, passaSegmentacao, SegCtx } from '../../lib/segmentacao'
import { ocultarTenantId } from '../../lib/respostaPublica'
import { neutralizarUrlsCampanha } from '../../lib/validacao'
import { isAlwaysShowUser } from '../../lib/usuarioValidacao'
import { algumaRegraAberta } from '../../lib/reexibicao'
import { eventoConclusaoCompativel, mesmoSistema } from '../../lib/campanhaElegibilidadeRegras'
import { verificarHistoricoPorRegra, verificarHistoricoPorRegraEmLote } from '../../lib/reexibicaoHistorico'

// Endpoints públicos de campanhas do widget (GET /api/widget/campanha e /candidatas).
// Extraídos de controllers/widget.ts na REF-002 (ARQ-002/M3); corpo dos handlers idêntico.

// Filtro de /api/widget/candidatas — extraído de buscarCandidatas() pra
// poder testar sem banco (mesmo padrão de fonteReferenciaReexibicao/
// avaliarReexibicaoPorDias acima). tenant_id/ativo continuam aplicados pelo
// caller (buscarCandidatas), fora daqui — nunca weakened por esta função.
//
// sistema agora usa mode:'insensitive' — o cadastro de Sistema já trata
// `identificador` como case-insensitive pra unicidade (ver sistemas.ts,
// mesmo mode:'insensitive'), mas essa rota comparava com igualdade exata:
// uma campanha com sistema "quarkclinic" nunca batia com uma consulta
// sistema=QuarkClinic (nem o inverso), embora ambos sejam "o mesmo sistema"
// pra quem cadastrou. Sem isso, /api/widget/candidatas podia devolver []
// pra uma campanha ativa, elegível em todo o resto, só por causa da caixa.
//
// modo_identificacao=data_cy (e url_contem) continuam SEMPRE incluídos no
// OR, independente da `tela` da campanha ou da que o widget informou — o
// alvo de um data_cy é o próprio elemento, não uma tela; a checagem real
// (elemento existe no DOM) é feita pelo widget depois de receber a
// candidata (ver checkMode em widget.js). Isso já era o comportamento
// antes desta extração — só ficou mais fácil de testar/documentar.
//
// Múltiplas telas/URLs por campanha: o OR de modos deixou de ser sobre as
// colunas da própria Campanha e passou a ser `regras: { some: { OR: [...] } }`
// — a campanha é candidata se QUALQUER uma das suas regras
// (campanha_regras_exibicao) casar. Como a migration faz backfill de 1 regra
// por campanha, campanhas de uma tela só continuam batendo exatamente como
// antes. sistema/gatilho/evento seguem no nível da Campanha.
export function construirFiltroCandidatas(sistema: unknown, tela: unknown, gatilho: unknown, evento: unknown): object {
  const gatilhoStr = gatilho === 'apos_evento' ? 'apos_evento' : 'ao_abrir_tela'
  const gatilhoFilter =
    gatilhoStr === 'apos_evento' && evento
      ? { gatilho: 'apos_evento', evento: String(evento) }
      : { gatilho: 'ao_abrir_tela' }

  return {
    sistema: { equals: String(sistema), mode: 'insensitive' as const },
    ...gatilhoFilter,
    regras: filtroRegrasCandidatas(tela),
  }
}

// ─── "Destaque em elemento" (Fase 2, N itens): consumo POR ITEM ──────────
// A política de reexibição acima (verificarHistoricoPorRegra) é por
// REGRA/destino (data_cy da campanha) — todos os N itens de `destaques`
// tipicamente compartilham a MESMA regra (o mesmo data_cy legado espelhado
// do item 1, ver corrigirDataCyRegrasDestaqueElemento em campanhas.ts), então
// ela nunca soube diferenciar "o usuário respondeu o item A" de "respondeu o
// item B". A avaliação de utilidade (POST /api/widget/feedback/
// utilidade-destaque, tipo_avaliacao='utilidade_destaque') é, de propósito,
// independente do feedback GERAL da campanha (nps/csat) — ver
// filtroFeedbackGeralReexibicao — mas ainda precisa impedir que O MESMO item
// já respondido reapareça pro usuário identificado (wasShown/markShown via
// localStorage, usado pro usuário anônimo, nunca roda pra identificado — a
// elegibilidade dele é sempre autoritativa do servidor). Função pura o
// bastante pra testar sem Prisma: recebe as linhas já buscadas.
export function destaquesRespondidos(
  linhas: Array<{ destaque_item_id: string | null }>,
): string[] {
  const ids = new Set<string>()
  for (const l of linhas) {
    if (l.destaque_item_id) ids.add(l.destaque_item_id)
  }
  return [...ids]
}

async function buscarDestaquesRespondidos(
  destaqueItemIds: string[],
  usuarioId: string,
): Promise<string[]> {
  if (destaqueItemIds.length === 0) return []
  const linhas = await prisma.feedback.findMany({
    where: {
      tipo_avaliacao: 'utilidade_destaque',
      usuario_id: usuarioId,
      destaque_item_id: { in: destaqueItemIds },
    },
    select: { destaque_item_id: true },
  })
  return destaquesRespondidos(linhas)
}

type ConclusaoResult = { bloqueado: false } | { bloqueado: true; eventoEm: Date }

async function verificarConclusaoGlobal(
  campanha: {
    sistema: string
    evento_conclusao: string | null
    segmentar_cliente_ids: string[]
    segmentar_unidade_ids: string[]
    segmentar_perfis: string[]
    segmentar_usuario_tipos: string[]
    segmentar_estados: string[]
  },
  uidStr: string,
  tenantId: string
): Promise<ConclusaoResult> {
  if (!campanha.evento_conclusao) return { bloqueado: false }
  // tenant_id aqui fecha a última colisão por "sistema" entre tenants (ver
  // comentário de EventoUsuario em schema.prisma) — sem isso, dois tenants
  // usando o mesmo "sistema"+usuario_id+evento_conclusao podiam concluir a
  // campanha um do outro.
  const eventos = await prisma.eventoUsuario.findMany({
    where: { tenant_id: tenantId, sistema: { equals: campanha.sistema, mode: 'insensitive' }, usuario_id: uidStr, evento: campanha.evento_conclusao },
    orderBy: { criado_em: 'desc' },
  })
  for (const ev of eventos) {
    if (!mesmoSistema(ev.sistema, campanha.sistema)) continue
    const ok = (
      (campanha.segmentar_cliente_ids.length === 0 || (ev.cliente_id !== null && campanha.segmentar_cliente_ids.includes(ev.cliente_id))) &&
      (campanha.segmentar_unidade_ids.length === 0 || (ev.unidade_id !== null && campanha.segmentar_unidade_ids.includes(ev.unidade_id))) &&
      (campanha.segmentar_perfis.length === 0 || (ev.perfil !== null && listaContemInsensitive(campanha.segmentar_perfis, ev.perfil))) &&
      (campanha.segmentar_usuario_tipos.length === 0 || (ev.usuario_tipo !== null && listaContemInsensitive(campanha.segmentar_usuario_tipos, ev.usuario_tipo))) &&
      (campanha.segmentar_estados.length === 0 || (ev.estado !== null && listaContemInsensitive(campanha.segmentar_estados, ev.estado)))
    )
    if (ok) return { bloqueado: true, eventoEm: ev.criado_em }
  }
  return { bloqueado: false }
}

// Conclusão em lote (só candidatas): uma consulta por sistema distinto (sem diferenciar caixa; na prática, uma),
// agrupada no banco pelos contextos distintos. Mesmas regras de verificarConclusaoGlobal.
async function campanhasConcluidas(
  campanhas: Array<Parameters<typeof verificarConclusaoGlobal>[0] & { id: string; encerrar_apos_evento: boolean }>,
  uidStr: string,
  tenantId: string,
): Promise<Set<string>> {
  const porSistema = new Map<string, typeof campanhas>()
  for (const c of campanhas) {
    if (!c.encerrar_apos_evento || !c.evento_conclusao) continue
    const chave = c.sistema.toLowerCase()
    porSistema.set(chave, [...(porSistema.get(chave) ?? []), c])
  }
  const concluidas = new Set<string>()
  for (const grupo of porSistema.values()) {
    const eventos = await prisma.eventoUsuario.groupBy({
      by: ['sistema', 'evento', 'cliente_id', 'unidade_id', 'perfil', 'usuario_tipo', 'estado'],
      where: {
        tenant_id: tenantId,
        sistema: { equals: grupo[0].sistema, mode: 'insensitive' },
        usuario_id: uidStr,
        evento: { in: [...new Set(grupo.map(c => c.evento_conclusao as string))] },
      },
    })
    for (const c of grupo) {
      if (eventos.some(ev => ev.evento === c.evento_conclusao && mesmoSistema(ev.sistema, c.sistema) && eventoConclusaoCompativel(c, ev))) {
        concluidas.add(c.id)
      }
    }
  }
  return concluidas
}

export async function buscarCampanha(req: Request, res: Response) {
  try {
    const { public_key, slug, sistema, tela, usuario_id, evento, cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio } = req.query

    if (!slug && (!sistema || !tela)) {
      return res.status(400).json({ erro: 'Informe slug ou sistema+tela.' })
    }

    // Fase 2 do widget multi-tenant: resolve o tenant por public_key (com
    // fallback temporário pro tenant Quark — ver resolverTenantPublico) e
    // escopa a busca por tenant_id, evitando colisão quando dois tenants
    // usam o mesmo "sistema"/slug. public_key inválida responde a MESMA
    // mensagem de "não encontrada" que qualquer outro motivo de 404 aqui —
    // nunca revela se a chave existe.
    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) {
      return res.status(404).json({ erro: 'Nenhuma campanha ativa encontrada.' })
    }

    const agora = new Date()
    const filtroData = {
      AND: [
        { OR: [{ data_inicio: null }, { data_inicio: { lte: agora } }] },
        { OR: [{ data_fim: null }, { data_fim: { gte: agora } }] },
      ],
    }

    // Múltiplas telas/URLs: quando a busca é por sistema+tela, a campanha
    // casa se QUALQUER regra `sistema_tela` sua apontar pra essa tela
    // (`regras: { some: ... }`), não só a coluna legada Campanha.tela.
    const campanhaFilter = slug
      ? { slug: String(slug) }
      : evento
      ? { sistema: String(sistema), gatilho: 'apos_evento', evento: String(evento), regras: { some: { modo_identificacao: 'sistema_tela', tela: String(tela) } } }
      : { sistema: String(sistema), gatilho: 'ao_abrir_tela', regras: { some: { modo_identificacao: 'sistema_tela', tela: String(tela) } } }

    const campanha = await prisma.campanha.findFirst({
      where: {
        tenant_id: resolucao.tenantId,
        // Fase 1 dos 3 status — status é a fonte única de verdade de
        // elegibilidade pública; `ativo` (mantido só por compatibilidade de
        // deploy) nunca é lido aqui.
        status: 'ATIVA',
        ...campanhaFilter,
        ...filtroData,
      },
      orderBy: [
        { prioridade: 'desc' },
        { criado_em: 'desc' },
      ],
      // Múltiplos destaques (Fase 2) — só os itens ativos, na ordem
      // configurada; tenant_id de cada item é removido por ocultarTenantId
      // logo abaixo (recursivo, cobre objetos aninhados). Campos legados de
      // Campanha (data_cy/titulo/descricao/...) continuam na resposta —
      // servem de fallback pro widget quando `destaques` vier vazio (campanha
      // ainda não migrada).
      //
      // Múltiplos conteúdos (Etapa 2/widget Etapa 3) — mecanismo
      // independente de `destaques` acima, nunca misturar os dois. Sem
      // filtro de `ativo` (CampanhaConteudoItem não tem essa coluna — ver
      // schema.prisma, "remover" um conteúdo já é DELETE de verdade).
      // Faltava aqui: controllers/campanhas.ts (rotas administrativas) já
      // incluía `conteudos`, mas as rotas públicas do widget nunca foram
      // atualizadas — conteudoResolverItens (widget.js) sempre caía no
      // fallback legado por falta deste include, mesmo com itens reais
      // persistidos.
      include: {
        destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } },
        conteudos: { orderBy: { ordem: 'asc' } },
        regras: { orderBy: { ordem: 'asc' } },
      },
    })

    if (!campanha) {
      return res.status(404).json({ erro: 'Nenhuma campanha ativa encontrada.' })
    }

    const ctx: SegCtx = {
      cliente_id: cliente_id ? String(cliente_id) : undefined,
      unidade_id: unidade_id ? String(unidade_id) : undefined,
      perfil: perfil ? String(perfil) : undefined,
      usuario_tipo: usuario_tipo ? String(usuario_tipo) : undefined,
      estado: estado ? String(estado) : undefined,
      dominio: dominio ? String(dominio) : undefined,
    }

    if (!passaSegmentacao(campanha, ctx)) {
      return res.status(404).json({ erro: 'Nenhuma campanha ativa encontrada.' })
    }

    const alwaysShow = usuario_id ? isAlwaysShowUser(String(usuario_id)) : false

    // Conclusao check always applies — not bypassed by always-show
    if (usuario_id && campanha.encerrar_apos_evento && campanha.evento_conclusao) {
      const conclusao = await verificarConclusaoGlobal(campanha, String(usuario_id), resolucao.tenantId)
      if (conclusao.bloqueado) {
        return res.status(404).json({ erro: 'Usuário já realizou o evento de conclusão desta campanha.' })
      }
    }

    let regrasBloqueadas: string[] = []
    let itensRespondidos: string[] = []
    if (usuario_id && !alwaysShow) {
      regrasBloqueadas = await verificarHistoricoPorRegra(campanha, campanha.regras, String(usuario_id), agora)
      if (!algumaRegraAberta(campanha.regras, regrasBloqueadas)) {
        return res.status(404).json({ erro: 'Campanha já exibida para este usuário.' })
      }
      itensRespondidos = await buscarDestaquesRespondidos(campanha.destaques.map(d => d.id), String(usuario_id))
    }

    res.json(ocultarTenantId(neutralizarUrlsCampanha(
      alwaysShow
        ? { ...campanha, always_show_user: true }
        : {
            ...campanha,
            ...(regrasBloqueadas.length ? { regras_bloqueadas: regrasBloqueadas } : {}),
            ...(itensRespondidos.length ? { destaques_respondidos: itensRespondidos } : {}),
          }
    )))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar campanha.' })
  }
}

export async function buscarCandidatas(req: Request, res: Response) {
  try {
    const { public_key, sistema, tela, gatilho, evento, usuario_id, cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio } = req.query

    if (!sistema) {
      return res.status(400).json({ erro: 'Informe sistema.' })
    }

    // Endpoint de "candidatas" — public_key inválida/ausente-sem-fallback
    // nunca é erro aqui, só significa "nenhuma candidata" (mesmo padrão de
    // resposta vazia que qualquer outro filtro sem resultado nesta rota).
    const resolucao = await resolverTenantPublico(public_key)
    if (!resolucao.ok) return res.json([])

    const agora = new Date()
    const filtroData = {
      AND: [
        { OR: [{ data_inicio: null }, { data_inicio: { lte: agora } }] },
        { OR: [{ data_fim: null }, { data_fim: { gte: agora } }] },
      ],
    }

    const campanhas = await prisma.campanha.findMany({
      where: {
        tenant_id: resolucao.tenantId,
        // Fase 1 dos 3 status — ver comentário equivalente em buscarCampanha.
        status: 'ATIVA',
        ...construirFiltroCandidatas(sistema, tela, gatilho, evento),
        ...filtroData,
      },
      orderBy: [{ prioridade: 'desc' }, { criado_em: 'desc' }],
      // Ver comentário equivalente (destaques + conteudos) em buscarCampanha
      // logo acima.
      include: {
        destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } },
        conteudos: { orderBy: { ordem: 'asc' } },
        regras: { orderBy: { ordem: 'asc' } },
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

    const segmentadas = campanhas.filter(c => passaSegmentacao(c, ctx))

    const alwaysShow = usuario_id ? isAlwaysShowUser(String(usuario_id)) : false

    if (!usuario_id || segmentadas.length === 0) {
      return res.json(ocultarTenantId(segmentadas.map(neutralizarUrlsCampanha)))
    }

    const uidStr = String(usuario_id)

    // Step 1: filter conclusao — applies even to always-show users
    const concluidas = await campanhasConcluidas(segmentadas, uidStr, resolucao.tenantId)
    const semConclusao = segmentadas.filter(c => !concluidas.has(c.id))

    if (alwaysShow) {
      return res.json(ocultarTenantId(semConclusao.map(c => neutralizarUrlsCampanha({ ...c, always_show_user: true }))))
    }

    // Step 2: política de reexibição, avaliada POR REGRA de exibição.
    // A candidata só é descartada quando TODAS as suas regras estão
    // bloqueadas; senão vai com `regras_bloqueadas` (o client, ao saber qual
    // regra casou, pula se ela estiver na lista). Campanha de 1 regra ->
    // some quando bloqueada, exatamente como antes.
    // Consultas em lote: a quantidade não cresce com o número de candidatas.
    const bloqueios = await verificarHistoricoPorRegraEmLote(semConclusao, uidStr, agora)
    const abertas = semConclusao.filter(c => algumaRegraAberta(c.regras, bloqueios.get(c.id) ?? []))
    const respondidos = await buscarDestaquesRespondidos(abertas.flatMap(c => c.destaques.map(d => d.id)), uidStr)

    const elegiveis = abertas.map(campanha => {
      const bloqueadas = bloqueios.get(campanha.id) ?? []
      // Ordem dos IDs como o banco devolveu, restrita aos itens desta campanha.
      const itens = new Set(campanha.destaques.map(d => d.id))
      const itensRespondidos = respondidos.filter(id => itens.has(id))
      return {
        ...campanha,
        ...(bloqueadas.length ? { regras_bloqueadas: bloqueadas } : {}),
        ...(itensRespondidos.length ? { destaques_respondidos: itensRespondidos } : {}),
      }
    })

    res.json(ocultarTenantId(elegiveis.map(neutralizarUrlsCampanha)))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar campanhas candidatas.' })
  }
}
