import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { codificarCursor, decodificarCursor, depoisDoCursor } from '../lib/cursorPagina'
import { limitePagina } from '../lib/notificacoes'
import { CODIGO_CHAVE_REUTILIZADA, MENSAGEM_CHAVE_INVALIDA } from '../lib/campanhaChaveCriacao'
import { CODIGO_EDICAO_CONCORRENTE, lerTokenEdicao, proximoCarimbo, tokenDivergente } from '../lib/edicaoConcorrente'
import { criarLimiteTentativas, type LimiteTentativas } from '../lib/limiteTentativasAuth'
import { OPCOES_TRANSACAO_COM_LOCK } from '../lib/lockTransacional'
import {
  ASSUNTO_MAX, CATEGORIAS, PRIORIDADES, STATUS, TEXTO_MAX, chamadoDoAtendente, chamadoDoCliente, eventoDoAtendente,
  eventoDoCliente, gerarProtocolo, lerPedido, lerTexto, pertence, statusAposRespostaDoCliente, type Lado,
} from '../lib/suporte'

// UX-SUP-01A — /api/suporte: titular = (tenant, usuário) da SESSÃO. /api/admin/suporte (SUPER_ADMIN): fila entre clientes.
// Nenhum id de tenant/autor é lido de body ou query. Conteúdo nunca vai para log.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAO_ENCONTRADO = 'Chamado não encontrado.'

// Só escritas NOVAS contam (leitura e reenvio idempotente nunca são bloqueados). Em memória, por processo.
const HORA = 60 * 60 * 1000
const limiteAbertura = criarLimiteTentativas({ limite: 10, janelaMs: HORA })
const limiteResposta = criarLimiteTentativas({ limite: 30, janelaMs: HORA / 6 })
const limiteAtendente = criarLimiteTentativas({ limite: 120, janelaMs: HORA / 6 })

const incluirAutor = {
  autor: { select: { id: true, nome: true, email: true, ativo: true, tenant: { select: { id: true, codigo: true, nome: true } } } },
} as const
const incluirAutorEvento = { autor: { select: { id: true, nome: true, email: true } } } as const

/** Filtro de titularidade: o cliente só alcança o próprio; o atendente (já exigido pelo router) alcança qualquer um. */
function escopo(req: Request, lado: Lado): Prisma.ChamadoSuporteWhereInput {
  const u = req.adminUser!
  return lado === 'CLIENTE' ? { tenant_id: u.tenant_id, autor_id: u.id } : {}
}

const idValido = (req: Request): string | null => {
  const id = req.params.id
  return typeof id === 'string' && UUID.test(id) ? id : null
}

function falhar(res: Response, err: unknown, mensagem: string) {
  // Só o código/nome: mensagens do Prisma podem repetir o conteúdo enviado.
  console.error('[suporte]', (err as { code?: string })?.code ?? (err as Error)?.name)
  res.status(500).json({ erro: mensagem })
}

const conflitoChave = (res: Response) => res.status(409).json({
  erro: 'Este envio já foi usado com outro conteúdo. Atualize a página e confira antes de reenviar.', codigo: CODIGO_CHAVE_REUTILIZADA,
})
const conflitoEdicao = (res: Response) => res.status(409).json({
  erro: 'O chamado mudou desde que você o abriu. Atualize e tente novamente.', codigo: CODIGO_EDICAO_CONCORRENTE,
})

/** Reserva a vaga antes de gravar (envios paralelos não furam o teto); quem não gravar chama `liberar`. */
function reservar(res: Response, limite: LimiteTentativas, usuarioId: string): boolean {
  const espera = limite.excedido(usuarioId)
  if (espera !== null) {
    res.setHeader('Retry-After', String(espera))
    res.status(429).json({ erro: 'Muitos envios em pouco tempo. Aguarde um pouco e tente novamente.' })
    return false
  }
  limite.registrar(usuarioId)
  return true
}

function lerPagina(req: Request, res: Response, vinculo: string) {
  const limite = limitePagina(req.query.limite)
  const cursor = decodificarCursor(req.query.cursor)
  if (limite === 'invalido' || cursor === 'invalido' || (cursor && cursor.vinculo !== vinculo)) {
    res.status(400).json({ erro: 'Parâmetros de paginação inválidos.' })
    return null
  }
  return { limite, cursor }
}

function cortar<T extends { id: string; criado_em: Date }>(linhas: T[], limite: number, vinculo: string) {
  const pagina = linhas.slice(0, limite)
  const ultima = pagina[pagina.length - 1]
  return { pagina, proximo_cursor: linhas.length > limite && ultima ? codificarCursor(ultima.criado_em, ultima.id, vinculo) : null }
}

