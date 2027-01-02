import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { PAGINA_MAX } from '../lib/cursorPagina'
import { lerPasta } from '../lib/conteudoAjuda'
import { mover, porPosicao, type Direcao } from '../lib/centralOrdem'

/**
 * Ordem de exibição por sistema (tenant SEMPRE da sessão). Escopos: JORNADA (ativas, globais ou do sistema), PASTA
 * (categorias de documentação publicada) e ITEM (documentações de uma pasta, ou novidades). Itens ocultos entram na
 * lista: a ordem vale quando voltarem a aparecer. Não há busca aqui, para a troca nunca ocorrer sobre lista filtrada.
 */
type Escopo =
  | { escopo: 'JORNADA' }
  | { escopo: 'PASTA' }
  | { escopo: 'ITEM'; tipo: 'NOVIDADE' }
  | { escopo: 'ITEM'; tipo: 'DOCUMENTACAO'; categoria: string | null }

interface Linha { id: string; titulo: string; posicao: number | null; oculto?: boolean }

const SISTEMA_NAO_ENCONTRADO = { erro: 'Sistema não encontrado.' }
const SISTEMA_INATIVO = { codigo: 'SISTEMA_INATIVO', erro: 'O sistema está inativo; a ordem não pode ser alterada.' }
const CONFLITO = { codigo: 'ORDEM_CONCORRENTE', erro: 'A lista mudou desde que foi carregada. Recarregue e tente novamente.' }

const objeto = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {})

export function lerEscopo(q: Record<string, unknown>): Escopo | null {
  if (q.escopo === 'JORNADA') return { escopo: 'JORNADA' }
  if (q.escopo === 'PASTA') return { escopo: 'PASTA' }
  if (q.escopo !== 'ITEM') return null
  if (q.tipo === 'NOVIDADE') return { escopo: 'ITEM', tipo: 'NOVIDADE' }
  if (q.tipo !== 'DOCUMENTACAO') return null
  const pasta = lerPasta({ categoria: q.categoria, sem_categoria: q.sem_categoria })
  return pasta && pasta.categoria !== undefined ? { escopo: 'ITEM', tipo: 'DOCUMENTACAO', categoria: pasta.categoria } : null
}

/** Lista completa do escopo, já na ordem efetiva. Em PASTA, o id é o nome da categoria ('' = Sem categoria). */
async function carregar(db: Prisma.TransactionClient, tenantId: string, sistemaId: string, e: Escopo): Promise<Linha[]> {
  const doSistema = { tenant_id: tenantId, sistema_id: sistemaId }
  if (e.escopo === 'JORNADA') {
    const linhas = await db.jornada.findMany({
      where: { tenant_id: tenantId, ativo: true, OR: [{ sistema_id: null }, { sistema_id: sistemaId }] },
      select: {
        id: true, titulo: true,
        centralOrdens: { where: { sistema_id: sistemaId }, select: { posicao: true } },
        centralOcultacoes: { where: { sistema_id: sistemaId }, select: { sistema_id: true } },
      },
      orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
    })
    return porPosicao(linhas.map((j) => ({ id: j.id, titulo: j.titulo, posicao: j.centralOrdens[0]?.posicao ?? null, oculto: j.centralOcultacoes.length > 0 })), (l) => l.posicao)
  }

  const publicados = { ...doSistema, status: 'PUBLICADO', publicado_em: { not: null } }
  if (e.escopo === 'PASTA') {
    const where = { ...publicados, tipo: 'DOCUMENTACAO' }
    const nomeadas = await db.conteudoAjuda.groupBy({
      by: ['categoria'],
      where: { ...where, AND: [{ categoria: { not: null } }, { categoria: { not: '' } }] },
      orderBy: { categoria: 'asc' },
    })
    const semCategoria = await db.conteudoAjuda.count({ where: { ...where, OR: [{ categoria: null }, { categoria: '' }] } })
    const ordem = await db.centralPastaOrdem.findMany({ where: { ...doSistema, tipo: 'DOCUMENTACAO' }, select: { categoria: true, posicao: true } })
    const posicoes = new Map(ordem.map((o) => [o.categoria, o.posicao]))
    const nomes = [...nomeadas.map((n) => n.categoria!), ...(semCategoria > 0 ? [''] : [])]
    return porPosicao(nomes.map((nome) => ({ id: nome, titulo: nome || 'Sem categoria', posicao: posicoes.get(nome) ?? null })), (l) => l.posicao)
  }

  const linhas = await db.conteudoAjuda.findMany({
    where: {
      ...publicados, tipo: e.tipo,
      ...(e.tipo === 'DOCUMENTACAO' ? (e.categoria === null ? { OR: [{ categoria: null }, { categoria: '' }] } : { categoria: e.categoria }) : {}),
    },
    select: { id: true, titulo: true, ordem_central: true, oculto_na_central: true },
    orderBy: [{ publicado_em: 'desc' }, { id: 'desc' }],
  })
  return porPosicao(linhas.map((c) => ({ id: c.id, titulo: c.titulo, posicao: c.ordem_central, oculto: c.oculto_na_central })), (l) => l.posicao)
}

