import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { CODIGO_EDICAO_CONCORRENTE } from '../lib/edicaoConcorrente'
import { motivoBloqueioAtivacao, motivoBloqueioEscrita } from '../lib/tenantGuards'
import { decodificarCursor, listarRespostas, resumirRegra } from '../lib/reguaFeedbackResultados'
import { possuiNivelMinimo } from '../lib/permissoesModulo'
import { capacidadesEmail, sistemasIntegradosEmail } from '../lib/reguaEmail'
import { aplicarCorpoRegra, reguaFeedbackHabilitada, validarRegraFeedback, type RegraConfig } from '../lib/reguaFeedback'

/**
 * REG-03 — configuração da régua pós-feedback (somente CONFIG: nada aqui lê/grava entrega, feedback ou widget).
 * Tenant sempre da sessão (req.adminUser), nunca do body; toda leitura/escrita é escopada por tenant_id; sem exclusão
 * (histórico preservado: regra sai de uso pausando). Validação de negócio centralizada em lib/reguaFeedback.
 */

const COLUNAS = {
  id: true, campanha_id: true, status: true, canal: true, nota_min: true, nota_max: true, publico: true, mensagem: true,
  atraso_minutos: true, validade_horas: true, max_tentativas: true, prioridade: true, versao: true, criado_em: true, atualizado_em: true,
} as const

// O texto é o legado, byte a byte: o frontend anterior a `codigo` o reconhece durante o deploy.
const CONFLITO = { codigo: CODIGO_EDICAO_CONCORRENTE, erro: 'A regra foi alterada por outra pessoa. Recarregue e tente novamente.' }

/** Capacidades reais (a UI só espelha): in-app com a flag; e-mail só com ambiente pronto E algum sistema do tenant integrado. */
async function capacidades(tenantId: string) {
  return { in_app_ativavel: reguaFeedbackHabilitada(), email_ativavel: (await sistemasIntegradosEmail(tenantId)).size > 0, whatsapp_ativavel: false }
}

const DEFAULTS_CRIACAO = { status: 'RASCUNHO', canal: 'IN_APP', publico: 'SEM_OBSERVACAO', atrasoMinutos: 60, validadeHoras: 168, maxTentativas: 1, prioridade: 100 } as const

function paraConfig(r: { status: string; canal: string; nota_min: number; nota_max: number; publico: string; mensagem: string; atraso_minutos: number; validade_horas: number; max_tentativas: number; prioridade: number }, tipo: string): Partial<RegraConfig> {
  return {
    campanhaTipoAvaliacao: tipo, status: r.status as RegraConfig['status'], canal: r.canal as RegraConfig['canal'], notaMin: r.nota_min, notaMax: r.nota_max,
    publico: r.publico as RegraConfig['publico'], mensagem: r.mensagem, atrasoMinutos: r.atraso_minutos, validadeHoras: r.validade_horas,
    maxTentativas: r.max_tentativas, prioridade: r.prioridade,
  }
}

const dadosDe = (c: RegraConfig) => ({
  status: c.status, canal: c.canal, nota_min: c.notaMin, nota_max: c.notaMax, publico: c.publico, mensagem: c.mensagem.trim(),
  atraso_minutos: c.atrasoMinutos, validade_horas: c.validadeHoras, max_tentativas: c.maxTentativas, prioridade: c.prioridade,
})

/** Campanha do TENANT DA SESSÃO (FK + tenant); NPS com feedback habilitado é o único alvo válido. */
async function campanhaDoTenant(tenantId: string, campanhaId: unknown) {
  if (typeof campanhaId !== 'string' || !campanhaId) return null
  return prisma.campanha.findFirst({ where: { id: campanhaId, tenant_id: tenantId }, select: { id: true, sistema: true, tipo_avaliacao_feedback: true, feedback_habilitado: true } })
}

async function errosDaRegra(config: RegraConfig, errosTipo: string[], tenantId: string, sistema: string): Promise<string[]> {
  // Fail-closed: ativar e-mail exige o sistema DESTA campanha integrado (consentimento é conferido a cada envio).
  const ativaEmail = config.status === 'ATIVA' && config.canal === 'EMAIL'
  const integrado = ativaEmail && (await sistemasIntegradosEmail(tenantId)).has(sistema)
  const erros = [...errosTipo, ...validarRegraFeedback(config, integrado ? capacidadesEmail() : {}, { inAppHabilitado: reguaFeedbackHabilitada() })]
  if (ativaEmail && !integrado) erros.unshift('E-mail indisponível: o sistema desta campanha ainda não confirmou a integração (Sistemas → editar o sistema).')
  return erros
}

