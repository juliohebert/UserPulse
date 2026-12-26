import { Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { codificarCursor, decodificarCursor, depoisDoCursor } from '../lib/cursorPagina'
import {
  tiposAtivos, destinoDaNotificacao, corteEfetivo, limitePagina, lerPreferencias, validarPreferencias,
  proximoLidasAte, type TipoNotificacao,
} from '../lib/notificacoes'

// Caixa de notificações (NOT-02). Tenant SEMPRE de req.adminUser (nunca do cliente); RBAC por módulo do TIPO + preferência
// própria aplicados a lista/contagem/marcar. Sem produtores aqui. Integração (PG) validada em harness descartável.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function contexto(req: Request) {
  const u = req.adminUser!
  // Sem query extra: requireAdminAuth já carregou o AdminUser completo.
  return {
    u,
    tenantId: u.tenant_id,
    tipos: tiposAtivos(u, u.notificacoes_preferencias) as TipoNotificacao[],
    corte: corteEfetivo(u.notificacoes_lidas_ate ?? null, u.criado_em),
  }
}

export async function listar(req: Request, res: Response) {
  try {
    const limite = limitePagina(req.query.limite)
    const cursor = decodificarCursor(req.query.cursor)
    if (limite === 'invalido' || cursor === 'invalido') return res.status(400).json({ erro: 'Parâmetros de paginação inválidos.' })
    const { u, tenantId, tipos, corte } = await contexto(req)
    if (tipos.length === 0) return res.json({ itens: [], proximo_cursor: null })
    const linhas = await prisma.notificacao.findMany({
      where: { tenant_id: tenantId, tipo: { in: tipos }, ...depoisDoCursor('criado_em', cursor) },
      orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
      take: limite + 1,
      select: {
        id: true, tipo: true, assunto: true, resumo: true, ref_id: true, contagem: true, criado_em: true,
        leituras: { where: { usuario_id: u.id }, select: { usuario_id: true } },
      },
    })
    const pagina = linhas.slice(0, limite)
    const ultima = pagina[pagina.length - 1]
    res.json({
      itens: pagina.map(n => ({
        id: n.id, tipo: n.tipo, assunto: n.assunto, resumo: n.resumo, contagem: n.contagem, criado_em: n.criado_em,
        nao_lida: n.criado_em > corte && n.leituras.length === 0,
        destino: destinoDaNotificacao(n.tipo, n.ref_id),
      })),
      proximo_cursor: linhas.length > limite && ultima ? codificarCursor(ultima.criado_em, ultima.id) : null,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar notificações.' })
  }
}

export async function contagem(req: Request, res: Response) {
  try {
    const { u, tenantId, tipos, corte } = await contexto(req)
    if (tipos.length === 0) return res.json({ nao_lidas: 0 })
    const nao_lidas = await prisma.notificacao.count({
      where: { tenant_id: tenantId, tipo: { in: tipos }, criado_em: { gt: corte }, leituras: { none: { usuario_id: u.id } } },
    })
    res.json({ nao_lidas })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao contar notificações.' })
  }
}

export async function marcarLida(req: Request, res: Response) {
  try {
    const id = req.params.id
    if (typeof id !== 'string' || !UUID.test(id)) return res.status(404).json({ erro: 'Notificação não encontrada.' })
    const { u, tenantId, tipos } = await contexto(req)
    const alvo = tipos.length
      ? await prisma.notificacao.findFirst({ where: { id, tenant_id: tenantId, tipo: { in: tipos } }, select: { id: true } })
      : null
    if (!alvo) return res.status(404).json({ erro: 'Notificação não encontrada.' })
    // INSERT ... ON CONFLICT DO NOTHING: idempotente e sem corrida (nunca P2002).
    await prisma.notificacaoLeitura.createMany({
      data: [{ notificacao_id: alvo.id, usuario_id: u.id, tenant_id: tenantId }],
      skipDuplicates: true,
    })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao marcar notificação.' })
  }
}

// Corte decidido no servidor (nunca data do cliente); updateMany condicional = monotônico e atômico.
export async function marcarTodas(req: Request, res: Response) {
  try {
    const agora = new Date()
    await prisma.adminUser.updateMany({
      where: { id: req.adminUser!.id, tenant_id: req.adminUser!.tenant_id, OR: [{ notificacoes_lidas_ate: null }, { notificacoes_lidas_ate: { lt: agora } }] },
      data: { notificacoes_lidas_ate: proximoLidasAte(null, agora) },
    })
    res.json({ ok: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao marcar notificações.' })
  }
}

export async function obterPreferencias(req: Request, res: Response) {
  try {
    res.json({ preferencias: lerPreferencias(req.adminUser!.notificacoes_preferencias) })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao obter preferências.' })
  }
}

export async function atualizarPreferencias(req: Request, res: Response) {
  try {
    // Substituição completa (sem mescla com snapshot): last-write-wins determinístico.
    const novo = validarPreferencias(req.body)
    if (typeof novo === 'string') return res.status(400).json({ erro: novo })
    await prisma.adminUser.updateMany({ where: { id: req.adminUser!.id, tenant_id: req.adminUser!.tenant_id }, data: { notificacoes_preferencias: { ...novo } as Prisma.InputJsonObject } })
    res.json({ preferencias: novo })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao salvar preferências.' })
  }
}
