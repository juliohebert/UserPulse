import type { Request, Response } from 'express'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { isAlwaysShowUser } from '../../lib/usuarioValidacao'
import { reguaFeedbackHabilitada, reguaInAppExposta } from '../../lib/reguaFeedback'
import { confirmarExibicao, reivindicarEntrega, responderEntrega, type IdentidadeRegua } from '../../lib/reguaFeedbackEntrega'

/**
 * REG-05a — endpoints públicos da entrega in-app (consumidos pelo widget na REG-05b). Flag global desligada, usuário QA
 * (always-show), tenant inválido ou sem opt-in: `proxima` 204 / `exibida` e `resposta` 404 genérico (nunca revela por quê;
 * flag desligada e QA sem NENHUMA consulta). Identidade (sistema + usuario_id) vem do body e é só
 * escopo de consulta: A5 está adiado, nada aqui a comprova. Resposta nunca inclui ids internos, nota ou dados pessoais.
 */
const CAMPO_MAX = 200
const texto = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().length <= CAMPO_MAX ? v.trim() : null)

// Fora do gate: `proxima` responde 204 (nada a mostrar); `exibida`/`resposta` respondem 404 genérico — 204 diria
// falsamente que a exibição/resposta foi registrada.
async function identidade(req: Request, res: Response, semEfeito: 204 | 404 = 204): Promise<IdentidadeRegua | null> {
  const recusar = () => { if (semEfeito === 404) res.status(404).json({ erro: 'Mensagem indisponível.' }); else res.status(204).end(); return null }
  if (!reguaFeedbackHabilitada()) return recusar()
  const sistema = texto(req.body?.sistema)
  const usuarioId = texto(req.body?.usuario_id)
  if (!sistema || !usuarioId) { res.status(400).json({ erro: 'sistema e usuario_id são obrigatórios.' }); return null }
  if (isAlwaysShowUser(usuarioId)) return recusar() // QA "sempre mostrar": nunca consome régua, e sem consulta ao banco
  const tenant = await resolverTenantPublico(req.body?.public_key)
  if (!tenant.ok || !reguaInAppExposta(tenant.reguaFeedbackOptin)) return recusar()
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
    const id = await identidade(req, res, 404); if (!id) return
    const r = await confirmarExibicao(id, req.body?.claim_token)
    return r === 'ok' ? res.status(204).end() : res.status(404).json({ erro: 'Mensagem indisponível.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao confirmar a exibição.' })
  }
}

export async function responderEntregaRegua(req: Request, res: Response) {
  try {
    const id = await identidade(req, res, 404); if (!id) return
    const r = await responderEntrega(id, req.body?.claim_token, req.body?.resposta)
    if (r === 'invalido') return res.status(400).json({ erro: 'Resposta inválida.' })
    return r === 'ok' ? res.status(204).end() : res.status(404).json({ erro: 'Mensagem indisponível.' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao registrar a resposta.' })
  }
}
