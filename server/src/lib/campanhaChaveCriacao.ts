import { createHash } from 'node:crypto'

// CONS-04A — chave de criação (`chave_criacao`) de criar/duplicar campanha: formato, hash do pedido e o 409.
// A consulta e a gravação ficam em lib/campanhaCadastro, sob o lock do tenant.

export const CODIGO_CHAVE_REUTILIZADA = 'CHAVE_CRIACAO_REUTILIZADA'
export const MENSAGEM_CHAVE_REUTILIZADA = 'Esta chave de criação já foi usada em outro pedido. Confira a lista de campanhas antes de tentar novamente.'
export const MENSAGEM_CHAVE_INVALIDA = 'chave_criacao deve ser um UUID.'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ChaveCriacao = { chave: string; hash: string }

// Serialização com chaves de objeto ordenadas: a ordem dos campos no JSON não muda o hash (a das listas, sim).
function serializarEstavel(valor: unknown): string {
  return JSON.stringify(valor, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
}

// `corpo` é o original da requisição: precisa ser lido antes de qualquer mutação. Sem `chave_criacao` devolve
// `pedido: undefined` (fluxo legado).
export function lerChaveCriacao(
  corpo: unknown,
  identidade: { operacao: 'criar' | 'duplicar'; usuarioId: string; origemId?: string },
): { invalida: true } | { invalida: false; pedido?: ChaveCriacao } {
  const { chave_criacao: chave, ...resto } = (corpo ?? {}) as Record<string, unknown>
  if (chave === undefined) return { invalida: false }
  if (typeof chave !== 'string' || !UUID.test(chave)) return { invalida: true }
  const hash = createHash('sha256')
    .update(serializarEstavel([identidade.operacao, identidade.usuarioId, identidade.origemId ?? null, resto]))
    .digest('hex')
  return { invalida: false, pedido: { chave: chave.toLowerCase(), hash } }
}
