import type { Request, Response } from 'express'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { reguaFeedbackHabilitada, reguaInAppExposta } from '../../lib/reguaFeedback'
import { confirmarExibicao, reivindicarEntrega, responderEntrega, type IdentidadeRegua } from '../../lib/reguaFeedbackEntrega'

/**
 * REG-05a — endpoints públicos da entrega in-app (ainda sem consumo pelo widget). Flag global desligada: 204 sem NENHUMA
 * consulta; tenant inválido/sem opt-in: 204 (nunca revela por quê). Identidade (sistema + usuario_id) vem do body e é só
 * escopo de consulta: A5 está adiado, nada aqui a comprova. Resposta nunca inclui ids internos, nota ou dados pessoais.
 */
const CAMPO_MAX = 200
const texto = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().length <= CAMPO_MAX ? v.trim() : null)

async function identidade(req: Request, res: Response): Promise<IdentidadeRegua | null> {
  if (!reguaFeedbackHabilitada()) { res.status(204).end(); return null }
  const sistema = texto(req.body?.sistema)
  const usuarioId = texto(req.body?.usuario_id)
  if (!sistema || !usuarioId) { res.status(400).json({ erro: 'sistema e usuario_id são obrigatórios.' }); return null }
  const tenant = await resolverTenantPublico(req.body?.public_key)
  if (!tenant.ok || !reguaInAppExposta(tenant.reguaFeedbackOptin)) { res.status(204).end(); return null }
  return { tenantId: tenant.tenantId, sistema, usuarioId }
}

export async function proximaEntregaRegua(req: Request, res: Response) {
  try {
    const id = await identidade(req, res); if (!id) return
    const e = await reivindicarEntrega(id)
    if (!e) return res.status(204).end()
    res.json({ mensagem: e.mensagem, claim_token: e.token, claim_expira_em: e.claimExpiraEm })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar a mensagem.' })
  }
}

export async function confirmarEntregaRegua(req: Request, res: Response) {
  try {
    const id = await identidade(req, res); if (!id) return
    const r = await confirmarExibicao(id, req.body?.claim_token)
    return r === 'ok' ? res.status(204).end() : res.status(404).json({ erro: 'Mensagem indisponível.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao confirmar a exibição.' })
  }
}

export async function responderEntregaRegua(req: Request, res: Response) {
  try {
    const id = await identidade(req, res); if (!id) return
    const r = await responderEntrega(id, req.body?.claim_token, req.body?.resposta)
    if (r === 'invalido') return res.status(400).json({ erro: 'Resposta inválida.' })
    return r === 'ok' ? res.status(204).end() : res.status(404).json({ erro: 'Mensagem indisponível.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar a resposta.' })
  }
}
