import { createHash, randomBytes } from 'node:crypto'

/**
 * MCP-P04 — serviço de vínculo PRÓPRIO e revogação de vínculo (ver
 * docs/integracoes/mcp/decisoes-oauth.md). Camada de serviço: sem Prisma, sem HTTP.
 * Não está montado em nenhuma rota; o transporte futuro só pode alimentar
 * `PrincipalAutenticado` a partir da sessão UserPulse já validada (nunca do body).
 *
 * Ainda NÃO existe IdP escolhido nem provedor de prova: `VerificadorProvaIdentidade`
 * é uma porta sem implementação de produção (a escolha do IdP é decisão futura, sem
 * dependência de fornecedor pago). `EstadoVinculoStore` tem implementação real em
 * PostgreSQL (MCP-P05, services/mcpEstadoVinculoPrismaStore.ts), compartilhada entre
 * réplicas; os testes unitários usam um store em memória só como mock.
 */

/** Vem do middleware de sessão. `sessaoId` = identificador opaco da sessão UserPulse (ex.: hash do cookie). */
export interface PrincipalAutenticado { adminUserId: string; sessaoId: string }
/** `sessaoId` aqui é o HASH (sha256 hex) da sessão: o serviço nunca entrega o id bruto da sessão ao store. */
export interface EstadoVinculo { adminUserId: string; sessaoId: string; expiraEm: Date }
export interface IdentidadeExterna { issuer: string; subject: string }

export interface EstadoVinculoStore {
  salvar(hashEstado: string, estado: EstadoVinculo): Promise<void>
  /** Remove e devolve ATOMICAMENTE (uso único). null se inexistente/já consumido. */
  consumir(hashEstado: string): Promise<EstadoVinculo | null>
}

export interface VerificadorProvaIdentidade {
  /**
   * Valida a prova do IdP (assinatura, issuer, audience, expiração) E que ela carrega o
   * `nonce` informado. Retorna null se inválida. Erros de infraestrutura devem propagar.
   */
  verificar(prova: string, nonce: string): Promise<IdentidadeExterna | null>
}

export type ResultadoCriacaoVinculo = 'criado' | 'conflito' | 'revogado' | 'admin_invalido'
export type ResultadoRevogacaoVinculo = 'revogado' | 'ja_revogado' | 'nao_encontrado' | 'proibido'

export interface McpVinculoRepository {
  criarVinculoProprio(a: { adminUserId: string; issuer: string; subject: string; consentimentoEm: Date }): Promise<ResultadoCriacaoVinculo>
  revogarVinculo(a: { atorAdminUserId: string; vinculoId: string; motivo: string; agora: Date }): Promise<ResultadoRevogacaoVinculo>
}

export type CodigoErroVinculo =
  | 'entrada_invalida' | 'consentimento_requerido' | 'estado_invalido' | 'prova_invalida'
  | 'vinculo_indisponivel' | 'admin_invalido' | 'nao_encontrado' | 'proibido'

export class McpVinculoError extends Error {
  constructor(readonly codigo: CodigoErroVinculo) { super(codigo); this.name = 'McpVinculoError' }
}

export const TTL_ESTADO_VINCULO_MS = 5 * 60_000
export const TTL_MAX_ESTADO_VINCULO_MS = 15 * 60_000
const hashEstado = (estado: string) => createHash('sha256').update(estado).digest('hex')
const hashSessao = (sessaoId: string) => createHash('sha256').update(`mcp-vinculo-sessao:${sessaoId}`).digest('hex')
const texto = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

