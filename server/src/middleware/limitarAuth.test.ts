import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { Request, Response } from 'express'
import { criarLimitesAuth, MENSAGEM_LIMITE_AUTH } from './limitarAuth'
import authRouter from '../routes/auth'
import * as auth from '../controllers/auth'
import {
  criarLimiteTentativas, ipDoCliente, lerConfigLimitesAuth, lerModoIp, normalizarEmailParaLimite, chaveLimite,
} from '../lib/limiteTentativasAuth'

// A6 fase 1 — regras do freio de tentativas em /api/auth. Sem servidor, sem banco, sem bcrypt/e-mail reais:
// `next` representa "o controller seria executado" (bcrypt/e-mail/criação de conta). Relógio injetado.

let t = 1_000_000
const agora = () => t
const MIN = 60_000

function cfg(env: Record<string, string> = {}) { return lerConfigLimitesAuth(env as NodeJS.ProcessEnv) }

/** Simula um pedido; `desfecho` é o status que o controller devolveria se chegasse a rodar. */
function pedir(mw: (q: Request, r: Response, n: () => void) => void, body: unknown, opcoes: { ip?: string; xff?: string; desfecho?: number } = {}) {
  const res = new EventEmitter() as EventEmitter & { statusCode: number; headers: Record<string, string>; corpo?: unknown }
  res.statusCode = 200; res.headers = {}
  const r = res as unknown as Response & { status: (c: number) => unknown }
  ;(r as any).setHeader = (k: string, v: string) => { res.headers[k] = v }
  ;(r as any).status = (c: number) => { res.statusCode = c; return r }
  ;(r as any).json = (b: unknown) => { res.corpo = b; res.emit('finish'); return r }
  const req = { body, headers: opcoes.xff ? { 'x-forwarded-for': opcoes.xff } : {}, socket: { remoteAddress: opcoes.ip } } as unknown as Request
  let chegouAoControlador = false
  mw(req, r, () => { chegouAoControlador = true; res.statusCode = opcoes.desfecho ?? 200; res.emit('finish') })
  return { chegouAoControlador, status: res.statusCode, retryAfter: res.headers['Retry-After'], corpo: res.corpo as any }
}

const LOGIN_FALHA = { desfecho: 401 }

