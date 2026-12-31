import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { MENSAGEM_NAVEGACAO_DESABILITADA, navegacaoHabilitada, passosExecutaveis, temNavegacao } from '../lib/tourNavegacao'
import { checarLimiteJornadasAtivas, deveChecarLimiteCadastro, motivoBloqueioAtivacao, motivoBloqueioEscrita, motivoRecursoNaoPermitido, planoEfetivoParaLimite, type TenantComPlano } from '../lib/tenantGuards'
import { normalizarDominio } from '../lib/dominio'
import { temCtaDeJornada, validarBooleanosEstritos, validarUrlExternaHttps } from '../lib/validacao'
import { buscarResultadosJornada } from '../lib/jornadaResultados'
import { adquirirLockTenant, OPCOES_TRANSACAO } from '../lib/campanhaCadastro'
import { blocosParaValidacao, dadosJornadaCopia, tituloCopiaJornada } from '../lib/jornadaDuplicacao'
import { motivoSistemaJornadaInvalido, referenciaCompativelComSistema } from '../lib/jornadaConclusao'
import { ErroEdicaoConcorrente, lerTokenEdicao, proximoCarimbo, tokenDivergente } from '../lib/edicaoConcorrente'
import { filtrarEOrdenarJornadas, resumirListagemJornadas, totalEtapas } from '../lib/jornadaListagem'
import { normalizarPaginacao } from '../lib/paginacao'

const TIPOS_ETAPA = ['tour', 'campanha', 'link']

interface EtapaInput {
  id?: string
  titulo?: string
  descricao?: string
  tipo?: string
  tour_id?: string
  campanha_id?: string
  url?: string
  texto_cta?: string
  abrir_nova_aba?: boolean
  obrigatoria?: boolean
  ativo?: boolean
}

interface BlocoInput {
  id?: string
  titulo?: string
  descricao?: string
  obrigatorio?: boolean
  ativo?: boolean
  etapas?: unknown
}

// Bloco já validado, com as etapas resolvidas (nome técnico: BlocoJornada;
// nome visual na UI/widget: "Pacote").
interface BlocoValidado {
  id?: string
  titulo: string
  descricao?: string
  obrigatorio?: boolean
  ativo?: boolean
  etapas: EtapaInput[]
}

export function idsDuplicados(blocos: BlocoValidado[]): string | null {
  const idsBlocos = blocos.flatMap(b => b.id ? [b.id] : [])
  if (new Set(idsBlocos).size !== idsBlocos.length) return 'Há IDs de pacotes duplicados.'
  const idsEtapas = blocos.flatMap(b => b.etapas.flatMap(e => e.id ? [e.id] : []))
  if (new Set(idsEtapas).size !== idsEtapas.length) return 'Há IDs de etapas duplicados.'
  return null
}

export function campanhaExecutavelEmJornada(campanha: {
  feedback_habilitado: boolean
  exige_confirmacao_leitura: boolean
  url_botao: string | null
  conteudos: Array<{ url_botao: string | null }>
  destaques: Array<{ url_botao: string | null }>
}): boolean {
  return campanha.feedback_habilitado || campanha.exige_confirmacao_leitura || temCtaDeJornada(campanha)
}

// Exportada pra ser testada diretamente em jornadas.test.ts — mesma
// normalização de campanhas.ts/sistemas.ts (ver normalizarDominio em
// lib/dominio.ts). Nunca valida contra Sistema.dominios: um valor salvo aqui
// que não esteja mais no catálogo atual do Sistema continua sendo
// persistido/aceito sem filtro (drift histórico é responsabilidade da UI, ver
// comentário em jornadas/Form.tsx).
export function parseDominios(v: unknown): string[] {
  const lista = Array.isArray(v) ? (v as unknown[]).map(String) : []
  return lista.map(normalizarDominio).filter(Boolean)
}

function gerarSlugBase(titulo: string): string {
  return titulo
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

async function slugUnico(tenantId: string, base: string, ignorarId?: string, db: Pick<Prisma.TransactionClient, 'jornada'> = prisma): Promise<string> {
  let slug = base
  let contador = 1
  while (true) {
    const existente = await db.jornada.findFirst({
      where: { tenant_id: tenantId, slug, ...(ignorarId ? { NOT: { id: ignorarId } } : {}) },
    })
    if (!existente) return slug
    slug = `${base}-${contador++}`
  }
}

// E02 — cadastro de jornada (criar e duplicar) com a MESMA exclusão mútua por tenant das campanhas: lock → limite
// (lido pela própria tx) → slug único (tx) → insert, tudo numa transação; UMA nova tentativa só se outra escrita
// fora do lock tomar o slug. Estouro de fila/lock_timeout aborta tudo (500 genérico, nada gravado), como em campanhas.
async function cadastrarJornadaNoLimite<T>(
  tenantId: string,
  tenant: TenantComPlano,
  ativo: boolean,
  titulo: string,
  inserir: (tx: Prisma.TransactionClient, slug: string) => Promise<T>,
): Promise<{ limite: string } | { jornada: T }> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(async tx => {
        await adquirirLockTenant(tx, tenantId)
        if (deveChecarLimiteCadastro(ativo, tenant.plano)) {
          const limite = await checarLimiteJornadasAtivas(tenantId, planoEfetivoParaLimite(tenant), undefined, tx)
          if (limite) return { limite } as const
        }
        return { jornada: await inserir(tx, await slugUnico(tenantId, gerarSlugBase(titulo), undefined, tx)) } as const
      }, OPCOES_TRANSACAO)
    } catch (err) {
      if (tentativa < 2 && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue
      throw err
    }
  }
}

