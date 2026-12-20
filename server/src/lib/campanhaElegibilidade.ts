import prisma from './prisma'
import { avaliarPoliticaReexibicao, filtroFeedbackGeralReexibicao, POLITICA_REEXIBIR_A_CADA_24H } from './reexibicao'
import { buscarHistoricoReexibicao24h } from './reexibicaoHistorico'
import { listaContemInsensitive } from './segmentacao'
import { normalizarDominio } from './dominio'
import { isAlwaysShowUser } from './usuarioValidacao'

// Simulação de elegibilidade de campanha (REF-011, ARQ-002/M7). Só leitura. HTTP e autorização ficam no
// controller. Distinta da elegibilidade pública do widget (controllers/widget): não unificar sem decidir
// as diferenças, que são regra.

type CriterioStatus = 'ok' | 'bloqueado' | 'aviso' | 'nao_aplicavel'

export interface Criterio {
  nome: string
  status: CriterioStatus
  detalhe?: string
}

export interface ResultadoElegibilidade {
  elegivel: boolean
  exibiria: boolean
  motivo: string
  criterios: Criterio[]
  campanha_concorrente: {
    id: string
    nome_interno: string
    titulo: string
    prioridade: number
    motivo: string
  } | null
}

// Mirrors the url_contem matching logic in widget.js checkMode()
function matchesUrlContem(urlContem: string, testedUrl: string): boolean {
  let normalized = urlContem.trim()
  try { normalized = new URL(normalized).pathname } catch { /* keep as-is */ }

  if (!normalized.startsWith('/')) {
    return testedUrl.includes(normalized)
  }

  let testPathname: string
  try { testPathname = new URL(testedUrl).pathname } catch { testPathname = testedUrl }

  return testPathname === normalized || testPathname.startsWith(normalized + '/')
}

