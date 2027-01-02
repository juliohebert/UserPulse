import prisma from './prisma'
import { POLITICA_REEXIBIR_A_CADA_24H } from './reexibicao'
import { decidirReexibicao } from './campanhaReexibicaoDecisao'
import { avaliarCriteriosContexto, contextoSegmentacao, formatarDataBR, type Criterio } from './campanhaCriteriosContexto'
import { isAlwaysShowUser } from './usuarioValidacao'
import { encontrarCampanhaConcorrente, type CampanhaConcorrente } from './campanhaConcorrencia'
import { chaveEscopoReexibicao, eventoConclusaoCompativel, mesmoSistema, ultimaInteracaoEmDias } from './campanhaElegibilidadeRegras'

// Simulação de elegibilidade de campanha (REF-011, ARQ-002/M7). Só leitura. HTTP e autorização ficam no
// controller. Distinta da elegibilidade pública do widget (controllers/widget): não unificar sem decidir
// as diferenças, que são regra.

export type { Criterio }

export interface ResultadoElegibilidade {
  elegivel: boolean
  exibiria: boolean
  motivo: string
  criterios: Criterio[]
  campanha_concorrente: CampanhaConcorrente | null
  // Só presente quando não há bloqueio nem concorrente na frente e a exibição depende de um elemento data-cy.
  depende_elemento?: true
}

