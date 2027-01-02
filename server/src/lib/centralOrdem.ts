/**
 * Ordem de exibição na Central de Ajuda. Posicionados vêm primeiro (posição crescente); o restante mantém a ordem
 * anterior, logo abaixo. Nada aqui altera publicação, visibilidade ou identidade do item.
 */
export type Direcao = 'subir' | 'descer'

/** Ordenação estável: quem não tem posição (ou empata) preserva a ordem de entrada, que é a ordem padrão. */
export function porPosicao<T>(lista: T[], posicao: (item: T) => number | null | undefined): T[] {
  return [...lista].sort((a, b) => (posicao(a) ?? Number.MAX_SAFE_INTEGER) - (posicao(b) ?? Number.MAX_SAFE_INTEGER))
}

/**
 * Troca `id` com o vizinho que o usuário viu na tela (CAS): se não são mais adjacentes nessa direção, devolve null.
 * O retorno é o prefixo a gravar (posições 1..n): cobre a troca e todos os já posicionados; o resto segue sem posição.
 */
export function mover(ids: string[], posicionados: number, id: string, vizinho: string, direcao: Direcao): string[] | null {
  const i = ids.indexOf(id)
  const j = direcao === 'subir' ? i - 1 : i + 1
  if (i < 0 || j < 0 || ids[j] !== vizinho) return null
  const nova = [...ids]
  nova[i] = vizinho
  nova[j] = id
  return nova.slice(0, Math.max(posicionados, i + 1, j + 1))
}