const ORDEM = [{ criado_em: 'desc' as const }, { id: 'desc' as const }]

export async function criar(req: Request, res: Response) {
  const u = req.adminUser!
  const assunto = lerTexto(req.body?.assunto, ASSUNTO_MAX, true)
  const descricao = lerTexto(req.body?.descricao, TEXTO_MAX)
  const categoria: unknown = req.body?.categoria
  if (!assunto) return res.status(400).json({ erro: `Informe o assunto, em uma linha de até ${ASSUNTO_MAX} caracteres.` })
  if (!pertence(CATEGORIAS, categoria)) return res.status(400).json({ erro: 'Escolha uma categoria: Erro, Dúvida ou Sugestão.' })
  if (!descricao) return res.status(400).json({ erro: `Descreva o chamado em até ${TEXTO_MAX} caracteres.` })
  const pedido = lerPedido(req.body?.chave_criacao, u.id, { assunto, categoria, descricao })
  if (!pedido) return res.status(400).json({ erro: MENSAGEM_CHAVE_INVALIDA })

  const buscar = () => prisma.chamadoSuporte.findUnique({
    where: { tenant_id_autor_id_chave: { tenant_id: u.tenant_id, autor_id: u.id, chave: pedido.chave } },
  })
  let reservado = false
  let criado = false
  try {
    // Até 5 voltas: P2002 é a mesma chave gravada por um envio paralelo (a volta seguinte a devolve) ou protocolo repetido.
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const existente = await buscar()
      if (existente) {
        if (existente.hash_pedido !== pedido.hash) return conflitoChave(res)
        return res.status(200).json({ chamado: chamadoDoCliente(existente) })
      }
      if (!reservado) {
        if (!reservar(res, limiteAbertura, u.id)) return
        reservado = true
      }
      const agora = new Date()
      try {
        const chamado = await prisma.chamadoSuporte.create({
          data: {
            protocolo: gerarProtocolo(), tenant_id: u.tenant_id, autor_id: u.id, assunto, categoria,
            chave: pedido.chave, hash_pedido: pedido.hash, criado_em: agora, atualizado_em: agora,
            // tenant_id do evento vem da relação composta.
            eventos: { create: [{ autor_id: u.id, lado: 'CLIENTE', tipo: 'MENSAGEM', texto: descricao, criado_em: agora }] },
          },
        })
        criado = true
        return res.status(201).json({ chamado: chamadoDoCliente(chamado) })
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err
      }
    }
    throw new Error('protocolo indisponivel')
  } catch (err) {
    falhar(res, err, 'Não foi possível abrir o chamado. Tente novamente.')
  } finally {
    if (reservado && !criado) limiteAbertura.liberar(u.id)
  }
}

export async function listar(req: Request, res: Response) {
  try {
    const p = lerPagina(req, res, 'meus')
    if (!p) return
    const linhas = await prisma.chamadoSuporte.findMany({
      where: { ...escopo(req, 'CLIENTE'), ...depoisDoCursor('criado_em', p.cursor) }, orderBy: ORDEM, take: p.limite + 1,
    })
    const { pagina, proximo_cursor } = cortar(linhas, p.limite, 'meus')
    res.json({ itens: pagina.map(chamadoDoCliente), proximo_cursor })
  } catch (err) {
    falhar(res, err, 'Não foi possível listar os chamados.')
  }
}

export async function listarFila(req: Request, res: Response) {
  try {
    const { status, prioridade } = req.query
    if ((status !== undefined && !pertence(STATUS, status)) || (prioridade !== undefined && !pertence(PRIORIDADES, prioridade))) {
      return res.status(400).json({ erro: 'Filtro inválido.' })
    }
    const vinculo = `fila:${status ?? ''}:${prioridade ?? ''}`
    const p = lerPagina(req, res, vinculo)
    if (!p) return
    const linhas = await prisma.chamadoSuporte.findMany({
      where: {
        ...(status !== undefined ? { status } : {}), ...(prioridade !== undefined ? { prioridade } : {}),
        ...depoisDoCursor('criado_em', p.cursor),
      },
      orderBy: ORDEM, take: p.limite + 1, include: incluirAutor,
    })
    const { pagina, proximo_cursor } = cortar(linhas, p.limite, vinculo)
    res.json({ itens: pagina.map(chamadoDoAtendente), proximo_cursor })
  } catch (err) {
    falhar(res, err, 'Não foi possível listar a fila.')
  }
}

