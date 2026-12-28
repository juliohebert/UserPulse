import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { codificarCursor, decodificarCursor, depoisDoCursor, PAGINA_MAX } from '../lib/cursorPagina'
import { contemLiteral, filtroBusca, lerBusca, vinculoBusca } from '../lib/conteudoAjuda'
import {
  conteudoElegivel, decidirEscrita, ehTipoVisibilidade, jornadaElegivel, validarEscritaVisibilidade, type TipoVisibilidade,
} from '../lib/centralVisibilidade'

/**
 * UX-HELP-02 — visibilidade por sistema na Central. Tenant SEMPRE da sessão. Não publica, arquiva, ativa nem bloqueia
 * execução: grava só a marca de ocultação, sem tocar em `atualizado_em` de sistema, jornada ou conteúdo.
 */
const SISTEMA_NAO_ENCONTRADO = { status: 404, corpo: { erro: 'Sistema não encontrado.' } }
const ITEM_NAO_ENCONTRADO = { status: 404, corpo: { erro: 'Item não encontrado.' } }
const NAO_ELEGIVEL = { status: 409, corpo: { codigo: 'ITEM_NAO_ELEGIVEL', erro: 'Este item deixou de estar disponível para a Central deste sistema. Recarregue a lista.' } }
const SISTEMA_INATIVO = { status: 409, corpo: { codigo: 'SISTEMA_INATIVO', erro: 'O sistema está inativo; a exibição na Central não pode ser alterada.' } }
const CONFLITO = { status: 409, corpo: { codigo: 'VISIBILIDADE_CONCORRENTE', erro: 'A exibição deste item foi alterada por outra pessoa ou em outra aba. Recarregue a lista.' } }

type Resposta = { status: number; corpo: object }
type Item = { id: string; titulo: string; exibir: boolean; global?: boolean }

const idTexto = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null)

function paginar<T extends { id: string }>(linhas: T[], data: (linha: T) => Date, vinculo: string | undefined, item: (linha: T) => Item) {
  const pagina = linhas.slice(0, PAGINA_MAX)
  const ultimo = pagina[pagina.length - 1]
  return { itens: pagina.map(item), proximo_cursor: linhas.length > PAGINA_MAX && ultimo ? codificarCursor(data(ultimo), ultimo.id, vinculo) : null }
}

/** Elegíveis (ativos/publicados) do sistema, ocultos ou não; cursor preso a sistema + tipo + busca. */
export async function listar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const sistemaId = String(req.params.id)
    const { tipo, cursor } = req.query
    if (!ehTipoVisibilidade(tipo)) return res.status(400).json({ erro: 'tipo deve ser JORNADA, DOCUMENTACAO ou NOVIDADE.' })
    const busca = lerBusca(req.query.busca)
    if (busca === null) return res.status(400).json({ erro: 'busca inválida.' })
    const vinculo = vinculoBusca(JSON.stringify([sistemaId, tipo, busca]))
    const c = decodificarCursor(cursor)
    if (c === 'invalido' || (c && c.vinculo !== vinculo)) return res.status(400).json({ erro: 'cursor inválido.' })
    const sistema = await prisma.sistema.findFirst({ where: { id: sistemaId, tenant_id: tenantId }, select: { id: true } })
    if (!sistema) return res.status(404).json(SISTEMA_NAO_ENCONTRADO.corpo)

    if (tipo === 'JORNADA') {
      const contem = busca ? contemLiteral(busca) : null
      const linhas = await prisma.jornada.findMany({
        where: {
          tenant_id: tenantId, ativo: true,
          AND: [
            { OR: [{ sistema_id: null }, { sistema_id: sistema.id }] },
            depoisDoCursor('criado_em', c),
            contem ? { OR: [{ titulo: contem }, { descricao: contem }] } : {},
          ],
        },
        select: { id: true, titulo: true, sistema_id: true, criado_em: true, centralOcultacoes: { where: { sistema_id: sistema.id }, select: { sistema_id: true } } },
        orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
        take: PAGINA_MAX + 1,
      })
      return res.json(paginar(linhas, j => j.criado_em, vinculo, j => ({ id: j.id, titulo: j.titulo, global: j.sistema_id === null, exibir: j.centralOcultacoes.length === 0 })))
    }

    const linhas = await prisma.conteudoAjuda.findMany({
      where: { tenant_id: tenantId, sistema_id: sistema.id, tipo, status: 'PUBLICADO', publicado_em: { not: null }, ...depoisDoCursor('publicado_em', c), ...filtroBusca(busca) },
      select: { id: true, titulo: true, publicado_em: true, oculto_na_central: true },
      orderBy: [{ publicado_em: 'desc' }, { id: 'desc' }],
      take: PAGINA_MAX + 1,
    })
    res.json(paginar(linhas, l => l.publicado_em!, vinculo, l => ({ id: l.id, titulo: l.titulo, exibir: !l.oculto_na_central })))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar os itens da Central.' })
  }
}

