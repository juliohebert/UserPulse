import { Router } from 'express'
import * as widget from '../controllers/widget'
import { buscarTour, buscarTourCandidatos, registrarEventoTour } from '../controllers/widget/tours'
import { buscarJornadas, registrarEventoJornada } from '../controllers/widget/jornadas'
import { buscarConteudosAjuda } from '../controllers/widget/ajuda'
import { buscarCentralInicial } from '../controllers/widget/centralInicial'
import { onboardingContexto } from '../middleware/onboardingContexto'

// SELF-03A — ALLOWLIST fechada do prefixo interno /api/onboarding/widget: só conteúdo e progresso de tour, jornada e Central
// (os MESMOS handlers do widget público). O contexto (consulta ao banco + reescrita) é por ROTA, então um caminho desconhecido
// nunca dispara a consulta e termina no 404 JSON abaixo (nunca no fallback do SPA). Sem CORS (same-origin, cookie existente).
const router = Router()

router.get('/tour', onboardingContexto, buscarTour)
router.get('/tour/candidatas', onboardingContexto, buscarTourCandidatos)
router.post('/tour/evento', onboardingContexto, registrarEventoTour)
router.get('/jornadas', onboardingContexto, buscarJornadas)
router.post('/jornada/evento', onboardingContexto, registrarEventoJornada)
router.get('/ajuda/conteudos', onboardingContexto, buscarConteudosAjuda)
router.get('/aparencia', onboardingContexto, widget.buscarAparencia)
// PERF-01C: primeira abertura da Central (aparência + jornadas em uma resposta). Só interno; sem equivalente público.
router.get('/central', onboardingContexto, buscarCentralInicial)
router.use((_req, res) => { res.status(404).json({ erro: 'Não encontrado.' }) })

export default router
