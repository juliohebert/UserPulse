import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { validarBooleanosEstritos } from '../lib/validacao'
import { CODIGO_EDICAO_CONCORRENTE, ErroEdicaoConcorrente, lerTokenEdicao, proximoCarimbo, tokenDivergente } from '../lib/edicaoConcorrente'
import { comLockSistemas } from '../lib/sistemaEscrita'

// CONS-02F — as escritas do catálogo usam o mesmo lock por tenant das escritas de Sistema: o identificador copiado para
// a tela não pode ficar velho por um rename simultâneo. Toda leitura que decide a escrita é feita em `tx`, após o lock.
async function resolverSistema(tx: Prisma.TransactionClient, tenantId: string, sistemaId?: string, sistemaTexto?: string) {
  if (sistemaId?.trim()) {
    return tx.sistema.findFirst({ where: { id: sistemaId.trim(), tenant_id: tenantId } })
  }
  if (sistemaTexto?.trim()) {
    return tx.sistema.findFirst({ where: { tenant_id: tenantId, identificador: sistemaTexto.trim() } })
  }
  return null
}

/** CAS por tenant + carimbo lido (mesmo sem token do cliente), sempre avançando o carimbo. */
async function gravarTela(
  tx: Prisma.TransactionClient,
  lida: { id: string; tenant_id: string; atualizado_em: Date },
  data: Prisma.TelaCatalogoUncheckedUpdateManyInput,
) {
  const { count } = await tx.telaCatalogo.updateMany({
    where: { id: lida.id, tenant_id: lida.tenant_id, atualizado_em: lida.atualizado_em },
    data: { ...data, atualizado_em: proximoCarimbo(lida.atualizado_em) },
  })
  if (!count) throw new ErroEdicaoConcorrente()
}

function responderConflitoTela(res: Response) {
  return res.status(409).json({
    codigo: CODIGO_EDICAO_CONCORRENTE,
    erro: 'Esta tela foi alterada por outra pessoa ou em outra aba depois que você a abriu. Nada foi salvo.',
  })
}

function urlConterValida(modoIdentificacao: string, urlConter?: string | null): boolean {
  if (modoIdentificacao !== 'url_contem' || !urlConter) return true
  return urlConter.startsWith('/') && !/^https?:\/\//i.test(urlConter) && !/[\s,]/.test(urlConter)
}

