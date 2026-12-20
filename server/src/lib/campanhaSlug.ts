import type { Prisma } from '@prisma/client'
import prisma from './prisma'

// Slug de campanha (único por tenant). Usado por criar, atualizar e duplicar.
export function gerarSlugBase(nome: string): string {
  return nome
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

// `db` permite consultar dentro de uma transação (BUG-001); sem ele usa o cliente global, como antes.
export async function slugUnico(tenantId: string, base: string, ignorarId?: string, db: Pick<Prisma.TransactionClient, 'campanha'> = prisma): Promise<string> {
  let slug = base
  let contador = 1

  while (true) {
    const existente = await db.campanha.findFirst({
      where: { tenant_id: tenantId, slug, ...(ignorarId ? { NOT: { id: ignorarId } } : {}) },
    })
    if (!existente) return slug
    slug = `${base}-${contador++}`
  }
}