// Cada etapa deve ter exatamente uma referência de conteúdo, de acordo com o
// tipo: tour_id (tipo tour), campanha_id (tipo campanha) ou url (tipo link) —
// nunca mais de uma preenchida. Validado aqui na aplicação; não há constraint
// de banco garantindo essa exclusividade (decisão do modelo aprovado).
// validarUrl=false só na revalidação de dados JÁ persistidos (ativar/pausar não pode falhar por link legado inválido;
// o widget bloqueia a abertura e o dado não é alterado).
function validarEtapas(etapas: unknown, prefixo: string, validarUrl = true): { erro: string | null; lista: EtapaInput[] } {
  if (etapas === undefined || etapas === null) return { erro: null, lista: [] }
  if (!Array.isArray(etapas)) {
    return { erro: `${prefixo}: etapas deve ser uma lista.`, lista: [] }
  }
  for (const [i, bruto] of (etapas as unknown[]).entries()) {
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return { erro: `${prefixo} - Etapa ${i + 1}: configuração inválida.`, lista: [] }
    const e = bruto as EtapaInput
    const rotulo = `${prefixo} - Etapa ${i + 1}`
    for (const campo of ['abrir_nova_aba', 'obrigatoria', 'ativo'] as const) {
      if (e[campo] !== undefined && typeof e[campo] !== 'boolean') return { erro: `${rotulo}: ${campo} deve ser um booleano real (true ou false).`, lista: [] }
    }
    if (!e.titulo?.trim()) return { erro: `${rotulo}: título é obrigatório.`, lista: [] }
    if (!e.tipo || !TIPOS_ETAPA.includes(e.tipo)) {
      return { erro: `${rotulo}: tipo inválido. Use tour, campanha ou link.`, lista: [] }
    }
    const temTour = Boolean(e.tour_id?.trim())
    const temCampanha = Boolean(e.campanha_id?.trim())
    const temUrl = Boolean(e.url?.trim())

    if (e.tipo === 'tour') {
      if (!temTour) return { erro: `${rotulo}: tour_id é obrigatório para o tipo "tour".`, lista: [] }
      if (temCampanha || temUrl) return { erro: `${rotulo}: tipo "tour" não deve ter campanha_id/url preenchidos.`, lista: [] }
    } else if (e.tipo === 'campanha') {
      if (!temCampanha) return { erro: `${rotulo}: campanha_id é obrigatório para o tipo "campanha".`, lista: [] }
      if (temTour || temUrl) return { erro: `${rotulo}: tipo "campanha" não deve ter tour_id/url preenchidos.`, lista: [] }
    } else {
      // link
      if (!temUrl) return { erro: `${rotulo}: url é obrigatória para o tipo "link".`, lista: [] }
      if (temTour || temCampanha) return { erro: `${rotulo}: tipo "link" não deve ter tour_id/campanha_id preenchidos.`, lista: [] }
      const erroUrl = validarUrl ? validarUrlExternaHttps(e.url) : null
      if (erroUrl) return { erro: `${rotulo}: ${erroUrl}`, lista: [] }
    }
  }
  return { erro: null, lista: etapas as EtapaInput[] }
}

// blocos é opcional no payload (undefined = "não mexer" no PUT); cada bloco
// exige título e suas próprias etapas são validadas com o mesmo validarEtapas.
function validarBlocos(blocos: unknown, validarUrl = true): { erro: string | null; lista: BlocoValidado[] } {
  if (blocos === undefined) return { erro: null, lista: [] }
  if (!Array.isArray(blocos)) {
    return { erro: 'blocos deve ser uma lista.', lista: [] }
  }
  const resultado: BlocoValidado[] = []
  for (const [i, bruto] of (blocos as unknown[]).entries()) {
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return { erro: `Pacote ${i + 1}: configuração inválida.`, lista: [] }
    const b = bruto as BlocoInput
    const n = i + 1
    for (const campo of ['obrigatorio', 'ativo'] as const) {
      if (b[campo] !== undefined && typeof b[campo] !== 'boolean') return { erro: `Pacote ${n}: ${campo} deve ser um booleano real (true ou false).`, lista: [] }
    }
    if (!b.titulo?.trim()) return { erro: `Pacote ${n}: título é obrigatório.`, lista: [] }
    const { erro: erroEtapas, lista: listaEtapas } = validarEtapas(b.etapas, `Pacote ${n}`, validarUrl)
    if (erroEtapas) return { erro: erroEtapas, lista: [] }
    // Pacote vazio (sem etapas) apareceria como "concluído" automaticamente no
    // widget (nenhuma etapa obrigatória pendente) — não é um estado válido.
    if (listaEtapas.length === 0) return { erro: `Pacote ${n}: adicione pelo menos uma etapa.`, lista: [] }
    resultado.push({
      id: typeof b.id === 'string' ? b.id : undefined,
      titulo: b.titulo,
      descricao: b.descricao,
      obrigatorio: b.obrigatorio,
      ativo: b.ativo,
      etapas: listaEtapas,
    })
  }
  return { erro: null, lista: resultado }
}

// F04: Sistema do MESMO tenant (a FK composta reforça no banco). Só consulta quando há id textual.
async function buscarSistemaDoTenant(tenantId: string, id: unknown) {
  if (typeof id !== 'string' || !id.trim()) return null
  return prisma.sistema.findFirst({ where: { id, tenant_id: tenantId }, select: { id: true, ativo: true, identificador: true } })
}