describe('login — mesma conta repetida até o limite, depois 429 genérico antes do bcrypt', () => {
  test('10 falhas por e-mail+IP passam; a 11ª é 429 com Retry-After e não chega ao controlador', () => {
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    const body = { email: 'a@x.com', senha: 'errada' }
    for (let i = 0; i < 10; i++) assert.equal(pedir(login, body, { ip: '10.0.0.1', ...LOGIN_FALHA }).chegouAoControlador, true)
    const bloqueado = pedir(login, body, { ip: '10.0.0.1', ...LOGIN_FALHA })
    assert.equal(bloqueado.chegouAoControlador, false)
    assert.equal(bloqueado.status, 429)
    assert.deepEqual(bloqueado.corpo, { erro: MENSAGEM_LIMITE_AUTH })
    assert.ok(Number(bloqueado.retryAfter) >= 1)
  })
  test('janela expira e libera; e-mail com caixa/espaços diferentes é a MESMA conta (normalização)', () => {
    t = 5_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 10; i++) pedir(login, { email: i % 2 ? '  A@X.com ' : 'a@x.com' }, { ip: '10.0.0.1', ...LOGIN_FALHA })
    assert.equal(pedir(login, { email: 'A@x.COM' }, { ip: '10.0.0.1', ...LOGIN_FALHA }).status, 429)
    t += 15 * MIN
    assert.equal(pedir(login, { email: 'a@x.com' }, { ip: '10.0.0.1', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('sucesso zera e-mail+IP: quem acerta a senha nunca fica preso pelas próprias tentativas', () => {
    t = 6_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    const ip = { ip: '10.0.0.1' }
    for (let i = 0; i < 9; i++) pedir(login, { email: 'u@x.com' }, { ...ip, ...LOGIN_FALHA })
    assert.equal(pedir(login, { email: 'u@x.com' }, { ...ip, desfecho: 200 }).chegouAoControlador, true)
    for (let i = 0; i < 10; i++) assert.equal(pedir(login, { email: 'u@x.com' }, { ...ip, ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('400 de validação não conta (nunca chegou ao bcrypt)', () => {
    t = 7_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 50; i++) pedir(login, { email: 'v@x.com' }, { ip: '10.0.0.1', desfecho: 400 })
    assert.equal(pedir(login, { email: 'v@x.com' }, { ip: '10.0.0.1', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('SEM IP confiável (padrão): nenhum teto por conta — conta conhecida por terceiros nunca é travada', () => {
    t = 7_500_000
    const { login } = criarLimitesAuth(cfg(), agora)
    for (let i = 0; i < 500; i++) assert.equal(pedir(login, { email: 'vitima@x.com' }, LOGIN_FALHA).chegouAoControlador, true)
    assert.equal(pedir(login, { email: 'vitima@x.com' }, { desfecho: 200 }).chegouAoControlador, true)
  })
  test('sem e-mail utilizável no corpo: segue ao controlador (que responde 400 sem bcrypt)', () => {
    const { login } = criarLimitesAuth(cfg(), agora)
    for (const body of [undefined, {}, { email: 42 }, { email: '   ' }]) assert.equal(pedir(login, body).chegouAoControlador, true)
  })
})

describe('identidades distintas e NAT', () => {
  test('contas diferentes não se afetam; limite de uma conta não bloqueia outra no mesmo IP', () => {
    t = 8_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 11; i++) pedir(login, { email: 'alvo@x.com' }, { ip: '10.0.0.1', ...LOGIN_FALHA })
    assert.equal(pedir(login, { email: 'alvo@x.com' }, { ip: '10.0.0.1' }).status, 429)
    assert.equal(pedir(login, { email: 'outro@x.com' }, { ip: '10.0.0.1', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('ataque à conta pelo IP A é bloqueado em A, mas NÃO bloqueia o login da mesma conta no IP B', () => {
    t = 9_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 15; i++) pedir(login, { email: 'vitima@x.com' }, { ip: '66.6.6.6', ...LOGIN_FALHA })
    assert.equal(pedir(login, { email: 'vitima@x.com' }, { ip: '66.6.6.6', ...LOGIN_FALHA }).status, 429)
    assert.equal(pedir(login, { email: 'vitima@x.com' }, { ip: '10.0.0.9', desfecho: 200 }).chegouAoControlador, true)
  })
  test('NAT/clínica: muitos usuários distintos e logins corretos no mesmo IP nunca chegam ao teto por IP (sucesso estorna)', () => {
    t = 10_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 1000; i++) assert.equal(pedir(login, { email: `u${i}@clinica.com` }, { ip: '200.1.1.1', desfecho: 200 }).chegouAoControlador, true)
    for (let i = 0; i < 150; i++) assert.equal(pedir(login, { email: `e${i}@clinica.com` }, { ip: '200.1.1.1', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('sem IP confiável (padrão) não existe chave por IP: nenhum teto por proxy, mesmo com socket e XFF presentes', () => {
    t = 11_000_000
    const { login } = criarLimitesAuth(cfg(), agora)
    for (let i = 0; i < 500; i++) assert.equal(pedir(login, { email: `p${i}@x.com` }, { ip: '172.16.0.1', xff: '6.6.6.6', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
  test('IP agregado só com IP configurado: 200 falhas distintas passam, a seguinte é 429; outro IP livre', () => {
    t = 11_500_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 200; i++) assert.equal(pedir(login, { email: `z${i}@x.com` }, { ip: '9.9.9.9', ...LOGIN_FALHA }).chegouAoControlador, true)
    assert.equal(pedir(login, { email: 'novo@x.com' }, { ip: '9.9.9.9', ...LOGIN_FALHA }).status, 429)
    assert.equal(pedir(login, { email: 'novo@x.com' }, { ip: '9.9.9.8', ...LOGIN_FALHA }).chegouAoControlador, true)
  })
})

const req = (xff?: string, ip?: string) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: ip } })

describe('wiring das rotas públicas de auth (inspeção do Router.stack, sem abrir servidor)', () => {
  test('o freio roda ANTES do handler (bcrypt/e-mail/conta) em login, cadastro, esqueci-senha e redefinir-senha', () => {
    const alvos: Array<[string, unknown]> = [
      ['/login', auth.login], ['/cadastro', auth.cadastro], ['/esqueci-senha', auth.esqueciSenha], ['/redefinir-senha', auth.redefinirSenha],
    ]
    for (const [caminho, handler] of alvos) {
      const camada = (authRouter as any).stack.find((l: any) => l.route?.path === caminho && l.route.methods.post)
      assert.ok(camada, caminho)
      const fns = camada.route.stack.map((s: any) => s.handle)
      assert.equal(fns.length, 2, `${caminho}: middleware + handler`)
      assert.equal(fns[1], handler, `${caminho}: handler por último`)
      assert.notEqual(fns[0], handler, `${caminho}: algo vem antes do handler`)
      assert.equal(typeof fns[0], 'function')
    }
  })
  test('rotas fora do escopo não ganharam o freio (convite, me, logout, trocar-senha, cadastro/config)', () => {
    for (const [caminho, metodo] of [['/convite/:token/aceitar', 'post'], ['/logout', 'post'], ['/cadastro/config', 'get'], ['/convite/:token', 'get']]) {
      const camada = (authRouter as any).stack.find((l: any) => l.route?.path === caminho && l.route.methods[metodo])
      assert.equal(camada.route.stack.length, 1, caminho)
    }
  })
})

describe('IP do cliente: só com modo configurado; cabeçalho do usuário não é confiável', () => {
  test('modo padrão/ inválido = desligado: ignora socket e X-Forwarded-For', () => {
    assert.deepEqual(lerModoIp(undefined), { tipo: 'desligado' })
    assert.deepEqual(lerModoIp('xff:0'), { tipo: 'desligado' })
    assert.equal(ipDoCliente(req('1.2.3.4', '9.9.9.9'), lerModoIp('lixo')), null)
  })
  test('xff:1 usa a última entrada; o que o usuário injeta à esquerda é ignorado', () => {
    assert.equal(ipDoCliente(req('6.6.6.6, 203.0.113.7'), lerModoIp('xff:1')), '203.0.113.7')
    assert.equal(ipDoCliente(req('6.6.6.6, 203.0.113.7, 10.0.0.2'), lerModoIp('xff:2')), '203.0.113.7')
  })
  test('cadeia menor que o esperado, formato inválido ou header ausente → sem IP (não confia)', () => {
    assert.equal(ipDoCliente(req('203.0.113.7'), lerModoIp('xff:2')), null)
    assert.equal(ipDoCliente(req('nao-e-ip!'), lerModoIp('xff:1')), null)
    assert.equal(ipDoCliente(req(undefined, '1.1.1.1'), lerModoIp('xff:1')), null)
  })
  test('socket: usa o IP da conexão e ignora X-Forwarded-For; remove prefixo IPv4-mapeado', () => {
    assert.equal(ipDoCliente(req('6.6.6.6', '::ffff:198.51.100.4'), lerModoIp('socket')), '198.51.100.4')
  })
  test('forjar X-Forwarded-For não escapa do limite por conta em modo xff:1 (o IP vem do proxy, não do usuário)', () => {
    t = 12_000_000
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'xff:1' }), agora)
    for (let i = 0; i < 10; i++) pedir(login, { email: 'f@x.com' }, { xff: `${i}.${i}.${i}.${i}, 203.0.113.7`, ...LOGIN_FALHA })
    assert.equal(pedir(login, { email: 'f@x.com' }, { xff: '9.9.9.9, 203.0.113.7', ...LOGIN_FALHA }).status, 429)
  })
})

describe('cadastro, esqueci-senha e redefinir-senha', () => {
  test('cadastro: 3 por e-mail/hora; 400 de validação estorna; e-mail normalizado', () => {
    t = 13_000_000
    const { cadastro } = criarLimitesAuth(cfg(), agora)
    for (let i = 0; i < 10; i++) pedir(cadastro, { email: 'v@x.com' }, { desfecho: 400 })
    for (const e of ['n@x.com', ' N@X.com', 'n@x.COM']) assert.equal(pedir(cadastro, { email: e }, { desfecho: 201 }).chegouAoControlador, true)
    const r = pedir(cadastro, { email: 'n@x.com' }, { desfecho: 201 })
    assert.equal(r.status, 429); assert.equal(r.chegouAoControlador, false)
  })
  test('esqueci-senha: mesma resposta 429 exista a conta ou não; e-mails distintos livres; reset pela janela', () => {
    t = 14_000_000
    const { esqueciSenha } = criarLimitesAuth(cfg(), agora)
    const resposta = (email: string) => { for (let i = 0; i < 3; i++) pedir(esqueciSenha, { email }); return pedir(esqueciSenha, { email }) }
    const a = resposta('existe@x.com'); const b = resposta('naoexiste@x.com')
    assert.deepEqual([a.status, a.corpo], [b.status, b.corpo])
    assert.equal(a.chegouAoControlador, false)
    assert.equal(pedir(esqueciSenha, { email: 'outra@x.com' }).chegouAoControlador, true)
    t += 61 * MIN
    assert.equal(pedir(esqueciSenha, { email: 'existe@x.com' }).chegouAoControlador, true)
  })
  test('redefinir-senha: 10 por token por hora; tokens distintos independentes; token não é guardado em claro', () => {
    t = 15_000_000
    const { redefinirSenha } = criarLimitesAuth(cfg(), agora)
    for (let i = 0; i < 10; i++) pedir(redefinirSenha, { token: 'tok-a', nova_senha: 'x' })
    assert.equal(pedir(redefinirSenha, { token: 'tok-a' }).status, 429)
    assert.equal(pedir(redefinirSenha, { token: 'tok-b' }).chegouAoControlador, true)
    assert.ok(!chaveLimite('redefinir-token', 'tok-a').includes('tok-a'))
    assert.ok(!chaveLimite('login-conta', 'a@x.com').includes('a@x.com'))
  })
  test('IP confiável adiciona teto agregado alto por IP (cadastro 20/h) sem afetar outro IP', () => {
    t = 16_000_000
    const { cadastro } = criarLimitesAuth(cfg({ AUTH_RL_IP_MODO: 'socket' }), agora)
    for (let i = 0; i < 20; i++) assert.equal(pedir(cadastro, { email: `c${i}@x.com` }, { ip: '1.1.1.1', desfecho: 201 }).chegouAoControlador, true)
    assert.equal(pedir(cadastro, { email: 'c99@x.com' }, { ip: '1.1.1.1', desfecho: 201 }).status, 429)
    assert.equal(pedir(cadastro, { email: 'c98@x.com' }, { ip: '2.2.2.2', desfecho: 201 }).chegouAoControlador, true)
  })
})

describe('capacidade, política de falha e configuração', () => {
  test('saturação falha ABERTA: nova chave nunca é bloqueada e a memória fica limitada', () => {
    t = 17_000_000
    const l = criarLimiteTentativas({ limite: 1, janelaMs: 15 * MIN, maxChaves: 3, agora })
    for (const k of ['a', 'b', 'c', 'd', 'e']) { assert.equal(l.excedido(k), null); l.registrar(k) }
    assert.equal(l.excedido('e'), 1 * 15 * 60) // a mais recente continua contada
    assert.equal(l.excedido('a'), null) // a mais antiga foi descartada (aberto), não bloqueada
  })
  test('memória limitada sob enxurrada de chaves novas: tamanho nunca passa do máximo e cada registro faz trabalho limitado', () => {
    t = 17_500_000
    const l = criarLimiteTentativas({ limite: 5, janelaMs: 15 * MIN, maxChaves: 1000, agora })
    for (let i = 0; i < 20_000; i++) { l.registrar(`k${i}`); assert.ok(l.tamanho() <= 1000) }
    assert.equal(l.tamanho(), 1000)
    assert.equal(l.excedido('k19999'), null) // recém-chegada não é bloqueada e segue contada
  })
  test('expiradas saem por acesso/limpeza amortizada (cabeça do mapa), sem timer', () => {
    t = 18_000_000
    const l = criarLimiteTentativas({ limite: 1, janelaMs: MIN, maxChaves: 100, agora })
    for (let i = 0; i < 10; i++) l.registrar(`v${i}`)
    t += 2 * MIN
    assert.equal(l.excedido('v0'), null) // por acesso
    assert.equal(l.tamanho(), 9)
    for (let i = 0; i < 3; i++) l.registrar(`n${i}`) // cada registro apara até 4 vencidas da cabeça
    assert.equal(l.tamanho(), 3)
    l.registrar('x'); l.registrar('x') // recriar/contar não duplica
    assert.equal(l.excedido('x'), 60)
  })
  test('IP inválido (node:net isIP) nunca vira chave; IPv6 válido é aceito', () => {
    const xff1 = lerModoIp('xff:1')
    for (const ruim of ['999.1.1.1', '1.2.3', 'abc', '::::::::::', '1.1.1.1/24', '<script>']) assert.equal(ipDoCliente(req(ruim), xff1), null, ruim)
    assert.equal(ipDoCliente(req('2001:db8::1'), xff1), '2001:db8::1')
  })
  test('valores inválidos de ambiente caem no padrão (nunca viram "sem limite" nem derrubam o boot)', () => {
    const c = lerConfigLimitesAuth({ AUTH_RL_LOGIN_CONTA_IP: '0', AUTH_RL_CADASTRO_EMAIL: 'abc', AUTH_RL_LOGIN_JANELA_MIN: '-5' } as unknown as NodeJS.ProcessEnv)
    assert.equal(c.loginContaIp, 10); assert.equal(c.cadastroEmail, 3); assert.equal(c.loginJanelaMs, 15 * MIN)
    assert.equal('loginConta' in c, false) // não existe teto por e-mail isolado no login
  })
  test('configurável por ambiente e desligável (emergência)', () => {
    assert.equal(cfg({ AUTH_RL_LOGIN_CONTA_IP: '5' }).loginContaIp, 5)
    assert.equal(cfg({ AUTH_RL_LOGIN_IP: '50' }).loginIp, 50)
    const { login } = criarLimitesAuth(cfg({ AUTH_RL_DESLIGADO: 'true' }), agora)
    for (let i = 0; i < 100; i++) assert.equal(pedir(login, { email: 'd@x.com' }, LOGIN_FALHA).chegouAoControlador, true)
  })
  test('normalização de e-mail para o limite', () => {
    assert.equal(normalizarEmailParaLimite('  A@B.com '), 'a@b.com')
    assert.equal(normalizarEmailParaLimite(''), null)
    assert.equal(normalizarEmailParaLimite('a'.repeat(300)), null)
    assert.equal(normalizarEmailParaLimite({}), null)
  })
})
