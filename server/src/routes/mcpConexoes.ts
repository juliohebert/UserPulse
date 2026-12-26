/**
 * MCP-REMOTO-01B — API do painel (same-origin, sem CORS) para as conexões do próprio usuário. Montada depois de
 * `requireAdminAuth`, SEM `requireAcessoOperacional`: revogar o próprio acesso não depende de plano ou papel.
 * Com o MCP desligado (ou inválido) não há serviço: nada aqui consulta Grants.
 */
import { Router, type Request, type Response } from 'express'
import { origemPermitida } from '../lib/onboardingInterno'
import { CursorConexoesInvalidoError, LIMITE_MAX_CONEXOES, type ServicoConexoesMcp } from '../services/mcpConexoesService'
import { MAX_ID_GRANT } from '../services/mcpOidcGrantService'

export function criarRouterMcpConexoes(servico: Promise<ServicoConexoesMcp | null> | null, opcoes: { producao: boolean }): Router {
  const router = Router()

  router.use((req, res, next) => {
    res.setHeader('cache-control', 'no-store')
    if (!origemPermitida(req.method, req.get('origin'), req.get('host'), opcoes.producao)) { res.status(403).json({ erro: 'Origem não permitida.' }); return }
    next()
  })

  /** Resolve o serviço ou responde; falha de banco vira 503 sem detalhe. */
  const comServico = (rota: (s: ServicoConexoesMcp, req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try {
      const s = await servico
      if (!s) { res.status(404).json({ erro: 'indisponivel' }); return }
      await rota(s, req, res)
    } catch (erro) {
      if (erro instanceof CursorConexoesInvalidoError) { res.status(400).json({ erro: 'cursor_invalido' }); return }
      console.error('[mcp] conexoes:', erro instanceof Error ? erro.name : 'desconhecido')
      res.status(503).json({ erro: 'indisponivel' })
    }
  }

  router.get('/disponibilidade', async (req, res) => {
    const s = await servico
    const disponivel = Boolean(s && s.tenantPiloto(req.adminUser!.tenant_id))
    const conexao = disponivel ? s!.instrucoesPara(req.adminUser as Parameters<ServicoConexoesMcp['instrucoesPara']>[0]) : null
    res.json(conexao ? { disponivel, conexao } : { disponivel })
  })

  router.get('/conexoes', comServico(async (s, req, res) => {
    if (!s.tenantPiloto(req.adminUser!.tenant_id)) { res.status(404).json({ erro: 'indisponivel' }); return }
    const { limite, cursor } = req.query
    // Só inteiro canônico em string: sem array/objeto, sinal, zero à esquerda, fração, expoente ou espaço.
    if (limite !== undefined && !(typeof limite === 'string' && /^[1-9][0-9]*$/.test(limite) && Number(limite) <= LIMITE_MAX_CONEXOES)) {
      res.status(400).json({ erro: 'limite_invalido' }); return
    }
    const n = limite === undefined ? undefined : Number(limite)
    if (cursor !== undefined && typeof cursor !== 'string') { res.status(400).json({ erro: 'cursor_invalido' }); return }
    res.json(await s.listar(req.adminUser!.id, { limite: n, cursor }))
  }))

  // Sem checagem de tenant do piloto: a posse do Grant basta.
  router.delete('/conexoes/:id', comServico(async (s, req, res) => {
    const { id } = req.params
    // Formato inválido, alheio e inexistente respondem o mesmo 404.
    if (typeof id !== 'string' || !id || id.length > MAX_ID_GRANT || await s.revogar(req.adminUser!.id, id) !== 'revogado') {
      res.status(404).json({ erro: 'nao_encontrado' }); return
    }
    res.status(204).end()
  }))

  router.use((_req, res) => { res.status(404).json({ erro: 'Não encontrado.' }) })
  return router
}
