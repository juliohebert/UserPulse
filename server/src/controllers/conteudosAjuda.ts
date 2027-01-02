import { Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { decodificarCursor } from '../lib/cursorPagina'
import { decodificarCursorPasta, ehStatus, ehTipo, lerPasta, listarAdmin, listarPastasAdmin, vinculoItens, vinculoPastasAdmin, proximoStatus, validarConteudo, type AcaoStatus, type DadosConteudo, type StatusConteudo, type TipoConteudo } from '../lib/conteudoAjuda'
import { CODIGO_EDICAO_CONCORRENTE, lerTokenEdicao, proximoCarimbo, tokenDivergente } from '../lib/edicaoConcorrente'

/**
 * HELP-04 — CRUD admin do catálogo da Central de Ajuda. Tenant SEMPRE da sessão; sistema precisa ser do tenant (a FK
 * composta (sistema_id, tenant_id) garante também no banco); id de outro tenant = 404. Sem delete: arquivar.
 * O catálogo é público por public_key — sem informação privada, chaves ou links assinados.
 */
const NAO_ENCONTRADO = { erro: 'Conteúdo de ajuda não encontrado.' }
const objetoSimples = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const idTexto = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null)

// CONS-02D — `atualizado_em` é o token de edição (opcional: cliente legado não envia).
const TOKEN_INVALIDO = { erro: 'atualizado_em inválido.' }
const CONFLITO = { codigo: CODIGO_EDICAO_CONCORRENTE, erro: 'Este conteúdo foi alterado por outra pessoa ou em outra aba depois que você o abriu. Nada foi gravado.' }
const MUDOU_DE_ESTADO = { erro: 'Conteúdo mudou de estado; recarregue.' }

// Grava só se a linha ainda é a lida e relê na MESMA transação: a resposta nunca traz a versão de outra pessoa.
function gravarSeInalterado(lido: { id: string; atualizado_em: Date }, tenantId: string, status: string | { not: string }, data: Prisma.ConteudoAjudaUpdateManyMutationInput) {
  return prisma.$transaction(async tx => {
    const { count } = await tx.conteudoAjuda.updateMany({
      where: { id: lido.id, tenant_id: tenantId, status, atualizado_em: lido.atualizado_em },
      data: { ...data, atualizado_em: proximoCarimbo(lido.atualizado_em) }, // explícito: @updatedAt poderia repetir o token
    })
    return { gravou: count > 0, atual: await tx.conteudoAjuda.findFirst({ where: { id: lido.id, tenant_id: tenantId } }) }
  })
}

function responderGravacao(res: Response, lido: { atualizado_em: Date }, { gravou, atual }: Awaited<ReturnType<typeof gravarSeInalterado>>) {
  if (!atual) return res.status(404).json(NAO_ENCONTRADO)
  if (gravou) return res.json(atual)
  return res.status(409).json(tokenDivergente(lido.atualizado_em, atual.atualizado_em) ? CONFLITO : MUDOU_DE_ESTADO)
}

export async function listar(req: Request, res: Response) {
  try {
    const { sistema_id, tipo, status, cursor } = req.query
    // MVP: a lista é SEMPRE por sistema (a UI seleciona o sistema) — usa o índice tenant+sistema+criado_em.
    if (sistema_id === undefined || !idTexto(sistema_id)) return res.status(400).json({ erro: 'sistema_id é obrigatório.' })
    if (tipo !== undefined && !ehTipo(tipo)) return res.status(400).json({ erro: 'tipo inválido.' })
    if (status !== undefined && !ehStatus(status)) return res.status(400).json({ erro: 'status inválido.' })
    const pasta = lerPasta(req.query as Record<string, unknown>)
    if (pasta === null) return res.status(400).json({ erro: 'filtro de pasta inválido.' })
    const filtros = { sistemaId: sistema_id as string, tipo: tipo as TipoConteudo | undefined, status: status as StatusConteudo | undefined }
    if (pasta.pastas) {
      const cp = decodificarCursorPasta(cursor, vinculoPastasAdmin(filtros))
      if (cp === 'invalido') return res.status(400).json({ erro: 'cursor inválido.' })
      return res.json(await listarPastasAdmin(req.adminUser!.tenant_id, filtros, cp))
    }
    const c = decodificarCursor(cursor)
    const vinculo = pasta.categoria === undefined ? undefined : vinculoItens('', pasta.categoria)
    if (c === 'invalido' || (c && c.vinculo !== vinculo)) return res.status(400).json({ erro: 'cursor inválido.' })
    res.json(await listarAdmin(req.adminUser!.tenant_id, filtros, c, pasta.categoria))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar conteúdos de ajuda.' })
  }
}

export async function buscarPorId(req: Request, res: Response) {
  try {
    const item = await prisma.conteudoAjuda.findFirst({ where: { id: String(req.params.id), tenant_id: req.adminUser!.tenant_id } })
    if (!item) return res.status(404).json(NAO_ENCONTRADO)
    res.json(item)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar conteúdo de ajuda.' })
  }
}