// `identificadorSistema`: identificador do Sistema da jornada (null = global → referências livres, como antes).
// `jornadaPublicada`: id da jornada cujos vínculos atuais continuam aceitos com a navegação desligada (undefined =
// jornada nova ou sendo ativada agora: nenhum vínculo com navegação é aceito).
async function validarReferenciasConteudo(tenantId: string, blocos: BlocoValidado[], validarExecucao = false, identificadorSistema: string | null = null, jornadaPublicada?: string): Promise<string | null> {
  const tours = [...new Set(blocos.flatMap(b => b.etapas.filter(e => e.tipo === 'tour' && e.tour_id).map(e => e.tour_id as string)))]
  const campanhas = [...new Set(blocos.flatMap(b => b.etapas.filter(e => e.tipo === 'campanha' && e.campanha_id).map(e => e.campanha_id as string)))]
  const [toursEncontrados, campanhasEncontradas] = await Promise.all([
    tours.length ? prisma.tourGuiado.findMany({ where: { tenant_id: tenantId, id: { in: tours } }, select: { id: true, sistema: true, permite_jornada: true, passos: { select: { seletor: true, navegacao: true }, orderBy: { ordem: 'asc' } } } }) : [],
    campanhas.length ? prisma.campanha.findMany({
      where: { tenant_id: tenantId, id: { in: campanhas } },
      select: {
        id: true, sistema: true, ativo: true, status: true, feedback_habilitado: true,
        exige_confirmacao_leitura: true, url_botao: true,
        conteudos: { select: { url_botao: true } },
        destaques: { where: { ativo: true }, select: { url_botao: true } },
      },
    }) : [],
  ])
  const idsTours = new Set(toursEncontrados.map(t => t.id))
  const idsCampanhas = new Set(campanhasEncontradas.filter(c => campanhas.includes(c.id)).map(c => c.id))
  if (!navegacaoHabilitada()) {
    const comNavegacao = toursEncontrados.filter(t => temNavegacao(t.passos ?? [])).map(t => t.id)
    if (comNavegacao.length) {
      const vinculadas = jornadaPublicada
        ? await prisma.etapaJornada.findMany({ where: { tour_id: { in: comNavegacao }, bloco: { jornada_id: jornadaPublicada, jornada: { tenant_id: tenantId } } }, select: { tour_id: true } })
        : []
      if (comNavegacao.some(id => !vinculadas.some(v => v.tour_id === id))) return MENSAGEM_NAVEGACAO_DESABILITADA
    }
  }
  for (const [bi, bloco] of blocos.entries()) for (const [ei, etapa] of bloco.etapas.entries()) {
    const tour = etapa.tipo === 'tour' ? toursEncontrados.find(t => t.id === etapa.tour_id) : null
    if (tour && !referenciaCompativelComSistema(identificadorSistema, tour.sistema)) return `Pacote ${bi + 1}, etapa ${ei + 1}: o Tour pertence a outro sistema diferente do da jornada.`
    if (etapa.tipo === 'campanha') {
      const camp = campanhasEncontradas.find(c => c.id === etapa.campanha_id)
      if (camp && !referenciaCompativelComSistema(identificadorSistema, camp.sistema)) return `Pacote ${bi + 1}, etapa ${ei + 1}: a Campanha pertence a outro sistema diferente do da jornada.`
    }
    if (etapa.tipo === 'tour' && (!idsTours.has(etapa.tour_id!) || !tour?.permite_jornada || (validarExecucao && !passosExecutaveis(tour.passos)))) return `Pacote ${bi + 1}, etapa ${ei + 1}: Tour não disponível ou sem seletores válidos${tour && temNavegacao(tour.passos ?? []) ? ' (confira também a navegação entre telas)' : ''}.`
    const campanha = etapa.tipo === 'campanha' ? campanhasEncontradas.find(c => c.id === etapa.campanha_id) : null
    if (etapa.tipo === 'campanha' && (!idsCampanhas.has(etapa.campanha_id!) || (validarExecucao && (!campanha || !campanha.ativo || campanha.status !== 'ATIVA' || !campanhaExecutavelEmJornada(campanha))))) return `Pacote ${bi + 1}, etapa ${ei + 1}: Campanha não está ativa, não foi encontrada ou não possui ação de conclusão.`
  }
  return null
}

export function validarEventoJornadaEstrutura(input: {
  tipo_evento: string
  bloco_id?: string | null
  etapa_id?: string | null
  bloco?: { jornada_id: string } | null
  etapa?: { bloco_id: string } | null
}): string | null {
  const nivelJornada = ['jornada_aberta', 'jornada_iniciada', 'jornada_concluida'].includes(input.tipo_evento)
  const nivelBloco = ['bloco_aberto', 'bloco_iniciado', 'bloco_concluido'].includes(input.tipo_evento)
  const nivelEtapa = ['etapa_aberta', 'etapa_concluida', 'etapa_pulada'].includes(input.tipo_evento)
  if (nivelJornada && (input.bloco_id || input.etapa_id)) return 'Este evento não aceita bloco_id ou etapa_id.'
  if (nivelBloco && (!input.bloco_id || input.etapa_id)) return 'Este evento exige somente bloco_id.'
  if (nivelEtapa && (!input.bloco_id || !input.etapa_id)) return 'Este evento exige bloco_id e etapa_id.'
  if (!nivelJornada && !nivelBloco && !nivelEtapa) return 'Combinação de evento inválida.'
  if (input.bloco_id && (!input.bloco || input.bloco.jornada_id === '')) return 'Pacote não pertence à jornada.'
  if (input.etapa_id && (!input.etapa || input.etapa.bloco_id !== input.bloco_id)) return 'Etapa não pertence ao pacote informado.'
  return null
}

function montarDadosEtapa(e: EtapaInput, ordem: number) {
  return {
    ordem,
    titulo: e.titulo!.trim(),
    descricao: e.descricao?.trim() || null,
    tipo: e.tipo!,
    tour_id: e.tipo === 'tour' ? e.tour_id!.trim() : null,
    campanha_id: e.tipo === 'campanha' ? e.campanha_id!.trim() : null,
    url: e.tipo === 'link' ? e.url!.trim() : null,
    texto_cta: e.tipo === 'link' ? (e.texto_cta?.trim() || 'Abrir') : null,
    abrir_nova_aba: e.tipo === 'link' ? (e.abrir_nova_aba !== undefined ? e.abrir_nova_aba : true) : true,
    obrigatoria: e.obrigatoria !== undefined ? e.obrigatoria : true,
    ativo: e.ativo !== undefined ? e.ativo : true,
  }
}

