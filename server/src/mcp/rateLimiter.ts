import { exigirInteiroPositivo } from './validacaoLimites'

/** Janela fixa em memória (por processo). Suficiente para a base; produção multi-instância exige store compartilhado. */
export function criarRateLimiter(opcoes: { limite: number; janelaMs: number; maxChaves?: number; agora?: () => number }) {
  exigirInteiroPositivo(opcoes?.limite, 'limite de requisições')
  exigirInteiroPositivo(opcoes?.janelaMs, 'janela do rate limit (ms)')
  if (opcoes.maxChaves !== undefined) exigirInteiroPositivo(opcoes.maxChaves, 'máximo de chaves do rate limit')
  const agora = opcoes.agora ?? Date.now
  const maxChaves = opcoes.maxChaves ?? 10_000
  const janelas = new Map<string, { inicio: number; n: number }>()
  return {
    /** Retorna segundos para retry se excedeu; null se permitido. */
    consumir(chave: string): number | null {
      const t = agora()
      let j = janelas.get(chave)
      if (!j || t - j.inicio >= opcoes.janelaMs) {
        if (!j && janelas.size >= maxChaves) {
          for (const [k, v] of janelas) if (t - v.inicio >= opcoes.janelaMs) janelas.delete(k)
          if (janelas.size >= maxChaves) return Math.ceil(opcoes.janelaMs / 1000) // saturado: falha fechada
        }
        j = { inicio: t, n: 0 }
        janelas.set(chave, j)
      }
      j.n += 1
      return j.n > opcoes.limite ? Math.max(1, Math.ceil((j.inicio + opcoes.janelaMs - t) / 1000)) : null
    },
  }
}
export type RateLimiter = ReturnType<typeof criarRateLimiter>
