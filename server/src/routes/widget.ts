import { Router } from 'express'
import * as widget from '../controllers/widget'
import { buscarCampanha, buscarCandidatas } from '../controllers/widget/campanhas'
import { buscarTour, buscarTourCandidatos, registrarEventoTour } from '../controllers/widget/tours'
import { buscarJornadas, registrarEventoJornada } from '../controllers/widget/jornadas'
import { proximaEntregaRegua, confirmarEntregaRegua, responderEntregaRegua } from '../controllers/widget/regua'

import { buscarConteudosAjuda } from '../controllers/widget/ajuda'
import { entregarGravacao, resgatarJornada, resgatarTour, retomarGravador } from '../controllers/widget/autorizacao'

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
router.post('/jornada/evento', registrarEventoJornada)
// SEC-PREVIEW-01A — resgate das autorizações emitidas no painel.
router.post('/autorizacao/tour', resgatarTour)
router.post('/autorizacao/tour/retomar', retomarGravador)
router.post('/autorizacao/tour/entrega', entregarGravacao) // TOUR-RET01
router.post('/autorizacao/jornada', resgatarJornada)
router.get('/ajuda/conteudos', buscarConteudosAjuda)
router.post('/regua/proxima', proximaEntregaRegua)
router.post('/regua/exibida', confirmarEntregaRegua)
router.post('/regua/resposta', responderEntregaRegua)

export default router
