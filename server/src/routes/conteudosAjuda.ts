import { Router } from 'express'
import * as conteudos from '../controllers/conteudosAjuda'
import { requireEscritaConteudo } from '../middleware/requireEscritaTenant'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'

const router = Router()

// HELP-04 — mesmo RBAC do módulo JORNADAS (leitura VISUALIZAR; escrita ADMIN+EDITOR). Sem DELETE: arquivar.
router.get('/', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), conteudos.listar)
router.post('/', requireEscritaConteudo('JORNADAS'), conteudos.criar)
router.get('/:id', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), conteudos.buscarPorId)
router.put('/:id', requireEscritaConteudo('JORNADAS'), conteudos.atualizar)
router.post('/:id/publicar', requireEscritaConteudo('JORNADAS'), conteudos.publicar)
router.post('/:id/arquivar', requireEscritaConteudo('JORNADAS'), conteudos.arquivar)

export default router
