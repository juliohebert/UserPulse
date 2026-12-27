import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { normalizarDominio } from '../lib/dominio'
import { validarBooleanosEstritos } from '../lib/validacao'
import { ErroEdicaoConcorrente, lerTokenEdicao, tokenDivergente } from '../lib/edicaoConcorrente'
import { comLockSistemas, gravarSistema, rebaixarOutrosPadroes, responderConflitoSistema } from '../lib/sistemaEscrita'

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const INCLUIR_CONTAGENS = { _count: { select: { telas: true, aparencias: true } } }

function normalizarTexto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null
}

// Exportada pra ser testada diretamente em sistemas.test.ts — mesma
// normalização compartilhada de campanhas.ts/tours.ts/jornadas.ts (ver
// normalizarDominio em lib/dominio.ts).
export function normalizarDominios(v: unknown): string[] {
  const lista = Array.isArray(v) ? (v as unknown[]).map(String) : []
  return lista.map(normalizarDominio).filter(Boolean)
}

function normalizarSlug(valor: string): string {
  return valor.trim().toLowerCase()
}

function erroUnicidade(err: unknown): string | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return null
  const target = Array.isArray(err.meta?.target) ? err.meta.target : []
  if (target.includes('slug')) return 'Já existe um sistema com este slug.'
  if (target.includes('identificador')) return 'Já existe um sistema com este identificador.'
  return 'Já existe um sistema com estes dados.'
}

export async function listar(req: Request, res: Response) {
  try {
    const ativo = req.query.ativo as string | undefined
    const busca = req.query.busca as string | undefined
    const where: Prisma.SistemaWhereInput = { tenant_id: req.adminUser!.tenant_id }
    if (ativo === 'true') where.ativo = true
    if (ativo === 'false') where.ativo = false
    if (busca?.trim()) {
      const term = busca.trim()
      where.OR = [
        { nome: { contains: term, mode: 'insensitive' } },
        { slug: { contains: term, mode: 'insensitive' } },
        { identificador: { contains: term, mode: 'insensitive' } },
        { descricao: { contains: term, mode: 'insensitive' } },
      ]
    }

    const sistemas = await prisma.sistema.findMany({
      where,
      orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
      include: { _count: { select: { telas: true, aparencias: true } } },
    })
    res.json(sistemas)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar sistemas.' })
  }
}

