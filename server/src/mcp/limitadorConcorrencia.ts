import { exigirInteiroPositivo } from './validacaoLimites'

/**
 * Limita execuções simultâneas (global e por chave). O slot só é liberado quando a
 * operação subjacente TERMINA, não quando o timeout responde ao cliente: assim
 * consultas lentas que continuam no banco não se acumulam sem limite.
 */
export function criarLimitadorConcorrencia(opcoes: { global: number; porChave: number }) {
  exigirInteiroPositivo(opcoes?.global, 'limite global de concorrência')
  exigirInteiroPositivo(opcoes?.porChave, 'limite de concorrência por chave')
  let emVoo = 0
  const porChave = new Map<string, number>()
  return {
    /** Retorna a função de liberação, ou null se o limite foi atingido. */
    tentar(chave: string): (() => void) | null {
      const atual = porChave.get(chave) ?? 0
      if (emVoo >= opcoes.global || atual >= opcoes.porChave) return null
      emVoo += 1
      porChave.set(chave, atual + 1)
      let liberado = false
      return () => {
        if (liberado) return
        liberado = true
        emVoo -= 1
        const n = (porChave.get(chave) ?? 1) - 1
        if (n <= 0) porChave.delete(chave); else porChave.set(chave, n)
      }
    },
    emVoo: () => emVoo,
  }
}
export type LimitadorConcorrencia = ReturnType<typeof criarLimitadorConcorrencia>
