import type { Request, Response } from 'express'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import prisma from '../../lib/prisma'
import { centralAjudaDoSistema, centralAjudaHabilitada } from '../../lib/centralAjuda'
import { decodificarCursor } from '../../lib/cursorPagina'
import { ehTipo, listarCatalogoPublico } from '../../lib/conteudoAjuda'

/**
 * HELP-04 — catálogo público da Central (consumido pelo widget em HELP-05, sob demanda; sem polling). Só responde com a
 * flag global ligada E o opt-in do próprio Sistema ativo (Sistema.central_ajuda; sem aparência); caso contrário 404
 * genérico, sem revelar o motivo (flag desligada = nenhuma consulta). Catálogo PÚBLICO por public_key: só PUBLICADO e
 * só campos públicos; nunca conteúdo privado, ids internos além do id do item, nem rede externa.
 */
const INDISPONIVEL = { erro: 'Conteúdo de ajuda indisponível.' }
const MAX = 200

export async function buscarConteudosAjuda(req: Request, res: Response) {
  try {
    if (!centralAjudaHabilitada()) return res.status(404).json(INDISPONIVEL)
    const { public_key, sistema, tipo, cursor } = req.query
    if (typeof sistema !== 'string' || !sistema.trim() || sistema.length > MAX) return res.status(400).json({ erro: 'sistema é obrigatório.' })
    if (!ehTipo(tipo)) return res.status(400).json({ erro: 'tipo deve ser DOCUMENTACAO ou NOVIDADE.' })
    const c = decodificarCursor(cursor)
    if (c === 'invalido') return res.status(400).json({ erro: 'cursor inválido.' })

    const tenant = await resolverTenantPublico(public_key)
    if (!tenant.ok) return res.status(404).json(INDISPONIVEL)
    // Só tenant + Sistema (ativo + opt-in próprio): sem consulta de aparência.
    const sistemaConfig = await prisma.sistema.findFirst({ where: { tenant_id: tenant.tenantId, identificador: sistema.trim() }, select: { id: true, ativo: true, central_ajuda: true } })
    if (!sistemaConfig || !centralAjudaDoSistema(sistemaConfig)) return res.status(404).json(INDISPONIVEL)

    res.json(await listarCatalogoPublico(tenant.tenantId, sistemaConfig.id, tipo, c))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar a ajuda.' })
  }
}
