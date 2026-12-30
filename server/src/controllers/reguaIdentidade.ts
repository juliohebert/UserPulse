import crypto from 'node:crypto'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { decidirAcessoPublico, motivoBloqueioEscrita } from '../lib/tenantGuards'
import { chaveLimite, criarLimiteTentativas } from '../lib/limiteTentativasAuth'
import { reguaEmailDisponivel, sistemasIntegradosEmail } from '../lib/reguaEmail'
import { COMPROVACAO_VALIDADE_MS, destinatarioNoPiloto, hashEmail, hashSegredo, normalizarEmail, novoSegredo, reguaEmailHabilitado, sistemaNoPiloto } from '../lib/reguaIdentidade'

// REG-06A — credencial por sistema (painel) e endpoint único do backend do host. Contrato: docs/produto/regua-pos-feedback.md §9.
// Nunca logar corpo, e-mail, segredo ou comprovação.

const AUTORIZACAO_REGEX = /^Bearer (upi_[A-Za-z0-9_-]{43})$/
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TOLERANCIA_RELOGIO_MS = 5 * 60_000
// Por sistema e por processo (mesmo limiter e limitações da A6).
const limite = criarLimiteTentativas({ limite: 600, janelaMs: 60_000 })

// Só o tipo do erro: a mensagem do Prisma pode repetir argumentos (hash, e-mail).
const logarFalha = (onde: string, err: unknown) => console.error(onde, err instanceof Error ? err.name : 'erro')

async function sistemaDaSessao(req: Request, res: Response) {
  const sistema = await prisma.sistema.findFirst({ where: { id: String(req.params.id), tenant_id: req.adminUser!.tenant_id } })
  if (!sistema) res.status(404).json({ erro: 'Sistema não encontrado.' })
  return sistema
}

/** Estado real para o painel; nunca devolve o segredo nem o hash. */
export async function situacaoCredencial(req: Request, res: Response) {
  try {
    const sistema = await sistemaDaSessao(req, res)
    if (!sistema) return
    const c = await prisma.reguaCredencial.findUnique({ where: { sistema_id: sistema.id }, select: { criado_em: true } })
    res.setHeader('Cache-Control', 'no-store')
    const piloto = sistemaNoPiloto(sistema.id)
    res.json({ habilitado: reguaEmailHabilitado() && piloto, envio_disponivel: reguaEmailDisponivel() && piloto, integrado: (await sistemasIntegradosEmail(sistema.tenant_id)).has(sistema.identificador), criada_em: c?.criado_em ?? null })
  } catch (err) {
    logarFalha('Falha ao consultar credencial de integração:', err)
    res.status(500).json({ erro: 'Erro ao consultar a credencial.' })
  }
}

/** Gera ou substitui (a anterior deixa de valer na hora). O segredo só existe nesta resposta. */
export async function gerarCredencial(req: Request, res: Response) {
  try {
    if (!reguaEmailHabilitado()) return res.status(404).json({ erro: 'Recurso indisponível.' })
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })
    const sistema = await sistemaDaSessao(req, res)
    if (!sistema) return
    if (!sistemaNoPiloto(sistema.id)) return res.status(404).json({ erro: 'Recurso indisponível.' })
    if (!sistema.ativo) return res.status(400).json({ erro: 'Sistema inativo.' })

    const segredo = `upi_${novoSegredo()}`
    const dados = { chave_id: crypto.randomUUID(), segredo_hash: hashSegredo(segredo), criado_por: req.adminUser!.id, criado_em: new Date() }
    await prisma.reguaCredencial.upsert({
      where: { sistema_id: sistema.id },
      create: { sistema_id: sistema.id, tenant_id: sistema.tenant_id, ...dados },
      update: dados,
    })
    res.setHeader('Cache-Control', 'no-store')
    res.status(201).json({ segredo })
  } catch (err) {
    logarFalha('Falha ao gerar credencial de integração:', err)
    res.status(500).json({ erro: 'Erro ao gerar a credencial.' })
  }
}

/** Sem flag nem bloqueio comercial (montada antes de requireAcessoOperacional, ver index.ts): é o botão de emergência. */
export async function revogarCredencial(req: Request, res: Response) {
  try {
    const sistema = await sistemaDaSessao(req, res)
    if (!sistema) return
    await prisma.reguaCredencial.deleteMany({ where: { sistema_id: sistema.id, tenant_id: sistema.tenant_id } })
    res.status(204).end()
  } catch (err) {
    logarFalha('Falha ao revogar credencial de integração:', err)
    res.status(500).json({ erro: 'Erro ao revogar a credencial.' })
  }
}

function lerCorpo(corpo: unknown, agora: Date) {
  const b = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, any>
  const usuarioId: unknown = b.usuario_id
  if (typeof usuarioId !== 'string' || !usuarioId || usuarioId !== usuarioId.trim() || usuarioId.length > 200) return null
  if (b.revogar === true) return { usuarioId, revogar: true as const }
  const email = typeof b.email === 'string' ? b.email.trim() : ''
  const versao = typeof b.consentimento?.versao === 'string' ? b.consentimento.versao.trim() : ''
  const em = new Date(typeof b.consentimento?.em === 'string' ? b.consentimento.em : NaN)
  if (b.email_verificado !== true || email.length > 254 || !EMAIL_REGEX.test(email) || !versao || versao.length > 50) return null
  if (Number.isNaN(em.getTime()) || em.getTime() > agora.getTime() + TOLERANCIA_RELOGIO_MS) return null
  return { usuarioId, revogar: false as const, email, versao, em }
}

