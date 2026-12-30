import { Router } from 'express'
import * as dashboard from '../controllers/dashboard'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'

const router = Router()

// O dashboard de campanha devolve resultados e dados pessoais de respondentes
// (nome, e-mail, telefone, observação) — mesmos dados do CSV de respostas, que
// já exige CAMPANHAS:VISUALIZAR. Sem este guard, um usuário com permissões
// personalizadas sem acesso a Campanhas ainda lia tudo por aqui (SAAS-004/A1).
// O isolamento por tenant continua no controller (findFirst com tenant_id).
router.get('/campanhas/:id', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), dashboard.buscarDashboard)
// Marco de ativação do tenant (primeira exibição registrada): mesma permissão de leitura de Campanhas.
router.get('/primeira-exibicao', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), dashboard.buscarPrimeiraExibicao)
// ONB-UX01: primeiro tour iniciado do tenant — permissão de Tours, independente de Campanhas.
router.get('/primeiro-inicio-tour', requireAcessoModulo('TOURS', 'VISUALIZAR'), dashboard.buscarPrimeiroInicioTour)

export default router