/** Chamado + página do histórico (mais recente primeiro; o cursor traz os anteriores). */
async function detalhe(req: Request, res: Response, lado: Lado) {
  try {
    const id = idValido(req)
    const chamado = id ? await prisma.chamadoSuporte.findFirst({ where: { id, ...escopo(req, lado) }, include: incluirAutor }) : null
    if (!id || !chamado) return res.status(404).json({ erro: NAO_ENCONTRADO })
    const p = lerPagina(req, res, id)
    if (!p) return
    const linhas = await prisma.chamadoSuporteEvento.findMany({
      where: {
        chamado_id: id, ...(lado === 'CLIENTE' ? { tipo: { not: 'PRIORIDADE' as const } } : {}),
        ...depoisDoCursor('criado_em', p.cursor),
      },
      orderBy: ORDEM, take: p.limite + 1, include: incluirAutorEvento,
    })
    const { pagina, proximo_cursor } = cortar(linhas, p.limite, id)
    res.json(lado === 'CLIENTE'
      ? { chamado: chamadoDoCliente(chamado), eventos: pagina.map(eventoDoCliente), proximo_cursor }
      : { chamado: chamadoDoAtendente(chamado), eventos: pagina.map(eventoDoAtendente), proximo_cursor })
  } catch (err) {
    falhar(res, err, 'Não foi possível abrir o chamado.')
  }
}

export const detalhar = (req: Request, res: Response) => detalhe(req, res, 'CLIENTE')
export const detalharFila = (req: Request, res: Response) => detalhe(req, res, 'SAAS')

