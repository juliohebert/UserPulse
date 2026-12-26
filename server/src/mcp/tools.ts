import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import { McpReadError, type ContextoMcpValidado, type criarMcpReadFacade } from '../services/mcpReadFacade'
import type { LimitadorConcorrencia } from './limitadorConcorrencia'

export type McpReadFacade = ReturnType<typeof criarMcpReadFacade>

export const SERVER_INFO = Object.freeze({ name: 'userpulse-mcp', version: '0.1.0' })
const INSTRUCTIONS = 'UserPulse MCP (somente leitura). Retorna apenas métricas agregadas das campanhas do tenant do usuário autenticado; nunca dados pessoais.'
const READ_ONLY = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
const TIMEOUT_TOOL_MS = 10_000

export interface OpcoesExecucaoTool {
  timeoutMs?: number
  limitador?: LimitadorConcorrencia
  /** Pseudônimo do principal (chave do limite de concorrência). */
  chaveConcorrencia?: string
}

const statusSchema = z.enum(['RASCUNHO', 'ATIVA', 'INATIVA'])
const dateTimeSchema = z.string().datetime({ offset: true })
const connectionOutput = z.object({
  conectada: z.boolean(),
  modo: z.literal('somente_leitura'),
  ferramentas_disponiveis: z.array(z.string()),
}).strict()
const campaignOutput = z.object({
  campaign_id: z.string().uuid(),
  status: statusSchema,
  data_inicio: dateTimeSchema.nullable(),
  data_fim: dateTimeSchema.nullable(),
  feedback_habilitado: z.boolean(),
  criado_em: dateTimeSchema,
}).strict()
const listOutput = z.object({
  items: z.array(campaignOutput),
  page_size: z.number().int(),
  has_more: z.boolean(),
  next_cursor: z.string().nullable(),
}).strict()
/** Só para a fachada com opt-in de nome (piloto remoto). */
const listOutputComNome = listOutput.extend({ items: z.array(campaignOutput.extend({ nome: z.string() }).strict()) }).strict()
const AVISO_NOME = ' O nome da campanha é texto livre escrito pelo time e pode conter dados pessoais.'
const distribuicao = z.object(Object.fromEntries(
  Array.from({ length: 11 }, (_, n) => [String(n), z.number().int().nonnegative()]),
)).strict()
const feedbackNps = z.discriminatedUnion('disponibilidade', [
  z.object({ disponibilidade: z.literal('nao_aplicavel') }).strict(),
  z.object({
    disponibilidade: z.literal('disponivel'),
    respostas: z.number().int().nonnegative(),
    media: z.number().nullable(),
    nps: z.number().nullable(),
    distribuicao,
  }).strict(),
])
const indicatorsOutput = z.object({
  campaign_id: z.string().uuid(),
  periodo: z.object({ inicio: dateTimeSchema, fim: dateTimeSchema, timezone_relatorio: z.literal('America/Sao_Paulo') }).strict(),
  visualizacoes_registradas: z.number().int().nonnegative(),
  cliques_cta: z.number().int().nonnegative(),
  taxa_clique_pct: z.number().nullable(),
  confirmacoes_leitura: z.number().int().nonnegative(),
  feedback_nps: feedbackNps,
}).strict()

export interface EventoToolLog {
  tool: string
  resultado: 'ok' | 'erro'
  codigo?: string
  duracaoMs: number
}

function erroSeguro(error: unknown) {
  const codigo = error instanceof McpReadError ? error.code : 'INTERNAL_ERROR'
  const mensagem = error instanceof McpReadError ? error.message : 'Erro interno ao consultar o UserPulse.'
  return { codigo, resposta: { isError: true as const, content: [{ type: 'text' as const, text: `${codigo}: ${mensagem}` }] } }
}

async function comTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new McpReadError('TIMEOUT', 'A consulta excedeu o tempo limite.')), ms) }),
    ])
  } finally { if (timer) clearTimeout(timer) }
}

/**
 * Cria um McpServer por requisição, preso ao contexto já validado. O tenant
 * nunca aparece nos argumentos: a fachada o deriva do AdminUser atual.
 */
export function criarServidorMcp(facade: McpReadFacade, contexto: ContextoMcpValidado, onTool?: (e: EventoToolLog) => void, exec: OpcoesExecucaoTool = {}): McpServer {
  const comNome = facade.incluiNomeCampanha === true
  const server = new McpServer(SERVER_INFO, { instructions: comNome ? `${INSTRUCTIONS}${AVISO_NOME}` : INSTRUCTIONS, maxToolInputElements: 16 })

  function registrar<S extends z.ZodType>(
    nome: string,
    config: { title: string; description: string; inputSchema: S; outputSchema: z.ZodType },
    executar: (args: z.infer<S>) => Promise<unknown>,
  ) {
    server.registerTool(nome, { ...config, annotations: READ_ONLY } as never, (async (args: z.infer<S>) => {
      const inicio = Date.now()
      const liberar = exec.limitador ? exec.limitador.tentar(exec.chaveConcorrencia ?? 'global') : (() => undefined)
      if (!liberar) {
        onTool?.({ tool: nome, resultado: 'erro', codigo: 'CONCURRENCY_LIMIT', duracaoMs: 0 })
        return erroSeguro(new McpReadError('CONCURRENCY_LIMIT', 'Há consultas demais em andamento; tente novamente em instantes.')).resposta
      }
      try {
        // O slot é liberado quando a operação real termina (mesmo após timeout).
        const operacao = Promise.resolve().then(() => executar(args))
        operacao.then(liberar, liberar)
        const structuredContent = await comTimeout(operacao, exec.timeoutMs ?? TIMEOUT_TOOL_MS)
        onTool?.({ tool: nome, resultado: 'ok', duracaoMs: Date.now() - inicio })
        return { content: [{ type: 'text', text: 'Consulta concluída.' }], structuredContent, isError: false }
      } catch (error) {
        const { codigo, resposta } = erroSeguro(error)
        onTool?.({ tool: nome, resultado: 'erro', codigo, duracaoMs: Date.now() - inicio })
        return resposta
      }
    }) as never)
  }

  registrar('consultar_conexao', {
    title: 'Consultar conexão',
    description: 'Retorna o estado da conexão e as ferramentas de leitura liberadas para este usuário.',
    inputSchema: z.object({}).strict(),
    outputSchema: connectionOutput,
  }, () => facade.consultarConexao(contexto))

  registrar('listar_campanhas', {
    title: 'Listar campanhas',
    description: comNome
      ? `Lista campanhas (id, nome, status, datas, flag de feedback) do tenant do usuário autenticado, com paginação.${AVISO_NOME}`
      : 'Lista campanhas (id, status, datas, flag de feedback) do tenant do usuário autenticado, com paginação.',
    inputSchema: z.object({
      status: statusSchema.optional(),
      page_size: z.number().int().min(1).max(50).optional(),
      cursor: z.string().min(1).max(2048).optional(),
    }).strict(),
    outputSchema: comNome ? listOutputComNome : listOutput,
  }, (args) => facade.listarCampanhas(contexto, args))

  registrar('consultar_indicadores_campanha', {
    title: 'Consultar indicadores de campanha',
    description: 'Métricas agregadas de uma campanha do tenant (visualizações, cliques, confirmações, NPS agregado). Nunca retorna dados pessoais.',
    inputSchema: z.object({
      campaign_id: z.string().uuid(),
      inicio: dateTimeSchema.optional(),
      fim: dateTimeSchema.optional(),
    }).strict(),
    outputSchema: indicatorsOutput,
  }, (args) => facade.consultarIndicadoresCampanha(contexto, args))

  return server
}