function montarDadosEtapaSemOrdem(e: EtapaInput, ordem: number) {
  const dados = montarDadosEtapa(e, ordem)
  return dados
}

function montarDadosBloco(b: BlocoValidado, ordem: number) {
  return {
    ordem,
    titulo: b.titulo.trim(),
    descricao: b.descricao?.trim() || null,
    obrigatorio: b.obrigatorio !== undefined ? b.obrigatorio : true,
    ativo: b.ativo !== undefined ? b.ativo : true,
    etapas: {
      create: b.etapas.map((e, i) => montarDadosEtapa(e, i)),
    },
  }
}

// Inclui só campos básicos do Tour/Campanha referenciado.
// — o suficiente pro admin mostrar "aponta para: X" sem trazer o cadastro inteiro.
const ERRO_SISTEMA_CONCORRENCIA = 'SISTEMA_JORNADA_CONCORRENCIA'
const ERRO_JORNADA_REMOVIDA = 'JORNADA_REMOVIDA'
const MENSAGEM_EDICAO_CONCORRENTE = 'Esta jornada foi alterada por outra pessoa ou em outra aba depois que você a abriu. Suas alterações não foram salvas.'
const SELECT_SISTEMA ={ select: { id: true, nome: true, identificador: true, ativo: true } }
const INCLUDE_BLOCOS = {
  sistema: SELECT_SISTEMA,
  blocos: {
    orderBy: { ordem: 'asc' as const },
    include: {
      etapas: {
        orderBy: { ordem: 'asc' as const },
        include: {
          tour: { select: { id: true, titulo: true, slug: true } },
          campanha: { select: { id: true, nome_interno: true, titulo: true, slug: true, ativo: true } },
        },
      },
    },
  },
}

const INCLUDE_LISTAGEM = {
  sistema: SELECT_SISTEMA, // mesma query (join), sem N+1
  blocos: { select: { _count: { select: { etapas: true } } } },
} satisfies Prisma.JornadaInclude

function comContagem<T extends { blocos: Array<{ _count: { etapas: number } }> }>(jornada: T) {
  const { blocos, ...resto } = jornada
  return { ...resto, _count: { blocos: blocos.length, etapas: totalEtapas(jornada) } }
}

// PERFORMANCE-03: opt-in por page/pageSize. Projeção leve do tenant; completas só as da página.
async function listarPaginado(req: Request, res: Response) {
  const tenantId = req.adminUser!.tenant_id
  const query = req.query as Record<string, unknown>
  const texto = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const { page, perPage } = normalizarPaginacao(query.page, query.pageSize)
  const todas = await prisma.jornada.findMany({
    where: { tenant_id: tenantId },
    orderBy: [{ criado_em: 'desc' }, { id: 'asc' }],
    select: { id: true, titulo: true, slug: true, ativo: true, atualizado_em: true, blocos: INCLUDE_LISTAGEM.blocos },
  })
  const filtradas = filtrarEOrdenarJornadas(todas, {
    busca: texto(query.busca), ativo: texto(query.ativo), etapas: texto(query.etapas),
    sortKey: texto(query.sortKey), sortDirection: texto(query.sortDirection),
  })
  const ids = filtradas.slice((page - 1) * perPage, page * perPage).map(j => j.id)
  const completas = ids.length
    ? await prisma.jornada.findMany({ where: { tenant_id: tenantId, id: { in: ids } }, include: INCLUDE_LISTAGEM })
    : []
  const porId = new Map(completas.map(j => [j.id, j]))
  res.json({
    items: ids.flatMap(id => { const j = porId.get(id); return j ? [comContagem(j)] : [] }),
    total: filtradas.length,
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil(filtradas.length / perPage)),
    resumo: resumirListagemJornadas(todas),
  })
}