/** Serializa as escritas do mesmo chamado. Depois do lock, as leituras já enxergam o que foi confirmado antes. */
async function travar(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM chamados_suporte WHERE id = ${id} FOR UPDATE`
  return tx.chamadoSuporte.findUniqueOrThrow({ where: { id } })
}

async function mensagem(req: Request, res: Response, lado: Lado) {
  const u = req.adminUser!
  const id = idValido(req)
  if (!id) return res.status(404).json({ erro: NAO_ENCONTRADO })
  const texto = lerTexto(req.body?.texto, TEXTO_MAX)
  if (!texto) return res.status(400).json({ erro: `Escreva uma mensagem de até ${TEXTO_MAX} caracteres.` })
  // O carimbo fica fora do hash: o reenvio de uma resposta perdida continua sendo o mesmo pedido.
  const pedido = lerPedido(req.body?.chave_criacao, u.id, { lado, texto }, id)
  if (!pedido) return res.status(400).json({ erro: MENSAGEM_CHAVE_INVALIDA })
  const carimbo = lerTokenEdicao(req.body?.atualizado_em)
  if (lado === 'SAAS' && (carimbo.invalido || !carimbo.token)) {
    return res.status(400).json({ erro: 'Informe o atualizado_em lido do chamado.' })
  }

  const limite = lado === 'CLIENTE' ? limiteResposta : limiteAtendente
  const chaveUnica = { chamado_id_autor_id_chave: { chamado_id: id, autor_id: u.id, chave: pedido.chave } }
  const responder = async (status: number, eventoId: string) => {
    const [chamado, evento] = await Promise.all([
      prisma.chamadoSuporte.findUniqueOrThrow({ where: { id }, include: incluirAutor }),
      prisma.chamadoSuporteEvento.findUniqueOrThrow({ where: { id: eventoId }, include: incluirAutorEvento }),
    ])
    res.status(status).json(lado === 'CLIENTE'
      ? { chamado: chamadoDoCliente(chamado), mensagem: eventoDoCliente(evento) }
      : { chamado: chamadoDoAtendente(chamado), mensagem: eventoDoAtendente(evento) })
  }

  let reservado = false
  let criada = false
  try {
    const alvo = await prisma.chamadoSuporte.findFirst({ where: { id, ...escopo(req, lado) }, select: { id: true } })
    if (!alvo) return res.status(404).json({ erro: NAO_ENCONTRADO })
    const anterior = await prisma.chamadoSuporteEvento.findUnique({ where: chaveUnica })
    if (anterior) {
      if (anterior.hash_pedido !== pedido.hash) return conflitoChave(res)
      return await responder(200, anterior.id)
    }
    if (!reservar(res, limite, u.id)) return
    reservado = true

    const resultado = await prisma.$transaction(async tx => {
      const chamado = await travar(tx, id)
      const repetido = await tx.chamadoSuporteEvento.findUnique({ where: chaveUnica })
      if (repetido) return repetido.hash_pedido === pedido.hash ? { repetido: repetido.id } : 'chave' as const
      if (lado === 'SAAS' && tokenDivergente(carimbo.token, chamado.atualizado_em)) return 'edicao' as const
      let em = proximoCarimbo(chamado.atualizado_em)
      const base = { chamado_id: id, tenant_id: chamado.tenant_id, autor_id: u.id, lado }
      const nova = await tx.chamadoSuporteEvento.create({
        data: { ...base, tipo: 'MENSAGEM', texto, chave: pedido.chave, hash_pedido: pedido.hash, criado_em: em },
      })
      const status = lado === 'CLIENTE' ? statusAposRespostaDoCliente(chamado.status) : chamado.status
      if (status !== chamado.status) {
        em = proximoCarimbo(em)
        await tx.chamadoSuporteEvento.create({ data: { ...base, tipo: 'STATUS', de: chamado.status, para: status, criado_em: em } })
      }
      await tx.chamadoSuporte.update({ where: { id }, data: { status, atualizado_em: em } })
      return { nova: nova.id }
    }, OPCOES_TRANSACAO_COM_LOCK)

    if (resultado === 'chave') return conflitoChave(res)
    if (resultado === 'edicao') return conflitoEdicao(res)
    if ('repetido' in resultado) return await responder(200, resultado.repetido!)
    criada = true
    await responder(201, resultado.nova)
  } catch (err) {
    falhar(res, err, 'Não foi possível enviar a mensagem. Tente novamente.')
  } finally {
    if (reservado && !criada) limite.liberar(u.id)
  }
}

export const responder = (req: Request, res: Response) => mensagem(req, res, 'CLIENTE')
export const responderFila = (req: Request, res: Response) => mensagem(req, res, 'SAAS')

export async function atualizarFila(req: Request, res: Response) {
  const u = req.adminUser!
  const id = idValido(req)
  if (!id) return res.status(404).json({ erro: NAO_ENCONTRADO })
  const status: unknown = req.body?.status
  const prioridade: unknown = req.body?.prioridade
  const carimbo = lerTokenEdicao(req.body?.atualizado_em)
  if (carimbo.invalido || !carimbo.token) return res.status(400).json({ erro: 'Informe o atualizado_em lido do chamado.' })
  if ((status === undefined && prioridade === undefined)
    || (status !== undefined && !pertence(STATUS, status)) || (prioridade !== undefined && !pertence(PRIORIDADES, prioridade))) {
    return res.status(400).json({ erro: 'Informe um status ou uma prioridade válidos.' })
  }
  let reservado = false
  let alterado = false
  try {
    if (!(await prisma.chamadoSuporte.findUnique({ where: { id }, select: { id: true } }))) {
      return res.status(404).json({ erro: NAO_ENCONTRADO })
    }
    if (!reservar(res, limiteAtendente, u.id)) return
    reservado = true
    const resultado = await prisma.$transaction(async tx => {
      const chamado = await travar(tx, id)
      if (tokenDivergente(carimbo.token, chamado.atualizado_em)) return 'edicao' as const
      const mudancas = [
        ...(status !== undefined && status !== chamado.status ? [{ tipo: 'STATUS' as const, de: chamado.status, para: status }] : []),
        ...(prioridade !== undefined && prioridade !== chamado.prioridade
          ? [{ tipo: 'PRIORIDADE' as const, de: chamado.prioridade, para: prioridade }] : []),
      ]
      if (!mudancas.length) return 'igual' as const
      let em = chamado.atualizado_em
      for (const m of mudancas) {
        em = proximoCarimbo(em)
        await tx.chamadoSuporteEvento.create({
          data: { ...m, chamado_id: id, tenant_id: chamado.tenant_id, autor_id: u.id, lado: 'SAAS', criado_em: em },
        })
      }
      // Só os campos enviados são gravados: mudar um nunca redefine o outro.
      await tx.chamadoSuporte.update({
        where: { id },
        data: { ...(status !== undefined ? { status } : {}), ...(prioridade !== undefined ? { prioridade } : {}), atualizado_em: em },
      })
      return 'alterado' as const
    }, OPCOES_TRANSACAO_COM_LOCK)
    if (resultado === 'edicao') return conflitoEdicao(res)
    alterado = resultado === 'alterado'
    const chamado = await prisma.chamadoSuporte.findUniqueOrThrow({ where: { id }, include: incluirAutor })
    res.json({ chamado: chamadoDoAtendente(chamado) })
  } catch (err) {
    falhar(res, err, 'Não foi possível atualizar o chamado.')
  } finally {
    if (reservado && !alterado) limiteAtendente.liberar(u.id)
  }
}