export async function emitirIdentidade(req: Request, res: Response) {
  try {
    res.setHeader('Cache-Control', 'no-store')
    if (!reguaEmailHabilitado()) return res.status(404).json({ erro: 'Recurso indisponível.' })
    const segredo = AUTORIZACAO_REGEX.exec(req.headers.authorization ?? '')?.[1]
    const credencial = segredo
      ? await prisma.reguaCredencial.findUnique({ where: { segredo_hash: hashSegredo(segredo) }, include: { sistema: { include: { tenant: true } } } })
      : null
    if (!credencial || !credencial.sistema.ativo || !decidirAcessoPublico(credencial.sistema.tenant, false)) {
      return res.status(401).json({ erro: 'Não autorizado.' })
    }

    const chaveDoLimite = chaveLimite('integracao', credencial.sistema_id)
    const retry = limite.excedido(chaveDoLimite)
    if (retry) {
      res.setHeader('Retry-After', String(retry))
      return res.status(429).json({ erro: 'Muitas requisições.' })
    }
    limite.registrar(chaveDoLimite)

    const agora = new Date()
    const dados = lerCorpo(req.body, agora)
    if (!dados) return res.status(400).json({ erro: 'Dados inválidos.' })
    // Fora do piloto (sistema ou destinatário) só a revogação passa; nada é gravado.
    if (!dados.revogar && !(sistemaNoPiloto(credencial.sistema_id) && destinatarioNoPiloto(hashEmail(dados.email)))) return res.status(404).json({ erro: 'Recurso indisponível.' })
    // Tenant e sistema vêm da credencial, nunca do corpo.
    const identidade = { tenant_id: credencial.tenant_id, sistema_id: credencial.sistema_id, usuario_id: dados.usuarioId }

    const resultado = await prisma.$transaction(async tx => {
      // Lock compartilhado: rotação/revogação espera este commit; se já ocorreu, a credencial antiga é recusada.
      const vigente = await tx.$queryRaw<unknown[]>`SELECT 1 FROM regua_credenciais WHERE sistema_id = ${credencial.sistema_id} AND chave_id = ${credencial.chave_id} FOR SHARE`
      if (!vigente.length) return 'credencial' as const
      await tx.reguaContato.createMany({ data: [identidade], skipDuplicates: true })
      // UPDATE sem efeito que trava o contato até o commit: atestados e revogações da mesma identidade ficam em fila.
      await tx.reguaContato.updateMany({ where: identidade, data: { versao: { increment: 0 } } })
      const atual = (await tx.reguaContato.findFirst({ where: identidade }))!
      const { consentido_em: em, revogado_em } = atual

      if (dados.revogar) {
        // A marca cobre também um aceite datado à frente do relógio (tolerância), que senão voltaria a valer.
        // Nunca recua: repetir a revogação (retry do host) já não tem `em` para lembrar dele.
        const marca = new Date(Math.max(agora.getTime(), em?.getTime() ?? 0, revogado_em?.getTime() ?? 0))
        await tx.reguaContato.updateMany({ where: identidade, data: { email: null, consentido_em: null, consentimento_versao: null, chave_id: null, revogado_em: marca, versao: atual.versao + 1 } })
        return 'revogado' as const
      }
      const mudou = !atual.email || normalizarEmail(atual.email) !== normalizarEmail(dados.email) || atual.consentimento_versao !== dados.versao
      // Monotônico: nada anterior à revogação ou ao aceite gravado; na mesma data, só o mesmo conteúdo.
      if ((revogado_em && dados.em <= revogado_em) || (em && (dados.em < em || (mudou && dados.em.getTime() === em.getTime())))) {
        return 'antigo' as const
      }
      const versao = mudou ? atual.versao + 1 : atual.versao
      await tx.reguaContato.updateMany({
        where: identidade,
        data: { email: dados.email, consentido_em: dados.em, consentimento_versao: dados.versao, chave_id: credencial.chave_id, versao },
      })
      const suprimido = await tx.reguaSupressao.findFirst({ where: { tenant_id: credencial.tenant_id, email_hash: hashEmail(dados.email) } })
      if (suprimido) return 'optout' as const

      const token = novoSegredo()
      const expiraEm = new Date(agora.getTime() + COMPROVACAO_VALIDADE_MS)
      await tx.reguaComprovacao.deleteMany({ where: { contato_id: atual.id, feedback_id: null, expira_em: { lte: agora } } })
      await tx.reguaComprovacao.create({ data: { token_hash: hashSegredo(token), contato_id: atual.id, chave_id: credencial.chave_id, versao, expira_em: expiraEm } })
      return { comprovacao: token, expira_em: expiraEm.toISOString() }
    })

    if (resultado === 'credencial') return res.status(401).json({ erro: 'Não autorizado.' })
    if (resultado === 'revogado') return res.status(204).end()
    if (resultado === 'antigo') return res.status(409).json({ erro: 'Atestado anterior ou divergente do já registrado.' })
    res.json(resultado === 'optout' ? { comprovacao: null, expira_em: null } : resultado)
  } catch (err) {
    logarFalha('Falha na integração de identidade:', err)
    res.status(500).json({ erro: 'Erro ao emitir a comprovação.' })
  }
}
