import { Router } from 'express'
import * as regua from '../controllers/reguaFeedback'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'
import { requireEscritaConteudo } from '../middleware/requireEscritaTenant'

// REG-03: configuração da régua pós-feedback. Módulo próprio REGUA_FEEDBACK (leitura = VISUALIZAR, escrita = GERENCIAR),
// independente de CAMPANHAS; montada em index.ts atrás de requireAdminAuth + requireAcessoOperacional. Sem DELETE
// (histórico preservado: pausar).
const router = Router()

router.get('/', requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), regua.listar)
router.post('/', requireEscritaConteudo('REGUA_FEEDBACK'), regua.criar)
router.get('/campanhas', requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), regua.listarCampanhas) // antes de /:id
router.get('/:id/resumo', requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), regua.resumo) // REG-08 (somente leitura)
router.get('/:id/respostas', requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), regua.respostas)
router.get('/:id', requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), regua.buscarPorId)
router.put('/:id', requireEscritaConteudo('REGUA_FEEDBACK'), regua.atualizar)

export default router
