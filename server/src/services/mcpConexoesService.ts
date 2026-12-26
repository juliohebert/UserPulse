/**
 * MCP-REMOTO-01B — conexões do PRÓPRIO usuário. Conta e tenant vêm sempre da sessão, nunca de entrada do cliente.
 * Listar exige o tenant do piloto (papel atual não importa: o dono rebaixado continua vendo para revogar).
 * Revogar exige só ser o dono. Nada aqui devolve payload, token ou hash de conta.
 */
import { revogarGrantOidcProprio, type ConfigOidcProprio, type ResultadoRevogacaoGrant } from './mcpOidcGrantService'
import type { LinhaGrantConta } from './mcpOidcPrismaAdapter'
import { adminElegivelMcp, grantAnteriorATrocaDeSenha, type AdminPilotoMcp } from './mcpRemotoElegibilidade'

export const LIMITE_PADRAO_CONEXOES = 20
export const LIMITE_MAX_CONEXOES = 50
export const NOME_CLIENTE_MCP = 'Claude Code'

export interface ConexaoMcp {
  /** Id do Grant: serve só para revogar (não emite nem autentica nada). */
  id: string
  cliente: string
  escopos: string[]
  criada_em: string
  expira_em: string
  /** `bloqueada`: o acesso atual do usuário não permite uso (volta se restaurado). `invalidada`: anterior à troca de senha. */
  estado: 'ativa' | 'bloqueada' | 'invalidada'
  revogavel: true
}

/** Dados públicos para configurar o cliente MCP. */
export interface InstrucoesMcp {
  url: string
  client_id: string
  porta: number
  redirect_uri: string
}

export class CursorConexoesInvalidoError extends Error {
  constructor() { super('cursor inválido'); this.name = 'CursorConexoesInvalidoError' }
}

const CURSOR = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)\|([0-9a-f]{64})$/

/** O formato não basta: 30/02 ou 25h chegariam ao SQL e virariam 503. */
function dataRealDoCursor(valor: string): boolean {
  const iso = valor.slice(0, 19).replace(' ', 'T')
  const d = new Date(`${iso}Z`)
  return !valor.startsWith('0000') && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso)
}

export function criarServicoConexoesMcp(deps: {
  armazenamento: { listarGrantsDaConta(accountId: string, limite: number, depoisDe?: { criado: string; idHash: string }): Promise<LinhaGrantConta[]> }
  oidc: ConfigOidcProprio
  tenantId: string
  carregarAdmin: (adminUserId: string) => Promise<AdminPilotoMcp | null>
  agora?: () => number
  instrucoes?: InstrucoesMcp
}) {
  const agora = deps.agora ?? Date.now
  return {
    tenantPiloto: (tenantId: string) => tenantId === deps.tenantId,

    /** Instruções de conexão só para quem pode autorizar; usa o admin já carregado pela sessão (sem consulta). */
    instrucoesPara: (admin: Parameters<typeof adminElegivelMcp>[0]): InstrucoesMcp | null =>
      (deps.instrucoes && adminElegivelMcp(admin, deps.tenantId) ? deps.instrucoes : null),

    async listar(adminId: string, opcoes: { limite?: number; cursor?: string } = {}) {
      const limite = opcoes.limite ?? LIMITE_PADRAO_CONEXOES
      let depoisDe: { criado: string; idHash: string } | undefined
      if (opcoes.cursor !== undefined) {
        const m = opcoes.cursor.length <= 200 ? CURSOR.exec(Buffer.from(opcoes.cursor, 'base64url').toString('utf8')) : null
        if (!m || !dataRealDoCursor(m[1])) throw new CursorConexoesInvalidoError()
        depoisDe = { criado: m[1], idHash: m[2] }
      }
      const admin = await deps.carregarAdmin(adminId)
      if (!admin || admin.tenant_id !== deps.tenantId) return { itens: [] as ConexaoMcp[], proximo_cursor: null }

      const linhas = await deps.armazenamento.listarGrantsDaConta(adminId, limite + 1, depoisDe)
      const pagina = linhas.slice(0, limite)
      const elegivel = adminElegivelMcp(admin, deps.tenantId)
      const itens = pagina.flatMap<ConexaoMcp>(({ payload: p }) => {
        const escopos = (p.resources as Record<string, unknown> | undefined)?.[deps.oidc.recurso]
        if (p.accountId !== adminId || p.clientId !== deps.oidc.clientId || typeof p.jti !== 'string'
          || typeof p.iat !== 'number' || typeof p.exp !== 'number' || p.exp * 1000 <= agora()
          || typeof escopos !== 'string' || !escopos) return []
        return [{
          id: p.jti,
          cliente: NOME_CLIENTE_MCP,
          escopos: escopos.split(' ').filter(Boolean),
          criada_em: new Date(p.iat * 1000).toISOString(),
          expira_em: new Date(p.exp * 1000).toISOString(),
          estado: grantAnteriorATrocaDeSenha(p.iat, admin.senha_alterada_em) ? 'invalidada' : elegivel ? 'ativa' : 'bloqueada',
          revogavel: true,
        }]
      })
      // Posição pela última linha LIDA (mesmo que filtrada): a página pode vir menor, nunca repete nem pula.
      const ultima = pagina[pagina.length - 1]
      const proximo_cursor = linhas.length > limite && ultima ? Buffer.from(`${ultima.criado}|${ultima.idHash}`).toString('base64url') : null
      return { itens, proximo_cursor }
    },

    /** Grant alheio, expirado ou inexistente: indistinguíveis. */
    revogar: (adminId: string, grantId: string): Promise<ResultadoRevogacaoGrant> => revogarGrantOidcProprio(deps.oidc, { adminId }, grantId),
  }
}

export type ServicoConexoesMcp = ReturnType<typeof criarServicoConexoesMcp>