function normalizarUrlConter(valor?: string): string | null {
  const limpo = valor?.trim()
  if (!limpo) return null
  if (!/^https?:\/\//i.test(limpo)) return limpo
  try {
    const url = new URL(limpo)
    return `${url.pathname}${url.search}${url.hash}` || '/'
  } catch {
    return limpo
  }
}

export async function listar(req: Request, res: Response) {
  try {
    const ativo = req.query.ativo as string | undefined
    const busca = req.query.busca as string | undefined

    const where: Prisma.TelaCatalogoWhereInput = { tenant_id: req.adminUser!.tenant_id }
    if (ativo === 'true') where.ativo = true
    if (ativo === 'false') where.ativo = false
    if (busca?.trim()) {
      const term = busca.trim()
      where.OR = [
        { nome: { contains: term, mode: 'insensitive' } },
        { sistema: { contains: term, mode: 'insensitive' } },
        { sistemaConfig: { nome: { contains: term, mode: 'insensitive' } } },
        { categoria: { contains: term, mode: 'insensitive' } },
        { url_contem: { contains: term, mode: 'insensitive' } },
      ]
    }
    const telas = await prisma.telaCatalogo.findMany({
      where,
      orderBy: [{ categoria: 'asc' }, { nome: 'asc' }],
      include: { sistemaConfig: true },
    })
    res.json(telas)
  } catch {
    res.status(500).json({ erro: 'Erro ao listar catálogo.' })
  }
}

export async function criar(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const { nome, sistema_id, sistema, categoria, modo_identificacao, tela, url_contem, data_cy, ativo } = req.body as {
      nome?: string; sistema_id?: string; sistema?: string; categoria?: string; modo_identificacao?: string
      tela?: string; url_contem?: string; data_cy?: string; ativo?: boolean
    }
    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })
    const tenantId = req.adminUser!.tenant_id
    // A resposta só sai depois do commit: dentro do lock apenas se decide o que responder.
    const r = await comLockSistemas(tenantId, async tx => {
      const sistemaConfig = await resolverSistema(tx, tenantId, sistema_id, sistema)
      if (!nome?.trim() || !sistemaConfig || !categoria?.trim() || !modo_identificacao?.trim()) {
        return { status: 400, corpo: { erro: 'nome, sistema_id, categoria e modo_identificacao são obrigatórios.' } }
      }
      const urlConter = normalizarUrlConter(url_contem)
      if (!urlConterValida(modo_identificacao.trim(), urlConter)) {
        return { status: 400, corpo: { erro: 'Caminho da URL deve ser um único caminho relativo, como /app/faturamento.' } }
      }
      const nova = await tx.telaCatalogo.create({
        data: {
          tenant_id: tenantId,
          sistema_id: sistemaConfig.id,
          nome: nome.trim(),
          sistema: sistemaConfig.identificador,
          categoria: categoria.trim(),
          modo_identificacao: modo_identificacao.trim(),
          tela: tela?.trim() || null,
          url_contem: urlConter,
          data_cy: data_cy?.trim() || null,
          ativo: ativo !== false,
        },
      })
      return { status: 201, corpo: nova }
    })
    res.status(r.status).json(r.corpo)
  } catch {
    res.status(500).json({ erro: 'Erro ao criar tela.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const id = req.params.id as string
    const { nome, sistema_id, sistema, categoria, modo_identificacao, tela, url_contem, data_cy, ativo } = req.body as {
      nome?: string; sistema_id?: string; sistema?: string; categoria?: string; modo_identificacao?: string
      tela?: string; url_contem?: string; data_cy?: string; ativo?: boolean
    }
    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })
    const tenantId = req.adminUser!.tenant_id
    const r = await comLockSistemas(tenantId, async tx => {
      const existente = await tx.telaCatalogo.findFirst({ where: { id, tenant_id: tenantId } })
      if (!existente) return { status: 404, corpo: { erro: 'Tela não encontrada.' } }

      const { invalido, token } = lerTokenEdicao(req.body?.atualizado_em)
      if (invalido) return { status: 400, corpo: { erro: 'atualizado_em inválido.' } }
      // Antes das demais validações: quem tem versão velha precisa saber disso.
      if (tokenDivergente(token, existente.atualizado_em)) throw new ErroEdicaoConcorrente()

      const sistemaConfig = await resolverSistema(tx, tenantId, sistema_id, sistema)
      if (!nome?.trim() || !sistemaConfig || !categoria?.trim() || !modo_identificacao?.trim()) {
        return { status: 400, corpo: { erro: 'nome, sistema_id, categoria e modo_identificacao são obrigatórios.' } }
      }
      const urlConter = normalizarUrlConter(url_contem)
      if (!urlConterValida(modo_identificacao.trim(), urlConter)) {
        return { status: 400, corpo: { erro: 'Caminho da URL deve ser um único caminho relativo, como /app/faturamento.' } }
      }
      await gravarTela(tx, existente, {
        nome: nome.trim(),
        sistema_id: sistemaConfig.id,
        sistema: sistemaConfig.identificador,
        categoria: categoria.trim(),
        modo_identificacao: modo_identificacao.trim(),
        tela: tela?.trim() || null,
        url_contem: urlConter,
        data_cy: data_cy?.trim() || null,
        ativo: ativo !== undefined ? ativo : existente.ativo,
      })
      return { status: 200, corpo: await tx.telaCatalogo.findFirst({ where: { id, tenant_id: tenantId } }) }
    })
    res.status(r.status).json(r.corpo)
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflitoTela(res)
    res.status(500).json({ erro: 'Erro ao atualizar tela.' })
  }
}

export async function remover(req: Request, res: Response) {
  try {
    const bloqueioEscrita = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueioEscrita) { res.status(403).json({ erro: bloqueioEscrita }); return }

    const id = req.params.id as string
    const tenantId = req.adminUser!.tenant_id
    const recusa = await comLockSistemas(tenantId, async tx => {
      const existente = await tx.telaCatalogo.findFirst({ where: { id, tenant_id: tenantId } })
      if (!existente) return { status: 404, erro: 'Tela não encontrada.' }
      const { invalido, token } = lerTokenEdicao(req.query?.atualizado_em)
      if (invalido) return { status: 400, erro: 'atualizado_em inválido.' }
      if (tokenDivergente(token, existente.atualizado_em)) throw new ErroEdicaoConcorrente()

      // Já inativa: nada muda, o carimbo fica como está.
      if (existente.ativo) await gravarTela(tx, existente, { ativo: false })
      return null
    })
    if (recusa) { res.status(recusa.status).json({ erro: recusa.erro }); return }
    res.status(204).send()
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflitoTela(res)
    res.status(500).json({ erro: 'Erro ao remover tela.' })
  }
}
