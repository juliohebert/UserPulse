import { randomBytes } from 'node:crypto'
import { lerChaveCriacao, type ChaveCriacao } from './campanhaChaveCriacao'

// UX-SUP-01A — regras puras do suporte do painel (sem Prisma/IO). Texto é sempre puro: nada é interpretado, convertido
// em link nem sanitizado aqui; quem renderiza deve tratá-lo como texto.
export const CATEGORIAS = ['ERRO', 'DUVIDA', 'SUGESTAO'] as const
export const STATUS = ['ABERTO', 'EM_ATENDIMENTO', 'AGUARDANDO_CLIENTE', 'RESOLVIDO'] as const
export const PRIORIDADES = ['BAIXA', 'NORMAL', 'ALTA'] as const
export type Categoria = (typeof CATEGORIAS)[number]
export type Status = (typeof STATUS)[number]
export type Prioridade = (typeof PRIORIDADES)[number]
export type Lado = 'CLIENTE' | 'SAAS'

export const ASSUNTO_MAX = 120
export const TEXTO_MAX = 5_000
export const NOME_EQUIPE = 'Equipe UserPulse'

export const pertence = <T extends string>(lista: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (lista as readonly string[]).includes(v)

/** Texto obrigatório, aparado. NUL é recusado (o PostgreSQL não grava); assunto é de uma linha só. */
export function lerTexto(valor: unknown, max: number, umaLinha = false): string | null {
  if (typeof valor !== 'string') return null
  const v = valor.trim()
  if (!v || v.length > max || v.includes('\u0000') || (umaLinha && /[\r\n]/.test(v))) return null
  return v
}

/** 48 bits aleatórios: não revela volume. A unicidade é do banco; o chamador repete em caso de colisão. */
export function gerarProtocolo(): string {
  return `SUP-${randomBytes(6).toString('hex').toUpperCase()}`
}

/** Chave obrigatória (UUID). O hash amarra operação, usuário, objeto (chamado) e os campos já normalizados. */
export function lerPedido(chave: unknown, usuarioId: string, campos: Record<string, string>, chamadoId?: string): ChaveCriacao | null {
  const r = lerChaveCriacao({ ...campos, chave_criacao: chave }, { operacao: 'criar', usuarioId, origemId: chamadoId })
  return r.invalida ? null : r.pedido ?? null
}

/** Resposta do cliente reabre o chamado que aguardava por ele ou já estava resolvido; nos demais o status não muda. */
export function statusAposRespostaDoCliente(atual: Status): Status {
  return atual === 'AGUARDANDO_CLIENTE' || atual === 'RESOLVIDO' ? 'EM_ATENDIMENTO' : atual
}

export interface LinhaChamado {
  id: string; protocolo: string; assunto: string; categoria: Categoria; status: Status; prioridade: Prioridade
  criado_em: Date; atualizado_em: Date
}

// Allowlist do cliente. `atualizado_em` fica de fora de propósito: ele também avança quando só a prioridade muda.
export function chamadoDoCliente(c: LinhaChamado) {
  return { id: c.id, protocolo: c.protocolo, assunto: c.assunto, categoria: c.categoria, status: c.status, criado_em: c.criado_em }
}

export function chamadoDoAtendente(c: LinhaChamado & {
  autor: { id: string; nome: string; email: string; ativo: boolean; tenant: { id: string; codigo: number; nome: string } }
}) {
  const { tenant, ...autor } = c.autor
  return { ...chamadoDoCliente(c), prioridade: c.prioridade, atualizado_em: c.atualizado_em, cliente: tenant, autor }
}

export interface LinhaEvento {
  id: string; tipo: 'MENSAGEM' | 'STATUS' | 'PRIORIDADE'; lado: Lado; texto: string | null; de: string | null; para: string | null
  criado_em: Date
}

const eventoBase = (e: LinhaEvento) => ({
  id: e.id, tipo: e.tipo, lado: e.lado, texto: e.texto, de: e.de, para: e.para, criado_em: e.criado_em,
})

/** Visão do cliente: nunca carrega identidade do atendente. Eventos PRIORIDADE são excluídos na consulta. */
export function eventoDoCliente(e: LinhaEvento) {
  return { ...eventoBase(e), autor: e.lado === 'SAAS' ? NOME_EQUIPE : 'Você' }
}

export function eventoDoAtendente(e: LinhaEvento & { autor: { id: string; nome: string; email: string } }) {
  return { ...eventoBase(e), autor: { id: e.autor.id, nome: e.autor.nome, email: e.autor.email } }
}
