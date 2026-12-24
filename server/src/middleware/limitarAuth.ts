import type { NextFunction, Request, Response } from 'express'
import {
  chaveLimite, criarLimiteTentativas, ipDoCliente, lerConfigLimitesAuth, normalizarEmailParaLimite,
  type ConfigLimitesAuth, type LimiteTentativas,
} from '../lib/limiteTentativasAuth'

// A6 fase 1 — middlewares das 4 rotas públicas de auth que custam bcrypt, e-mail ou criação de conta. Ver
// lib/limiteTentativasAuth.ts (contadores locais, falha aberta ao saturar, IP só se a infra confirmar). Nunca loga
// e-mail, token, senha ou corpo. Excedeu: 429 GENÉRICO + Retry-After, antes de qualquer bcrypt/e-mail/escrita, e a
// mensagem é a mesma exista a conta ou não (a contagem não depende de a conta existir).

export const MENSAGEM_LIMITE_AUTH = 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'

type Chave = { limiter: LimiteTentativas; chave: string }
type Mw = (req: Request, res: Response, next: NextFunction) => void

/** Verifica TODAS as chaves antes de contar qualquer uma; bloqueado → responde 429 e devolve false. */
function admitir(res: Response, chaves: Chave[]): boolean {
  let retry = 0
  for (const c of chaves) retry = Math.max(retry, c.limiter.excedido(c.chave) ?? 0)
  if (retry > 0) {
    res.setHeader('Retry-After', String(retry))
    res.status(429).json({ erro: MENSAGEM_LIMITE_AUTH })
    return false
  }
  for (const c of chaves) c.limiter.registrar(c.chave)
  return true
}

export function criarLimitesAuth(config: ConfigLimitesAuth = lerConfigLimitesAuth(), agora?: () => number) {
  const novo = (limite: number, janelaMs: number) => criarLimiteTentativas({ limite, janelaMs, agora })
  const l = {
    loginContaIp: novo(config.loginContaIp, config.loginJanelaMs),
    loginIp: novo(config.loginIp, config.loginJanelaMs),
    cadastroEmail: novo(config.cadastroEmail, config.cadastroJanelaMs),
    cadastroIp: novo(config.cadastroIp, config.cadastroJanelaMs),
    esqueciEmail: novo(config.esqueciEmail, config.esqueciJanelaMs),
    esqueciIp: novo(config.esqueciIp, config.esqueciJanelaMs),
    redefinirToken: novo(config.redefinirToken, config.redefinirJanelaMs),
    redefinirIp: novo(config.redefinirIp, config.redefinirJanelaMs),
  }
  const passa: Mw = (_req, _res, next) => next()
  const ipDe = (req: Request) => ipDoCliente(req, config.modoIp)
  const corpo = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {})

  if (config.desligado) return { login: passa, cadastro: passa, esqueciSenha: passa, redefinirSenha: passa }

  // Login: cada tentativa conta ao chegar (fecha a rajada concorrente antes do bcrypt). Sucesso (200) zera a conta e
  // estorna o IP; pedido que não chegou ao bcrypt (400/5xx) estorna tudo. Só a falha de credencial (401) fica contada.
  const login: Mw = (req, res, next) => {
    const email = normalizarEmailParaLimite(corpo(req).email)
    const ip = ipDe(req)
    const chaves: Chave[] = []
    const kContaIp = email && ip ? chaveLimite('login-conta-ip', email, ip) : null
    const kIp = ip ? chaveLimite('login-ip', ip) : null
    if (kContaIp) chaves.push({ limiter: l.loginContaIp, chave: kContaIp })
    if (kIp) chaves.push({ limiter: l.loginIp, chave: kIp })
    // Sem IP confiável não há chave alguma: login NÃO é limitado por e-mail isolado (um terceiro que conheça o e-mail
    // travaria o login legítimo). Esta proteção depende de AUTH_RL_IP_MODO confirmado pela infra.
    if (!chaves.length) return next()
    if (!admitir(res, chaves)) return
    res.on('finish', () => {
      if (res.statusCode === 200) {
        if (kContaIp) l.loginContaIp.zerar(kContaIp)
        if (kIp) l.loginIp.liberar(kIp)
      } else if (res.statusCode !== 401) {
        for (const c of chaves) c.limiter.liberar(c.chave)
      }
    })
    next()
  }

  // Cadastro: conta por e-mail e (se confiável) por IP. Erro de validação (400) não cria conta nem envia e-mail → estorna.
  const cadastro: Mw = (req, res, next) => {
    const email = normalizarEmailParaLimite(corpo(req).email)
    const ip = ipDe(req)
    const chaves: Chave[] = []
    if (email) chaves.push({ limiter: l.cadastroEmail, chave: chaveLimite('cadastro-email', email) })
    if (ip) chaves.push({ limiter: l.cadastroIp, chave: chaveLimite('cadastro-ip', ip) })
    if (!chaves.length) return next()
    if (!admitir(res, chaves)) return
    res.on('finish', () => { if (res.statusCode === 400) for (const c of chaves) c.limiter.liberar(c.chave) })
    next()
  }

  // Esqueci-senha: conta por e-mail e IP, exista a conta ou não (resposta e contagem idênticas).
  const esqueciSenha: Mw = (req, res, next) => {
    const email = normalizarEmailParaLimite(corpo(req).email)
    const ip = ipDe(req)
    const chaves: Chave[] = []
    if (email) chaves.push({ limiter: l.esqueciEmail, chave: chaveLimite('esqueci-email', email) })
    if (ip) chaves.push({ limiter: l.esqueciIp, chave: chaveLimite('esqueci-ip', ip) })
    if (!chaves.length) return next()
    if (admitir(res, chaves)) next()
  }

  // Redefinir-senha: limita adivinhação do token (por token, em hash) e abuso por IP.
  const redefinirSenha: Mw = (req, res, next) => {
    const t = corpo(req).token
    const token = typeof t === 'string' && t.trim() && t.length <= 512 ? t.trim() : null
    const ip = ipDe(req)
    const chaves: Chave[] = []
    if (token) chaves.push({ limiter: l.redefinirToken, chave: chaveLimite('redefinir-token', token) })
    if (ip) chaves.push({ limiter: l.redefinirIp, chave: chaveLimite('redefinir-ip', ip) })
    if (!chaves.length) return next()
    if (admitir(res, chaves)) next()
  }

  return { login, cadastro, esqueciSenha, redefinirSenha }
}
