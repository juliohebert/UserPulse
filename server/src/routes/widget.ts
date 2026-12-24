import { Router } from 'express'
import * as widget from '../controllers/widget'
import { buscarCampanha, buscarCandidatas } from '../controllers/widget/campanhas'
import { buscarTour, buscarTourCandidatos, registrarEventoTour } from '../controllers/widget/tours'
import { buscarJornadas, buscarPreviewJornada, registrarEventoJornada } from '../controllers/widget/jornadas'
import { proximaEntregaRegua, confirmarEntregaRegua, responderEntregaRegua } from '../controllers/widget/regua'

import { buscarConteudosAjuda } from '../controllers/widget/ajuda'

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
router.get('/tour', buscarTour)
router.get('/aparencia', widget.buscarAparencia)
router.get('/tour/candidatas', buscarTourCandidatos)
router.post('/tour/evento', registrarEventoTour)
router.get('/jornadas', buscarJornadas)
router.get('/jornadas/preview', buscarPreviewJornada)
router.post('/jornada/evento', registrarEventoJornada)
router.get('/ajuda/conteudos', buscarConteudosAjuda)
router.post('/regua/proxima', proximaEntregaRegua)
router.post('/regua/exibida', confirmarEntregaRegua)
router.post('/regua/resposta', responderEntregaRegua)

export default router
