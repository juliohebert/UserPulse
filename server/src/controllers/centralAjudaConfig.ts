import { Request, Response } from 'express'
import { motivoBloqueioEscrita } from '../lib/tenantGuards'
import { centralAjudaHabilitada, validarOptInCentral } from '../lib/centralAjuda'
import { ErroEdicaoConcorrente, lerTokenEdicao, tokenDivergente } from '../lib/edicaoConcorrente'
import { comLockSistemas, responderConflitoSistema, gravarSistema } from '../lib/sistemaEscrita'

/**
 * HELP-06 — configuração admin da Central. `status` só informa se o rollout GLOBAL está ligado (booleano, sem expor
 * nenhum valor de ambiente). `definirOptIn` liga/desliga o opt-in de UM sistema do tenant da sessão (ação explícita; nada
 * é ativado automaticamente e a flag global continua mandando).
 */
export function status(_req: Request, res: Response) {
  res.json({ global_habilitada: centralAjudaHabilitada() })
}

export async function definirOptIn(req: Request, res: Response) {
  try {
    const tenantId = req.adminUser!.tenant_id
    const bloqueio = motivoBloqueioEscrita(req.adminUser!.tenant)
    if (bloqueio) return res.status(403).json({ erro: bloqueio })

    const id = String(req.params.id)
    const select = { id: true, tenant_id: true, ativo: true, central_ajuda: true, atualizado_em: true } as const
    // Mesmo lock e carimbo das escritas de Sistema: opt-in e edição não se sobrescrevem.
    const resposta = await comLockSistemas(tenantId, async tx => {
      const sistema = await tx.sistema.findFirst({ where: { id, tenant_id: tenantId }, select })
      if (!sistema) return { status: 404, corpo: { erro: 'Sistema não encontrado.' } }
      const { invalido, token } = lerTokenEdicao(req.body?.atualizado_em)
      if (invalido) return { status: 400, corpo: { erro: 'atualizado_em inválido.' } }
      if (tokenDivergente(token, sistema.atualizado_em)) throw new ErroEdicaoConcorrente()
      const r = validarOptInCentral(req.body, sistema.ativo)
      if ('erro' in r) return { status: 400, corpo: { erro: r.erro } }

      // Mesmo valor: nada muda e o carimbo fica como está (não gera conflito falso em quem está editando).
      let atual = sistema
      if (r.valor !== sistema.central_ajuda) {
        // Ligar exige ativo:true também na condição do UPDATE.
        await gravarSistema(tx, sistema, { central_ajuda: r.valor }, r.valor ? { ativo: true } : {})
        atual = (await tx.sistema.findFirst({ where: { id, tenant_id: tenantId }, select }))!
      }
      return { status: 200, corpo: { id: atual.id, central_ajuda: atual.central_ajuda, atualizado_em: atual.atualizado_em } }
    })
    res.status(resposta.status).json(resposta.corpo)
  } catch (err) {
    if (err instanceof ErroEdicaoConcorrente) return responderConflitoSistema(res)
    console.error(err)
    res.status(500).json({ erro: 'Erro ao configurar a Central de Ajuda.' })
  }
}
