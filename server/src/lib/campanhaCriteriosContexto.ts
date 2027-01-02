import type { Prisma } from '@prisma/client'
import { normalizarDominio } from './dominio'
import { matchesUrlContem } from './campanhaElegibilidadeRegras'
import type { SegCtx } from './segmentacao'

// Critérios de contexto da simulação de elegibilidade (REF-014): status, vigência, sistema, tela/URL, gatilho e
// segmentação. Funções puras: recebem a campanha, o pedido e o instante atual, e devolvem os critérios NA ORDEM de
// avaliação, sem consultar o banco. Quem orquestra (campanhaElegibilidade) acumula os critérios, deriva "elegível" e o
// primeiro motivo de bloqueio, e segue para os critérios que dependem de histórico (reexibição, conclusão, prioridade).

type CriterioStatus = 'ok' | 'bloqueado' | 'aviso' | 'nao_aplicavel'

export interface Criterio {
  nome: string
  status: CriterioStatus
  detalhe?: string
}

// `criterio` é o que vai para a resposta; `motivoBloqueio` só existe quando bloqueado e alimenta `motivo` da resposta
// (nem sempre igual ao `detalhe`, ex.: segmentação mostra a lista no detalhe).
export interface CriterioAvaliado {
  criterio: Criterio
  motivoBloqueio?: string
  // Nada casa fora do DOM, mas há regra data-cy: o widget (OR entre regras) ainda pode exibir.
  dependeElemento?: true
}

export type CampanhaComRegras = Prisma.CampanhaGetPayload<{ include: { regras: true } }>

// Corpo do pedido de simulação, sem validação de tipos (cada campo é normalizado ao ser usado).
export interface EntradaContexto {
  sistema?: unknown
  tela?: unknown
  url?: unknown
  evento?: unknown
  cliente_id?: unknown
  unidade_id?: unknown
  perfil?: unknown
  usuario_tipo?: unknown
  estado?: unknown
  dominio?: unknown
}

export function formatarDataBR(d: Date): string {
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

// Contexto de segmentação do pedido (valores normalizados, '' = não informado). Serve de SegCtx para passaSegmentacao.
export function contextoSegmentacao(entrada: EntradaContexto): Required<SegCtx> {
  const { cliente_id, unidade_id, perfil, usuario_tipo, estado, dominio } = entrada
  return {
    cliente_id: cliente_id ? String(cliente_id).trim() : '',
    unidade_id: unidade_id ? String(unidade_id).trim() : '',
    perfil: perfil ? String(perfil).trim() : '',
    usuario_tipo: usuario_tipo ? String(usuario_tipo).trim() : '',
    estado: estado ? String(estado).trim() : '',
    dominio: dominio ? normalizarDominio(String(dominio)) : '',
  }
}

export function avaliarCriteriosContexto(campanha: CampanhaComRegras, entrada: EntradaContexto, agora: Date): CriterioAvaliado[] {
  const { sistema, tela, url, evento } = entrada
  const avaliados: CriterioAvaliado[] = []

  function block(nome: string, motivo: string, detalhe?: string) {
    avaliados.push({ criterio: { nome, status: 'bloqueado', detalhe: detalhe ?? motivo }, motivoBloqueio: motivo })
  }
  function ok(nome: string, detalhe?: string) {
    avaliados.push({ criterio: { nome, status: 'ok', detalhe } })
  }
  function warn(nome: string, detalhe: string) {
    avaliados.push({ criterio: { nome, status: 'aviso', detalhe } })
  }
  const fmtDate = formatarDataBR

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
  } else if (campanha.sistema.toLowerCase() !== sistemaInf.toLowerCase()) {
    // Sem diferenciar caixa, como o widget público (buscarCandidatas: sistema `equals` + `mode: insensitive`).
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
  } else if (regrasDataCy.some(r => r.data_cy)) {
    const seletores = regrasDataCy.map(r => r.data_cy).filter(Boolean).join(', ')
    avaliados.push({
      criterio: { nome: 'Tela/URL', status: 'aviso', detalhe: `A tela/URL informada não corresponde, mas a campanha também usa data-cy (${seletores}). A exibição depende de o elemento existir no DOM, o que não pode ser simulado aqui.` },
      dependeElemento: true,
    })
  } else {
    const alvos = [telasCfg && `telas: ${telasCfg}`, urlsCfg && `URLs: ${urlsCfg}`].filter(Boolean).join(' | ')
    block('Tela/URL', `Nenhuma regra da campanha corresponde${telaInf ? ` à tela "${telaInf}"` : ''}${urlInf ? ` à URL "${urlInf}"` : ''}. Configurado: ${alvos || '(somente data-cy)'}.`)
  }

  // 5. Gatilho e evento
  const gatilho = campanha.gatilho || 'ao_abrir_tela'
  if (gatilho === 'apos_evento') {
    const eventoInf = evento ? String(evento).trim() : ''
    if (!campanha.evento) {
      block('Gatilho/Evento', 'A campanha usa o gatilho após evento, mas não tem evento configurado; o widget não a seleciona.')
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
  const ctx = contextoSegmentacao(entrada)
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

  return avaliados
}