/** Inteiro positivo dentro de [1, max] (aceita número ou texto só de dígitos); qualquer outra coisa → null (400, nunca 500). */
function inteiroEmFaixa(valor: unknown, max: number): number | null {
  const n = typeof valor === 'number' ? valor : typeof valor === 'string' && /^\d{1,10}$/.test(valor) ? Number(valor) : NaN
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null
}
const PAGINA_MAX = 100_000
const LIMITE_MAX = 100
const VERSAO_MAX = 2_147_483_646 // Int4 do PostgreSQL menos 1: o incremento nunca estoura

export async function listar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const campanhaId = typeof req.query.campanha_id === 'string' && req.query.campanha_id ? req.query.campanha_id : undefined
    const pagina = req.query.pagina === undefined ? 1 : inteiroEmFaixa(req.query.pagina, PAGINA_MAX)
    const limite = req.query.limite === undefined ? 20 : inteiroEmFaixa(req.query.limite, LIMITE_MAX)
    if (pagina === null || limite === null) return res.status(400).json({ erro: `Paginação inválida (pagina 1–${PAGINA_MAX}, limite 1–${LIMITE_MAX}).` })
    const where = { tenant_id: tenantId, ...(campanhaId ? { campanha_id: campanhaId } : {}) }
    const [itens, total] = await Promise.all([
      prisma.reguaFeedbackRegra.findMany({ where, select: COLUNAS, orderBy: [{ criado_em: 'desc' }, { id: 'asc' }], skip: (pagina - 1) * limite, take: limite }),
      prisma.reguaFeedbackRegra.count({ where }),
    ])
    res.json({ itens, total, pagina, limite, capacidades: await capacidades(tenantId) })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar regras.' })
  }
}

/**
 * Seletor mínimo da tela: quem só tem a Régua não acessa /campanhas. Devolve as elegíveis (NPS com feedback) e as que já
 * têm regra (para o nome), só com os campos usados pela UI.
 */
export async function listarCampanhas(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const [campanhas, integrados] = await Promise.all([
      prisma.campanha.findMany({
        where: { tenant_id: tenantId, OR: [{ tipo_avaliacao_feedback: 'nps', feedback_habilitado: true }, { reguasFeedback: { some: { tenant_id: tenantId } } }] },
        select: { id: true, nome_interno: true, titulo: true, sistema: true, tipo_avaliacao_feedback: true, feedback_habilitado: true },
        orderBy: [{ criado_em: 'desc' }, { id: 'asc' }],
      }),
      sistemasIntegradosEmail(tenantId),
    ])
    // Título público e sistema são dados de Campanhas: só com essa leitura. `email_integrado` só aparece quando verdadeiro.
    const leCampanhas = possuiNivelMinimo(req.adminUser!, 'CAMPANHAS', 'VISUALIZAR')
    res.json(campanhas.map(({ sistema, titulo, ...c }) => ({
      ...c,
      ...(leCampanhas ? { titulo, sistema } : {}),
      ...(integrados.has(sistema) ? { email_integrado: true } : {}),
    })))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar campanhas da régua.' })
  }
}

export async function buscarPorId(req: Request, res: Response) {
  try {
    const regra = await prisma.reguaFeedbackRegra.findFirst({ where: { id: String(req.params.id), tenant_id: req.adminUser!.tenant_id }, select: COLUNAS })
    if (!regra) return res.status(404).json({ erro: 'Regra não encontrada.' })
    res.json({ ...regra, capacidades: await capacidades(req.adminUser!.tenant_id) })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar regra.' })
  }
}

// REG-08 — leitura de resultados. 404 cruzado: a regra precisa ser do tenant da sessão (nunca do query/body).
const regraDoTenant = (tenantId: string, id: unknown) => prisma.reguaFeedbackRegra.findFirst({ where: { id: String(id), tenant_id: tenantId }, select: { id: true } })

export async function resumo(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    if (!(await regraDoTenant(tenantId, req.params.id))) return res.status(404).json({ erro: 'Regra não encontrada.' })
    res.json(await resumirRegra(tenantId, String(req.params.id)))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao carregar o resumo.' })
  }
}

export async function respostas(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const cursor = decodificarCursor(req.query.cursor)
    if (cursor === 'invalido') return res.status(400).json({ erro: 'Cursor inválido.' })
    if (!(await regraDoTenant(tenantId, req.params.id))) return res.status(404).json({ erro: 'Regra não encontrada.' })
    // Nota e dados do respondente são resultados de Campanhas (mesma regra do dashboard/CSV): só a Régua não basta.
    const comOrigem = possuiNivelMinimo(req.adminUser!, 'CAMPANHAS', 'VISUALIZAR')
    res.json(await listarRespostas(tenantId, String(req.params.id), cursor, comOrigem))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar respostas.' })
  }
}