// `entrada` é o corpo do pedido de simulação, sem validação de tipos (cada campo é normalizado abaixo).
// Devolve null quando a campanha não existe no tenant; erros do banco sobem para o chamador.
export async function avaliarElegibilidadeCampanha(id: string, tenantId: string, entrada: any): Promise<ResultadoElegibilidade | null> {
  const { sistema, tela, url, usuario_id, evento, cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio } = entrada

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
  function fmtDate(d: Date) {
    return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  }

  // 1. Campanha ativa — Fase 1 dos 3 status: RASCUNHO e INATIVA bloqueiam
  // igualmente a elegibilidade pública, mas com mensagens diferentes (uma
  // nunca foi publicada, a outra já foi e foi desativada), pra quem está
  // simulando a elegibilidade conseguir distinguir os dois motivos.
  if (campanha.status === 'RASCUNHO') {
    block('Campanha ativa', 'A campanha está em rascunho e nunca foi publicada.')
  } else if (campanha.status === 'INATIVA') {
    block('Campanha ativa', 'A campanha está inativa.')
  } else {
    ok('Campanha ativa')
  }

  // 2. Vigência
  if (campanha.data_inicio && agora < campanha.data_inicio) {
    block('Vigência', `Campanha ainda não iniciou. Início: ${fmtDate(campanha.data_inicio)}.`)
  } else if (campanha.data_fim && agora > campanha.data_fim) {
    block('Vigência', `Campanha encerrou em ${fmtDate(campanha.data_fim)}.`)
  } else {
    ok('Vigência', campanha.data_inicio || campanha.data_fim ? 'Dentro do período configurado.' : 'Sem restrição de período.')
  }

  // 3. Sistema
  const sistemaInf = sistema ? String(sistema).trim() : ''
  if (!sistemaInf) {
    warn('Sistema', `Nenhum sistema informado. A campanha é para "${campanha.sistema}".`)
  } else if (campanha.sistema !== sistemaInf) {
    block('Sistema', `Sistema "${sistemaInf}" não corresponde ao configurado "${campanha.sistema}".`)
  } else {
    ok('Sistema', campanha.sistema)
  }

  // 4. Modo de identificação — múltiplas telas/URLs: a campanha corresponde
  // se QUALQUER uma das suas regras corresponder (OR). Backfill garante >= 1
  // regra; se por algum motivo a lista vier vazia, cai nas colunas legadas.
  const regrasSim = campanha.regras.length > 0
    ? campanha.regras
    : [{ modo_identificacao: campanha.modo_identificacao || 'sistema_tela', tela: campanha.tela, url_contem: campanha.url_contem, data_cy: campanha.data_cy }]
  const telaInf = tela ? String(tela).trim() : ''
  const urlInf = url ? String(url).trim() : ''
  const regrasTela = regrasSim.filter(r => (r.modo_identificacao || 'sistema_tela') === 'sistema_tela')
  const regrasUrl = regrasSim.filter(r => r.modo_identificacao === 'url_contem')
  const regrasDataCy = regrasSim.filter(r => r.modo_identificacao === 'data_cy')
  const telasCfg = regrasTela.map(r => r.tela).filter(Boolean).join(', ')
  const urlsCfg = regrasUrl.map(r => r.url_contem).filter(Boolean).join(', ')

  const casaTela = telaInf !== '' && regrasTela.some(r => r.tela === telaInf)
  const casaUrl = urlInf !== '' && regrasUrl.some(r => r.url_contem && matchesUrlContem(r.url_contem, urlInf))
  const temDataCy = regrasDataCy.length > 0
  // Só há critério "de destino" pra checar quando a campanha tem alguma
  // regra sistema_tela/url_contem; se ela é 100% data_cy, vira aviso.
  if (regrasTela.length === 0 && regrasUrl.length === 0 && temDataCy) {
    warn('Seletor CSS (data-cy)', `A campanha usa data-cy (${regrasDataCy.map(r => r.data_cy).filter(Boolean).join(', ')}). A verificação depende do DOM do sistema integrado e não pode ser simulada aqui.`)
  } else if (casaTela || casaUrl) {
    ok('Tela/URL', casaTela ? `Tela "${telaInf}" corresponde.` : `URL "${urlInf}" corresponde a "${regrasUrl.find(r => r.url_contem && matchesUrlContem(r.url_contem!, urlInf))?.url_contem}".`)
  } else if (telaInf === '' && urlInf === '') {
    warn('Tela/URL', `A campanha aparece em: ${[telasCfg && `telas ${telasCfg}`, urlsCfg && `URLs ${urlsCfg}`, temDataCy && 'seletor data-cy'].filter(Boolean).join('; ')}. Nada foi informado.`)
  } else {
    const alvos = [telasCfg && `telas: ${telasCfg}`, urlsCfg && `URLs: ${urlsCfg}`].filter(Boolean).join(' | ')
    block('Tela/URL', `Nenhuma regra da campanha corresponde${telaInf ? ` à tela "${telaInf}"` : ''}${urlInf ? ` à URL "${urlInf}"` : ''}. Configurado: ${alvos || '(somente data-cy)'}.`)
  }

  // 5. Gatilho e evento
  const gatilho = campanha.gatilho || 'ao_abrir_tela'
  if (gatilho === 'apos_evento') {
    const eventoInf = evento ? String(evento).trim() : ''
    if (!campanha.evento) {
      ok('Gatilho', 'Gatilho: após evento (sem evento específico configurado).')
    } else if (!eventoInf) {
      block('Gatilho/Evento', `A campanha dispara no evento "${campanha.evento}". Nenhum evento foi informado.`)
    } else if (eventoInf !== campanha.evento) {
      block('Gatilho/Evento', `Evento "${eventoInf}" não corresponde ao configurado "${campanha.evento}".`)
    } else {
      ok('Gatilho/Evento', `Evento "${campanha.evento}" corresponde.`)
    }
  } else {
    ok('Gatilho', 'Exibição ao abrir a tela.')
  }

  // 6. Segmentação por contexto
  const ctx = {
    cliente_id: cliente_id ? String(cliente_id).trim() : '',
    unidade_id: unidade_id ? String(unidade_id).trim() : '',
    perfil: perfil ? String(perfil).trim() : '',
    usuario_tipo: usuario_tipo ? String(usuario_tipo).trim() : '',
    estado: estado ? String(estado).trim() : '',
    dominio: dominio ? normalizarDominio(String(dominio)) : '',
  }
  ;[
    { lista: campanha.segmentar_cliente_ids, valor: ctx.cliente_id, nome: 'Segmentação — cliente', chave: 'cliente_id', ci: false },
    { lista: campanha.segmentar_unidade_ids, valor: ctx.unidade_id, nome: 'Segmentação — unidade', chave: 'unidade_id', ci: false },
    { lista: campanha.segmentar_perfis, valor: ctx.perfil, nome: 'Segmentação — perfil', chave: 'Perfil', ci: true },
    { lista: campanha.segmentar_usuario_tipos, valor: ctx.usuario_tipo, nome: 'Segmentação — tipo de usuário', chave: 'usuario_tipo', ci: true },
    { lista: campanha.segmentar_estados, valor: ctx.estado, nome: 'Segmentação — estado', chave: 'Estado', ci: true },
    { lista: campanha.segmentar_dominios, valor: ctx.dominio, nome: 'Segmentação — domínio', chave: 'domínio', ci: true },
  ].forEach(({ lista, valor, nome, chave, ci }) => {
    const bate = (v: string) => ci ? lista.some(d => d.toLowerCase() === v.toLowerCase()) : lista.includes(v)
    if (lista.length === 0) {
      ok(nome, `Sem restrição de ${chave}.`)
    } else if (!valor) {
      block(nome, `Segmentação ativa por ${chave}, mas nenhum valor informado.`, `Lista: [${lista.join(', ')}]`)
    } else if (!bate(valor)) {
      block(nome, `"${valor}" não está nos ${chave} permitidos.`, `Lista: [${lista.join(', ')}]`)
    } else {
      ok(nome, `"${valor}" está nos ${chave} permitidos.`)
    }
  })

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

  // Espelha verificarHistorico (widget.ts) — só o feedback GERAL da
  // campanha (nps/csat, fonte da verdade é Campanha.tipo_avaliacao_feedback)
  // conta pra "já respondida"; utilidade_destaque é independente e nunca
  // deve aparecer aqui, senão este diagnóstico mentiria sobre o
  // comportamento real do widget.
  const filtroFeedbackGeral = filtroFeedbackGeralReexibicao(id, uid, campanha.tipo_avaliacao_feedback)

  if (!uid) {
    ok('Política de reexibição', `Política: ${labelPolitica}. Nenhum usuário informado — verificação de histórico ignorada.`)
  } else if (alwaysShow) {
    ok('Política de reexibição', `Usuário "${uid}" está na lista always-show — bloqueios de histórico ignorados.`)
  } else {
    if (policy === 'uma_vez_apos_visualizacao') {
      const jaViu = await prisma.eventoCampanha.findFirst({
        where: { campanha_id: id, usuario_id: uid, tipo_evento: 'visualizacao' },
      })
      if (jaViu) {
        block('Política de reexibição', `Usuário "${uid}" já visualizou esta campanha.`, `Política: ${labelPolitica}`)
      } else if (campanha.exige_confirmacao_leitura) {
        const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid } })
        if (jaConf) {
          block('Política de reexibição', `Usuário "${uid}" já confirmou leitura desta campanha.`, `Política: ${labelPolitica}`)
        } else {
          ok('Política de reexibição', `Usuário "${uid}" ainda não visualizou nem confirmou. Política: ${labelPolitica}.`)
        }
      } else {
        const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } })
        if (uf) {
          block('Política de reexibição', `Usuário "${uid}" já respondeu esta campanha.`, `Política: ${labelPolitica}`)
        } else {
          ok('Política de reexibição', `Usuário "${uid}" ainda não visualizou nem respondeu. Política: ${labelPolitica}.`)
        }
      }
    }

    if (policy === 'ate_responder_ou_confirmar') {
      if (campanha.exige_confirmacao_leitura) {
        const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid } })
        if (jaConf) {
          block('Política de reexibição', `Usuário "${uid}" já confirmou leitura desta campanha.`, `Política: ${labelPolitica}`)
        } else {
          ok('Política de reexibição', `Usuário "${uid}" ainda não confirmou leitura. A campanha pode reaparecer. Política: ${labelPolitica}.`)
        }
      } else {
        const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } })
        if (uf) {
          block('Política de reexibição', `Usuário "${uid}" já respondeu esta campanha.`, `Política: ${labelPolitica}`)
        } else {
          ok('Política de reexibição', `Usuário "${uid}" ainda não respondeu. A campanha pode reaparecer. Política: ${labelPolitica}.`)
        }
      }
    }

    if (policy === POLITICA_REEXIBIR_A_CADA_24H) {
      // Mesma decisão pura e mesmas fontes do gating real (widget.ts).
      const resultado = avaliarPoliticaReexibicao(campanha, await buscarHistoricoReexibicao24h(campanha, uid), agora)
      if (resultado.bloqueado) {
        block('Política de reexibição', `Usuário "${uid}": ${resultado.motivo}`, `Política: ${labelPolitica}`)
      } else {
        ok('Política de reexibição', `Usuário "${uid}" pode ver a campanha (24h desde o último fechamento/exibição já transcorridas ou sem histórico). Política: ${labelPolitica}.`)
      }
    }

    if (policy === 'reexibir_apos_dias') {
      const dias = campanha.reexibir_apos_dias
      if (!dias || dias <= 0) {
        warn('Política de reexibição', `Política "${labelPolitica}" configurada mas sem número de dias definido.`)
      } else {
        const [ultimaViz, ultimoFb, ultimaConf] = await Promise.all([
          prisma.eventoCampanha.findFirst({ where: { campanha_id: id, usuario_id: uid, tipo_evento: 'visualizacao' }, orderBy: { criado_em: 'desc' } }),
          prisma.feedback.findFirst({ where: filtroFeedbackGeral, orderBy: { criado_em: 'desc' } }),
          prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: id, usuario_id: uid }, orderBy: { criado_em: 'desc' } }),
        ])
        const datas = [ultimaViz?.criado_em, ultimoFb?.criado_em, ultimaConf?.criado_em].filter((d): d is Date => !!d)
        if (datas.length === 0) {
          ok('Política de reexibição', `Usuário "${uid}" nunca interagiu com esta campanha. Política: ${labelPolitica}.`)
        } else {
          const maisRecente = new Date(Math.max(...datas.map(d => d.getTime())))
          const diasDesde = Math.floor((agora.getTime() - maisRecente.getTime()) / 86400000)
          const reabrir = new Date(maisRecente.getTime() + dias * 86400000)
          if (diasDesde < dias) {
            block(
              'Política de reexibição',
              `Usuário só poderá visualizar novamente após ${fmtDate(reabrir)}.`,
              `Última interação há ${diasDesde} dia(s). Faltam ${dias - diasDesde} dia(s). Política: ${labelPolitica}.`
            )
          } else {
            ok('Política de reexibição', `Última interação há ${diasDesde} dia(s). Intervalo de ${dias} dias já transcorreu. Política: ${labelPolitica}.`)
          }
        }
      }
    }
  }

  // 7.5 Evento de conclusão
  if (campanha.encerrar_apos_evento && campanha.evento_conclusao) {
    if (!uid) {
      ok('Evento de conclusão', `Evento "${campanha.evento_conclusao}" configurado. Nenhum usuário informado — verificação ignorada.`)
    } else {
      const evList = await prisma.eventoUsuario.findMany({
        where: { sistema: campanha.sistema, usuario_id: uid, evento: campanha.evento_conclusao },
        orderBy: { criado_em: 'desc' },
      })
      let conclusaoEm: Date | null = null
      for (const ev of evList) {
        const compat = (
          (campanha.segmentar_cliente_ids.length === 0 || (ev.cliente_id !== null && campanha.segmentar_cliente_ids.includes(ev.cliente_id))) &&
          (campanha.segmentar_unidade_ids.length === 0 || (ev.unidade_id !== null && campanha.segmentar_unidade_ids.includes(ev.unidade_id))) &&
          (campanha.segmentar_perfis.length === 0 || (ev.perfil !== null && listaContemInsensitive(campanha.segmentar_perfis, ev.perfil))) &&
          (campanha.segmentar_usuario_tipos.length === 0 || (ev.usuario_tipo !== null && listaContemInsensitive(campanha.segmentar_usuario_tipos, ev.usuario_tipo))) &&
          (campanha.segmentar_estados.length === 0 || (ev.estado !== null && listaContemInsensitive(campanha.segmentar_estados, ev.estado)))
        )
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
  let campanhaConcorrente: ResultadoElegibilidade['campanha_concorrente'] = null

  if (elegivel) {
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
    const telaStr = tela ? String(tela).trim() : campanha.tela
    if (telaStr) modoFiltros.push({ modo_identificacao: 'sistema_tela', tela: telaStr })
    modoFiltros.push({ modo_identificacao: 'data_cy' })
    modoFiltros.push({ modo_identificacao: 'url_contem' })

    const candidatos = await prisma.campanha.findMany({
      where: {
        tenant_id: campanha.tenant_id,
        ativo: true,
        sistema: campanha.sistema,
        id: { not: id },
        // Múltiplas telas/URLs: concorre quem tiver QUALQUER regra compatível.
        regras: { some: { OR: modoFiltros } },
        ...gatilhoFilter,
        ...filtroData,
      },
      orderBy: [{ prioridade: 'desc' }, { criado_em: 'desc' }],
      include: { regras: true },
    })

    // Filter by mode match (same OR-entre-regras logic as widget.js checkMode)
    const urlInf2 = url ? String(url).trim() : ''
    const competidores = candidatos.filter(c => {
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

      // Quick user eligibility check for this competitor using the same policy logic
      let competitorBlocked = false

      // Conclusao check — applies even to always-show users
      if (uid && c.encerrar_apos_evento && c.evento_conclusao) {
        const evConc = await prisma.eventoUsuario.findMany({
          where: { sistema: c.sistema, usuario_id: uid, evento: c.evento_conclusao },
          orderBy: { criado_em: 'desc' },
        })
        const concluido = evConc.some(ev =>
          (c.segmentar_cliente_ids.length === 0 || (ev.cliente_id !== null && c.segmentar_cliente_ids.includes(ev.cliente_id))) &&
          (c.segmentar_unidade_ids.length === 0 || (ev.unidade_id !== null && c.segmentar_unidade_ids.includes(ev.unidade_id))) &&
          (c.segmentar_perfis.length === 0 || (ev.perfil !== null && listaContemInsensitive(c.segmentar_perfis, ev.perfil))) &&
          (c.segmentar_usuario_tipos.length === 0 || (ev.usuario_tipo !== null && listaContemInsensitive(c.segmentar_usuario_tipos, ev.usuario_tipo))) &&
          (c.segmentar_estados.length === 0 || (ev.estado !== null && listaContemInsensitive(c.segmentar_estados, ev.estado)))
        )
        if (concluido) competitorBlocked = true
      }

      if (uid && !alwaysShow && !competitorBlocked) {
        const cPolicy = c.politica_reexibicao || 'uma_vez_apos_visualizacao'
        // Mesmo raciocínio de filtroFeedbackGeral acima — só o feedback
        // GERAL da campanha concorrente conta pro gating dela.
        const filtroFeedbackGeralC = filtroFeedbackGeralReexibicao(c.id, uid, c.tipo_avaliacao_feedback)
        if (cPolicy === 'uma_vez_apos_visualizacao') {
          const jaViu = await prisma.eventoCampanha.findFirst({ where: { campanha_id: c.id, usuario_id: uid, tipo_evento: 'visualizacao' } })
          if (jaViu) competitorBlocked = true
          if (!competitorBlocked) {
            if (c.exige_confirmacao_leitura) {
              const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: c.id, usuario_id: uid } })
              if (jaConf) competitorBlocked = true
            } else {
              const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeralC, orderBy: { criado_em: 'desc' } })
              if (uf) competitorBlocked = true
            }
          }
        } else if (cPolicy === 'ate_responder_ou_confirmar') {
          if (c.exige_confirmacao_leitura) {
            const jaConf = await prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: c.id, usuario_id: uid } })
            if (jaConf) competitorBlocked = true
          } else {
            const uf = await prisma.feedback.findFirst({ where: filtroFeedbackGeralC, orderBy: { criado_em: 'desc' } })
            if (uf) competitorBlocked = true
          }
        } else if (cPolicy === POLITICA_REEXIBIR_A_CADA_24H) {
          if (avaliarPoliticaReexibicao(c, await buscarHistoricoReexibicao24h(c, uid), agora).bloqueado) competitorBlocked = true
        } else if (cPolicy === 'reexibir_apos_dias') {
          const dias = c.reexibir_apos_dias
          if (dias && dias > 0) {
            const [v, f, cf] = await Promise.all([
              prisma.eventoCampanha.findFirst({ where: { campanha_id: c.id, usuario_id: uid, tipo_evento: 'visualizacao' }, orderBy: { criado_em: 'desc' } }),
              prisma.feedback.findFirst({ where: filtroFeedbackGeralC, orderBy: { criado_em: 'desc' } }),
              prisma.confirmacaoLeitura.findFirst({ where: { campanha_id: c.id, usuario_id: uid }, orderBy: { criado_em: 'desc' } }),
            ])
            const datas = [v?.criado_em, f?.criado_em, cf?.criado_em].filter((d): d is Date => !!d)
            if (datas.length > 0) {
              const maisRecente = new Date(Math.max(...datas.map(d => d.getTime())))
              const diasDesde = Math.floor((agora.getTime() - maisRecente.getTime()) / 86400000)
              if (diasDesde < dias) competitorBlocked = true
            }
          }
        }
      }

      if (!competitorBlocked) {
        campanhaConcorrente = {
          id: c.id,
          nome_interno: c.nome_interno,
          titulo: c.titulo,
          prioridade: c.prioridade,
          motivo: `Prioridade ${c.prioridade} > ${campanha.prioridade}`,
        }
        break
      }
    }

    if (campanhaConcorrente) {
      warn('Prioridade', `A campanha "${campanhaConcorrente.nome_interno}" (prioridade ${campanhaConcorrente.prioridade}) será exibida primeiro. Esta campanha não seria a primeira exibida nesta visita.`)
    } else {
      ok('Prioridade', 'Nenhuma campanha concorrente com maior prioridade para este contexto.')
    }
  }

  const exibiria = elegivel && campanhaConcorrente === null

  const resultado: ResultadoElegibilidade = {
    elegivel,
    exibiria,
    motivo: firstBlock
      ?? (campanhaConcorrente
        ? `A campanha "${campanhaConcorrente.nome_interno}" seria exibida antes desta.`
        : 'Campanha elegível para exibição.'),
    criterios,
    campanha_concorrente: campanhaConcorrente,
  }

  return resultado
}
