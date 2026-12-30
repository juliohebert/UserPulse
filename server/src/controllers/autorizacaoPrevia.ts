import { Request, Response } from 'express'
import { randomUUID } from 'node:crypto'
import prisma from '../lib/prisma'
import {
  assinarJornada, assinarTour, motivoRequerenteNegado, origemAutorizada, ORIENTACAO_FLUXO_GRANDE, PASSOS_MAX,
  pedidoJornadaSchema, pedidoTourSchema, RASCUNHO_MAX_BYTES, type UsoAutorizacao,
} from '../lib/autorizacaoPrevia'
import { consumirEntrega, lerEntrega, retornoDiretoHabilitado } from '../lib/gravacaoEntrega'
import { normalizarPassoTour, validarPassos, type PassoInput } from './tours'

// SEC-PREVIEW-01A — emissão AUTENTICADA (cookie + RBAC no router). A emissão não escreve no banco.

/** Requerente + sistema ATIVO do próprio tenant + origem da URL. Responde o erro e devolve null. */
async function autorizarDestino(req: Request, res: Response, uso: UsoAutorizacao, sistemaId: string, url: string) {
  const usuario = req.adminUser!
  const motivo = motivoRequerenteNegado(usuario, uso)
  if (motivo) { res.status(403).json({ erro: motivo }); return null }
  const sistema = await prisma.sistema.findFirst({
    where: { id: sistemaId, tenant_id: usuario.tenant_id, ativo: true },
    select: { id: true, identificador: true, url_base: true, dominios: true },
  })
  if (!sistema) { res.status(404).json({ erro: 'Sistema não encontrado ou inativo.' }); return null }
  const origin = origemAutorizada(url, sistema)
  if (!origin) { res.status(400).json({ erro: 'A URL não pertence aos endereços cadastrados neste sistema.' }); return null }
  return {
    sistema,
    vinculo: { v: 1 as const, tenant_id: usuario.tenant_id, public_key: usuario.tenant.public_key, admin_user_id: usuario.id, sistema_id: sistema.id, origin },
  }
}

function falha(res: Response, err: unknown) {
  // Só o tipo do erro: mensagens do Prisma podem repetir argumentos.
  console.error('Erro ao emitir autorização de prévia:', err instanceof Error ? err.name : typeof err)
  res.status(500).json({ erro: 'Erro ao autorizar a prévia.' })
}

export async function emitirAutorizacaoTour(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const pedido = pedidoTourSchema.safeParse(req.body)
    if (!pedido.success) {
      return res.status(400).json({ erro: 'Dados inválidos para autorizar.', campos: pedido.error.issues.map(i => i.path.join('.')).slice(0, 10) })
    }
    const { modo, sistema_id, url, titulo = '', descricao = '', prioridade = 0, tour_existente = false, passos = [] } = pedido.data
    if (passos.length > PASSOS_MAX) return res.status(413).json({ erro: ORIENTACAO_FLUXO_GRANDE })

    // Rascunho: seletor pode estar vazio (exigirSeletor=false); o resto vale como no cadastro.
    const { erro, lista } = validarPassos(passos as PassoInput[], false)
    if (erro) return res.status(400).json({ erro })
    if (modo === 'previa' && lista.length === 0) return res.status(400).json({ erro: 'Informe ao menos um passo para a prévia.' })
    const rascunho = { titulo, descricao, prioridade, tour_existente, passos: lista.map(normalizarPassoTour) }
    if (Buffer.byteLength(JSON.stringify(rascunho)) > RASCUNHO_MAX_BYTES) return res.status(413).json({ erro: ORIENTACAO_FLUXO_GRANDE })

    const destino = await autorizarDestino(req, res, 'tour', sistema_id, url)
    if (!destino) return
    const entrega = modo === 'gravador' && retornoDiretoHabilitado() ? { entrega_id: randomUUID() } : {}
    res.json({
      ...assinarTour({ ...destino.vinculo, ...entrega, modo, rascunho }),
      modo, origin: destino.vinculo.origin, sistema: destino.sistema.identificador, ...entrega,
    })
  } catch (err) {
    falha(res, err)
  }
}

export async function emitirAutorizacaoJornada(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const pedido = pedidoJornadaSchema.safeParse(req.body)
    if (!pedido.success) return res.status(400).json({ erro: 'Informe sistema_id e url.' })
    const jornada = await prisma.jornada.findFirst({
      where: { id: String(req.params.id), tenant_id: req.adminUser!.tenant_id },
      select: { id: true, sistema_id: true },
    })
    if (!jornada) return res.status(404).json({ erro: 'Jornada não encontrada.' })
    if (jornada.sistema_id && jornada.sistema_id !== pedido.data.sistema_id) {
      return res.status(400).json({ erro: 'Esta jornada pertence a outro sistema. Escolha o sistema da jornada.' })
    }
    const destino = await autorizarDestino(req, res, 'jornada', pedido.data.sistema_id, pedido.data.url)
    if (!destino) return
    res.json({
      ...assinarJornada({ ...destino.vinculo, modo: 'previa', jornada_id: jornada.id }),
      jornada_id: jornada.id, origin: destino.vinculo.origin, sistema: destino.sistema.identificador,
    })
  } catch (err) {
    falha(res, err)
  }
}

// TOUR-RET01 — leitura e consumo pelo próprio autor. Outro tenant, usuário ou sistema = mesmo 404.
async function donoDaEntrega(req: Request, res: Response, sistemaId: unknown) {
  const usuario = req.adminUser!
  const motivo = motivoRequerenteNegado(usuario, 'tour')
  if (motivo) { res.status(403).json({ erro: motivo }); return null }
  // Filtro com `undefined` seria ignorado pelo Prisma: exigir texto.
  if (typeof sistemaId !== 'string' || !sistemaId) { res.status(400).json({ erro: 'Informe sistema_id.' }); return null }
  const sistema = await prisma.sistema.findFirst({ where: { id: sistemaId, tenant_id: usuario.tenant_id, ativo: true }, select: { id: true } })
  if (!sistema) { res.status(404).json({ erro: ENTREGA_AUSENTE }); return null }
  return { id: String(req.params.id), tenant_id: usuario.tenant_id, admin_user_id: usuario.id, sistema_id: sistemaId }
}

const ENTREGA_AUSENTE = 'Gravação não encontrada ou expirada.'

export async function lerGravacao(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const dono = await donoDaEntrega(req, res, req.query.sistema_id)
    if (!dono) return
    const entrega = await lerEntrega(dono)
    if (!entrega) return res.status(404).json({ erro: ENTREGA_AUSENTE })
    if (entrega.consumida_em) return res.status(410).json({ erro: 'Gravação já aplicada no editor.' })
    res.json({ passos: entrega.passos, expira_em: entrega.expira_em.toISOString() })
  } catch (err) {
    console.error('Erro ao ler gravação:', err instanceof Error ? err.name : typeof err)
    res.status(500).json({ erro: 'Erro ao buscar a gravação.' })
  }
}

export async function consumirGravacao(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const dono = await donoDaEntrega(req, res, req.body?.sistema_id)
    if (!dono) return
    if (!(await consumirEntrega(dono))) return res.status(404).json({ erro: ENTREGA_AUSENTE })
    res.json({ ok: true })
  } catch (err) {
    console.error('Erro ao consumir gravação:', err instanceof Error ? err.name : typeof err)
    res.status(500).json({ erro: 'Erro ao confirmar a gravação.' })
  }
}