export async function listar(req: Request, res: Response) {
  try {
    if (req.query?.page != null || req.query?.pageSize != null) return await listarPaginado(req, res)
    const { busca, ativo } = req.query as Record<string, string | undefined>

    const where: Prisma.JornadaWhereInput = { tenant_id: req.adminUser!.tenant_id }
    if (ativo === 'true') where.ativo = true
    else if (ativo === 'false') where.ativo = false

    if (busca?.trim()) {
      const termo = busca.trim()
      where.OR = [
        { titulo: { contains: termo, mode: 'insensitive' } },
        { slug: { contains: termo, mode: 'insensitive' } },
      ]
    }

    // _count de blocos é direto (relação de 1º nível); total de etapas exige
    // somar o _count aninhado de cada bloco — ainda em uma única query.
    const jornadas = await prisma.jornada.findMany({
      where,
      orderBy: { criado_em: 'desc' },
      include: INCLUDE_LISTAGEM,
    })

    const resultado = jornadas.map(comContagem)

    res.json(resultado)
  } catch (err) {
    if (err instanceof Error && (err.message.includes('não pertence') || err.message.includes('não correspond'))) {
      return res.status(400).json({ erro: err.message })
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar jornadas.' })
  }
}

export async function buscarPorId(req: Request, res: Response) {
  try {
    const jornada = await prisma.jornada.findFirst({
      where: { id: req.params.id as string, tenant_id: req.adminUser!.tenant_id },
      include: INCLUDE_BLOCOS,
    })
    if (!jornada) return res.status(404).json({ erro: 'Jornada não encontrada.' })
    res.json(jornada)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar jornada.' })
  }
}

// JORNADA-F05: resultados acumulados (usuários distintos, sem PII). Tenant validado em buscarResultadosJornada.
export async function buscarResultados(req: Request, res: Response) {
  try {
    const resultados = await buscarResultadosJornada(req.adminUser!.tenant_id, String(req.params.id))
    if (!resultados) return res.status(404).json({ erro: 'Jornada não encontrada.' })
    res.json(resultados)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar resultados da jornada.' })
  }
}

export async function criar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })
    const bloqueioRecurso = motivoRecursoNaoPermitido(tenant.plano, 'permite_jornadas')
    if (bloqueioRecurso) return res.status(403).json({ erro: bloqueioRecurso })

    const { titulo, descricao, ativo, permitir_refazer, permitir_pacotes_fora_ordem, feedback_habilitado, blocos } = req.body
    const {
      segmentar_cliente_ids, segmentar_unidade_ids, segmentar_perfis,
      segmentar_usuario_tipos, segmentar_estados, segmentar_dominios,
    } = req.body

    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo', 'permitir_refazer', 'permitir_pacotes_fora_ordem', 'feedback_habilitado'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })

    if (!titulo?.trim()) {
      return res.status(400).json({ erro: 'titulo é obrigatório.' })
    }
    const ativoBool = ativo !== undefined ? ativo : false

    // F04: sistema opcional (omitido/null = todos os sistemas, como as jornadas legadas).
    const sistemaSolicitado = req.body.sistema_id === undefined ? null : req.body.sistema_id
    const sistemaEncontrado = await buscarSistemaDoTenant(tenantId, sistemaSolicitado)
    const erroSistema = motivoSistemaJornadaInvalido({ solicitado: sistemaSolicitado, atualId: null, encontrado: sistemaEncontrado, temEventos: false })
    if (erroSistema) return res.status(400).json({ erro: erroSistema })

    const { erro: erroBlocos, lista: listaBlocos } = validarBlocos(blocos)
    if (erroBlocos) return res.status(400).json({ erro: erroBlocos })
    const erroIds = idsDuplicados(listaBlocos)
    if (erroIds) return res.status(400).json({ erro: erroIds })
    // Jornada sem nenhum pacote apareceria como "concluída" automaticamente no
    // widget (nenhum pacote obrigatório pendente) — não é um estado válido.
    if (listaBlocos.length === 0) {
      return res.status(400).json({ erro: 'A jornada precisa ter pelo menos um pacote.' })
    }
    const erroReferencias = await validarReferenciasConteudo(tenantId, listaBlocos, ativoBool, sistemaEncontrado?.identificador ?? null)
    if (erroReferencias) return res.status(400).json({ erro: erroReferencias })
    if (ativoBool && !listaBlocos.some(b => b.ativo !== false && b.etapas.some(e => e.ativo !== false))) {
      return res.status(400).json({ erro: 'Jornada ativa precisa de pelo menos um pacote e uma etapa ativos.' })
    }

    if (ativoBool) {
      const bloqueioAtivacao = motivoBloqueioAtivacao(tenant)
      if (bloqueioAtivacao) return res.status(403).json({ erro: bloqueioAtivacao })
    }
    // Fase 6D — em trial, o limite conta TOTAL cadastrado, então precisa checar mesmo criando com ativo:false.
    // E02: limite + slug + insert agora na mesma transação, sob o lock por tenant (compartilhada com duplicar).
    const cadastro = await cadastrarJornadaNoLimite(tenantId, tenant, ativoBool, titulo, (tx, slug) => tx.jornada.create({
      data: {
        tenant_id: tenantId,
        slug,
        titulo: titulo.trim(),
        descricao: descricao?.trim() || null,
        ativo: ativoBool,
        permitir_refazer: permitir_refazer !== undefined ? permitir_refazer : false,
        permitir_pacotes_fora_ordem: permitir_pacotes_fora_ordem !== undefined ? permitir_pacotes_fora_ordem : true,
        feedback_habilitado: feedback_habilitado === true,
        segmentar_cliente_ids: Array.isArray(segmentar_cliente_ids) ? segmentar_cliente_ids : [],
        segmentar_unidade_ids: Array.isArray(segmentar_unidade_ids) ? segmentar_unidade_ids : [],
        segmentar_perfis: Array.isArray(segmentar_perfis) ? segmentar_perfis : [],
        segmentar_usuario_tipos: Array.isArray(segmentar_usuario_tipos) ? segmentar_usuario_tipos : [],
        segmentar_estados: Array.isArray(segmentar_estados) ? segmentar_estados : [],
        segmentar_dominios: parseDominios(segmentar_dominios),
        sistema_id: sistemaEncontrado?.id ?? null,
        blocos: {
          create: listaBlocos.map((b, i) => montarDadosBloco(b, i)),
        },
      },
      include: INCLUDE_BLOCOS,
    }))
    if ('limite' in cadastro) return res.status(403).json({ erro: cadastro.limite })

    res.status(201).json(cadastro.jornada)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar jornada.' })
  }
}

// JORNADA-E02 — duplica a jornada do tenant como cópia INATIVA (regras de cópia em lib/jornadaDuplicacao). Revalida a
// origem com as MESMAS regras da criação (sistema ativo, referências do mesmo sistema/tenant); se não puder copiar, 400
// com o motivo. Limite, slug e insert: cadastrarJornadaNoLimite (mesma transação/lock de criar).

