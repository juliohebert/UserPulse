import { Router } from 'express'
import * as widget from '../controllers/widget'
import { buscarCampanha, buscarCandidatas } from '../controllers/widget/campanhas'

const router = Router()

router.get('/campanha', buscarCampanha)
router.get('/candidatas', buscarCandidatas)
router.post('/evento', widget.registrarEvento)
router.post('/feedback', widget.registrarFeedback)
router.patch('/feedback/:id/telefone', widget.atualizarTelefone)
router.post('/feedback/utilidade-destaque', widget.registrarUtilidadeDestaque)
router.post('/confirmacao', widget.registrarConfirmacao)
router.post('/conclusao-evento', widget.registrarConclusaoEvento)
router.post('/eventos', widget.registrarEventoUsuario)
router.get('/tour', widget.buscarTour)
router.get('/aparencia', widget.buscarAparencia)
router.get('/tour/candidatas', widget.buscarTourCandidatos)
router.post('/tour/evento', widget.registrarEventoTour)
router.get('/jornadas', widget.buscarJornadas)
router.get('/jornadas/preview', widget.buscarPreviewJornada)
router.post('/jornada/evento', widget.registrarEventoJornada)

export default router
