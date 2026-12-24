/** Cursor opaco (data ISO + id) para paginação estável por (data desc, id desc). Malformado → 'invalido' (400, nunca 500). */
export const PAGINA_MAX = 50

export function codificarCursor(data: Date, id: string): string {
  return Buffer.from(JSON.stringify([data.toISOString(), id])).toString('base64url')
}

export function decodificarCursor(valor: unknown): { data: Date; id: string } | null | 'invalido' {
  if (valor === undefined || valor === '') return null
  if (typeof valor !== 'string' || valor.length > 200) return 'invalido'
  try {
    const [iso, id] = JSON.parse(Buffer.from(valor, 'base64url').toString('utf8'))
    const data = new Date(iso)
    if (typeof iso !== 'string' || typeof id !== 'string' || !id || Number.isNaN(data.getTime()) || data.toISOString() !== iso) return 'invalido'
    return { data, id }
  } catch { return 'invalido' }
}

/** Condição Prisma "estritamente depois" do cursor na ordem (campo desc, id desc). */
export function depoisDoCursor(campo: string, cursor: { data: Date; id: string } | null) {
  return cursor ? { OR: [{ [campo]: { lt: cursor.data } }, { [campo]: cursor.data, id: { lt: cursor.id } }] } : {}
}