export async function criar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })
    const campanha = await campanhaDoTenant(tenantId, req.body?.campanha_id)
    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    if (!campanha.feedback_habilitado) return res.status(400).json({ erro: 'A campanha não tem feedback habilitado.' })
    const corpo = { ...((req.body ?? {}) as Record<string, unknown>) }
    delete corpo.status // criação é SEMPRE rascunho
    const { config, erros } = aplicarCorpoRegra({ ...DEFAULTS_CRIACAO, campanhaTipoAvaliacao: campanha.tipo_avaliacao_feedback }, corpo)
    const invalidos = await errosDaRegra(config, erros, tenantId, campanha.sistema)
    if (invalidos.length) return res.status(400).json({ erro: invalidos[0], erros: invalidos })
    const criada = await prisma.reguaFeedbackRegra.create({ data: { tenant_id: tenantId, campanha_id: campanha.id, ...dadosDe(config) }, select: COLUNAS })
    res.status(201).json(criada)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar regra.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })
    const corpo = (req.body ?? {}) as Record<string, unknown>
    const versao = typeof corpo.versao === 'number' ? inteiroEmFaixa(corpo.versao, VERSAO_MAX) : null
    if (versao === null) return res.status(400).json({ erro: 'Informe a versão da regra (versao inteira válida).' })
    // Pausa explícita: SÓ status+versao. Não depende da campanha (mudou de tipo/feedback) nem da flag, não altera outros
    // campos; mantém tenant/escrita/RBAC/versão. Qualquer outro conteúdo no corpo cai no caminho normal (validado).
    if (corpo.status === 'PAUSADA' && Object.keys(corpo).every((k) => k === 'status' || k === 'versao')) {
      const [pausada] = await prisma.reguaFeedbackRegra.updateManyAndReturn({
        where: { id: String(req.params.id), tenant_id: tenantId, versao },
        data: { status: 'PAUSADA', versao: { increment: 1 } },
        select: COLUNAS,
      })
      if (pausada) return res.json(pausada)
      const existe = await prisma.reguaFeedbackRegra.count({ where: { id: String(req.params.id), tenant_id: tenantId } })
      return existe ? res.status(409).json(CONFLITO) : res.status(404).json({ erro: 'Regra não encontrada.' })
    }
    const atual = await prisma.reguaFeedbackRegra.findFirst({ where: { id: String(req.params.id), tenant_id: tenantId }, select: COLUNAS })
    if (!atual) return res.status(404).json({ erro: 'Regra não encontrada.' })
    // Versão já velha: é conflito, não erro de conteúdo/estado. A garantia continua no UPDATE condicional abaixo.
    if (atual.versao !== versao) return res.status(409).json(CONFLITO)
    if (corpo.campanha_id !== undefined && corpo.campanha_id !== atual.campanha_id) return res.status(400).json({ erro: 'A campanha da regra não pode ser alterada.' })
    const campanha = await campanhaDoTenant(tenantId, atual.campanha_id)
    if (!campanha) return res.status(404).json({ erro: 'Campanha não encontrada.' })
    const { config, erros } = aplicarCorpoRegra(paraConfig(atual, campanha.tipo_avaliacao_feedback), corpo)
    const invalidos = await errosDaRegra(config, erros, tenantId, campanha.sistema)
    if (config.status === 'ATIVA' && !campanha.feedback_habilitado) invalidos.push('A campanha não tem feedback habilitado.')
    if (config.status === 'ATIVA') { const motivo = motivoBloqueioAtivacao(req.adminUser!.tenant); if (motivo) invalidos.push(motivo) }
    if (invalidos.length) return res.status(400).json({ erro: invalidos[0], erros: invalidos })
    // Concorrência: UPDATE condicional na versão lida pelo cliente; entregas já criadas guardam snapshot e não são tocadas.
    // UPDATE condicional que já devolve a linha recém salva (atômico; sem releitura que poderia ver a edição seguinte).
    // Primeira ativação IN_APP (flag global já validada acima) liga o opt-in do tenant na mesma transação; é sticky.
    const [salva] = await prisma.$transaction(async (tx) => {
      const linhas = await tx.reguaFeedbackRegra.updateManyAndReturn({
        where: { id: atual.id, tenant_id: tenantId, versao },
        data: { ...dadosDe(config), versao: { increment: 1 } },
        select: COLUNAS,
      })
      if (linhas.length && config.status === 'ATIVA' && config.canal === 'IN_APP') {
        await tx.tenant.updateMany({ where: { id: tenantId, regua_feedback_optin: false }, data: { regua_feedback_optin: true } })
      }
      return linhas
    })
    if (!salva) return res.status(409).json(CONFLITO)
    res.json(salva)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar regra.' })
  }
}
