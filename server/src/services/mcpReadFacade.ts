import { createHmac, timingSafeEqual } from 'node:crypto'
import { possuiNivelMinimo } from '../lib/permissoesModulo'

export const MCP_SCOPES = [
  'userpulse:connection:read',
  'userpulse:campaigns:read',
  'userpulse:campaigns:metrics:read',
] as const

export type McpScope = typeof MCP_SCOPES[number]
export type CampanhaStatusMcp = 'RASCUNHO' | 'ATIVA' | 'INATIVA'

const CONTEXTO_VALIDADO = Symbol('contexto-oauth-mcp-validado')
const CURSOR_TTL_MS = 15 * 60 * 1000
const MAX_CURSOR_LENGTH = 2048
const MAX_DATE_RANGE_MS = 366 * 24 * 60 * 60 * 1000

/**
 * Contexto interno produzido somente depois de validar OAuth no backend.
 * Não o construir com argumentos MCP, headers arbitrários ou tenant_id.
 * O `sub`/adminUserId é usado para recarregar estado e tenant atuais do DB.
 */
export type ContextoMcpValidado = Readonly<{
  adminUserId: string
  scopes: readonly McpScope[]
  [CONTEXTO_VALIDADO]: true
}>

export interface AdminMcpAtual {
  id: string
  ativo: boolean
  role: 'ADMIN' | 'EDITOR' | 'VIEWER' | 'SUPER_ADMIN'
  tenantId: string
  permissoesPersonalizadas: boolean
  permissoes: Array<{
    modulo: 'CAMPANHAS' | 'TOURS' | 'JORNADAS' | 'CONFIGURACOES'
    nivel: 'NENHUM' | 'VISUALIZAR' | 'GERENCIAR'
  }>
  /** Resultado da policy requireAcessoOperacional calculado pelo backend. */
  acessoOperacional: boolean
}

export interface CampanhaMcpLinha {
  id: string
  /** Só vem quando a consulta pede o nome (opt-in do piloto). Texto livre do time: pode conter PII digitada. */
  nome_interno?: string
  status: CampanhaStatusMcp
  data_inicio: Date | null
  data_fim: Date | null
  feedback_habilitado: boolean
  criado_em: Date
}

export interface CampanhaMcpIndicadoresConfig {
  id: string
  feedback_habilitado: boolean
  tipo_avaliacao_feedback: string
}

export interface AgregadoCampanhaMcp {
  visualizacoes: number
  cliquesCta: number
  confirmacoesLeitura: number
  respostasNpsPorNota: Partial<Record<number, number>>
}

export interface FeedbackNpsMcp {
  disponibilidade: 'disponivel' | 'nao_aplicavel'
  respostas?: number
  media?: number | null
  nps?: number | null
  distribuicao?: Record<string, number>
}

export interface McpReadRepository {
  buscarAdminAtual(adminUserId: string): Promise<AdminMcpAtual | null>
  listarCampanhasTenant(args: {
    tenantId: string
    status?: CampanhaStatusMcp
    take: number
    depoisDe?: { criadoEm: Date; id: string }
    incluirNome?: true
  }): Promise<CampanhaMcpLinha[]>
  buscarCampanhaTenant(campaignId: string, tenantId: string): Promise<CampanhaMcpIndicadoresConfig | null>
  agregarIndicadoresCampanha(args: {
    campaignId: string
    tenantId: string
    inicio: Date
    fim: Date
    excluirSuperUsuario: true
  }): Promise<AgregadoCampanhaMcp>
}

export class McpReadError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'McpReadError'
    this.code = code
  }
}

/**
 * Ponte a ser chamada pelo middleware OAuth futuro após validar issuer,
 * assinatura, audience, validade e scopes. Esta função não valida token nem
 * deve receber claims diretamente de tool arguments.
 */
export function contextoMcpDeClaimsOAuthValidadas(input: {
  sub: unknown
  scopes: unknown
}): ContextoMcpValidado {
  if (typeof input.sub !== 'string' || !input.sub.trim() || !Array.isArray(input.scopes)) {
    throw new McpReadError('UNAUTHENTICATED', 'Identidade MCP inválida.')
  }
  const scopes = input.scopes.filter((scope): scope is McpScope =>
    typeof scope === 'string' && MCP_SCOPES.includes(scope as McpScope),
  )
  return Object.freeze({
    adminUserId: input.sub,
    scopes: Object.freeze([...new Set(scopes)]),
    [CONTEXTO_VALIDADO]: true as const,
  })
}

