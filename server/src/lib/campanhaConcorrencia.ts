import prisma from './prisma'
import { decidirReexibicao } from './campanhaReexibicaoDecisao'
import { eventoConclusaoCompativel, matchesUrlContem } from './campanhaElegibilidadeRegras'
import { passaSegmentacao, type SegCtx } from './segmentacao'

// Disputa por prioridade na simulação de elegibilidade (REF-012; extraída de campanhaElegibilidade). Só leitura.
// Mantém exatamente a ordem original: uma consulta de candidatas, filtro por regra, e então cada concorrente que
// ranqueia antes da campanha avaliada é checado em sequência (conclusão, depois política) até a primeira liberada.

export interface CampanhaConcorrente {
  id: string
  nome_interno: string
  titulo: string
  prioridade: number
  motivo: string
}

type CampanhaComRegras = NonNullable<Awaited<ReturnType<typeof buscarCandidatas>>>[number]

export interface EntradaConcorrencia {
  // Campanha avaliada, com `regras` já carregadas (só tenant_id, sistema, tela, prioridade, criado_em, evento são lidos).
  campanha: { tenant_id: string; sistema: string; tela: string | null; prioridade: number; criado_em: Date; evento: string | null }
  gatilho: string
  tela: unknown
  url: unknown
  uid: string
  alwaysShow: boolean
  agora: Date
  contexto: SegCtx // contexto de segmentação do pedido (contextoSegmentacao)
}

function buscarCandidatas(id: string, e: EntradaConcorrencia, telaStr: string | null) {
  const { campanha, gatilho, agora } = e
  const filtroData = {
    AND: [
      { OR: [{ data_inicio: null as Date | null }, { data_inicio: { lte: agora } }] },
      { OR: [{ data_fim: null as Date | null }, { data_fim: { gte: agora } }] },
    ],
  }

  const gatilhoFilter = gatilho === 'apos_evento' && campanha.evento
    ? { gatilho: 'apos_evento', evento: campanha.evento }
    : { gatilho: 'ao_abrir_tela' }

  const modoFiltros: object[] = []
  if (telaStr) modoFiltros.push({ modo_identificacao: 'sistema_tela', tela: telaStr })
  modoFiltros.push({ modo_identificacao: 'data_cy' })
  modoFiltros.push({ modo_identificacao: 'url_contem' })

  return prisma.campanha.findMany({
    where: {
      tenant_id: campanha.tenant_id,
      // Mesmos critérios do widget público (buscarCandidatas): status ATIVA e sistema sem diferenciar caixa.
      status: 'ATIVA' as const,
      sistema: { equals: campanha.sistema, mode: 'insensitive' as const },
      id: { not: id },
      // Múltiplas telas/URLs: concorre quem tiver QUALQUER regra compatível.
      regras: { some: { OR: modoFiltros } },
      ...gatilhoFilter,
      ...filtroData,
    },
    orderBy: [{ prioridade: 'desc' }, { criado_em: 'desc' }],
    include: { regras: true },
  })
}

// A concorrente está bloqueada para o usuário (já concluiu, já viu/respondeu/confirmou, ou ainda no intervalo)?
// Mesma lógica da campanha avaliada, mas só booleana.
async function concorrenteBloqueada(c: CampanhaComRegras, uid: string, alwaysShow: boolean, agora: Date): Promise<boolean> {
  let competitorBlocked = false

  // Conclusao check — applies even to always-show users
  if (uid && c.encerrar_apos_evento && c.evento_conclusao) {
    const evConc = await prisma.eventoUsuario.findMany({
      where: { tenant_id: c.tenant_id, sistema: c.sistema, usuario_id: uid, evento: c.evento_conclusao },
      orderBy: { criado_em: 'desc' },
    })
    const concluido = evConc.some(ev => eventoConclusaoCompativel(c, ev))
    if (concluido) competitorBlocked = true
  }

  if (uid && !alwaysShow && !competitorBlocked) {
    competitorBlocked = (await decidirReexibicao(c, uid, agora))?.status === 'bloqueado'
  }

  return competitorBlocked
}

// Primeira concorrente que ranqueia antes da campanha avaliada E está liberada para o usuário, ou null.
export async function encontrarCampanhaConcorrente(id: string, e: EntradaConcorrencia): Promise<CampanhaConcorrente | null> {
  const { campanha, tela, url, uid, alwaysShow, agora } = e
  const telaStr = tela ? String(tela).trim() : campanha.tela
  const candidatos = await buscarCandidatas(id, e, telaStr)

  // Filter by mode match (same OR-entre-regras logic as widget.js checkMode)
  const urlInf2 = url ? String(url).trim() : ''
  const competidores = candidatos.filter(c => {
    // Segmentação como no widget: concorrente que não alcança este contexto não disputa a exibição.
    if (!passaSegmentacao(c, e.contexto)) return false
    const regrasC = c.regras.length > 0
      ? c.regras
      : [{ modo_identificacao: c.modo_identificacao || 'sistema_tela', tela: c.tela, url_contem: c.url_contem, data_cy: c.data_cy }]
    return regrasC.some(r => {
      const modoC = r.modo_identificacao || 'sistema_tela'
      if (modoC === 'sistema_tela') return r.tela === telaStr
      if (modoC === 'url_contem') return !!r.url_contem && !!urlInf2 && matchesUrlContem(r.url_contem, urlInf2)
      return false // data_cy: can't verify remotely
    })
  })

  // Find first competitor that ranks before ours AND is eligible for the user
  for (const c of competidores) {
    const ranksFirst = c.prioridade > campanha.prioridade
      || (c.prioridade === campanha.prioridade && c.criado_em > campanha.criado_em)
    if (!ranksFirst) continue

    if (!(await concorrenteBloqueada(c, uid, alwaysShow, agora))) {
      return {
        id: c.id,
        nome_interno: c.nome_interno,
        titulo: c.titulo,
        prioridade: c.prioridade,
        motivo: `Prioridade ${c.prioridade} > ${campanha.prioridade}`,
      }
    }
  }
  return null
}
