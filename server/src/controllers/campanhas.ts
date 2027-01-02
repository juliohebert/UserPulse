import { Request, Response } from 'express'
import { CampanhaStatus, Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { checarLimiteCampanhasAtivas, deveChecarLimiteCadastro, motivoBloqueioAtivacao, motivoBloqueioEscrita, planoEfetivoParaLimite } from '../lib/tenantGuards'
import { POLITICA_REEXIBIR_A_CADA_24H } from '../lib/reexibicao'
import { normalizarDominio } from '../lib/dominio'
import { validarRichText } from '../lib/richText'
import { normalizarRegra, normalizarRegrasExibicao, regraBase } from '../lib/regrasExibicao'
import { validarObservacaoCategorias } from '../lib/observacaoCategorias'
import { erroUrlCampanha, validarBooleanosEstritos } from '../lib/validacao'
import {
  normalizarDataCy, dataCyValido, validarDestaques, validarOwnershipDestaques, sincronizarDestaques, paraCriacaoDestaqueItem, paraAtualizacaoDestaqueItem,
  validarModoNavegacao, validarConteudos, validarOwnershipConteudos, sincronizarConteudos, paraCriacaoConteudoItem, paraAtualizacaoConteudoItem,
  DestaqueItemInput, SincronizacaoDestaques, ConteudoItemInput, SincronizacaoConteudos,
} from '../lib/campanhaItens'
import {
  TRANSICOES_STATUS_CAMPANHA, validarTransicaoStatusCampanha, sincronizarAtivoComStatus, STATUS_INICIAL_CAMPANHA, resolverRemocaoCampanha,
} from '../lib/campanhaStatus'
import {
  resolverEncerramentoCampanha, motivoBloqueioReaberturaEncerrada, motivoBloqueioPublicarComDataFimPassada, motivoBloqueioEncerramentoSilencioso,
  parseDataVigencia, validarPeriodoVigencia, vigenciaCopiaCampanha,
} from '../lib/campanhaVigencia'
import {
  parseRespostaFiltros, montarRespostasRows, gerarCsvRespostas, RespostaFiltros, RespostaRow,
} from '../lib/campanhaRespostasCsv'
import {
  chavesGrupoConcorrente, validarIdsReordenacao, calcularPrioridadesReordenadas, reordenarPrioridadesDoGrupo,
  CampanhaGrupoInput, RegraGrupoInput,
} from '../lib/campanhaReordenacao'
import { gerarSlugBase, slugUnico } from '../lib/campanhaSlug'
import { ativarCampanhaNoLimite, cadastrarCampanhaNoLimite, OPCOES_TRANSACAO } from '../lib/campanhaCadastro'
import { ErroEdicaoConcorrente, lerTokenEdicao, proximoCarimbo, tokenDivergente } from '../lib/edicaoConcorrente'
import { duplicarCampanha } from '../lib/campanhaDuplicacao'
import { CODIGO_CHAVE_REUTILIZADA, lerChaveCriacao, MENSAGEM_CHAVE_INVALIDA, MENSAGEM_CHAVE_REUTILIZADA } from '../lib/campanhaChaveCriacao'
import { avaliarElegibilidadeCampanha } from '../lib/campanhaElegibilidade'

// Compatibilidade (REF-006): status e vigência foram extraídos para lib/. Estes re-exports
// preservam a API que testes e consumidores legados importam de './campanhas'.
export {
  TRANSICOES_STATUS_CAMPANHA, validarTransicaoStatusCampanha, STATUS_INICIAL_CAMPANHA, resolverRemocaoCampanha,
  resolverEncerramentoCampanha, motivoBloqueioReaberturaEncerrada, motivoBloqueioPublicarComDataFimPassada, motivoBloqueioEncerramentoSilencioso,
  parseDataVigencia, validarPeriodoVigencia, vigenciaCopiaCampanha,
}
export type { ResultadoRemoverCampanha } from '../lib/campanhaStatus'
// Compatibilidade (REF-007): validação/ownership de destaques e conteúdos extraídos para lib/campanhaItens.
export {
  normalizarDataCy, dataCyValido, validarDestaques, validarOwnershipDestaques, sincronizarDestaques, paraCriacaoDestaqueItem, paraAtualizacaoDestaqueItem,
  validarModoNavegacao, validarConteudos, validarOwnershipConteudos, sincronizarConteudos, paraCriacaoConteudoItem, paraAtualizacaoConteudoItem,
}
export type { DestaqueItemInput, SincronizacaoDestaques, ConteudoItemInput, SincronizacaoConteudos } from '../lib/campanhaItens'
export type { ResultadoEncerrarCampanha } from '../lib/campanhaVigencia'
// Compatibilidade (REF-009): agrupamento e reordenação de prioridade extraídos para lib/campanhaReordenacao.
export { chavesGrupoConcorrente, validarIdsReordenacao, calcularPrioridadesReordenadas }
export type { CampanhaGrupoInput, RegraGrupoInput }
import { SELECT_CAMPANHA_LISTAGEM, filtrarEOrdenarCampanhas, resumirListagemCampanhas } from '../lib/campanhaListagem'
import { normalizarPaginacao } from '../lib/paginacao'

// ─── Respostas (CSV) ─────────────────────────────────────────────────────────

async function buscarRespostasRows(campanhaId: string, f: RespostaFiltros): Promise<RespostaRow[]> {
  const dateFilter: { gte?: Date; lte?: Date } = {}
  if (f.data_inicio) dateFilter.gte = new Date(f.data_inicio)
  if (f.data_fim) {
    const fim = new Date(f.data_fim)
    // Instante com hora (painel) é o próprio limite; data sem hora (legado) vale o dia inteiro.
    if (!/T\d{2}:\d{2}/.test(f.data_fim)) fim.setHours(23, 59, 59, 999)
    dateFilter.lte = fim
  }
  const hasDates = Object.keys(dateFilter).length > 0

  const [feedbacks, confirmacoes] = await Promise.all([
    prisma.feedback.findMany({
      where: {
        campanha_id: campanhaId,
        // Fundação NPS/CSAT/utilidade_destaque — este export (CSV de
        // "Respostas") só faz sentido pro NPS hoje (filtros de nota/faixa
        // Promotor-Neutro-Detrator abaixo assumem 0..10); nunca mistura
        // csat/utilidade_destaque aqui, mesmo raciocínio de whereFeedbackNps
        // em dashboard.ts.
        tipo_avaliacao: 'nps',
        ...(hasDates ? { criado_em: dateFilter } : {}),
        ...(f.nota !== '' && !isNaN(Number(f.nota)) ? { nota: Number(f.nota) } : {}),
      },
      orderBy: { criado_em: 'desc' },
    }),
    prisma.confirmacaoLeitura.findMany({
      where: {
        campanha_id: campanhaId,
        ...(hasDates ? { criado_em: dateFilter } : {}),
      },
      orderBy: { criado_em: 'desc' },
    }),
  ])

  return montarRespostasRows(feedbacks, confirmacoes, f)
}

export async function exportarRespostasCSV(req: Request, res: Response) {
  try {
    const id = req.params.id as string
    const campanha = await prisma.campanha.findFirst({
      where: { id, tenant_id: req.adminUser!.tenant_id },
      select: { id: true, titulo: true },
    })
    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    const filtros = parseRespostaFiltros(req.query as Record<string, unknown>)
    const respostas = await buscarRespostasRows(id, filtros)

    const csv = gerarCsvRespostas(campanha.titulo, respostas)

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="respostas-${id}.csv"`)
    res.send(csv)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao exportar CSV.' })
  }
}

const CAMPOS_BASE = ['titulo', 'descricao', 'tipo', 'sistema'] as const

// destaque_elemento: `descricao` (nível Campanha) é só o espelho do 1º item
// (ver DestaqueItemInput) — cada item já valida seu PRÓPRIO título via
// validarDestaques, mas a descrição por item é opcional (o próprio widget
// tolera: destaqueElementoConteudo só renderiza o parágrafo se
// item.descricao existir). Se o item 1 tiver descrição vazia, o espelho não
// pode disparar "campo obrigatório" — por isso `descricao` sai da lista pra
// este formato, sem afetar titulo/tipo/sistema/data_cy nem os outros formatos.
function getCamposObrigatorios(modo: string, formatoExibicao?: string): string[] {
  const base = formatoExibicao === FORMATO_DESTAQUE_ELEMENTO
    ? CAMPOS_BASE.filter(c => c !== 'descricao')
    : [...CAMPOS_BASE]
  if (modo === 'data_cy') return [...base, 'data_cy']
  if (modo === 'url_contem') return [...base, 'url_contem']
  return [...base, 'tela']
}

function validarFechamentoObrigatorio(
  permitirFechar: boolean,
  feedbackHabilitado: boolean,
  exigeConfirmacao: boolean
): string | null {
  if (!permitirFechar && !feedbackHabilitado && !exigeConfirmacao) {
    return 'Para impedir o fechamento da modal, habilite feedback ou confirmação de leitura.'
  }
  return null
}

const POLITICAS_VALIDAS = ['uma_vez_apos_visualizacao', 'ate_responder_ou_confirmar', 'reexibir_apos_dias', POLITICA_REEXIBIR_A_CADA_24H] as const
type PoliticaReexibicao = typeof POLITICAS_VALIDAS[number]

export function validarPoliticaReexibicao(
  politica: string,
  reexibirDias: number | null | undefined,
  permitirFechar: boolean
): string | null {
  if (!POLITICAS_VALIDAS.includes(politica as PoliticaReexibicao)) {
    return `Política de reexibição inválida. Use: ${POLITICAS_VALIDAS.join(', ')}.`
  }
  if (politica === 'reexibir_apos_dias' && (!reexibirDias || Number(reexibirDias) <= 0)) {
    return 'Informe quantos dias antes de reexibir (campo "Reexibir após X dias").'
  }
  if (!permitirFechar && politica === 'uma_vez_apos_visualizacao') {
    return 'Campanhas obrigatórias (que não permitem fechar) não podem usar a política "Uma vez após visualização".'
  }
  return null
}

// ─── Formato "Destaque em elemento" (Fase 1 de adoção) ─────────────────────
// Reaproveita tipo/modo_exibicao/modo_identificacao/data_cy já existentes —
// nenhuma coluna nova. `subtitulo` passa a carregar o texto do badge (mesma
// natureza de conteúdo — um rótulo curto e destacado — já usada como
// "eyebrow" no modal) quando modo_exibicao === FORMATO_DESTAQUE_ELEMENTO.
export const FORMATO_DESTAQUE_ELEMENTO = 'destaque_elemento'

// modoExibicao já deve vir resolvido (default 'modal_automatica' aplicado)
// e dataCyNormalizado já deve vir de normalizarDataCy — mantém a função pura
// e sem repetir a resolução de default em cada chamada.
export function validarFormatoDestaqueElemento(modoExibicao: string, dataCyNormalizado: string): string | null {
  if (modoExibicao !== FORMATO_DESTAQUE_ELEMENTO) return null
  if (!dataCyValido(dataCyNormalizado)) {
    return 'Para o formato "Destaque em elemento", informe um data-cy válido do elemento alvo (letras, números, "-", "_", ":" ou ".").'
  }
  return null
}

// Formato "destaque_elemento" sempre localiza o elemento por data-cy — força
// isso no servidor (nunca confia no modo_identificacao vindo do cliente),
// mesma lógica que o front já aplica ao selecionar o formato.
export function resolverModoIdentificacao(modoExibicao: string, modoIdentificacaoBruto: string): string {
  if (modoExibicao === FORMATO_DESTAQUE_ELEMENTO) return 'data_cy'
  return modoIdentificacaoBruto || 'sistema_tela'
}

// "Destaque em elemento" oculta o campo de destino "solto" no formulário
// (o alvo real é o data_cy de cada item em `destaques`, configurado na aba
// Exibição — ver comentário em CampanhaForm.tsx) então a regra base que o
// front manda em `regras_exibicao` chega com data_cy em branco. Sem isso, a
// validação abaixo rejeitaria a regra por "campo obrigatório em branco"
// mesmo esse formato nunca exigindo URL — só o identificador do elemento,
// que já foi resolvido em `dataCyResolvido` (1º item de `destaques`).
export function corrigirDataCyRegrasDestaqueElemento(regras: unknown, dataCyResolvido: unknown): unknown {
  if (!Array.isArray(regras)) return regras
  return regras.map(r => {
    if (!r || typeof r !== 'object') return r
    const item = r as { modo_identificacao?: unknown; data_cy?: unknown }
    const modo = typeof item.modo_identificacao === 'string' ? item.modo_identificacao : 'sistema_tela'
    if (modo === 'data_cy' && !(typeof item.data_cy === 'string' && item.data_cy.trim())) {
      return { ...item, data_cy: dataCyResolvido }
    }
    return r
  })
}

export function parseArray(v: unknown): string[] {
  let itens: string[] = []
  if (Array.isArray(v)) itens = (v as unknown[]).map(x => String(x).trim()).filter(Boolean)
  else if (typeof v === 'string') itens = v.split(',').map(s => s.trim()).filter(Boolean)
  // Sem vazios e sem duplicados exatos (preserva a grafia/ordem do admin).
  return Array.from(new Set(itens))
}

// Reexportada pra manter compatibilidade com campanhas.test.ts (import
// { normalizarDominio } from './campanhas') — definição única agora vive em
// lib/dominio.ts, compartilhada com tours.ts, sistemas.ts e jornadas.ts.
export { normalizarDominio } from '../lib/dominio'

function parseDominios(v: unknown): string[] {
  return parseArray(v).map(normalizarDominio).filter(Boolean)
}

// Projeção de Dashboard e busca global (?visao=resumo): só o que essas telas leem. Espelho: CampanhaResumo em web/src/types.ts.
const SELECT_CAMPANHA_RESUMO = {
  id: true, slug: true, nome_interno: true, titulo: true, subtitulo: true, tipo: true, sistema: true, tela: true,
  status: true, data_inicio: true, data_fim: true, feedback_habilitado: true, atualizado_em: true,
  _count: { select: { feedbacks: true } },
} satisfies Prisma.CampanhaSelect

const INCLUDE_CAMPANHA_LISTA = {
  _count: { select: { feedbacks: true } }, conteudos: { orderBy: { ordem: 'asc' } }, regras: { orderBy: { ordem: 'asc' } },
} satisfies Prisma.CampanhaInclude

// Opt-in por page/pageSize (mesmo contrato de /tours); só os itens da página vêm completos.
async function listarPaginado(req: Request, res: Response) {
  const tenantId = req.adminUser!.tenant_id
  const query = req.query as Record<string, unknown>
  const texto = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const { page, perPage } = normalizarPaginacao(query.page, query.pageSize)
  const todas = await prisma.campanha.findMany({
    where: { tenant_id: tenantId },
    orderBy: [{ criado_em: 'desc' }, { id: 'asc' }],
    select: SELECT_CAMPANHA_LISTAGEM,
  })
  const agora = new Date()
  const filtradas = filtrarEOrdenarCampanhas(todas, {
    busca: texto(query.busca), status: texto(query.status), tipo: texto(query.tipo), sistema: texto(query.sistema),
    respostas: texto(query.respostas), sortKey: texto(query.sortKey), sortDirection: texto(query.sortDirection),
  }, agora)
  const ids = filtradas.slice((page - 1) * perPage, page * perPage).map(c => c.id)
  const completas = ids.length
    ? await prisma.campanha.findMany({ where: { tenant_id: tenantId, id: { in: ids } }, include: INCLUDE_CAMPANHA_LISTA })
    : []
  const porId = new Map(completas.map(c => [c.id, c]))
  res.json({
    items: ids.flatMap(id => porId.get(id) ?? []),
    total: filtradas.length,
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil(filtradas.length / perPage)),
    resumo: resumirListagemCampanhas(todas, agora),
    sistemas: [...new Set(todas.map(c => c.sistema).filter(Boolean))],
  })
}

export async function listar(req: Request, res: Response) {
  try {
    if (req.query?.page != null || req.query?.pageSize != null) return await listarPaginado(req, res)
    const consulta = { where: { tenant_id: req.adminUser!.tenant_id }, orderBy: { criado_em: 'desc' as const } }
    const campanhas = req.query?.visao === 'resumo'
      ? await prisma.campanha.findMany({ ...consulta, select: SELECT_CAMPANHA_RESUMO })
      : await prisma.campanha.findMany({
          ...consulta,
          include: INCLUDE_CAMPANHA_LISTA,
        })
    res.json(campanhas)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar campanhas.' })
  }
}

export async function buscarPorId(req: Request, res: Response) {
  try {
    const campanha = await prisma.campanha.findFirst({
      where: { id: req.params.id as string, tenant_id: req.adminUser!.tenant_id },
      // destaques inativos (removidos da configuração, ver atualizar() —
      // viram ativo:false em vez de apagados, pra preservar o histórico de
      // eventos) nunca voltam a aparecer no formulário de edição — do ponto
      // de vista do admin, "remover e salvar" continua parecendo uma
      // remoção de verdade.
      include: {
        _count: { select: { feedbacks: true } },
        destaques: { where: { ativo: true }, orderBy: { ordem: 'asc' } },
        conteudos: { orderBy: { ordem: 'asc' } },
        regras: { orderBy: { ordem: 'asc' } },
      },
    })
    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    res.json(campanha)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar campanha.' })
  }
}

// CONS-04A — genérico de propósito: não revela id nem dados do pedido que usou a chave.
function responderChaveReutilizada(res: Response) {
  return res.status(409).json({ codigo: CODIGO_CHAVE_REUTILIZADA, erro: MENSAGEM_CHAVE_REUTILIZADA })
}

export async function criar(req: Request, res: Response) {
  try {
    const erroBooleanos = validarBooleanosEstritos(req.body, [
      'feedback_habilitado', 'mostrar_uma_vez', 'observacao_obrigatoria',
      'exige_confirmacao_leitura', 'permitir_fechar_modal', 'encerrar_apos_evento', 'ativo',
    ])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    // CONS-04A — lido aqui porque o hash é do corpo ORIGINAL: as normalizações abaixo alteram req.body.
    const idem = lerChaveCriacao(req.body, { operacao: 'criar', usuarioId: req.adminUser!.id })
    if (idem.invalida) return res.status(400).json({ erro: MENSAGEM_CHAVE_INVALIDA })

    const modoExibicaoResolvido =String(req.body.modo_exibicao || 'modal_automatica').trim() || 'modal_automatica'

    let listaDestaques: DestaqueItemInput[] = []
    if (modoExibicaoResolvido === FORMATO_DESTAQUE_ELEMENTO) {
      const { erro: erroDestaques, lista } = validarDestaques(req.body.destaques)
      if (erroDestaques) return res.status(400).json({ erro: erroDestaques })
      // Campanha nova não tem itens prévios (idsExistentes=[]) — qualquer id
      // "emprestado" enviado num payload de criação é rejeitado aqui.
      const erroOwnership = validarOwnershipDestaques([], lista)
      if (erroOwnership) return res.status(400).json({ erro: erroOwnership })
      listaDestaques = lista
      // Campos legados de Campanha espelham o primeiro item — ver comentário
      // acima de DestaqueItemInput.
      const primeiro = listaDestaques[0]
      req.body.titulo = primeiro.titulo
      req.body.descricao = typeof primeiro.descricao === 'string' ? primeiro.descricao : ''
      req.body.descricao_rich = null
      req.body.subtitulo = typeof primeiro.texto_badge === 'string' ? primeiro.texto_badge : null
      req.body.data_cy = primeiro.data_cy
      req.body.texto_botao = typeof primeiro.texto_botao === 'string' ? primeiro.texto_botao : null
      req.body.url_botao = typeof primeiro.url_botao === 'string' ? primeiro.url_botao : null
      req.body.regras_exibicao = corrigirDataCyRegrasDestaqueElemento(req.body.regras_exibicao, primeiro.data_cy)
    }

    // Etapa 2 — múltiplos conteúdos (independente de modo_exibicao/destaques
    // acima). `conteudos` é totalmente opcional na criação: sem ele, a
    // campanha nasce só com os campos legados, exatamente como hoje.
    const modoNavegacaoResolvido = String(req.body.modo_navegacao || 'SCROLL').trim().toUpperCase() || 'SCROLL'
    const erroModoNavegacao = validarModoNavegacao(modoNavegacaoResolvido)
    if (erroModoNavegacao) return res.status(400).json({ erro: erroModoNavegacao })

    let listaConteudos: ConteudoItemInput[] = []
    if (modoExibicaoResolvido !== FORMATO_DESTAQUE_ELEMENTO && req.body.conteudos !== undefined) {
      const { erro: erroConteudos, lista } = validarConteudos(req.body.conteudos)
      if (erroConteudos) return res.status(400).json({ erro: erroConteudos })
      // Campanha nova não tem itens prévios (idsExistentes=[]) — qualquer id
      // "emprestado" enviado num payload de criação é rejeitado aqui.
      const erroOwnershipConteudos = validarOwnershipConteudos([], lista)
      if (erroOwnershipConteudos) return res.status(400).json({ erro: erroOwnershipConteudos })
      listaConteudos = lista
      const primeiro = listaConteudos[0]
      req.body.descricao = primeiro.descricao
      req.body.descricao_rich = primeiro.descricao_rich ?? null
    }

    if (req.body.descricao_rich !== undefined && req.body.descricao_rich !== null) {
      const richText = validarRichText(req.body.descricao_rich)
      if (richText.erro) return res.status(400).json({ erro: richText.erro })
      req.body.descricao = richText.texto
      req.body.descricao_rich = richText.documento
    }

    const modo = resolverModoIdentificacao(modoExibicaoResolvido, String(req.body.modo_identificacao || '').trim())
    // Múltiplas telas/URLs: quando o corpo traz `regras_exibicao`, cada regra
    // já carrega o que precisa (modo + tela/url/data_cy) e é validada abaixo —
    // o campo de destino "solto" (tela/data_cy/url_contem) deixa de ser
    // obrigatório no topo. Sem `regras_exibicao`, nada muda (API antiga).
    const enviouRegras = Array.isArray(req.body.regras_exibicao) && req.body.regras_exibicao.length > 0
    const obrigatorios = getCamposObrigatorios(modo, modoExibicaoResolvido)
      .filter(c => !(enviouRegras && (c === 'tela' || c === 'data_cy' || c === 'url_contem')))
    const faltando = ['nome_interno', ...obrigatorios].filter(c => !req.body[c]?.toString().trim())
    if (faltando.length > 0) {
      return res.status(400).json({ erro: `Campos obrigatórios faltando: ${faltando.join(', ')}.` })
    }
    if (req.body.regras_exibicao !== undefined) {
      if (!Array.isArray(req.body.regras_exibicao) || req.body.regras_exibicao.length === 0) {
        return res.status(400).json({ erro: 'Informe ao menos uma tela/URL em regras_exibicao.' })
      }
      if (req.body.regras_exibicao.some((r: unknown) => normalizarRegra((r ?? {}) as never) === null)) {
        return res.status(400).json({ erro: 'Uma das telas/URLs configuradas é inválida (modo desconhecido ou campo obrigatório em branco).' })
      }
    }

    // SEC-CTA-01 — campos legados (os itens já foram checados em validarDestaques/validarConteudos).
    const erroUrl = erroUrlCampanha(req.body.url_botao, 'cta') ?? erroUrlCampanha(req.body.video_url, 'video')
    if (erroUrl) return res.status(400).json({ erro: erroUrl })

    const {
      nome_interno, titulo, subtitulo, descricao, descricao_rich, tipo, sistema, tela,
      imagem_url, video_url, icone_url, texto_botao, url_botao,
      feedback_habilitado,
      gatilho, evento, data_cy, url_contem,
      atraso_ms, mostrar_uma_vez, prioridade, ordem,
      data_inicio, data_fim, pergunta_feedback, observacao_obrigatoria,
      exige_confirmacao_leitura, permitir_fechar_modal, intervalo_reexibicao_dias,
      politica_reexibicao, reexibir_apos_dias,
      encerrar_apos_evento, evento_conclusao,
      segmentar_cliente_ids, segmentar_unidade_ids, segmentar_perfis, segmentar_usuario_tipos, segmentar_estados,
      segmentar_dominios,
    } = req.body

    const dataCyNormalizado = normalizarDataCy(data_cy)

    // NPS: config do campo de observação por categoria da nota. Ausente no
    // corpo => coluna fica NULL (comportamento atual).
    const obsCategorias = validarObservacaoCategorias(req.body.observacao_categorias)
    if (obsCategorias.erro) return res.status(400).json({ erro: obsCategorias.erro })

    // Regras de exibição (>= 1). A regra `ordem: 0` é a "base": espelhada nas
    // colunas legadas da Campanha (fallback do widget, grupoConcorrente,
    // preview). Sem `regras_exibicao` no corpo, cai numa regra única
    // sintetizada dos campos legados — idêntico ao comportamento anterior.
    const regrasExibicao = normalizarRegrasExibicao(req.body.regras_exibicao, {
      modo_identificacao: modo, tela, url_contem, data_cy: dataCyNormalizado,
    })
    const regra0 = regraBase(regrasExibicao)

    const pfm = permitir_fechar_modal !== undefined ? permitir_fechar_modal : true
    const erroFechamento = validarFechamentoObrigatorio(
      pfm,
      feedback_habilitado !== undefined ? feedback_habilitado : true,
      exige_confirmacao_leitura === true
    )
    if (erroFechamento) return res.status(400).json({ erro: erroFechamento })

    const politica = (politica_reexibicao?.trim() || 'uma_vez_apos_visualizacao') as string
    // 'reexibir_a_cada_24h' tem intervalo fixo — nunca persiste dias.
    const diasReexibir = politica !== POLITICA_REEXIBIR_A_CADA_24H && reexibir_apos_dias != null && reexibir_apos_dias !== '' ? Number(reexibir_apos_dias) : null
    const erroPolitica = validarPoliticaReexibicao(politica, diasReexibir, pfm)
    if (erroPolitica) return res.status(400).json({ erro: erroPolitica })

    const encerrarAposEvento = encerrar_apos_evento === true
    const eventoConclusao = evento_conclusao?.trim() || null
    if (encerrarAposEvento && !eventoConclusao) {
      return res.status(400).json({ erro: 'Informe o nome do evento de conclusão (evento_conclusao).' })
    }

    // Vigência (Etapa 1) — data_inicio/data_fim opcionais e independentes.
    const { data: dataInicioVigencia, erro: erroDataInicio } = parseDataVigencia(data_inicio, 'Data de início')
    if (erroDataInicio) return res.status(400).json({ erro: erroDataInicio })
    const { data: dataFimVigencia, erro: erroDataFim } = parseDataVigencia(data_fim, 'Data de término')
    if (erroDataFim) return res.status(400).json({ erro: erroDataFim })
    const erroPeriodo = validarPeriodoVigencia(dataInicioVigencia, dataFimVigencia)
    if (erroPeriodo) return res.status(400).json({ erro: erroPeriodo })

    // Fase 1 dos 3 status — toda campanha nova nasce RASCUNHO, sem exceção:
    // nunca é elegível no widget nem conta como "ativa" pro limite do plano.
    // `status`/`ativo` enviados no corpo são ignorados de propósito (nunca
    // confia no cliente pra publicar direto na criação — mesmo raciocínio de
    // duplicar() logo abaixo, que também força RASCUNHO). Por isso nunca
    // precisa checar motivoBloqueioAtivacao aqui: nada está sendo ativado.
    const statusInicial: CampanhaStatus = STATUS_INICIAL_CAMPANHA
    const nomeInterno = nome_interno.trim()
    // Formato da resposta, igual na campanha nova e na repetição com a mesma chave.
    const include = {
      destaques: { orderBy: { ordem: 'asc' } },
      conteudos: { orderBy: { ordem: 'asc' } },
      regras: { orderBy: { ordem: 'asc' } },
    } satisfies Prisma.CampanhaInclude

    // BUG-002 — limite do plano (em trial conta TOTAL cadastrado, mesmo criando em RASCUNHO), slug único e insert
    // na mesma transação, com o lock por tenant compartilhado com duplicar (ver lib/campanhaCadastro).
    const cadastro = await cadastrarCampanhaNoLimite(tenantId, tenant, nomeInterno, (tx, slug) => tx.campanha.create({
      data: {
        tenant_id: tenantId,
        slug,
        nome_interno: nomeInterno,
        titulo: titulo.trim(),
        subtitulo: subtitulo?.trim() || null,
        descricao: descricao.trim(),
        descricao_rich: descricao_rich == null ? Prisma.DbNull : descricao_rich as Prisma.InputJsonValue,
        tipo: tipo.trim(),
        sistema: sistema.trim(),
        imagem_url: imagem_url?.trim() || null,
        icone_url: icone_url?.trim() || null,
        video_url: video_url?.trim() || null,
        texto_botao: texto_botao?.trim() || null,
        url_botao: url_botao?.trim() || null,
        feedback_habilitado: feedback_habilitado !== undefined ? feedback_habilitado : true,
        modo_exibicao: modoExibicaoResolvido,
        gatilho: gatilho?.trim() || 'ao_abrir_tela',
        evento: evento?.trim() || null,
        // Colunas legadas espelham a regra base (ordem 0).
        modo_identificacao: regra0.modo_identificacao,
        tela: regra0.tela ?? '',
        data_cy: regra0.data_cy,
        url_contem: regra0.url_contem,
        atraso_ms: atraso_ms !== undefined ? Number(atraso_ms) : 800,
        mostrar_uma_vez: mostrar_uma_vez === true,
        prioridade: prioridade !== undefined ? Number(prioridade) : 0,
        ordem: ordem !== undefined ? Number(ordem) : 0,
        status: statusInicial,
        ativo: sincronizarAtivoComStatus(statusInicial),
        data_inicio: dataInicioVigencia,
        data_fim: dataFimVigencia,
        pergunta_feedback: pergunta_feedback?.trim() || null,
        observacao_obrigatoria: observacao_obrigatoria === true,
        observacao_categorias: obsCategorias.documento == null
          ? Prisma.DbNull
          : obsCategorias.documento as Prisma.InputJsonValue,
         exige_confirmacao_leitura: exige_confirmacao_leitura === true,
        permitir_fechar_modal: pfm,
        intervalo_reexibicao_dias: intervalo_reexibicao_dias != null && intervalo_reexibicao_dias !== '' ? Number(intervalo_reexibicao_dias) : null,
        politica_reexibicao: politica,
        reexibir_apos_dias: diasReexibir,
        encerrar_apos_evento: encerrarAposEvento,
        evento_conclusao: eventoConclusao,
        segmentar_cliente_ids: parseArray(segmentar_cliente_ids),
        segmentar_unidade_ids: parseArray(segmentar_unidade_ids),
        segmentar_perfis: parseArray(segmentar_perfis),
        segmentar_usuario_tipos: parseArray(segmentar_usuario_tipos),
        segmentar_estados: parseArray(segmentar_estados),
        segmentar_dominios: parseDominios(segmentar_dominios),
        modo_navegacao: modoNavegacaoResolvido,
        ...(listaDestaques.length > 0 && {
          destaques: { create: listaDestaques.map((item, i) => paraCriacaoDestaqueItem(item, tenantId, i + 1)) },
        }),
        ...(listaConteudos.length > 0 && {
          conteudos: { create: listaConteudos.map((item, i) => paraCriacaoConteudoItem(item, tenantId, i + 1)) },
        }),
        regras: {
          create: regrasExibicao.map(r => ({
            modo_identificacao: r.modo_identificacao,
            tela: r.tela,
            url_contem: r.url_contem,
            data_cy: r.data_cy,
            ordem: r.ordem,
          })),
        },
      },
      include,
    }), idem.pedido && {
      ...idem.pedido,
      buscar: (tx, campanhaId) => tx.campanha.findFirst({ where: { id: campanhaId, tenant_id: tenantId }, include }),
    })
    if (cadastro.resultado === 'limite_atingido') return res.status(403).json({ erro: cadastro.motivo })
    if (cadastro.resultado === 'chave_em_conflito') return responderChaveReutilizada(res)

    res.status(201).json(cadastro.campanha)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar campanha.' })
  }
}

// ─── Edição concorrente (CONS-02C) ───────────────────────────────────────────

const MENSAGEM_EDICAO_CONCORRENTE = 'Esta campanha foi alterada por outra pessoa ou em outra aba depois que você a abriu. Nada foi salvo.'
const MENSAGEM_TOKEN_INVALIDO = 'atualizado_em deve ser a data ISO UTC devolvida pela API.'

function responderConflito(res: Response) {
  return res.status(409).json({ codigo: new ErroEdicaoConcorrente().codigo, erro: MENSAGEM_EDICAO_CONCORRENTE })
}

// PRIMEIRA escrita da transação: trava a linha e confere que ninguém gravou desde a leitura da requisição (o token,
// quando enviado, é igual a ela). Devolve o novo carimbo, ou null se a campanha deixou de existir.
async function reservarVersao(tx: Prisma.TransactionClient, tenantId: string, id: string, versao: Date): Promise<Date | null> {
  const carimbo = proximoCarimbo(versao)
  const reserva = await tx.campanha.updateMany({
    where: { id, tenant_id: tenantId, atualizado_em: versao },
    data: { atualizado_em: carimbo },
  })
  if (reserva.count > 0) return carimbo
  const aindaExiste = await tx.campanha.findFirst({ where: { id, tenant_id: tenantId }, select: { id: true } })
  if (!aindaExiste) return null
  throw new ErroEdicaoConcorrente()
}

export async function atualizar(req: Request, res: Response) {
  try {
    const erroBooleanos = validarBooleanosEstritos(req.body, [
      'feedback_habilitado', 'mostrar_uma_vez', 'observacao_obrigatoria',
      'exige_confirmacao_leitura', 'permitir_fechar_modal', 'encerrar_apos_evento', 'ativo',
    ])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string

    // Só os destaques ATIVOS entram em idsExistentes/ownership abaixo — um
    // item já removido (ativo:false) não deve ficar sendo "reencontrado
    // como removido" (e regravado ativo:false de novo) a cada save só
    // porque o form nunca o reenvia (buscarPorId também não devolve
    // inativos, então o form nunca teria como reenviá-lo mesmo se quisesse).
    const existente = await prisma.campanha.findFirst({
      where: { id, tenant_id: tenantId },
      include: { destaques: { where: { ativo: true } }, conteudos: { orderBy: { ordem: 'asc' } } },
    })
    if (!existente) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    // CONS-02: antes das validações de conteúdo/status, para o rascunho antigo não receber erro de um estado que já mudou.
    const { invalido: tokenInvalido, token } = lerTokenEdicao(req.body.atualizado_em)
    if (tokenInvalido) return res.status(400).json({ erro: MENSAGEM_TOKEN_INVALIDO })
    if (tokenDivergente(token, existente.atualizado_em)) return responderConflito(res)

    const modoExibicaoAtualizado = req.body.modo_exibicao !== undefined
      ? (String(req.body.modo_exibicao).trim() || 'modal_automatica')
      : existente.modo_exibicao

    // Lista só é não-nula quando `destaques` foi de fato reenviado — nesse
    // caso sincroniza por identidade (ver sincronizarDestaques): update dos
    // itens com id reconhecido, create dos sem id, delete só dos ids que
    // existiam antes e saíram da lista. Add/editar/reordenar nunca troca o id
    // de um item que permanece na lista. Também re-espelha os campos legados
    // a partir do novo primeiro item. Sem `destaques` no corpo (ex.: toggle
    // rápido de `ativo` na listagem), os itens existentes não são tocados —
    // só valida que já existe pelo menos 1 quando o formato é (ou está
    // virando) destaque_elemento.
    let listaDestaques: DestaqueItemInput[] | null = null
    let sincronizacao: SincronizacaoDestaques | null = null
    if (modoExibicaoAtualizado === FORMATO_DESTAQUE_ELEMENTO) {
      if (req.body.destaques !== undefined) {
        const { erro: erroDestaques, lista } = validarDestaques(req.body.destaques)
        if (erroDestaques) return res.status(400).json({ erro: erroDestaques })
        // idsExistentes vem de uma consulta já escopada por tenant_id (linha
        // acima, `existente`) — um id de outra campanha/tenant nunca aparece
        // aqui, então validarOwnershipDestaques rejeita com segurança.
        const idsExistentes = existente.destaques.map(d => d.id)
        const erroOwnership = validarOwnershipDestaques(idsExistentes, lista)
        if (erroOwnership) return res.status(400).json({ erro: erroOwnership })
        listaDestaques = lista
        sincronizacao = sincronizarDestaques(idsExistentes, lista)
        const primeiro = listaDestaques[0]
        req.body.titulo = primeiro.titulo
        req.body.descricao = typeof primeiro.descricao === 'string' ? primeiro.descricao : ''
        req.body.descricao_rich = null
        req.body.subtitulo = typeof primeiro.texto_badge === 'string' ? primeiro.texto_badge : null
        req.body.data_cy = primeiro.data_cy
        req.body.texto_botao = typeof primeiro.texto_botao === 'string' ? primeiro.texto_botao : null
        req.body.url_botao = typeof primeiro.url_botao === 'string' ? primeiro.url_botao : null
        req.body.regras_exibicao = corrigirDataCyRegrasDestaqueElemento(req.body.regras_exibicao, primeiro.data_cy)
      } else if (existente.destaques.length === 0) {
        return res.status(400).json({ erro: 'Para o formato "Destaque em elemento", adicione ao menos 1 destaque.' })
      }
    }

    // Etapa 2 — múltiplos conteúdos (independente do bloco de destaques
    // acima). `modo_navegacao` só é recalculado/validado quando vem no
    // corpo; sem ele, mantém o valor já persistido. `conteudos` só é
    // sincronizado quando de fato reenviado (mesmo raciocínio de `destaques`
    // acima) — omitir o campo (ex.: toggle rápido de status na listagem)
    // nunca mexe nos itens existentes.
    const modoNavegacaoAtualizado = req.body.modo_navegacao !== undefined
      ? (String(req.body.modo_navegacao).trim().toUpperCase() || 'SCROLL')
      : existente.modo_navegacao
    if (req.body.modo_navegacao !== undefined) {
      const erroModoNavegacao = validarModoNavegacao(modoNavegacaoAtualizado)
      if (erroModoNavegacao) return res.status(400).json({ erro: erroModoNavegacao })
    }

    let sincronizacaoConteudos: SincronizacaoConteudos | null = null
    if (modoExibicaoAtualizado !== FORMATO_DESTAQUE_ELEMENTO && req.body.conteudos !== undefined) {
      const { erro: erroConteudos, lista } = validarConteudos(req.body.conteudos)
      if (erroConteudos) return res.status(400).json({ erro: erroConteudos })
      // idsExistentes vem de uma consulta já escopada por tenant_id (linha
      // acima, `existente`) — mesmo raciocínio de idsExistentes de destaques.
      const idsExistentesConteudos = existente.conteudos.map(c => c.id)
      const erroOwnershipConteudos = validarOwnershipConteudos(idsExistentesConteudos, lista)
      if (erroOwnershipConteudos) return res.status(400).json({ erro: erroOwnershipConteudos })
      sincronizacaoConteudos = sincronizarConteudos(idsExistentesConteudos, lista)
      const primeiro = lista[0]
      req.body.descricao = primeiro.descricao
      req.body.descricao_rich = primeiro.descricao_rich ?? null
    }

    if (modoExibicaoAtualizado === FORMATO_DESTAQUE_ELEMENTO) {
      // Destaques têm descrição plain-text própria e nunca usam o conteúdo
      // formatado do modal, mesmo se um cliente antigo enviar os dois blocos.
      req.body.descricao_rich = null
    } else if (req.body.descricao_rich !== undefined && req.body.descricao_rich !== null) {
      const richText = validarRichText(req.body.descricao_rich)
      if (richText.erro) return res.status(400).json({ erro: richText.erro })
      req.body.descricao = richText.texto
      req.body.descricao_rich = richText.documento
    } else if (req.body.descricao !== undefined && req.body.descricao_rich === undefined) {
      // Uma edição pela API legada escolheu texto simples; limpa a formatação
      // anterior para que a nova descrição não fique escondida no renderer.
      req.body.descricao_rich = null
    }

    // SEC-CTA-01 — só o que veio no corpo: PUT parcial (ex.: publicar) não revalida o que já está salvo.
    const erroUrl = erroUrlCampanha(req.body.url_botao, 'cta') ?? erroUrlCampanha(req.body.video_url, 'video')
    if (erroUrl) return res.status(400).json({ erro: erroUrl })

    // A API ainda aceita edição pelos campos legados. Quando há conteúdos,
    // mantém o primeiro item como a mesma fonte espelhada pela Campanha.
    const primeiroConteudoParaEspelhar = req.body.conteudos === undefined
      && modoExibicaoAtualizado !== FORMATO_DESTAQUE_ELEMENTO
      && req.body.descricao_rich !== undefined
      ? existente.conteudos[0]
      : undefined

    const modoAtualizado = resolverModoIdentificacao(modoExibicaoAtualizado, String(req.body.modo_identificacao ?? existente.modo_identificacao ?? '').trim())
    // Múltiplas telas/URLs: com `regras_exibicao` no corpo, o campo de destino
    // "solto" (tela/data_cy/url_contem) deixa de ser obrigatório — cada regra
    // se valida sozinha logo abaixo.
    const enviouRegrasUpd = req.body.regras_exibicao !== undefined
    const vazios = ['nome_interno', ...getCamposObrigatorios(modoAtualizado, modoExibicaoAtualizado)]
      .filter(c => !(enviouRegrasUpd && (c === 'tela' || c === 'data_cy' || c === 'url_contem')))
      .filter(c => c in req.body && !req.body[c]?.toString().trim())
    if (vazios.length > 0) {
      return res.status(400).json({ erro: `Campos obrigatórios não podem ficar vazios: ${vazios.join(', ')}.` })
    }
    if (enviouRegrasUpd) {
      if (!Array.isArray(req.body.regras_exibicao) || req.body.regras_exibicao.length === 0) {
        return res.status(400).json({ erro: 'Informe ao menos uma tela/URL em regras_exibicao.' })
      }
      if (req.body.regras_exibicao.some((r: unknown) => normalizarRegra((r ?? {}) as never) === null)) {
        return res.status(400).json({ erro: 'Uma das telas/URLs configuradas é inválida (modo desconhecido ou campo obrigatório em branco).' })
      }
    }

    const {
      nome_interno, titulo, subtitulo, descricao, descricao_rich, tipo, sistema, tela,
      imagem_url, video_url, icone_url, texto_botao, url_botao,
      feedback_habilitado,
      gatilho, evento, data_cy, url_contem,
      atraso_ms, mostrar_uma_vez, prioridade, ordem,
      status, ativo, data_inicio, data_fim, pergunta_feedback, observacao_obrigatoria,
      exige_confirmacao_leitura, permitir_fechar_modal, intervalo_reexibicao_dias,
      politica_reexibicao, reexibir_apos_dias,
      encerrar_apos_evento, evento_conclusao,
      segmentar_cliente_ids, segmentar_unidade_ids, segmentar_perfis, segmentar_usuario_tipos, segmentar_estados,
      segmentar_dominios,
    } = req.body

    const dataCyNormalizado = data_cy !== undefined ? normalizarDataCy(data_cy) : normalizarDataCy(existente.data_cy)

    // NPS: config do campo de observação por categoria. Só grava quando a
    // chave vem no corpo; ausente => campanha mantém o que tinha.
    const obsCategorias = validarObservacaoCategorias(req.body.observacao_categorias)
    if (obsCategorias.erro) return res.status(400).json({ erro: obsCategorias.erro })

    // Regras de exibição: só recomputa/regrava quando algo que as afeta veio
    // no corpo (regras_exibicao explícito, ou os campos legados de destino, ou
    // a troca de modo_exibicao — que muda o modo p/ destaque_elemento). Fora
    // disso (toggle de status, edição só de texto...) as regras ficam
    // intocadas. A regra `ordem: 0` continua espelhada nas colunas legadas.
    const mexeuEmRegras = enviouRegrasUpd
      || req.body.modo_identificacao !== undefined
      || req.body.modo_exibicao !== undefined
      || tela !== undefined || data_cy !== undefined || url_contem !== undefined
    let regrasAtualizadas: ReturnType<typeof normalizarRegrasExibicao> | null = null
    let regra0Upd: ReturnType<typeof regraBase> | null = null
    if (mexeuEmRegras) {
      regrasAtualizadas = normalizarRegrasExibicao(req.body.regras_exibicao, {
        modo_identificacao: modoAtualizado,
        tela: tela !== undefined ? tela : existente.tela,
        url_contem: url_contem !== undefined ? url_contem : existente.url_contem,
        data_cy: dataCyNormalizado,
      })
      regra0Upd = regraBase(regrasAtualizadas)
    }

    // Vigência (Etapa 1) — data_inicio/data_fim opcionais e independentes.
    // Cada campo só é reparseado quando VEM no corpo; a validação de ordem usa
    // o valor efetivo (o enviado, ou o já persistido quando o outro não veio).
    // undefined = campo ausente no corpo -> não escreve, mantém o persistido.
    let dataInicioVigencia: Date | null | undefined
    if (data_inicio !== undefined) {
      const r = parseDataVigencia(data_inicio, 'Data de início')
      if (r.erro) return res.status(400).json({ erro: r.erro })
      dataInicioVigencia = r.data
    }
    let dataFimVigencia: Date | null | undefined
    if (data_fim !== undefined) {
      const r = parseDataVigencia(data_fim, 'Data de término')
      if (r.erro) return res.status(400).json({ erro: r.erro })
      dataFimVigencia = r.data
    }
    const erroPeriodo = validarPeriodoVigencia(
      dataInicioVigencia !== undefined ? dataInicioVigencia : existente.data_inicio,
      dataFimVigencia !== undefined ? dataFimVigencia : existente.data_fim
    )
    if (erroPeriodo) return res.status(400).json({ erro: erroPeriodo })

    // Fase 1 dos 3 status — `status` é a entrada preferida. `ativo` (boolean)
    // continua aceito no corpo só por compatibilidade com o frontend ainda
    // não atualizado (toggle Ativar/Inativar da listagem, PUT {ativo:true/
    // false}), traduzido pra ATIVA/INATIVA; se os dois vierem juntos, `status`
    // vence. Nenhum dos dois no corpo = status intocado (mesmo comportamento
    // de sempre pra um update parcial).
    const STATUS_VALIDOS: CampanhaStatus[] = ['RASCUNHO', 'ATIVA', 'INATIVA']
    let statusDesejado: CampanhaStatus | undefined
    if (status !== undefined) {
      const statusBruto = typeof status === 'string' ? status.trim().toUpperCase() : ''
      if (!STATUS_VALIDOS.includes(statusBruto as CampanhaStatus)) {
        return res.status(400).json({ erro: `status inválido: ${String(status)}.` })
      }
      statusDesejado = statusBruto as CampanhaStatus
    } else if (ativo !== undefined) {
      statusDesejado = ativo === true ? 'ATIVA' : 'INATIVA'
    }
    if (statusDesejado !== undefined) {
      const erroTransicao = validarTransicaoStatusCampanha(existente.status, statusDesejado)
      if (erroTransicao) return res.status(400).json({ erro: erroTransicao })
    }

    // Merge incoming values with existing to validate even on partial update
    const pfm = permitir_fechar_modal !== undefined ? permitir_fechar_modal : existente.permitir_fechar_modal
    const fh = feedback_habilitado !== undefined ? feedback_habilitado : existente.feedback_habilitado
    const ecl = exige_confirmacao_leitura !== undefined ? exige_confirmacao_leitura : existente.exige_confirmacao_leitura
    const erroFechamento = validarFechamentoObrigatorio(pfm, fh, ecl)
    if (erroFechamento) return res.status(400).json({ erro: erroFechamento })

    const politica = politica_reexibicao !== undefined
      ? (politica_reexibicao?.trim() || 'uma_vez_apos_visualizacao')
      : existente.politica_reexibicao
    const diasReexibir = politica === POLITICA_REEXIBIR_A_CADA_24H
      ? null
      : reexibir_apos_dias !== undefined
        ? (reexibir_apos_dias != null && reexibir_apos_dias !== '' ? Number(reexibir_apos_dias) : null)
        : existente.reexibir_apos_dias
    const erroPolitica = validarPoliticaReexibicao(politica, diasReexibir, pfm)
    if (erroPolitica) return res.status(400).json({ erro: erroPolitica })

    const encerrarAposEvento = encerrar_apos_evento !== undefined
      ? encerrar_apos_evento === true
      : existente.encerrar_apos_evento
    const eventoConclusao = evento_conclusao !== undefined
      ? (evento_conclusao?.trim() || null)
      : existente.evento_conclusao
    if (encerrarAposEvento && !eventoConclusao) {
      return res.status(400).json({ erro: 'Informe o nome do evento de conclusão (evento_conclusao).' })
    }

    // Só checa bloqueio/limite quando a requisição está de fato PUBLICANDO a
    // campanha agora (RASCUNHO/INATIVA -> ATIVA) — reeditar uma campanha já
    // ATIVA não deve falhar por causa de um limite reduzido depois que ela já
    // estava ativa.
    const publicandoAgora = statusDesejado === 'ATIVA' && existente.status !== 'ATIVA'
    if (publicandoAgora) {
      const bloqueioAtivacao = motivoBloqueioAtivacao(tenant)
      if (bloqueioAtivacao) return res.status(403).json({ erro: bloqueioAtivacao })
      // excluirId: a própria campanha já existe (só está inativa) — não pode
      // contar contra si mesma na contagem de trial (ver checarLimiteCampanhasAtivas).
      const limite = await checarLimiteCampanhasAtivas(tenantId, planoEfetivoParaLimite(tenant), existente.id)
      if (limite) return res.status(403).json({ erro: limite })
      // Publicar/reativar nunca pode terminar silenciosamente "Encerrada" (ver
      // motivoBloqueioPublicarComDataFimPassada) — dataFimEfetivo é o valor
      // que este mesmo PUT vai persistir: o novo, se `data_fim` veio no
      // corpo, senão o que a campanha já tinha (RASCUNHO/INATIVA sempre
      // passam por aqui, então não colide com motivoBloqueioReaberturaEncerrada
      // acima, que só se aplica a quem já estava ATIVA).
      const dataFimEfetivo = data_fim !== undefined ? (data_fim ? new Date(data_fim) : null) : existente.data_fim
      const erroDataFimPassada = motivoBloqueioPublicarComDataFimPassada(dataFimEfetivo, new Date())
      if (erroDataFimPassada) return res.status(400).json({ erro: erroDataFimPassada })
    }

    // Campanha encerrada nunca reabre por edição normal (ver
    // motivoBloqueioReaberturaEncerrada) — só quando `data_fim` de fato vem
    // no corpo; qualquer outro campo (título, descrição, etc.) segue editável
    // normalmente numa campanha encerrada.
    if (data_fim !== undefined) {
      const novoDataFim = data_fim ? new Date(data_fim) : null
      const agoraEdicao = new Date()
      const erroReabertura = motivoBloqueioReaberturaEncerrada(existente.status, existente.data_fim, novoDataFim, agoraEdicao)
      if (erroReabertura) return res.status(400).json({ erro: erroReabertura })
      // Não encerrar silenciosamente uma campanha ATIVA ainda vigente/agendada
      // por uma edição normal de `data_fim` (fora do POST /encerrar).
      const erroEncerramentoSilencioso = motivoBloqueioEncerramentoSilencioso(existente.status, existente.data_fim, novoDataFim, agoraEdicao)
      if (erroEncerramentoSilencioso) return res.status(400).json({ erro: erroEncerramentoSilencioso })
    }

    let slug = existente.slug
    if (nome_interno !== undefined && nome_interno.trim() !== existente.nome_interno) {
      slug = await slugUnico(tenantId, gerarSlugBase(nome_interno.trim()), id)
    }

    // Nested write única (Prisma resolve create/update/updateMany da relação
    // dentro da mesma escrita atômica) — sincronização por identidade em vez
    // do antigo delete+recreate total: `update` preserva o id de cada linha
    // existente (só troca ordem/campos), `create` só roda pros itens sem id,
    // `updateMany` marca ativo:false só os ids que saíram da lista (nunca
    // DELETE — preserva a linha e o histórico de EventoCampanha.
    // destaque_item_id que apontar pra ela; buscarCampanha/buscarCandidatas
    // já filtram destaques por ativo:true, então o widget para de mostrar o
    // item imediatamente, igual a antes). Só roda quando `sincronizacao` não
    // é nula — do contrário os itens existentes ficam completamente intocados.
    const gravarAtualizacao = async (db: Prisma.TransactionClient) => {
      // CONS-02: antes do nested write — perdeu a versão, nenhuma filha é tocada.
      const carimbo = await reservarVersao(db, tenantId, id, existente.atualizado_em)
      if (!carimbo) return null
      return db.campanha.update({
      where: { id },
      data: {
        atualizado_em: carimbo, // explícito: @updatedAt poderia repetir ou regredir o token
        ...(nome_interno !== undefined && { nome_interno: nome_interno.trim(), ...(nome_interno.trim() !== existente.nome_interno ? { slug } : {}) }),
        ...(titulo !== undefined && { titulo: titulo.trim() }),
        ...(subtitulo !== undefined && { subtitulo: subtitulo?.trim() || null }),
        ...(descricao !== undefined && { descricao: descricao.trim() }),
        ...(descricao_rich !== undefined && {
          descricao_rich: descricao_rich === null ? Prisma.DbNull : descricao_rich as Prisma.InputJsonValue,
        }),
        ...(tipo !== undefined && { tipo: tipo.trim() }),
        ...(sistema !== undefined && { sistema: sistema.trim() }),
        ...(imagem_url !== undefined && { imagem_url: imagem_url?.trim() || null }),
        ...(icone_url !== undefined && { icone_url: icone_url?.trim() || null }),
        ...(video_url !== undefined && { video_url: video_url?.trim() || null }),
        ...(texto_botao !== undefined && { texto_botao: texto_botao?.trim() || null }),
        ...(url_botao !== undefined && { url_botao: url_botao?.trim() || null }),
        ...(feedback_habilitado !== undefined && { feedback_habilitado }),
        ...(gatilho !== undefined && { gatilho: gatilho?.trim() || 'ao_abrir_tela' }),
        ...(evento !== undefined && { evento: evento?.trim() || null }),
        // modo_exibicao sempre acompanha os campos de destino/regras (mantido
        // fora do bloco abaixo pois pode mudar sozinho — ex.: só o formato).
        ...(req.body.modo_exibicao !== undefined && { modo_exibicao: modoExibicaoAtualizado }),
        // Múltiplas telas/URLs: quando as regras foram mexidas, regrava a
        // lista inteira (deleteMany + create) e re-espelha a regra base (ordem
        // 0) nas colunas legadas — modo_identificacao/tela/data_cy/url_contem
        // nunca ficam inconsistentes com `regras`.
        ...(regrasAtualizadas && regra0Upd && {
          modo_identificacao: regra0Upd.modo_identificacao,
          tela: regra0Upd.tela ?? '',
          data_cy: regra0Upd.data_cy,
          url_contem: regra0Upd.url_contem,
          regras: {
            deleteMany: {},
            create: regrasAtualizadas.map(r => ({
              modo_identificacao: r.modo_identificacao,
              tela: r.tela,
              url_contem: r.url_contem,
              data_cy: r.data_cy,
              ordem: r.ordem,
            })),
          },
        }),
        ...(atraso_ms !== undefined && { atraso_ms: Number(atraso_ms) }),
        ...(mostrar_uma_vez !== undefined && { mostrar_uma_vez }),
        ...(prioridade !== undefined && { prioridade: Number(prioridade) }),
        ...(ordem !== undefined && { ordem: Number(ordem) }),
        ...(statusDesejado !== undefined && { status: statusDesejado, ativo: sincronizarAtivoComStatus(statusDesejado) }),
        ...(dataInicioVigencia !== undefined && { data_inicio: dataInicioVigencia }),
        ...(dataFimVigencia !== undefined && { data_fim: dataFimVigencia }),
        ...(pergunta_feedback !== undefined && { pergunta_feedback: pergunta_feedback?.trim() || null }),
        ...(observacao_obrigatoria !== undefined && { observacao_obrigatoria }),
        ...(req.body.observacao_categorias !== undefined && {
          observacao_categorias: obsCategorias.documento == null
            ? Prisma.DbNull
            : obsCategorias.documento as Prisma.InputJsonValue,
        }),
        ...(exige_confirmacao_leitura !== undefined && { exige_confirmacao_leitura }),
        ...(permitir_fechar_modal !== undefined && { permitir_fechar_modal }),
        ...(intervalo_reexibicao_dias !== undefined && {
          intervalo_reexibicao_dias: intervalo_reexibicao_dias != null && intervalo_reexibicao_dias !== '' ? Number(intervalo_reexibicao_dias) : null,
        }),
        ...(politica_reexibicao !== undefined && { politica_reexibicao: politica }),
        ...((reexibir_apos_dias !== undefined || politica === POLITICA_REEXIBIR_A_CADA_24H) && { reexibir_apos_dias: diasReexibir }),
        ...(encerrar_apos_evento !== undefined && { encerrar_apos_evento: encerrarAposEvento }),
        ...(evento_conclusao !== undefined && { evento_conclusao: eventoConclusao }),
        ...(segmentar_cliente_ids !== undefined && { segmentar_cliente_ids: parseArray(segmentar_cliente_ids) }),
        ...(segmentar_unidade_ids !== undefined && { segmentar_unidade_ids: parseArray(segmentar_unidade_ids) }),
        ...(segmentar_perfis !== undefined && { segmentar_perfis: parseArray(segmentar_perfis) }),
        ...(segmentar_usuario_tipos !== undefined && { segmentar_usuario_tipos: parseArray(segmentar_usuario_tipos) }),
        ...(segmentar_estados !== undefined && { segmentar_estados: parseArray(segmentar_estados) }),
        ...(segmentar_dominios !== undefined && { segmentar_dominios: parseDominios(segmentar_dominios) }),
        ...(req.body.modo_navegacao !== undefined && { modo_navegacao: modoNavegacaoAtualizado }),
        ...(sincronizacao && {
          destaques: {
            ...(sincronizacao.idsParaRemover.length > 0 && {
              updateMany: { where: { id: { in: sincronizacao.idsParaRemover } }, data: { ativo: false } },
            }),
            ...(sincronizacao.paraAtualizar.length > 0 && {
              update: sincronizacao.paraAtualizar.map(({ id, ordem, item }) => ({
                where: { id },
                data: paraAtualizacaoDestaqueItem(item, ordem),
              })),
            }),
            ...(sincronizacao.paraCriar.length > 0 && {
              create: sincronizacao.paraCriar.map(({ ordem, item }) => paraCriacaoDestaqueItem(item, tenantId, ordem)),
            }),
          },
        }),
        // Sem `ativo` em CampanhaConteudoItem (decisão da tarefa) — itens que
        // saíram da lista são removidos de verdade (deleteMany), diferente do
        // updateMany{ativo:false} de destaques acima.
        ...(sincronizacaoConteudos && {
          conteudos: {
            ...(sincronizacaoConteudos.idsParaRemover.length > 0 && {
              deleteMany: { id: { in: sincronizacaoConteudos.idsParaRemover } },
            }),
            ...(sincronizacaoConteudos.paraAtualizar.length > 0 && {
              update: sincronizacaoConteudos.paraAtualizar.map(({ id, ordem, item }) => ({
                where: { id },
                data: paraAtualizacaoConteudoItem(item, ordem),
              })),
            }),
            ...(sincronizacaoConteudos.paraCriar.length > 0 && {
              create: sincronizacaoConteudos.paraCriar.map(({ ordem, item }) => paraCriacaoConteudoItem(item, tenantId, ordem)),
            }),
          },
        }),
        ...(!sincronizacaoConteudos && primeiroConteudoParaEspelhar && {
          conteudos: {
            update: {
              where: { id: primeiroConteudoParaEspelhar.id },
              data: {
                ...(req.body.descricao !== undefined && { descricao: String(req.body.descricao).trim() }),
                descricao_rich: req.body.descricao_rich === null
                  ? Prisma.DbNull
                  : req.body.descricao_rich as Prisma.InputJsonValue,
              },
            },
          },
        }),
      },
      include: { destaques: { orderBy: { ordem: 'asc' } }, conteudos: { orderBy: { ordem: 'asc' } }, regras: { orderBy: { ordem: 'asc' } } },
      })
    }

    // BUG-003 — publicar aumenta a contagem de ATIVAS: limite relido e gravação na mesma transação, sob o lock
    // por tenant. Vale para TODA gravação que escreve status ATIVA (não só `publicandoAgora`, que usa o status lido
    // antes e pode estar velho: outra requisição pode ter desativado a campanha); o status é relido sob o lock e
    // só então se decide se há limite a checar. Edições sem status ATIVA não tomam o lock do tenant.
    // CONS-02: a ordem é sempre lock do tenant → linha da campanha; nunca o inverso.
    let campanha
    if (statusDesejado === 'ATIVA') {
      const r = await ativarCampanhaNoLimite(tenantId, tenant, existente.id, gravarAtualizacao, existente.atualizado_em)
      if (r.resultado === 'limite_atingido') return res.status(403).json({ erro: r.motivo })
      campanha = r.campanha
    } else {
      campanha = await prisma.$transaction(gravarAtualizacao, OPCOES_TRANSACAO)
    }

    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    res.json(campanha)
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflito(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar campanha.' })
  }
}

// ─── Reordenação visual de prioridade (regra e transação em lib/campanhaReordenacao) ─

export async function reordenar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const idsBrutos = req.body.ids
    if (!Array.isArray(idsBrutos) || idsBrutos.length === 0) {
      return res.status(400).json({ erro: 'Informe a lista de campanhas na nova ordem.' })
    }
    const idsSolicitados = idsBrutos.filter((id): id is string => typeof id === 'string' && !!id.trim())
    if (idsSolicitados.length !== idsBrutos.length) {
      return res.status(400).json({ erro: 'Lista de campanhas inválida.' })
    }

    const { invalido, versoesEsperadas } = lerVersoesDoGrupo(req.body.versoes, idsSolicitados)
    if (invalido) {
      return res.status(400).json({ erro: 'versoes deve informar, para cada campanha da lista, o atualizado_em devolvido pela API.' })
    }

    const resultado = await reordenarPrioridadesDoGrupo(tenantId, idsSolicitados, versoesEsperadas)
    if (typeof resultado === 'string') return res.status(400).json({ erro: resultado })

    res.json({ ok: true, versoes: resultado })
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflito(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao reordenar campanhas.' })
  }
}

// CONS-02: `versoes` é opcional (ausente = cliente legado). Quando vem, é um objeto id → carimbo cobrindo exatamente
// os ids enviados.
function lerVersoesDoGrupo(valor: unknown, ids: string[]): { invalido: boolean; versoesEsperadas: Map<string, Date> | null } {
  const invalida = { invalido: true, versoesEsperadas: null }
  if (valor === undefined) return { invalido: false, versoesEsperadas: null }
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return invalida
  const entradas = Object.entries(valor)
  const solicitados = new Set(ids)
  if (entradas.length !== solicitados.size) return invalida
  const versoesEsperadas = new Map<string, Date>()
  for (const [id, bruto] of entradas) {
    const { token } = lerTokenEdicao(bruto)
    if (!solicitados.has(id) || !token) return invalida
    versoesEsperadas.set(id, token)
  }
  return { invalido: false, versoesEsperadas }
}

// Estado que DELETE devolve junto da mensagem, sempre da própria leitura/gravação da requisição.
function estadoCampanha(c: { status: CampanhaStatus; ativo: boolean; data_inicio: Date | null; data_fim: Date | null; atualizado_em: Date }) {
  return { status: c.status, ativo: c.ativo, data_inicio: c.data_inicio, data_fim: c.data_fim, atualizado_em: c.atualizado_em }
}

export async function remover(req: Request, res: Response) {
  try {
    const tenant = req.adminUser!.tenant
    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string
    const existente = await prisma.campanha.findFirst({ where: { id, tenant_id: req.adminUser!.tenant_id } })
    if (!existente) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    // CONS-02: token opcional na query, antes da regra e da idempotência.
    const { invalido, token } = lerTokenEdicao(req.query?.atualizado_em)
    if (invalido) return res.status(400).json({ erro: MENSAGEM_TOKEN_INVALIDO })
    if (tokenDivergente(token, existente.atualizado_em)) return responderConflito(res)

    // Semântica de DELETE por status (ver resolverRemocaoCampanha) — nunca um
    // hard-delete de verdade, e RASCUNHO nunca vira INATIVA (transição fora
    // do grafo, ver TRANSICOES_STATUS_CAMPANHA).
    const resultado = resolverRemocaoCampanha(existente.status)
    if (resultado.tipo === 'erro') {
      return res.status(400).json({ erro: resultado.mensagem })
    }
    if (resultado.tipo === 'ja_inativa') {
      return res.json({ mensagem: 'Campanha já estava inativa.', ...estadoCampanha(existente) })
    }
    const inativada = await prisma.$transaction(async tx => {
      const carimbo = await reservarVersao(tx, req.adminUser!.tenant_id, id, existente.atualizado_em)
      if (!carimbo) return null
      return tx.campanha.update({ where: { id }, data: { atualizado_em: carimbo, status:'INATIVA', ativo: sincronizarAtivoComStatus('INATIVA') } })
    }, OPCOES_TRANSACAO)
    if (!inativada) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    res.json({ mensagem: 'Campanha inativada com sucesso.', ...estadoCampanha(inativada) })
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflito(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao inativar campanha.' })
  }
}

// Ação explícita própria (ver resolverEncerramentoCampanha) — nunca reaproveita
// remover()/DELETE. Só muda `data_fim`; `status` nunca é tocado aqui (uma
// campanha encerrada continua ATIVA no banco, só fora do período — ver
// comentário da função pura).
export async function encerrar(req: Request, res: Response) {
  try {
    const tenant = req.adminUser!.tenant
    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string
    const existente = await prisma.campanha.findFirst({ where: { id, tenant_id: req.adminUser!.tenant_id } })
    if (!existente) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    // CONS-02: token opcional no corpo, antes da regra e da idempotência.
    const { invalido, token } = lerTokenEdicao(req.body?.atualizado_em)
    if (invalido) return res.status(400).json({ erro: MENSAGEM_TOKEN_INVALIDO })
    if (tokenDivergente(token, existente.atualizado_em)) return responderConflito(res)

    const resultado = resolverEncerramentoCampanha(existente.status, existente.data_fim, new Date(), existente.data_inicio)
    if (resultado.tipo === 'erro') {
      return res.status(400).json({ erro: resultado.mensagem })
    }
    if (resultado.tipo === 'ja_encerrada') {
      return res.json(existente)
    }
    const campanha = await prisma.$transaction(async tx => {
      const carimbo = await reservarVersao(tx, req.adminUser!.tenant_id, id, existente.atualizado_em)
      if (!carimbo) return null
      return tx.campanha.update({ where: { id }, data: { atualizado_em: carimbo, data_fim:resultado.data_fim } })
    }, OPCOES_TRANSACAO)
    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    res.json(campanha)
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflito(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao encerrar campanha.' })
  }
}

export async function duplicar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string
    const idem = lerChaveCriacao(req.body, { operacao: 'duplicar', usuarioId: req.adminUser!.id, origemId: id })
    if (idem.invalida) return res.status(400).json({ erro: MENSAGEM_CHAVE_INVALIDA })
    const r = await duplicarCampanha(id, tenantId, tenant, idem.pedido)
    if (r.resultado === 'nao_encontrada') return res.status(404).json({ erro: 'Campanha não encontrada.' })
    if (r.resultado === 'limite_atingido') return res.status(403).json({ erro: r.motivo })
    if (r.resultado === 'chave_em_conflito') return responderChaveReutilizada(res)
    if (r.resultado === 'url_invalida') {
      return res.status(400).json({ erro: 'Não foi possível duplicar: a campanha original tem link de botão ou de vídeo inválido. Corrija e salve a original antes de duplicar.' })
    }

    res.status(201).json(r.copia)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao duplicar campanha.' })
  }
}

// ─── Simulação de elegibilidade (regra em lib/campanhaElegibilidade) ─────────

export async function testarElegibilidade(req: Request, res: Response) {
  try {
    const id = req.params.id as string
    const resultado = await avaliarElegibilidadeCampanha(id, req.adminUser!.tenant_id, req.body)
    if (!resultado) return res.status(404).json({ erro: 'Campanha não encontrada.' })

    res.json(resultado)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao testar elegibilidade.' })
  }
}
