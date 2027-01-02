import { Router } from 'express'
import * as config from '../controllers/centralAjudaConfig'
import * as visibilidade from '../controllers/centralVisibilidade'
import * as ordem from '../controllers/centralOrdem'
import { requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes } from '../middleware/requireEscritaTenant'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'

const router = Router()

// HELP-06 — leitura do status global (qualquer papel com VISUALIZAR em JORNADAS); opt-in por sistema = só ADMIN.
router.get('/status', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), config.status)
// Opt-in é configuração do SISTEMA: teto ADMIN/SUPER_ADMIN (requireEscritaConfiguracao) E permissão CONFIGURACOES
// GERENCIAR quando personalizada (requireGerenciarModuloConfiguracoes) — mesma regra de PUT /api/sistemas/:id.
router.put('/sistemas/:id/central-ajuda', requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes, config.definirOptIn)
// UX-AJUDA-04 — posição do botão e modo das abas: mesma permissão do opt-in.
router.put('/sistemas/:id/central-config', requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes, config.definirConfig)
// UX-HELP-02 — o que aparece na Central: leitura com JORNADAS VISUALIZAR; escrita com a mesma permissão da configuração.
router.get('/sistemas/:id/visibilidade', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), visibilidade.listar)
router.get('/sistemas/:id/visibilidade/:tipo/:itemId', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), visibilidade.obter)
router.put('/sistemas/:id/visibilidade/:tipo/:itemId', requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes, visibilidade.definir)

// Ordem de exibição na Central: mesmas permissões da visibilidade.
router.get('/sistemas/:id/ordem', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), ordem.listar)
router.put('/sistemas/:id/ordem', requireEscritaConfiguracao, requireGerenciarModuloConfiguracoes, ordem.definir)

export default router