async function gravar(tx: Prisma.TransactionClient, tenantId: string, sistemaId: string, e: Escopo, ids: string[]) {
  const doSistema = { tenant_id: tenantId, sistema_id: sistemaId }
  if (e.escopo === 'JORNADA') {
    await tx.centralJornadaOrdem.deleteMany({ where: { ...doSistema, jornada_id: { in: ids } } })
    await tx.centralJornadaOrdem.createMany({ data: ids.map((jornada_id, i) => ({ ...doSistema, jornada_id, posicao: i + 1 })) })
  } else if (e.escopo === 'PASTA') {
    await tx.centralPastaOrdem.deleteMany({ where: { ...doSistema, tipo: 'DOCUMENTACAO', categoria: { in: ids } } })
    await tx.centralPastaOrdem.createMany({ data: ids.map((categoria, i) => ({ ...doSistema, tipo: 'DOCUMENTACAO', categoria, posicao: i + 1 })) })
  } else {
    // SQL parametrizado de propósito: o update do Prisma avançaria `atualizado_em` (token de edição do conteúdo).
    await tx.$executeRaw`
      UPDATE "conteudos_ajuda" AS c SET "ordem_central" = v."posicao"
      FROM unnest(${ids}::text[]) WITH ORDINALITY AS v("id", "posicao")
      WHERE c."id" = v."id" AND c."tenant_id" = ${tenantId} AND c."sistema_id" = ${sistemaId}`
  }
}

export async function listar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const sistemaId = String(req.params.id)
    const escopo = lerEscopo(req.query as Record<string, unknown>)
    if (!escopo) return res.status(400).json({ erro: 'escopo de ordenação inválido.' })
    const pagina = req.query.pagina === undefined ? 1 : Number(req.query.pagina)
    if (!Number.isInteger(pagina) || pagina < 1 || pagina > 100_000) return res.status(400).json({ erro: 'pagina inválida.' })
    const sistema = await prisma.sistema.findFirst({ where: { id: sistemaId, tenant_id: tenantId }, select: { id: true } })
    if (!sistema) return res.status(404).json(SISTEMA_NAO_ENCONTRADO)

    const linhas = await carregar(prisma, tenantId, sistema.id, escopo)
    const inicio = (pagina - 1) * PAGINA_MAX
    // `antes`/`depois`: vizinhos fora da página, para mover através da paginação.
    res.json({
      itens: linhas.slice(inicio, inicio + PAGINA_MAX).map(({ posicao: _posicao, ...item }) => item),
      antes: inicio > 0 ? linhas[inicio - 1]?.id ?? null : null,
      depois: linhas[inicio + PAGINA_MAX]?.id ?? null,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar a ordem da Central.' })
  }
}

export async function definir(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })
    const corpo = objeto(req.body)
    const escopo = lerEscopo(corpo)
    if (!escopo) return res.status(400).json({ erro: 'escopo de ordenação inválido.' })
    const { id, vizinho, direcao } = corpo
    // '' é um id válido só em PASTA ("Sem categoria").
    const ehId = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && (escopo.escopo === 'PASTA' || v.length > 0)
    if (!ehId(id) || !ehId(vizinho)) return res.status(400).json({ erro: 'id e vizinho são obrigatórios.' })
    if (direcao !== 'subir' && direcao !== 'descer') return res.status(400).json({ erro: 'direcao deve ser "subir" ou "descer".' })
    const sistemaId = String(req.params.id)

    const r = await prisma.$transaction(async (tx) => {
      // A trava na linha do sistema serializa as reordenações dele; a segunda relê a lista já movida.
      const [sistema] = await tx.$queryRaw<Array<{ ativo: boolean }>>`
        SELECT "ativo" FROM "sistemas" WHERE "id" = ${sistemaId} AND "tenant_id" = ${tenantId} FOR NO KEY UPDATE`
      if (!sistema) return { status: 404, corpo: SISTEMA_NAO_ENCONTRADO }
      if (!sistema.ativo) return { status: 409, corpo: SISTEMA_INATIVO }
      const linhas = await carregar(tx, tenantId, sistemaId, escopo)
      const prefixo = mover(linhas.map((l) => l.id), linhas.filter((l) => l.posicao !== null).length, id, vizinho, direcao as Direcao)
      if (!prefixo) return { status: 409, corpo: CONFLITO }
      await gravar(tx, tenantId, sistemaId, escopo, prefixo)
      return { status: 200, corpo: { ok: true } }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    res.status(r.status).json(r.corpo)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao alterar a ordem da Central.' })
  }
}