export async function criar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })

    const corpo = req.body
    if (!objetoSimples(corpo)) return res.status(400).json({ erro: 'Corpo da requisição deve ser um objeto JSON.' })
    if (!ehTipo(corpo.tipo)) return res.status(400).json({ erro: 'tipo deve ser DOCUMENTACAO ou NOVIDADE.' })
    const sistemaId = idTexto(corpo.sistema_id)
    if (!sistemaId) return res.status(400).json({ erro: 'sistema_id é obrigatório.' })
    const validado = validarConteudo(corpo.tipo, corpo)
    if ('erro' in validado) return res.status(400).json({ erro: validado.erro })
    const sistema = await prisma.sistema.findFirst({ where: { id: sistemaId, tenant_id: tenantId, ativo: true }, select: { id: true } })
    if (!sistema) return res.status(400).json({ erro: 'sistema_id inválido ou inativo.' })

    const criado = await prisma.conteudoAjuda.create({ data: { tenant_id: tenantId, sistema_id: sistema.id, tipo: corpo.tipo, status: 'RASCUNHO', ...validado.dados } })
    res.status(201).json(criado)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar conteúdo de ajuda.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })

    const existente = await prisma.conteudoAjuda.findFirst({ where: { id: String(req.params.id), tenant_id: tenantId } })
    if (!existente) return res.status(404).json(NAO_ENCONTRADO)
    const corpo = req.body
    if (!objetoSimples(corpo)) return res.status(400).json({ erro: 'Corpo da requisição deve ser um objeto JSON.' })
    const { invalido, token } = lerTokenEdicao(corpo.atualizado_em)
    if (invalido) return res.status(400).json(TOKEN_INVALIDO)
    if (tokenDivergente(token, existente.atualizado_em)) return res.status(409).json(CONFLITO)
    if ('status' in corpo ||'publicado_em' in corpo) return res.status(400).json({ erro: 'Use as ações publicar/arquivar para mudar o status.' })
    if (('tipo' in corpo && corpo.tipo !== existente.tipo) || ('sistema_id' in corpo && corpo.sistema_id !== existente.sistema_id)) {
      return res.status(400).json({ erro: 'tipo e sistema_id não podem ser alterados.' })
    }
    if (existente.status === 'ARQUIVADO') return res.status(409).json({ erro: 'Conteúdo arquivado não pode ser editado; publique-o novamente antes.' })

    const validado = validarConteudo(existente.tipo as TipoConteudo, corpo, existente as DadosConteudo)
    if ('erro' in validado) return res.status(400).json({ erro: validado.erro })
    // Posição na Central vale dentro da pasta: documentação que troca de pasta volta à ordem padrão.
    const mudouDePasta = existente.tipo === 'DOCUMENTACAO' && (existente.categoria || null) !== validado.dados.categoria
    const dados = { ...validado.dados, ...(mudouDePasta ? { ordem_central: null } : {}) }
    // tenant_id no WHERE: defesa em profundidade contra corrida/ids cruzados.
    responderGravacao(res, existente, await gravarSeInalterado(existente, tenantId, { not: 'ARQUIVADO' }, dados))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar conteúdo de ajuda.' })
  }
}

const mudarStatus = (acao: AcaoStatus) => async (req: Request, res: Response) => {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })

    const existente = await prisma.conteudoAjuda.findFirst({ where: { id: String(req.params.id), tenant_id: tenantId } })
    if (!existente) return res.status(404).json(NAO_ENCONTRADO)
    const { invalido, token } = lerTokenEdicao(objetoSimples(req.body) ? req.body.atualizado_em : undefined)
    if (invalido) return res.status(400).json(TOKEN_INVALIDO)
    if (tokenDivergente(token, existente.atualizado_em)) return res.status(409).json(CONFLITO)
    const proximo =proximoStatus(existente.status as 'RASCUNHO' | 'PUBLICADO' | 'ARQUIVADO', acao)
    if (!proximo) return res.status(409).json({ erro: acao === 'publicar' ? 'Conteúdo já está publicado.' : 'Conteúdo já está arquivado.' })
    if (acao === 'publicar') {
      // Revalida o persistido (legado inválido nunca é publicado).
      const validado = validarConteudo(existente.tipo as TipoConteudo, {}, existente as DadosConteudo)
      if ('erro' in validado) return res.status(400).json({ erro: validado.erro })
      // Sistema desativado (soft delete): histórico preservado, mas não publica de novo.
      const sistema = await prisma.sistema.findFirst({ where: { id: existente.sistema_id, tenant_id: tenantId, ativo: true }, select: { id: true } })
      if (!sistema) return res.status(409).json({ erro: 'O sistema deste conteúdo está inativo.' })
    }
    const dados = { status: proximo, ...(acao === 'publicar' ? { publicado_em: new Date() } : {}) }
    responderGravacao(res, existente, await gravarSeInalterado(existente, tenantId, existente.status, dados))
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao alterar o status do conteúdo de ajuda.' })
  }
}

export const publicar = mudarStatus('publicar')
export const arquivar = mudarStatus('arquivar')
