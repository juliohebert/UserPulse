// Clamp de ?page=&pageSize= das listagens: page mínimo 1, itens por página entre 1 e 100 (padrão 10).
export function normalizarPaginacao(page: unknown, perPage: unknown): { page: number; perPage: number } {
  const pageNum = Math.max(1, Math.trunc(Number(page)) || 1)
  const perPageNum = Math.min(100, Math.max(1, Math.trunc(Number(perPage)) || 10))
  return { page: pageNum, perPage: perPageNum }
}