export function criarServicoMcpVinculo(deps: {
  repo: McpVinculoRepository
  estados: EstadoVinculoStore
  verificador: VerificadorProvaIdentidade
  /** Único issuer aceito (configuração do operador); prova de outro issuer é negada. */
  issuerEsperado: string
  agora?: () => Date
  ttlMs?: number
}) {
  const agora = deps.agora ?? (() => new Date())
  const ttl = deps.ttlMs ?? TTL_ESTADO_VINCULO_MS
  if (!deps.issuerEsperado) throw new Error('issuerEsperado é obrigatório')
  if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > TTL_MAX_ESTADO_VINCULO_MS) throw new Error('ttlMs deve ser inteiro positivo até 15 min')

  function validarPrincipal(p: PrincipalAutenticado) {
    if (!p || !texto(p.adminUserId, 128) || !texto(p.sessaoId, 256)) throw new McpVinculoError('entrada_invalida')
  }

  return {
    /** Gera state/nonce de uso único preso ao admin + sessão. O valor bruto só é devolvido aqui; só o hash é guardado. */
    async iniciar(principal: PrincipalAutenticado): Promise<{ state: string; expiraEm: Date }> {
      validarPrincipal(principal)
      const state = randomBytes(32).toString('base64url')
      const expiraEm = new Date(agora().getTime() + ttl)
      await deps.estados.salvar(hashEstado(state), { adminUserId: principal.adminUserId, sessaoId: hashSessao(principal.sessaoId), expiraEm })
      return { state, expiraEm }
    },

    /**
     * Conclui o vínculo do PRÓPRIO admin. Só `state`, `prova` e `consentimento` do corpo são lidos;
     * issuer/subject vêm exclusivamente do verificador, e o admin alvo é o principal.
     */
    async concluir(principal: PrincipalAutenticado, entrada: { state: unknown; prova: unknown; consentimento: unknown }): Promise<void> {
      validarPrincipal(principal)
      if (!texto(entrada?.state, 256) || !texto(entrada?.prova, 8192)) throw new McpVinculoError('entrada_invalida')
      if (entrada.consentimento !== true) throw new McpVinculoError('consentimento_requerido')

      // Consome ANTES de verificar: replay e tentativa com prova ruim queimam o state.
      const estado = await deps.estados.consumir(hashEstado(entrada.state))
      if (!estado || estado.expiraEm.getTime() <= agora().getTime()
        || estado.adminUserId !== principal.adminUserId || estado.sessaoId !== hashSessao(principal.sessaoId)) {
        throw new McpVinculoError('estado_invalido') // mesma resposta p/ ausente, replay, expirado, outro admin/sessão
      }

      const identidade = await deps.verificador.verificar(entrada.prova, entrada.state)
      if (!identidade || !texto(identidade.issuer, 2048) || !texto(identidade.subject, 512) || identidade.issuer !== deps.issuerEsperado) {
        throw new McpVinculoError('prova_invalida')
      }

      const r = await deps.repo.criarVinculoProprio({ adminUserId: principal.adminUserId, issuer: identidade.issuer, subject: identidade.subject, consentimentoEm: agora() })
      if (r === 'admin_invalido') throw new McpVinculoError('admin_invalido')
      if (r !== 'criado') throw new McpVinculoError('vinculo_indisponivel') // conflito/revogado: sem reativação, sem vazar quem detém o subject
    },

    /** Revoga (idempotente). `vinculoId` é só seletor: a autoridade é checada no banco (tenant + dono/ADMIN). */
    async revogar(principal: PrincipalAutenticado, entrada: { vinculoId: unknown; motivo?: unknown }): Promise<'revogado' | 'ja_revogado'> {
      validarPrincipal(principal)
      if (!texto(entrada?.vinculoId, 128)) throw new McpVinculoError('entrada_invalida')
      const motivo = texto(entrada.motivo, 200) ? entrada.motivo : 'revogado_pelo_admin'
      const r = await deps.repo.revogarVinculo({ atorAdminUserId: principal.adminUserId, vinculoId: entrada.vinculoId, motivo, agora: agora() })
      if (r === 'nao_encontrado') throw new McpVinculoError('nao_encontrado')
      if (r === 'proibido') throw new McpVinculoError('proibido')
      return r
    },
  }
}
