import { Router } from 'express'
import * as regua from '../controllers/reguaFeedback'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'
import { requireEscritaConteudo } from '../middleware/requireEscritaTenant'

// REG-03: configuração da régua pós-feedback. Mesmo RBAC de Campanhas (leitura = VISUALIZAR, escrita = GERENCIAR);
// montada em index.ts atrás de requireAdminAuth + requireAcessoOperacional. Sem DELETE (histórico preservado: pausar).
const router = Router()

router.get('/', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), regua.listar)
router.post('/', requireEscritaConteudo('CAMPANHAS'), regua.criar)
router.get('/:id/resumo', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), regua.resumo) // REG-08 (somente leitura)
router.get('/:id/respostas', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), regua.respostas)
router.get('/:id', requireAcessoModulo('CAMPANHAS', 'VISUALIZAR'), regua.buscarPorId)
router.put('/:id', requireEscritaConteudo('CAMPANHAS'), regua.atualizar)

export default router