export async function criar(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const nome = normalizarTexto((req.body as { nome?: unknown }).nome)
    const slugBruto = normalizarTexto((req.body as { slug?: unknown }).slug)
    const identificador = normalizarTexto((req.body as { identificador?: unknown }).identificador)
    const descricao = normalizarTexto((req.body as { descricao?: unknown }).descricao)
    const urlBase = normalizarTexto((req.body as { url_base?: unknown }).url_base)
    const ativo = (req.body as { ativo?: unknown }).ativo
    const padraoSolicitado = (req.body as { padrao?: unknown }).padrao === true
    const dominios = normalizarDominios((req.body as { dominios?: unknown }).dominios)
    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo', 'padrao'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })

    if (!nome || !slugBruto || !identificador) {
      res.status(400).json({ erro: 'nome, slug e identificador são obrigatórios.' })
      return
    }

    const slug = normalizarSlug(slugBruto)
    if (!SLUG_REGEX.test(slug)) {
      res.status(400).json({ erro: 'Slug inválido. Use letras minúsculas, números e hífens.' })
      return
    }

    const tenantId = req.adminUser!.tenant_id
    const criado = await comLockSistemas(tenantId, async tx => {
      // Contagem sob o lock: duas "primeiras criações" simultâneas não viram dois padrões.
      const padrao = (await tx.sistema.count({ where: { tenant_id: tenantId } })) === 0 || padraoSolicitado
      const novo = await tx.sistema.create({
        data: {
          tenant_id: tenantId,
          nome,
          slug,
          identificador,
          descricao,
          url_base: urlBase,
          ativo: ativo !== false,
          padrao,
          dominios,
        },
        include: INCLUIR_CONTAGENS,
      })
      if (padrao) await rebaixarOutrosPadroes(tx, tenantId, novo.id)
      return novo
    })
    res.status(201).json(criado)
  } catch (err) {
    console.error(err)
    const erro = erroUnicidade(err)
    if (erro) { res.status(409).json({ erro }); return }
    res.status(500).json({ erro: 'Erro ao criar sistema.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const id = req.params.id as string
    const tenantId = req.adminUser!.tenant_id
    // A resposta só sai depois do commit: dentro do lock apenas se decide o que responder.
    const r = await comLockSistemas(tenantId, async tx => {
      const existente = await tx.sistema.findFirst({ where: { id, tenant_id: tenantId } })
      if (!existente) return { status: 404, corpo: { erro: 'Sistema não encontrado.' } }

      const { invalido, token } = lerTokenEdicao(req.body?.atualizado_em)
      if (invalido) return { status: 400, corpo: { erro: 'atualizado_em inválido.' } }
      // Antes das regras de negócio: quem tem versão velha precisa saber disso, não de um 400/409 derivado.
      if (tokenDivergente(token, existente.atualizado_em)) throw new ErroEdicaoConcorrente()

      const nome = normalizarTexto((req.body as { nome?: unknown }).nome)
      const slugBruto = normalizarTexto((req.body as { slug?: unknown }).slug)
      const identificador = normalizarTexto((req.body as { identificador?: unknown }).identificador)
      const descricao = normalizarTexto((req.body as { descricao?: unknown }).descricao)
      const urlBase = normalizarTexto((req.body as { url_base?: unknown }).url_base)
      const ativo = (req.body as { ativo?: unknown }).ativo
      const padrao = (req.body as { padrao?: unknown }).padrao === true
      const dominios = normalizarDominios((req.body as { dominios?: unknown }).dominios)
      const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo', 'padrao'])
      if (erroBooleanos) return { status: 400, corpo: { erro: erroBooleanos } }

      if (!nome || !slugBruto || !identificador) {
        return { status: 400, corpo: { erro: 'nome, slug e identificador são obrigatórios.' } }
      }

      const slug = normalizarSlug(slugBruto)
      if (!SLUG_REGEX.test(slug)) {
        return { status: 400, corpo: { erro: 'Slug inválido. Use letras minúsculas, números e hífens.' } }
      }

      if (existente.padrao && (!padrao || ativo === false)) {
        return { status: 400, corpo: { erro: 'Sistema padrão não pode ser removido ou desmarcado. Defina outro sistema como padrão antes.' } }
      }

      await gravarSistema(tx, existente, { nome, slug, identificador, descricao, url_base: urlBase, ativo: ativo !== undefined ? ativo === true : existente.ativo, padrao, dominios })
      if (identificador !== existente.identificador) {
        // CONS-02F: o carimbo da tela avança sempre (é o token do editor do catálogo), mesmo se o atual estiver adiante
        // do relógio; um único UPDATE, só nas telas cujo texto de fato muda.
        await tx.$executeRaw`
          UPDATE telas_catalogo
             SET sistema = ${identificador},
                 atualizado_em = GREATEST((clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3), atualizado_em + interval '1 millisecond')
           WHERE tenant_id = ${tenantId} AND sistema_id = ${id} AND sistema IS DISTINCT FROM ${identificador}`
        await tx.aparenciaWidget.updateMany({ where: { tenant_id: tenantId, sistema_id: id }, data: { sistema: identificador } })
      }
      if (padrao) await rebaixarOutrosPadroes(tx, tenantId, id)

      return { status: 200, corpo: await tx.sistema.findFirst({ where: { id, tenant_id: tenantId }, include: INCLUIR_CONTAGENS }) }
    })
    res.status(r.status).json(r.corpo)
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflitoSistema(res)
    console.error(err)
    const erro = erroUnicidade(err)
    if (erro) { res.status(409).json({ erro }); return }
    res.status(500).json({ erro: 'Erro ao atualizar sistema.' })
  }
}

export async function remover(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const id = req.params.id as string
    const tenantId = req.adminUser!.tenant_id
    const recusa = await comLockSistemas(tenantId, async tx => {
      const existente = await tx.sistema.findFirst({ where: { id, tenant_id: tenantId } })
      if (!existente) return { status: 404, erro: 'Sistema não encontrado.' }
      const { invalido, token } = lerTokenEdicao(req.query?.atualizado_em)
      if (invalido) return { status: 400, erro: 'atualizado_em inválido.' }
      if (tokenDivergente(token, existente.atualizado_em)) throw new ErroEdicaoConcorrente()
      if (existente.padrao) return { status: 400, erro: 'Sistema padrão não pode ser removido. Defina outro sistema como padrão antes.' }

      // Já inativo: nada muda, o carimbo fica como está.
      if (existente.ativo) await gravarSistema(tx, existente, { ativo: false, padrao: false })
      const aindaTemPadrao = await tx.sistema.count({ where: { tenant_id: tenantId, padrao: true } })
      if (aindaTemPadrao > 0) return null
      const proximo = await tx.sistema.findFirst({ where: { tenant_id: tenantId, ativo: true }, orderBy: [{ nome: 'asc' }, { criado_em: 'asc' }] })
      if (proximo) await gravarSistema(tx, proximo, { padrao: true })
      return null
    })
    if (recusa) { res.status(recusa.status).json({ erro: recusa.erro }); return }
    res.status(204).send()
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflitoSistema(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao remover sistema.' })
  }
}