/** Leitura dirigida de um item: confirma o resultado de um envio sem resposta, sem reenviar. */
export async function obter(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const sistemaId = String(req.params.id)
    const tipo = req.params.tipo
    const itemId = idTexto(req.params.itemId)
    if (!ehTipoVisibilidade(tipo)) return res.status(400).json({ erro: 'tipo inválido.' })
    const sistema = await prisma.sistema.findFirst({ where: { id: sistemaId, tenant_id: tenantId }, select: { id: true } })
    if (!sistema) return res.status(404).json(SISTEMA_NAO_ENCONTRADO.corpo)
    if (!itemId) return res.status(404).json(ITEM_NAO_ENCONTRADO.corpo)

    if (tipo === 'JORNADA') {
      const j = await prisma.jornada.findFirst({
        where: { id: itemId, tenant_id: tenantId },
        select: { id: true, titulo: true, ativo: true, sistema_id: true, centralOcultacoes: { where: { sistema_id: sistema.id }, select: { sistema_id: true } } },
      })
      if (!j) return res.status(404).json(ITEM_NAO_ENCONTRADO.corpo)
      if (!jornadaElegivel(j, sistema.id)) return res.status(409).json(NAO_ELEGIVEL.corpo)
      return res.json({ id: j.id, titulo: j.titulo, global: j.sistema_id === null, exibir: j.centralOcultacoes.length === 0 })
    }

    const c = await prisma.conteudoAjuda.findFirst({
      where: { id: itemId, tenant_id: tenantId, sistema_id: sistema.id, tipo },
      select: { id: true, titulo: true, status: true, tipo: true, sistema_id: true, oculto_na_central: true },
    })
    if (!c) return res.status(404).json(ITEM_NAO_ENCONTRADO.corpo)
    if (!conteudoElegivel(c, sistema.id, tipo)) return res.status(409).json(NAO_ELEGIVEL.corpo)
    res.json({ id: c.id, titulo: c.titulo, exibir: !c.oculto_na_central })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao conferir o item da Central.' })
  }
}

interface Alvo { tenantId: string; sistemaId: string; tipo: TipoVisibilidade; itemId: string; exibir: boolean; anterior?: boolean }

// As linhas travadas até o commit serializam: o mesmo item, arquivar/desativar/transferir/excluir e desativar o sistema.
// FOR NO KEY UPDATE não bloqueia a gravação de eventos da jornada (FK usa FOR KEY SHARE).
async function gravarVisibilidade(tx: Prisma.TransactionClient, a: Alvo): Promise<Resposta> {
  const [sistema] = await tx.$queryRaw<Array<{ ativo: boolean }>>`
    SELECT "ativo" FROM "sistemas" WHERE "id" = ${a.sistemaId} AND "tenant_id" = ${a.tenantId} FOR SHARE`
  if (!sistema) return SISTEMA_NAO_ENCONTRADO
  if (!sistema.ativo) return SISTEMA_INATIVO
  const ok = { status: 200, corpo: { id: a.itemId, exibir: a.exibir } }

  if (a.tipo === 'JORNADA') {
    const [jornada] = await tx.$queryRaw<Array<{ ativo: boolean; sistema_id: string | null }>>`
      SELECT "ativo", "sistema_id" FROM "jornadas" WHERE "id" = ${a.itemId} AND "tenant_id" = ${a.tenantId} FOR NO KEY UPDATE`
    if (!jornada) return ITEM_NAO_ENCONTRADO
    if (!jornadaElegivel(jornada, a.sistemaId)) return NAO_ELEGIVEL
    const chave = { tenant_id: a.tenantId, sistema_id: a.sistemaId, jornada_id: a.itemId }
    const oculta = await tx.centralJornadaOculta.findFirst({ where: chave, select: { jornada_id: true } })
    const decisao = decidirEscrita(!oculta, a.exibir, a.anterior)
    if (decisao === 'conflito') return CONFLITO
    if (decisao === 'gravar') {
      if (a.exibir) await tx.centralJornadaOculta.deleteMany({ where: chave })
      else await tx.centralJornadaOculta.createMany({ data: [chave], skipDuplicates: true })
    }
    return ok
  }

  const [conteudo] = await tx.$queryRaw<Array<{ status: string; tipo: string; sistema_id: string; oculto_na_central: boolean }>>`
    SELECT "status", "tipo", "sistema_id", "oculto_na_central" FROM "conteudos_ajuda"
    WHERE "id" = ${a.itemId} AND "tenant_id" = ${a.tenantId} AND "sistema_id" = ${a.sistemaId} AND "tipo" = ${a.tipo}
    FOR NO KEY UPDATE`
  if (!conteudo) return ITEM_NAO_ENCONTRADO
  if (!conteudoElegivel(conteudo, a.sistemaId, a.tipo)) return NAO_ELEGIVEL
  const decisao = decidirEscrita(!conteudo.oculto_na_central, a.exibir, a.anterior)
  if (decisao === 'conflito') return CONFLITO
  // SQL parametrizado de propósito: o update do Prisma avançaria `atualizado_em` (@updatedAt) e acusaria edição falsa.
  if (decisao === 'gravar') {
    await tx.$executeRaw`
      UPDATE "conteudos_ajuda" SET "oculto_na_central" = ${!a.exibir}
      WHERE "id" = ${a.itemId} AND "tenant_id" = ${a.tenantId} AND "sistema_id" = ${a.sistemaId} AND "status" = 'PUBLICADO'`
  }
  return ok
}

export async function definir(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })
    const tipo = req.params.tipo
    if (!ehTipoVisibilidade(tipo)) return res.status(400).json({ erro: 'tipo inválido.' })
    const validado = validarEscritaVisibilidade(req.body)
    if ('erro' in validado) return res.status(400).json({ erro: validado.erro })
    const itemId = idTexto(req.params.itemId)
    if (!itemId) return res.status(404).json(ITEM_NAO_ENCONTRADO.corpo)

    const alvo: Alvo = { tenantId, sistemaId: String(req.params.id), tipo, itemId, ...validado }
    const r = await prisma.$transaction(tx => gravarVisibilidade(tx, alvo), { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    res.status(r.status).json(r.corpo)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao alterar a exibição na Central.' })
  }
}
