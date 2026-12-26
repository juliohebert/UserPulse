import { Router } from 'express'
import * as notificacoes from '../controllers/notificacoes'
import { notificacoesHabilitadas } from '../lib/notificacoes'

// NOT-02: caixa de notificações do usuário. Montada em index.ts atrás de corsAdmin + requireAdminAuth +
// requireAcessoOperacional. Flag NOTIFICACOES_ENABLED (padrão OFF) → 404 sem tocar no banco. RBAC por módulo do tipo
// é aplicado no controller (filtra por tipos visíveis), não por guard de rota. Sem DELETE (sem exclusão de dados).
const router = Router()

router.use((_req, res, next) => {
  if (!notificacoesHabilitadas()) { res.status(404).json({ erro: 'Não encontrado.' }); return }
  next()
})

router.get('/', notificacoes.listar)
router.get('/contagem', notificacoes.contagem)
router.get('/preferencias', notificacoes.obterPreferencias)
router.put('/preferencias', notificacoes.atualizarPreferencias)
router.post('/marcar-todas', notificacoes.marcarTodas)
router.post('/:id/lida', notificacoes.marcarLida)

export default router
