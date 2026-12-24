import { Router } from 'express'
import * as auth from '../controllers/auth'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { criarLimitesAuth } from '../middleware/limitarAuth'

const router = Router()
// A6 fase 1: freio de tentativas só nas rotas públicas que custam bcrypt/e-mail/criação de conta
// (login, cadastro, esqueci-senha, redefinir-senha). Convite fica de fora: exige token de alta entropia e o
// aceite só chega ao bcrypt com convite válido. Ver middleware/limitarAuth.ts.
const limites = criarLimitesAuth()

// login é a única rota deste router que fica pública (é o próprio ato de se
// autenticar) — me/logout exigem sessão já válida.
router.post('/login', limites.login, auth.login)
router.get('/me', requireAdminAuth, auth.me)
router.post('/logout', auth.logout)
router.post('/trocar-senha', requireAdminAuth, auth.trocarSenha)
// Fase 6B — cadastro público self-service. Públicas pelo mesmo motivo de
// /login: são o próprio ato de criar a conta, ainda não existe sessão pra
// exigir (ver auth.ts, cadastroConfig/cadastro).
router.get('/cadastro/config', auth.cadastroConfig)
router.post('/cadastro', limites.cadastro, auth.cadastro)
// "Esqueci minha senha" — públicas pelo mesmo motivo: quem chega aqui ainda
// não tem sessão (ver auth.ts, esqueciSenha/redefinirSenha).
router.post('/esqueci-senha', limites.esqueciSenha, auth.esqueciSenha)
router.post('/redefinir-senha', limites.redefinirSenha, auth.redefinirSenha)
// Aceite de convite de acesso self-service — públicas pelo mesmo motivo:
// quem chega aqui ainda não tem sessão (ver auth.ts, obterConvite/
// aceitarConvite; convite criado em controllers/usuarios.ts).
router.get('/convite/:token', auth.obterConvite)
router.post('/convite/:token/aceitar', auth.aceitarConvite)

export default router