// `entrada` é o corpo do pedido de simulação, sem validação de tipos (cada campo é normalizado abaixo).
// Devolve null quando a campanha não existe no tenant; erros do banco sobem para o chamador.
export async function avaliarElegibilidadeCampanha(id: string, tenantId: string, entrada: any): Promise<ResultadoElegibilidade | null> {
  const { tela, url, usuario_id } = entrada

  const campanha = await prisma.campanha.findFirst({
    where: { id, tenant_id: tenantId },
    include: { regras: { orderBy: { ordem: 'asc' } } },
  })
  if (!campanha) return null

  const criterios: Criterio[] = []
  let elegivel = true
  let firstBlock: string | null = null
  const agora = new Date()

  function block(nome: string, motivo: string, detalhe?: string) {
    criterios.push({ nome, status: 'bloqueado', detalhe: detalhe ?? motivo })
    if (!firstBlock) firstBlock = motivo
    elegivel = false
  }
  function ok(nome: string, detalhe?: string) {
    criterios.push({ nome, status: 'ok', detalhe })
  }
  function warn(nome: string, detalhe: string) {
    criterios.push({ nome, status: 'aviso', detalhe })
  }
  const fmtDate = formatarDataBR

  // 1–6. Critérios de contexto (status, vigência, sistema, tela/URL, gatilho, segmentação): puros, em ordem.
  const gatilho = campanha.gatilho || 'ao_abrir_tela'
  let dependeElemento = false
  for (const { criterio, motivoBloqueio, dependeElemento: depende } of avaliarCriteriosContexto(campanha, entrada, agora)) {
    criterios.push(criterio)
    if (depende) dependeElemento = true
    if (motivoBloqueio !== undefined) {
      if (!firstBlock) firstBlock = motivoBloqueio
      elegivel = false
    }
  }

  // 7. Política de reexibição / histórico do usuário
  const uid = usuario_id ? String(usuario_id).trim() : ''
  const alwaysShow = uid ? isAlwaysShowUser(uid) : false
  const policy = campanha.politica_reexibicao || 'uma_vez_apos_visualizacao'

  const labelPolitica = {
    uma_vez_apos_visualizacao: 'Uma vez após visualização',
    ate_responder_ou_confirmar: 'Até responder/confirmar',
    reexibir_apos_dias: `Reexibir após ${campanha.reexibir_apos_dias ?? '?'} dias`,
    [POLITICA_REEXIBIR_A_CADA_24H]: 'A cada 24 horas',
  }[policy] ?? policy

  const NOME_POLITICA = 'Política de reexibição'
  // Âncora da contagem de "reexibir após X dias" (mesma do widget): confirmação > resposta > visualização.
  const ROTULO_FONTE = { confirmacao: 'confirmação', feedback: 'resposta', visualizacao: 'visualização' }
  if (!uid) {
    ok(NOME_POLITICA, `Política: ${labelPolitica}. Nenhum usuário informado — verificação de histórico ignorada.`)
  } else if (alwaysShow) {
    ok(NOME_POLITICA, `Usuário "${uid}" está na lista always-show — bloqueios de histórico ignorados.`)
  } else {
    // A decisão (e as consultas) vêm de campanhaReexibicaoDecisao; aqui só as mensagens de cada motivo.
    const chaveRegra = chaveEscopoReexibicao(campanha.regras, tela ? String(tela).trim() : null, url ? String(url).trim() : '')
    const d = await decidirReexibicao(campanha, uid, agora, chaveRegra)
    const pol = `Política: ${labelPolitica}`
    if (d) switch (d.motivo) {
      case 'ja_visualizou': block(NOME_POLITICA, `Usuário "${uid}" já visualizou esta campanha.`, pol); break
      case 'ja_confirmou': block(NOME_POLITICA, `Usuário "${uid}" já confirmou leitura desta campanha.`, pol); break
      case 'ja_respondeu': block(NOME_POLITICA, `Usuário "${uid}" já respondeu esta campanha.`, pol); break
      case 'janela_24h': block(NOME_POLITICA, `Usuário "${uid}": ${d.motivo24h}`, pol); break
      case 'intervalo_em_curso': {
        const { dias, diasDesde, maisRecente, fonte } = d.intervalo
        block(
          NOME_POLITICA,
          `Usuário só poderá visualizar novamente após ${fmtDate(new Date(maisRecente.getTime() + dias * 86400000))}.`,
          `Última ${ROTULO_FONTE[fonte]} há ${diasDesde} dia(s). Faltam ${dias - diasDesde} dia(s). ${pol}.`
        )
        break
      }
      case 'nao_viu_nem_confirmou': ok(NOME_POLITICA, `Usuário "${uid}" ainda não visualizou nem confirmou. ${pol}.`); break
      case 'nao_viu_nem_respondeu': ok(NOME_POLITICA, `Usuário "${uid}" ainda não visualizou nem respondeu. ${pol}.`); break
      case 'nao_confirmou': ok(NOME_POLITICA, `Usuário "${uid}" ainda não confirmou leitura. A campanha pode reaparecer. ${pol}.`); break
      case 'nao_respondeu': ok(NOME_POLITICA, `Usuário "${uid}" ainda não respondeu. A campanha pode reaparecer. ${pol}.`); break
      case 'janela_24h_transcorrida': ok(NOME_POLITICA, `Usuário "${uid}" pode ver a campanha (24h desde o último fechamento/exibição já transcorridas ou sem histórico). ${pol}.`); break
      case 'sem_interacao': ok(NOME_POLITICA, `Usuário "${uid}" não tem ${ROTULO_FONTE[d.fonte!]} registrada nesta campanha. ${pol}.`); break
      case 'intervalo_transcorrido': ok(NOME_POLITICA, `Última ${ROTULO_FONTE[d.fonte!]} há ${d.intervalo!.diasDesde} dia(s). Intervalo de ${d.intervalo!.dias} dias já transcorreu. ${pol}.`); break
      case 'dias_nao_definido': warn(NOME_POLITICA, `Política "${labelPolitica}" configurada mas sem número de dias definido.`); break
    }
  }

  // 7.5 Evento de conclusão
  if (campanha.encerrar_apos_evento && campanha.evento_conclusao) {
    if (!uid) {
      ok('Evento de conclusão', `Evento "${campanha.evento_conclusao}" configurado. Nenhum usuário informado — verificação ignorada.`)
    } else {
      const evList = await prisma.eventoUsuario.findMany({
        where: { tenant_id: tenantId, sistema: { equals: campanha.sistema, mode: 'insensitive' }, usuario_id: uid, evento: campanha.evento_conclusao },
        orderBy: { criado_em: 'desc' },
      })
      let conclusaoEm: Date | null = null
      for (const ev of evList) {
        const compat = mesmoSistema(ev.sistema, campanha.sistema) && eventoConclusaoCompativel(campanha, ev)
        if (compat) { conclusaoEm = ev.criado_em; break }
      }
      if (conclusaoEm) {
        const fmtDt = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
        block('Evento de conclusão', `Usuário "${uid}" já realizou o evento "${campanha.evento_conclusao}". Bloqueado permanentemente.`, `Registrado em ${fmtDt(conclusaoEm)}.`)
      } else {
        ok('Evento de conclusão', `Usuário "${uid}" ainda não realizou o evento "${campanha.evento_conclusao}".`)
      }
    }
  }

  // 8. Prioridade (apenas se elegível até aqui)
  let campanhaConcorrente: CampanhaConcorrente | null = null

  if (elegivel) {
    campanhaConcorrente = await encontrarCampanhaConcorrente(id, { campanha, gatilho, tela, url, uid, alwaysShow, agora, contexto: contextoSegmentacao(entrada) })

    if (campanhaConcorrente) {
      warn('Prioridade', `A campanha "${campanhaConcorrente.nome_interno}" (prioridade ${campanhaConcorrente.prioridade}) será exibida primeiro. Esta campanha não seria a primeira exibida nesta visita.`)
    } else {
      ok('Prioridade', 'Nenhuma campanha concorrente com maior prioridade para este contexto.')
    }
  }

  // Concorrente já confirmada na frente decide o resultado: o elemento existir ou não deixa de importar.
  const indeterminado = elegivel && dependeElemento && campanhaConcorrente === null
  const exibiria = elegivel && !indeterminado && campanhaConcorrente === null

  const resultado: ResultadoElegibilidade = {
    elegivel,
    exibiria,
    motivo: firstBlock
      ?? (campanhaConcorrente
        ? `A campanha "${campanhaConcorrente.nome_interno}" seria exibida antes desta.`
        : indeterminado
          ? 'A exibição depende de o elemento data-cy existir na tela.'
          : 'Campanha elegível para exibição.'),
    criterios,
    campanha_concorrente: campanhaConcorrente,
    ...(indeterminado ? { depende_elemento: true as const } : {}),
  }

  return resultado
}
