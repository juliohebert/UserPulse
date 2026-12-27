import { Router } from 'express'
import * as jornadas from '../controllers/jornadas'
import { emitirAutorizacaoJornada } from '../controllers/autorizacaoPrevia'
import { requireEscritaConteudo, requireExclusaoOuImportacaoConteudo } from '../middleware/requireEscritaTenant'
import { requireAcessoModulo } from '../middleware/requireAcessoModulo'

const router = Router()

// Fase 1 de permissões personalizadas — leitura passa a exigir ao menos
// VISUALIZAR no módulo JORNADAS (antes, GET era aberto a qualquer papel
// autenticado sem guard nenhum).
router.get('/', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), jornadas.listar)
router.post('/', requireEscritaConteudo('JORNADAS'), jornadas.criar)
router.get('/:id', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), jornadas.buscarPorId)
router.get('/:id/resultados', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), jornadas.buscarResultados)
// SEC-PREVIEW-01 — autorização de prévia (somente leitura).
router.post('/:id/autorizacao-previa', requireAcessoModulo('JORNADAS', 'VISUALIZAR'), emitirAutorizacaoJornada)
router.put('/:id', requireEscritaConteudo('JORNADAS'), jornadas.atualizar)
// E02: copia inativa (mesmo guard de criação/edição — ADMIN+EDITOR; hard-delete continua só ADMIN).
router.post('/:id/duplicar', requireEscritaConteudo('JORNADAS'), jornadas.duplicar)
// Exclusão de verdade (hard delete, ver controller) — reservada a ADMIN.
router.delete('/:id', requireExclusaoOuImportacaoConteudo('JORNADAS'), jornadas.remover)

export default router
