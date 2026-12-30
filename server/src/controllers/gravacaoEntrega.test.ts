import { test, describe, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import jwt from 'jsonwebtoken'
import prisma from '../lib/prisma'
import { signSessionToken } from '../lib/auth'
import { ENTREGAS_MAX_POR_ADMIN, limparEntregasVencidas } from '../lib/gravacaoEntrega'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { requireAcessoOperacional } from '../middleware/requireAcessoOperacional'
import { montarParserAutorizacao } from '../middleware/parserAutorizacao'
import toursRouter from '../routes/tours'
import widgetRouter from '../routes/widget'

// TOUR-RET01 — HTTP em 127.0.0.1 com routers reais e Prisma em memória (nenhuma conexão; o lock não é exercitado).
process.env.ADMIN_JWT_SECRET = 'segredo-sintetico-gravacao-entrega-0123456789'

const ORIGEM = 'https://app.cliente.test'
const p = prisma as any
let tenant: any, admins: Record<string, any>, sistema: any, linhas: Map<string, any>

const casa = (linha: any, where: any) =>
  Object.entries(where).every(([k, v]: [string, any]) => {
    if (v?.gt) return linha[k] > v.gt
    if (v?.lte) return linha[k] <= v.lte
    return (linha[k] ?? null) === v
  })
const achar = (where: any) => [...linhas.values()].filter(l => casa(l, where))

beforeEach(() => {
  process.env.TOUR_RETORNO_DIRETO_ENABLED = 'true'
  tenant = { id: 'ta', public_key: 'pk-a', status: 'ACTIVE', trial_fim: null, licenca_fim: null, onboarding_interno: false, plano: null, plano_downgrade: null, regua_feedback_optin: false }
  const admin = (id: string) => ({ id, nome: id, email: `${id}@exemplo.invalid`, role: 'ADMIN', ativo: true, tenant_id: 'ta', tenant, permissoes_personalizadas: false, permissoes: [], senha_alterada_em: null })
  admins = { adm: admin('adm'), outro: admin('outro') }
  sistema = { id: 's1', tenant_id: 'ta', ativo: true, identificador: 'erp', url_base: ORIGEM, dominios: [] }
  linhas = new Map()
  p.adminUser = { findUnique: async ({ where }: any) => admins[where.id] ?? null }
  p.tenant = { findUnique: async ({ where }: any) => (where.public_key === tenant.public_key ? tenant : null) }
  p.sistema = { findFirst: async ({ where }: any) => (where.id === sistema.id && where.tenant_id === sistema.tenant_id && sistema.ativo ? sistema : null) }
  p.tourGravacaoEntrega = {
    findUnique: async ({ where }: any) => linhas.get(where.id) ?? null,
    findFirst: async ({ where }: any) => achar(where)[0] ?? null,
    count: async ({ where }: any) => achar(where).length,
    create: async ({ data }: any) => { assert.ok(!linhas.has(data.id)); linhas.set(data.id, { consumida_em: null, ...data }) },
    updateMany: async ({ where, data }: any) => { const l = achar(where); l.forEach(x => Object.assign(x, data, { passos: null })); return { count: l.length } },
    deleteMany: async ({ where }: any) => { const l = achar(where); l.forEach(x => linhas.delete(x.id)); return { count: l.length } },
  }
  p.$transaction = async (fn: any) => fn({ tourGravacaoEntrega: p.tourGravacaoEntrega, $queryRaw: async () => [{ valor: '0' }], $executeRaw: async () => 0 })
})

const app = express()
montarParserAutorizacao(app, cors(), cors())
app.use(express.json())
app.use(cookieParser())
app.use('/api/tours', requireAdminAuth, requireAcessoOperacional, toursRouter)
app.use('/api/widget', widgetRouter)

let servidor: http.Server
before(async () => { servidor = app.listen(0, '127.0.0.1'); await new Promise(r => servidor.once('listening', r)) })
after(() => { servidor.closeAllConnections(); servidor.close() })

async function chamar(metodo: string, caminho: string, corpo?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}${caminho}`, {
    method: metodo, headers: { 'content-type': 'application/json', ...headers }, body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  return { status: res.status, body: (await res.json()) as any, cache: res.headers.get('cache-control') }
}

const cookie = (id = 'adm') => ({ cookie: `up_admin_session=${signSessionToken({ sub: id, email: `${id}@exemplo.invalid`, role: 'ADMIN' })}` })
const passo = (extra: Record<string, unknown> = {}) => ({ titulo: ' Passo ', seletor: '#a', ...extra })

/** Emite pelo painel e resgata pelo widget; `ret` vazio simula o widget antigo. */
async function abrirGravador(ret = '?ret=1') {
  const emissao = await chamar('POST', '/api/tours/autorizacao', { modo: 'gravador', sistema_id: 's1', url: ORIGEM }, cookie())
  const resgate = await chamar('POST', `/api/widget/autorizacao/tour${ret}`, { public_key: 'pk-a', token: emissao.body.token }, { origin: ORIGEM })
  assert.equal(resgate.status, 200)
  return { id: emissao.body.entrega_id as string, token: resgate.body.sessao.token as string, lancamento: emissao.body.token as string, resgate: resgate.body }
}
const enviar = (token: string, passos: unknown = [passo()], origin = ORIGEM, public_key = 'pk-a') =>
  chamar('POST', '/api/widget/autorizacao/tour/entrega', { public_key, token, passos }, { origin })
const ler = (id: string, quem = 'adm', sis = 's1') => chamar('GET', `/api/tours/gravacoes/${id}?sistema_id=${sis}`, undefined, cookie(quem))
const consumir = (id: string, quem = 'adm') => chamar('POST', `/api/tours/gravacoes/${id}/consumir`, { sistema_id: 's1' }, cookie(quem))

describe('compatibilidade', () => {
  test('widget antigo não recebe a capacidade e não consegue enviar', async () => {
    const g = await abrirGravador('')
    assert.equal(g.resgate.retorno_direto, undefined)
    assert.equal((jwt.decode(g.token) as any).entrega_id, undefined)
    assert.equal((await enviar(g.token)).status, 404)
  })

  test('flag desligada: nada muda na emissão nem no resgate, e o envio é recusado', async () => {
    const ligado = await abrirGravador()
    delete process.env.TOUR_RETORNO_DIRETO_ENABLED
    assert.equal((await enviar(ligado.token)).status, 404)
    const g = await abrirGravador()
    assert.equal(g.id, undefined)
    assert.equal(g.resgate.retorno_direto, undefined)
  })

  test('widget novo: ID vai para a sessão e a retomada o anuncia', async () => {
    const g = await abrirGravador()
    assert.equal(g.resgate.retorno_direto, true)
    assert.equal((jwt.decode(g.token) as any).entrega_id, g.id)
    const r = await chamar('POST', '/api/widget/autorizacao/tour/retomar', { public_key: 'pk-a', token: g.token }, { origin: ORIGEM })
    assert.equal(r.body.retorno_direto, true)
  })
})

describe('envio', () => {
  test('origem, public_key, assinatura, token de lançamento e sessão expirada são recusados', async () => {
    const g = await abrirGravador()
    assert.equal((await enviar(g.token, [passo()], 'https://atacante.test')).status, 404)
    assert.equal((await enviar(g.token, [passo()], ORIGEM, 'pk-b')).status, 404)
    assert.equal((await enviar(g.token + 'x')).status, 404)
    assert.equal((await enviar(g.lancamento)).status, 404)
    const claims = jwt.decode(g.token) as any
    const agora = Math.floor(Date.now() / 1000)
    const vencido = jwt.sign({ ...claims, iat: agora - 7300, exp: agora - 100 }, process.env.ADMIN_JWT_SECRET!)
    assert.equal((await enviar(vencido)).status, 404)
    assert.equal(linhas.size, 0)
  })

  test('usuário rebaixado ou conta suspensa não envia', async () => {
    const g = await abrirGravador()
    admins.adm.role = 'VIEWER'
    assert.equal((await enviar(g.token)).status, 404)
    admins.adm.role = 'ADMIN'
    tenant.status = 'SUSPENDED'
    assert.equal((await enviar(g.token)).status, 404)
    assert.equal(linhas.size, 0)
  })

  test('campo extra, vazio e limites não persistem', async () => {
    const g = await abrirGravador()
    assert.equal((await enviar(g.token, [passo({ valor: 'digitado' })])).status, 400)
    assert.equal((await enviar(g.token, [])).status, 400)
    assert.equal((await enviar(g.token, Array.from({ length: 101 }, () => passo()))).status, 413)
    assert.equal((await enviar(g.token, Array.from({ length: 40 }, () => passo({ descricao: 'x'.repeat(1000) })))).status, 413)
    // Bruto acima do limite é 413 antes do schema (o campo extra daria 400).
    assert.equal((await enviar(g.token, [passo({ valor: 'x'.repeat(33_000) })])).status, 413)
    assert.equal(linhas.size, 0)
  })

  test('primeiro vence, repetição igual confirma e divergente é 409', async () => {
    const g = await abrirGravador()
    assert.equal((await enviar(g.token)).status, 201)
    assert.equal((await enviar(g.token)).status, 200)
    assert.equal((await enviar(g.token, [passo({ titulo: 'Outro' })])).status, 409)
    assert.equal((await ler(g.id)).body.passos[0].titulo, 'Passo')
  })

  test('teto de entregas vivas por usuário', async () => {
    for (let i = 0; i < ENTREGAS_MAX_POR_ADMIN; i++) linhas.set(`x${i}`, { id: `x${i}`, admin_user_id: 'adm', expira_em: new Date(Date.now() + 60_000) })
    const g = await abrirGravador()
    assert.equal((await enviar(g.token)).status, 429)
  })
})

describe('leitura e consumo', () => {
  test('só o autor, no tenant e sistema certos, com no-store', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    const ok = await ler(g.id)
    assert.equal(ok.status, 200)
    assert.equal(ok.cache, 'no-store')
    assert.equal((await ler(g.id, 'outro')).status, 404)
    assert.equal((await ler(g.id, 'adm', 's2')).status, 404)
    assert.equal((await chamar('GET', `/api/tours/gravacoes/${g.id}`, undefined, cookie())).status, 400)
    assert.equal((await consumir(g.id, 'outro')).status, 404)
    admins.adm.tenant_id = 'tb'
    assert.equal((await ler(g.id)).status, 404)
    admins.adm.tenant_id = 'ta'
    admins.adm.role = 'VIEWER'
    assert.equal((await ler(g.id)).status, 403)
    assert.equal((await consumir(g.id)).status, 403)
  })

  test('consumo apaga os passos, é idempotente e impede recriação', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    const antes = linhas.get(g.id).expira_em.getTime()
    assert.equal((await consumir(g.id)).status, 200)
    assert.equal((await consumir(g.id)).status, 200)
    assert.equal(linhas.get(g.id).passos, null)
    assert.equal(linhas.get(g.id).expira_em.getTime(), antes + 10 * 60 * 1000)
    assert.equal((await ler(g.id)).status, 410)
    for (const passos of [[passo()], [passo({ titulo: 'Outro' })]]) {
      const reenvio = await enviar(g.token, passos)
      assert.equal(reenvio.status, 410)
      assert.equal(reenvio.body.codigo, 'GRAVACAO_CONSUMIDA')
    }
    assert.equal(linhas.get(g.id).passos, null)
  })

  test('tombstone cobre outra sessão do mesmo lançamento, até ela vencer', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    await consumir(g.id)
    const { iat, exp, ...claims } = jwt.decode(g.token) as any
    // Resgate no último segundo do lançamento: vence quase 10 min depois da primeira sessão.
    const irma = jwt.sign({ ...claims, iat: iat + 599, exp: exp + 599 }, process.env.ADMIN_JWT_SECRET!)
    assert.ok(linhas.get(g.id).expira_em.getTime() > (exp + 599) * 1000)
    assert.equal((await enviar(irma)).status, 410)
    assert.equal(linhas.size, 1)
  })

  test('envio que vence esperando o lock não recria a entrega', async () => {
    const g = await abrirGravador()
    const { exp } = jwt.decode(g.token) as any
    mock.timers.enable({ apis: ['Date'], now: Date.now() })
    p.$transaction = async (fn: any) => fn({ tourGravacaoEntrega: p.tourGravacaoEntrega, $executeRaw: async () => 0,
      $queryRaw: async () => { mock.timers.setTime(exp * 1000); return [{ valor: '0' }] } })
    try {
      assert.equal((await enviar(g.token)).status, 404)
      assert.equal(linhas.size, 0)
    } finally {
      mock.timers.reset()
    }
  })

  test('consumo que perde a linha para a limpeza não confirma', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    p.tourGravacaoEntrega.updateMany = async () => { linhas.clear(); return { count: 0 } }
    assert.equal((await consumir(g.id)).status, 404)
  })

  test('sistema desativado não lê nem consome', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    sistema.ativo = false
    assert.equal((await ler(g.id)).status, 404)
    assert.equal((await consumir(g.id)).status, 404)
    assert.equal(linhas.get(g.id).consumida_em, null)
  })

  test('vencida não é lida e a limpeza a remove', async () => {
    const g = await abrirGravador()
    await enviar(g.token)
    linhas.get(g.id).expira_em = new Date(Date.now() - 1)
    assert.equal((await ler(g.id)).status, 404)
    assert.equal((await consumir(g.id)).status, 404)
    await limparEntregasVencidas()
    assert.equal(linhas.size, 0)
  })
})