function assertContext(contexto: ContextoMcpValidado | null | undefined): asserts contexto is ContextoMcpValidado {
  if (!contexto || contexto[CONTEXTO_VALIDADO] !== true) {
    throw new McpReadError('UNAUTHENTICATED', 'Contexto de identidade MCP não validado.')
  }
}

function requireScope(contexto: ContextoMcpValidado, scope: McpScope): void {
  if (!contexto.scopes.includes(scope)) {
    throw new McpReadError('INSUFFICIENT_SCOPE', 'A conexão não tem o escopo necessário.')
  }
}

function getReadPrincipal(admin: AdminMcpAtual | null): AdminMcpAtual {
  if (!admin || !admin.ativo) throw new McpReadError('UNAUTHENTICATED', 'Identidade administrativa indisponível.')
  if (!admin.acessoOperacional && admin.role !== 'SUPER_ADMIN') {
    throw new McpReadError('OPERATIONAL_ACCESS_BLOCKED', 'A conta não tem acesso operacional às campanhas.')
  }
  const sujeito = {
    role: admin.role,
    permissoes_personalizadas: admin.permissoesPersonalizadas,
    permissoes: admin.permissoes,
  } as Parameters<typeof possuiNivelMinimo>[0]
  if (!possuiNivelMinimo(sujeito, 'CAMPANHAS', 'VISUALIZAR')) {
    throw new McpReadError('FORBIDDEN', 'A identidade não tem permissão para visualizar campanhas.')
  }
  return admin
}

function exactObject(value: unknown, allowed: readonly string[], label: string): Record<string, unknown> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new McpReadError('INVALID_ARGUMENT', `${label} deve ser um objeto.`)
  }
  const args = value as Record<string, unknown>
  if (Object.keys(args).some((key) => !allowed.includes(key))) {
    throw new McpReadError('INVALID_ARGUMENT', `${label} contém propriedade não suportada.`)
  }
  return args
}

function isRfc3339(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/.exec(value)
  if (!match) return false
  const [, year, month, day, hour, minute, second, , offsetHour, offsetMinute] = match
  const y = Number(year)
  const m = Number(month)
  const d = Number(day)
  const leapYear = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth[m - 1]
    || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59
    || (offsetHour !== undefined && (Number(offsetHour) > 23 || Number(offsetMinute) > 59))) return false
  return Number.isFinite(new Date(value).getTime())
}

function resolveRange(args: Record<string, unknown>, now: Date): { inicio: Date; fim: Date } {
  const fim = args.fim === undefined ? new Date(now) : isRfc3339(args.fim) ? new Date(args.fim) : null
  if (!fim) throw new McpReadError('INVALID_ARGUMENT', 'fim deve ser RFC3339 com timezone.')
  const inicio = args.inicio === undefined
    ? new Date(fim.getTime() - 30 * 24 * 60 * 60 * 1000)
    : isRfc3339(args.inicio) ? new Date(args.inicio) : null
  if (!inicio) throw new McpReadError('INVALID_ARGUMENT', 'inicio deve ser RFC3339 com timezone.')
  if (inicio.getTime() > fim.getTime()) throw new McpReadError('INVALID_ARGUMENT', 'inicio deve ser anterior ou igual a fim.')
  if (fim.getTime() > now.getTime()) throw new McpReadError('INVALID_ARGUMENT', 'fim não pode estar no futuro.')
  if (fim.getTime() - inicio.getTime() > MAX_DATE_RANGE_MS) {
    throw new McpReadError('INVALID_ARGUMENT', 'O período máximo é de 366 dias.')
  }
  return { inicio, fim }
}

function buildCursorCodec(secret: Uint8Array, clock: () => number) {
  if (!(secret instanceof Uint8Array) || secret.byteLength < 32) {
    throw new Error('A chave de assinatura de cursor deve ter pelo menos 32 bytes.')
  }

  return {
    identityBinding(adminUserId: string, tenantId: string): string {
      return createHmac('sha256', secret).update(`${adminUserId}:${tenantId}`).digest('base64url')
    },
    encode(payload: Record<string, unknown>): string {
      const body = Buffer.from(JSON.stringify({ ...payload, exp: clock() + CURSOR_TTL_MS })).toString('base64url')
      const signature = createHmac('sha256', secret).update(body).digest('base64url')
      return `${body}.${signature}`
    },
    decode(cursor: unknown): Record<string, unknown> {
      if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) {
        throw new McpReadError('INVALID_CURSOR', 'Cursor inválido.')
      }
      const [body, signature, extra] = cursor.split('.')
      if (!body || !signature || extra !== undefined) throw new McpReadError('INVALID_CURSOR', 'Cursor inválido.')
      const expected = createHmac('sha256', secret).update(body).digest()
      let supplied: Buffer
      try { supplied = Buffer.from(signature, 'base64url') } catch { throw new McpReadError('INVALID_CURSOR', 'Cursor inválido.') }
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw new McpReadError('INVALID_CURSOR', 'Cursor inválido.')
      }
      let parsed: Record<string, unknown>
      try { parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch {
        throw new McpReadError('INVALID_CURSOR', 'Cursor inválido.')
      }
      if (!parsed || typeof parsed !== 'object' || typeof parsed.exp !== 'number' || parsed.exp <= clock()) {
        throw new McpReadError('INVALID_CURSOR', 'Cursor inválido ou expirado.')
      }
      return parsed
    },
  }
}

function assertNonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Agregado inválido: ${label}.`)
  return value
}

export function criarMcpReadFacade(
  repository: McpReadRepository,
  options: { cursorSecret: Uint8Array; now?: () => Date; incluirNomeCampanha?: boolean },
) {
  const incluirNome = options.incluirNomeCampanha === true
  const clock = options.now ?? (() => new Date())
  const cursor = buildCursorCodec(options.cursorSecret, () => clock().getTime())

  async function principalComAcesso(contexto: ContextoMcpValidado, scope: McpScope): Promise<AdminMcpAtual> {
    assertContext(contexto)
    requireScope(contexto, scope)
    const snapshot = await repository.buscarAdminAtual(contexto.adminUserId)
    return getReadPrincipal(snapshot)
  }

  return Object.freeze({
    /** Lido pelo adapter de tools para anunciar o schema correspondente. */
    incluiNomeCampanha: incluirNome,

    async consultarConexao(contexto: ContextoMcpValidado) {
      assertContext(contexto)
      requireScope(contexto, 'userpulse:connection:read')
      const admin = await repository.buscarAdminAtual(contexto.adminUserId)
      if (!admin || !admin.ativo) throw new McpReadError('UNAUTHENTICATED', 'Identidade administrativa indisponível.')
      const ferramentas = ['consultar_conexao']
      const podeOperar = admin.acessoOperacional || admin.role === 'SUPER_ADMIN'
      const sujeito = {
        role: admin.role,
        permissoes_personalizadas: admin.permissoesPersonalizadas,
        permissoes: admin.permissoes,
      } as Parameters<typeof possuiNivelMinimo>[0]
      if (podeOperar && possuiNivelMinimo(sujeito, 'CAMPANHAS', 'VISUALIZAR')) {
        if (contexto.scopes.includes('userpulse:campaigns:read')) ferramentas.push('listar_campanhas')
        if (contexto.scopes.includes('userpulse:campaigns:metrics:read')) ferramentas.push('consultar_indicadores_campanha')
      }
      return { conectada: true, modo: 'somente_leitura' as const, ferramentas_disponiveis: ferramentas }
    },

    async listarCampanhas(contexto: ContextoMcpValidado, rawArgs: unknown = {}) {
      const args = exactObject(rawArgs, ['status', 'page_size', 'cursor'], 'arguments')
      const admin = await principalComAcesso(contexto, 'userpulse:campaigns:read')
      const status = args.status
      if (status !== undefined && !['RASCUNHO', 'ATIVA', 'INATIVA'].includes(String(status))) {
        throw new McpReadError('INVALID_ARGUMENT', 'status deve ser RASCUNHO, ATIVA ou INATIVA.')
      }
      const pageSize = args.page_size === undefined ? 20 : args.page_size
      if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
        throw new McpReadError('INVALID_ARGUMENT', 'page_size deve ser um inteiro entre 1 e 50.')
      }

      let depoisDe: { criadoEm: Date; id: string } | undefined
      if (args.cursor !== undefined) {
        const payload = cursor.decode(args.cursor)
        if (payload.v !== 1 || payload.identityBinding !== cursor.identityBinding(admin.id, admin.tenantId)
          || payload.status !== (status ?? null) || payload.pageSize !== pageSize
          || typeof payload.criadoEm !== 'string' || !isRfc3339(payload.criadoEm)
          || typeof payload.id !== 'string') {
          throw new McpReadError('INVALID_CURSOR', 'Cursor inválido para esta identidade ou consulta.')
        }
        depoisDe = { criadoEm: new Date(payload.criadoEm), id: payload.id }
      }

      const rows = await repository.listarCampanhasTenant({
        tenantId: admin.tenantId,
        ...(status ? { status: status as CampanhaStatusMcp } : {}),
        take: pageSize + 1,
        ...(depoisDe ? { depoisDe } : {}),
        ...(incluirNome ? { incluirNome: true as const } : {}),
      })
      const hasMore = rows.length > pageSize
      const page = rows.slice(0, pageSize)
      const last = page[page.length - 1]
      const nextCursor = hasMore && last
        ? cursor.encode({ v: 1, identityBinding: cursor.identityBinding(admin.id, admin.tenantId), status: status ?? null, pageSize,
          criadoEm: last.criado_em.toISOString(), id: last.id })
        : null
      return {
        items: page.map((row) => ({
          campaign_id: row.id,
          ...(incluirNome ? { nome: row.nome_interno ?? '' } : {}),
          status: row.status,
          data_inicio: row.data_inicio?.toISOString() ?? null,
          data_fim: row.data_fim?.toISOString() ?? null,
          feedback_habilitado: row.feedback_habilitado,
          criado_em: row.criado_em.toISOString(),
        })),
        page_size: pageSize,
        has_more: hasMore,
        next_cursor: nextCursor,
      }
    },

    async consultarIndicadoresCampanha(contexto: ContextoMcpValidado, rawArgs: unknown, now = clock()) {
      const args = exactObject(rawArgs, ['campaign_id', 'inicio', 'fim'], 'arguments')
      const admin = await principalComAcesso(contexto, 'userpulse:campaigns:metrics:read')
      if (typeof args.campaign_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(args.campaign_id)) {
        throw new McpReadError('INVALID_ARGUMENT', 'campaign_id deve ser um UUID válido.')
      }
      const { inicio, fim } = resolveRange(args, now)
      const campanha = await repository.buscarCampanhaTenant(args.campaign_id, admin.tenantId)
      if (!campanha) throw new McpReadError('RESOURCE_NOT_FOUND', 'Campanha não encontrada.')
      const agregado = await repository.agregarIndicadoresCampanha({
        campaignId: campanha.id,
        tenantId: admin.tenantId,
        inicio,
        fim,
        excluirSuperUsuario: true,
      })
      const visualizacoes = assertNonNegativeInteger(agregado.visualizacoes, 'visualizacoes')
      const cliques = assertNonNegativeInteger(agregado.cliquesCta, 'cliquesCta')
      const confirmacoes = assertNonNegativeInteger(agregado.confirmacoesLeitura, 'confirmacoesLeitura')
      const npsAplicavel = campanha.feedback_habilitado && campanha.tipo_avaliacao_feedback === 'nps'
      let feedbackNps: FeedbackNpsMcp = { disponibilidade: 'nao_aplicavel' }
      if (npsAplicavel) {
        const distribuicao = Object.fromEntries(Array.from({ length: 11 }, (_, score) => [String(score), 0])) as Record<string, number>
        for (const [rawNota, rawCount] of Object.entries(agregado.respostasNpsPorNota)) {
          const nota = Number(rawNota)
          const quantidade = assertNonNegativeInteger(rawCount ?? 0, `nota_${rawNota}`)
          if (!Number.isInteger(nota) || nota < 0 || nota > 10) throw new Error('Agregado NPS fora da faixa permitida.')
          distribuicao[String(nota)] = quantidade
        }
        const respostas = Object.values(distribuicao).reduce((sum, count) => sum + count, 0)
        const totalPontos = Object.entries(distribuicao).reduce((sum, [nota, count]) => sum + Number(nota) * count, 0)
        const detratores = Object.entries(distribuicao).filter(([nota]) => Number(nota) <= 6).reduce((sum, [, count]) => sum + count, 0)
        const promotores = Object.entries(distribuicao).filter(([nota]) => Number(nota) >= 9).reduce((sum, [, count]) => sum + count, 0)
        feedbackNps = {
          disponibilidade: 'disponivel',
          respostas,
          media: respostas > 0 ? Math.round((totalPontos / respostas) * 10) / 10 : null,
          nps: respostas > 0 ? Math.round(((promotores - detratores) / respostas) * 1000) / 10 : null,
          distribuicao,
        }
      }
      return {
        campaign_id: campanha.id,
        periodo: { inicio: inicio.toISOString(), fim: fim.toISOString(), timezone_relatorio: 'America/Sao_Paulo' as const },
        visualizacoes_registradas: visualizacoes,
        cliques_cta: cliques,
        taxa_clique_pct: visualizacoes > 0 ? Math.round((cliques / visualizacoes) * 1000) / 10 : null,
        confirmacoes_leitura: confirmacoes,
        feedback_nps: feedbackNps,
      }
    },
  })
}
