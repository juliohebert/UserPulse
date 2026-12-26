import { Request, Response } from 'express'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { montarAparenciaPublica } from '../widget'
import { listarJornadasComProgresso } from './jornadas'

// PERF-01C — GET /api/onboarding/widget/central: primeira abertura da Central INTERNA em uma única resposta. Só é montada
// depois de auth + acesso operacional + onboardingContexto (que reescreve a query com tenant/sistema/usuário do servidor).
// Jornadas só são consultadas com opt-in confirmado. `jornadas: null` = falha só delas (a aba mostra erro com nova tentativa,
// como em GET /jornadas; o resto da Central continua utilizável).
export async function buscarCentralInicial(req: Request, res: Response) {
  res.set('Cache-Control', 'no-store')
  try {
    const resolucao = await resolverTenantPublico(req.query.public_key)
    if (!resolucao.ok || resolucao.interno !== true) return res.status(404).json({ erro: 'Indisponível.' })

    const aparencia = await montarAparenciaPublica(resolucao, String(req.query.sistema))
    if (aparencia.central_ajuda !== true) return res.json({ aparencia })

    const jornadas = await listarJornadasComProgresso(resolucao.tenantId, req.query).catch(err => {
      console.error(err)
      return null
    })
    res.json({ aparencia, jornadas })
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao abrir a Central de Ajuda.' })
  }
}
