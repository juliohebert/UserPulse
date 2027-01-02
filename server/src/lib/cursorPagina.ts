/** Cursor opaco (data ISO + id) para paginação estável por (data desc, id desc). Malformado → 'invalido' (400, nunca 500). */
export const PAGINA_MAX = 50

/**
 * `vinculo` (opcional) amarra o cursor à consulta que o gerou; sem ele o formato é o de sempre. `ordem` só existe quando
 * o último item da página tem posição manual na Central.
 */
export function codificarCursor(data: Date, id: string, vinculo?: string, ordem?: number | null): string {
  const extra = typeof ordem === 'number' ? [vinculo ?? null, ordem] : vinculo ? [vinculo] : []
  return Buffer.from(JSON.stringify([data.toISOString(), id, ...extra])).toString('base64url')
}

export function decodificarCursor(valor: unknown): { data: Date; id: string; vinculo?: string; ordem?: number } | null | 'invalido' {
  if (valor === undefined || valor === '') return null
  if (typeof valor !== 'string' || valor.length > 200) return 'invalido'
  try {
    const [iso, id, marca, ordem] = JSON.parse(Buffer.from(valor, 'base64url').toString('utf8'))
    if (ordem !== undefined && !Number.isInteger(ordem)) return 'invalido'
    const vinculo = marca === null && ordem !== undefined ? undefined : marca
    const data = new Date(iso)
    if (typeof iso !== 'string' || typeof id !== 'string' || !id || Number.isNaN(data.getTime()) || data.toISOString() !== iso) return 'invalido'
    if (vinculo !== undefined && typeof vinculo !== 'string') return 'invalido'
    return { data, id, ...(vinculo ? { vinculo } : {}), ...(ordem !== undefined ? { ordem } : {}) }
  } catch { return 'invalido' }
}

/** Condição Prisma "estritamente depois" do cursor na ordem (campo desc, id desc). */
export function depoisDoCursor(campo: string, cursor: { data: Date; id: string } | null) {
  return cursor ? { OR: [{ [campo]: { lt: cursor.data } }, { [campo]: cursor.data, id: { lt: cursor.id } }] } : {}
}