export async function duplicar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const tenant = req.adminUser!.tenant

    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })
    const bloqueioRecurso = motivoRecursoNaoPermitido(tenant.plano, 'permite_jornadas')
    if (bloqueioRecurso) return res.status(403).json({ erro: bloqueioRecurso })

    const original = await prisma.jornada.findFirst({
      where: { id: req.params.id as string, tenant_id: tenantId },
      include: {
        sistema: SELECT_SISTEMA,
        blocos: { orderBy: { ordem: 'asc' }, include: { etapas: { orderBy: { ordem: 'asc' } } } },
      },
    })
    if (!original) return res.status(404).json({ erro: 'Jornada não encontrada.' })

    const naoPodeCopiar = (motivo: string) => res.status(400).json({ erro: `Não foi possível duplicar: ${motivo}` })
    const erroSistema = motivoSistemaJornadaInvalido({ solicitado: original.sistema_id, atualId: null, encontrado: original.sistema, temEventos: false })
    if (erroSistema) return naoPodeCopiar(erroSistema)
    // A cópia é um registro NOVO: validação completa de criação (inclui link https), sem propagar link legado inválido.
    // A original não é alterada; corrija o link nela e duplique de novo.
    const { erro: erroBlocos, lista } = validarBlocos(blocosParaValidacao(original))
    if (erroBlocos) return naoPodeCopiar(`${erroBlocos} (corrija na jornada original antes de duplicar)`)
    if (lista.length === 0) return naoPodeCopiar('a jornada não tem pacotes.')
    const erroReferencias = await validarReferenciasConteudo(tenantId, lista, false, original.sistema?.identificador ?? null)
    if (erroReferencias) return naoPodeCopiar(erroReferencias)

    // Cópia nasce inativa: em trial conta no TOTAL (deveChecarLimiteCadastro(false, …)); planos pagos só contam ativas.
    const cadastro = await cadastrarJornadaNoLimite(tenantId, tenant, false, tituloCopiaJornada(original.titulo), (tx, slug) => tx.jornada.create({
      data: { ...dadosJornadaCopia(original, tenantId, slug), blocos: { create: lista.map((b, i) => montarDadosBloco(b, i)) } },
      include: INCLUDE_BLOCOS,
    }))
    if ('limite' in cadastro) return res.status(403).json({ erro: cadastro.limite })
    res.status(201).json(cadastro.jornada)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao duplicar jornada.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const tenant = req.adminUser!.tenant
    const bloqueioEscrita = motivoBloqueioEscrita(tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string
    const existente = await prisma.jornada.findFirst({ where: { id, tenant_id: req.adminUser!.tenant_id } })
    if (!existente) return res.status(404).json({ erro: 'Jornada não encontrada.' })

    // CONS-02: antes das validações de conteúdo, para o rascunho antigo não receber erro de um estado que já mudou.
    const { invalido: tokenInvalido, token } = lerTokenEdicao(req.body.atualizado_em)
    if (tokenInvalido) return res.status(400).json({ erro: 'atualizado_em deve ser a data ISO UTC devolvida pela API.' })
    if (tokenDivergente(token, existente.atualizado_em)) throw new ErroEdicaoConcorrente()

    const { titulo, descricao, ativo, permitir_refazer, permitir_pacotes_fora_ordem, feedback_habilitado, blocos } = req.body
    const {
      segmentar_cliente_ids, segmentar_unidade_ids, segmentar_perfis,
      segmentar_usuario_tipos, segmentar_estados, segmentar_dominios,
    } = req.body

    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo', 'permitir_refazer', 'permitir_pacotes_fora_ordem', 'feedback_habilitado'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })

    if (titulo !== undefined && !titulo?.trim()) {
      return res.status(400).json({ erro: 'titulo não pode ficar vazio.' })
    }

    // F04: vínculo de sistema. Omitido = mantém; null = todos; id = sistema ATIVO do tenant. Com histórico de eventos o
    // vínculo não muda (os dados não são movidos); manter o mesmo valor é sempre permitido.
    const sistemaEnviado = req.body.sistema_id !== undefined
    const sistemaMudou = sistemaEnviado && req.body.sistema_id !== existente.sistema_id
    const sistemaEncontrado = await buscarSistemaDoTenant(req.adminUser!.tenant_id, sistemaEnviado ? req.body.sistema_id : existente.sistema_id)
    if (sistemaEnviado) {
      const temEventos = sistemaMudou ? Boolean(await prisma.eventoJornada.findFirst({ where: { jornada_id: id }, select: { id: true } })) : false
      // Trocar o vínculo só com a jornada inativa (hoje e depois desta requisição) e sem eventos.
      const jornadaAtiva = existente.ativo || ativo === true
      const erroSistema = motivoSistemaJornadaInvalido({ solicitado: req.body.sistema_id, atualId: existente.sistema_id, encontrado: sistemaEncontrado, temEventos, jornadaAtiva })
      if (erroSistema) return res.status(sistemaMudou && (temEventos || jornadaAtiva) ? 409 : 400).json({ erro: erroSistema })
    }
    const identificadorSistema = sistemaEncontrado?.identificador ?? null

    // Só checa bloqueio quando a requisição está de fato LIGANDO a jornada
    // (false -> true) — mesmo raciocínio de campanhas.ts/tours.ts atualizar().
    const ativandoAgora = ativo === true && !existente.ativo
    if (ativandoAgora) {
      const bloqueioAtivacao = motivoBloqueioAtivacao(tenant)
      if (bloqueioAtivacao) return res.status(403).json({ erro: bloqueioAtivacao })
      const bloqueioRecurso = motivoRecursoNaoPermitido(tenant.plano, 'permite_jornadas')
      if (bloqueioRecurso) return res.status(403).json({ erro: bloqueioRecurso })
      // excluirId: a própria jornada já existe (só está inativa) — não pode
      // contar contra si mesma na contagem de trial (ver checarLimiteJornadasAtivas).
      const limite = await checarLimiteJornadasAtivas(req.adminUser!.tenant_id, planoEfetivoParaLimite(tenant), existente.id)
      if (limite) return res.status(403).json({ erro: limite })
    }

    let listaBlocos: BlocoValidado[] | null = null
    if (blocos !== undefined) {
      const { erro: erroBlocos, lista } = validarBlocos(blocos)
      if (erroBlocos) return res.status(400).json({ erro: erroBlocos })
      // Só se aplica quando blocos é de fato reenviado (substituição) — se o
      // campo não vier no PUT, os pacotes existentes permanecem intocados.
      if (lista.length === 0) {
        return res.status(400).json({ erro: 'A jornada precisa ter pelo menos um pacote.' })
      }
      listaBlocos = lista
      const erroIds = idsDuplicados(listaBlocos)
      if (erroIds) return res.status(400).json({ erro: erroIds })
      const erroReferencias = await validarReferenciasConteudo(req.adminUser!.tenant_id, listaBlocos, ativo !== undefined ? ativo : existente.ativo, identificadorSistema, ativandoAgora ? undefined : id)
      if (erroReferencias) return res.status(400).json({ erro: erroReferencias })
    }

    const ativoEfetivo = ativo !== undefined ? ativo : existente.ativo
    if (ativoEfetivo && listaBlocos && !listaBlocos.some(b => b.ativo !== false && b.etapas.some(e => e.ativo !== false))) {
      return res.status(400).json({ erro: 'Jornada ativa precisa de pelo menos um pacote e uma etapa ativos.' })
    }
    if (ativoEfetivo && !listaBlocos) {
      const persistidos = await prisma.blocoJornada.findMany({
        where: { jornada_id: id },
        orderBy: { ordem: 'asc' },
        include: { etapas: { orderBy: { ordem: 'asc' } } },
      })
      const validacao = validarBlocos(persistidos, false)
      if (validacao.erro) return res.status(400).json({ erro: validacao.erro })
      if (validacao.lista.length === 0) return res.status(400).json({ erro: 'A jornada precisa ter pelo menos um pacote.' })
       if (!validacao.lista.some(b => b.ativo !== false && b.etapas.some(e => e.ativo !== false))) return res.status(400).json({ erro: 'Jornada ativa precisa de pelo menos um pacote e uma etapa ativos.' })
      const erroReferencias = await validarReferenciasConteudo(req.adminUser!.tenant_id, validacao.lista, true, identificadorSistema, ativandoAgora ? undefined : id)
      if (erroReferencias) return res.status(400).json({ erro: erroReferencias })
    } else if (sistemaMudou && !listaBlocos) {
      // Trocou o sistema sem reenviar os pacotes: as referências persistidas precisam ser do novo sistema.
      const persistidos = await prisma.blocoJornada.findMany({ where: { jornada_id: id }, orderBy: { ordem: 'asc' }, include: { etapas: { orderBy: { ordem: 'asc' } } } })
      const validacao = validarBlocos(persistidos, false)
      if (validacao.erro) return res.status(400).json({ erro: validacao.erro })
      const erroReferencias = await validarReferenciasConteudo(req.adminUser!.tenant_id, validacao.lista, false, identificadorSistema, id)
      if (erroReferencias) return res.status(400).json({ erro: erroReferencias })
    }

    // Slug é gerado só no POST e nunca muda depois — estável pra não quebrar
    // referências/URLs internas e debug, mesmo que o título seja editado.
    const jornada = await prisma.$transaction(async tx => {
      // Reativação: lock por tenant ANTES de travar a linha da jornada; versão e limite relidos sob ele.
      if (ativandoAgora) {
        const tenantId = req.adminUser!.tenant_id
        await adquirirLockTenant(tx, tenantId)
        const atual = await tx.jornada.findFirst({ where: { id, tenant_id: tenantId }, select: { atualizado_em: true } })
        if (atual) {
          if (atual.atualizado_em.getTime() !== existente.atualizado_em.getTime()) throw new ErroEdicaoConcorrente()
          const limite = await checarLimiteJornadasAtivas(tenantId, planoEfetivoParaLimite(tenant), id, tx)
          if (limite) return { limite }
        }
      }
      // CONS-02: PRIMEIRA escrita — trava a linha e confere que ninguém salvou desde a leitura acima (o token, quando
      // enviado, é igual a ela; sem token vale a própria leitura). Perdeu: nada é tocado em pacotes e etapas.
      const carimbo = proximoCarimbo(existente.atualizado_em)
      const reserva = await tx.jornada.updateMany({
        where: { id, tenant_id: req.adminUser!.tenant_id, atualizado_em: existente.atualizado_em },
        data: { atualizado_em: carimbo },
      })
      if (reserva.count === 0) {
        const aindaExiste = await tx.jornada.findFirst({ where: { id, tenant_id: req.adminUser!.tenant_id }, select: { id: true } })
        if (!aindaExiste) throw new Error(ERRO_JORNADA_REMOVIDA)
        throw new ErroEdicaoConcorrente()
      }
      if (sistemaMudou) {
        // Guarda atômica ANTES de mexer em pacotes/etapas: perde a corrida se a jornada ficou ativa, ganhou evento ou o
        // vínculo mudou entre a validação e aqui (sem lock; relacional `eventos: { none }`).
        const guarda = await tx.jornada.updateMany({
          where: { id, tenant_id: req.adminUser!.tenant_id, sistema_id: existente.sistema_id, ativo: false, eventos: { none: {} } },
          data: { sistema_id: sistemaEncontrado?.id ?? null, atualizado_em: carimbo },
        })
        if (guarda.count === 0) throw new Error(ERRO_SISTEMA_CONCORRENCIA)
      }
      if (listaBlocos) {
        const atuais = await tx.blocoJornada.findMany({ where: { jornada_id: id }, include: { etapas: true } })
        const idsBlocosAtuais = new Set(atuais.map(b => b.id))
        const idsBlocosEnviados = listaBlocos.filter(b => b.id).map(b => b.id as string)
        if (idsBlocosEnviados.some(blocoId => !idsBlocosAtuais.has(blocoId))) {
          throw new Error('Pacote não pertence à jornada informada.')
        }
        const idsEtapasAtuais = new Set(atuais.flatMap(b => b.etapas.map(e => e.id)))
        const idsEtapasEnviadas = listaBlocos.flatMap(b => b.etapas.filter(e => e.id).map(e => e.id as string))
        if (idsEtapasEnviadas.some(etapaId => !idsEtapasAtuais.has(etapaId))) {
          throw new Error('Etapa não pertence à jornada informada.')
        }
        await tx.etapaJornada.deleteMany({ where: { bloco: { jornada_id: id }, id: { notIn: idsEtapasEnviadas } } })
        await tx.blocoJornada.deleteMany({ where: { jornada_id: id, id: { notIn: idsBlocosEnviados } } })
        for (const [bi, bloco] of listaBlocos.entries()) {
          const dadosBloco = {
            ordem: bi,
            titulo: bloco.titulo.trim(),
            descricao: bloco.descricao?.trim() || null,
            obrigatorio: bloco.obrigatorio !== undefined ? bloco.obrigatorio : true,
            ativo: bloco.ativo !== undefined ? bloco.ativo : true,
          }
          const salvo = bloco.id
            ? await tx.blocoJornada.update({ where: { id: bloco.id }, data: dadosBloco })
            : await tx.blocoJornada.create({ data: { jornada_id: id, ...dadosBloco } })
          for (const [ei, etapa] of bloco.etapas.entries()) {
            const dadosEtapa = montarDadosEtapaSemOrdem(etapa, ei)
            if (etapa.id) await tx.etapaJornada.update({ where: { id: etapa.id }, data: { ...dadosEtapa, bloco_id: salvo.id } })
            else await tx.etapaJornada.create({ data: { bloco_id: salvo.id, ...dadosEtapa } })
          }
        }
      }
      return tx.jornada.update({
        where: { id },
        data: {
          atualizado_em: carimbo, // explícito: @updatedAt poderia repetir ou regredir o token
          ...(titulo !== undefined && { titulo: titulo.trim() }),
          ...(descricao !== undefined && { descricao: descricao?.trim() || null }),
          ...(ativo !== undefined && { ativo }),
          ...(permitir_refazer !== undefined && { permitir_refazer }),
          ...(permitir_pacotes_fora_ordem !== undefined && { permitir_pacotes_fora_ordem }),
          ...(feedback_habilitado !== undefined && { feedback_habilitado }),
          ...(segmentar_cliente_ids !== undefined && { segmentar_cliente_ids: Array.isArray(segmentar_cliente_ids) ? segmentar_cliente_ids : [] }),
          ...(segmentar_unidade_ids !== undefined && { segmentar_unidade_ids: Array.isArray(segmentar_unidade_ids) ? segmentar_unidade_ids : [] }),
          ...(segmentar_perfis !== undefined && { segmentar_perfis: Array.isArray(segmentar_perfis) ? segmentar_perfis : [] }),
          ...(segmentar_usuario_tipos !== undefined && { segmentar_usuario_tipos: Array.isArray(segmentar_usuario_tipos) ? segmentar_usuario_tipos : [] }),
          ...(segmentar_estados !== undefined && { segmentar_estados: Array.isArray(segmentar_estados) ? segmentar_estados : [] }),
          ...(segmentar_dominios !== undefined && { segmentar_dominios: parseDominios(segmentar_dominios) }),
          ...(sistemaEnviado && { sistema_id: sistemaEncontrado?.id ?? null }),
        },
        include: INCLUDE_BLOCOS,
      })
    }, OPCOES_TRANSACAO) // uma escrita por pacote/etapa: o padrão de 5s do Prisma é curto com o banco lento

    if ('limite' in jornada) return res.status(403).json({ erro: jornada.limite })
    res.json(jornada)
  } catch (err) {
    // Transação expirada ou perdida (P2028): falha temporária. Repetir é seguro, o token barra gravação em dobro.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2028') {
      console.error(err)
      return res.status(503).json({ erro: 'Não foi possível concluir o salvamento a tempo. Mantenha esta tela aberta e tente salvar novamente.' })
    }
    if (err instanceof ErroEdicaoConcorrente) {
      return res.status(409).json({ codigo: err.codigo, erro: MENSAGEM_EDICAO_CONCORRENTE })
    }
    if (err instanceof Error && err.message === ERRO_JORNADA_REMOVIDA) {
      return res.status(404).json({ erro: 'Jornada não encontrada.' })
    }
    if (err instanceof Error && (err.message.includes('não pertence') || err.message.includes('não correspond'))) {
      return res.status(400).json({ erro: err.message })
    }
    if (err instanceof Error && err.message === ERRO_SISTEMA_CONCORRENCIA) {
      return res.status(409).json({ erro: 'A jornada mudou (ativada ou com eventos). Recarregue e tente novamente; o sistema só troca com a jornada inativa e sem eventos.' })
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar jornada.' })
  }
}

export async function remover(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) return res.status(403).json({ erro: bloqueioEscrita })

    const id = req.params.id as string
    const existente = await prisma.jornada.findFirst({ where: { id, tenant_id: req.adminUser!.tenant_id } })
    if (!existente) return res.status(404).json({ erro: 'Jornada não encontrada.' })

    // Exclusão de verdade. Blocos e etapas caem em cascade (migration);
    // eventos usam o comportamento padrão da FK (Restrict): se já existir
    // EventoJornada para esta jornada, a exclusão falha com P2003 abaixo.
    await prisma.jornada.delete({ where: { id } })
    res.status(204).send()
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
      return res.status(409).json({ erro: 'Não é possível remover porque já existem eventos vinculados. Inative este item.' })
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao remover jornada.' })
  }
}
