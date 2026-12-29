import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import jwt from 'jsonwebtoken'
import prisma from '../lib/prisma'
import { signSessionToken } from '../lib/auth'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { requireAcessoOperacional } from '../middleware/requireAcessoOperacional'
import { montarParserAutorizacao } from '../middleware/parserAutorizacao'
import toursRouter from '../routes/tours'
import jornadasRouter from '../routes/jornadas'
import widgetRouter from '../routes/widget'

// SEC-PREVIEW-01A — emissão e resgate por HTTP em 127.0.0.1, com routers/middlewares reais e Prisma substituído
// (nenhuma conexão). Só há leituras stubadas: qualquer escrita quebraria o teste.
process.env.ADMIN_JWT_SECRET = 'segredo-sintetico-autorizacao-previa-0123456789'

const ORIGEM = 'https://app.cliente.test'
const p = prisma as any
let tenant: any, admin: any, sistema: any, jornada: any
let consultas = 0

beforeEach(() => {
  consultas = 0
  tenant = { id: 'ta', public_key: 'pk-a', status: 'ACTIVE', trial_fim: null, licenca_fim: null, onboarding_interno: false, plano: null, plano_downgrade: null, regua_feedback_optin: false }
  admin = { id: 'adm', nome: 'A', email: 'a@exemplo.invalid', role: 'ADMIN', ativo: true, tenant_id: 'ta', tenant, permissoes_personalizadas: false, permissoes: [], senha_alterada_em: null }
  sistema = { id: 's1', tenant_id: 'ta', ativo: true, identificador: 'erp', url_base: ORIGEM, dominios: [] }
  const tour = (tenantId: string, sis: string, titulo: string) => ({ id: titulo, tenant_id: tenantId, sistema: sis, titulo, passos: [] })
  const etapa = (id: string, extra: Record<string, unknown>) => ({ id, titulo: id, tipo: 'tour', tour: null, tour_id: null, campanha: null, campanha_id: null, ...extra })
  jornada = {
    id: 'j1', tenant_id: 'ta', sistema_id: null, titulo: 'J', blocos: [{ id: 'b1', etapas: [
      etapa('e1', { tour: tour('ta', 'erp', 'TOUR-DO-DESTINO'), tour_id: 't1' }),
      etapa('e2', { tour: tour('ta', 'crm', 'CONTEUDO-OUTRO-SISTEMA'), tour_id: 'ID-OUTRO-SISTEMA' }),
      etapa('e3', { tipo: 'campanha', campanha: { id: 'c1', tenant_id: 'tb', sistema: 'erp', titulo: 'CONTEUDO-OUTRO-TENANT' }, campanha_id: 'ID-OUTRO-TENANT' }),
      etapa('e4', { tipo: 'link', url: 'https://exemplo.invalid/x' }),
    ] }],
  }
  p.adminUser = { findUnique: async ({ where }: any) => { consultas++; return where.id === admin.id ? admin : null } }
  p.tenant = { findUnique: async ({ where }: any) => { consultas++; return where.public_key === tenant.public_key ? tenant : null } }
  p.sistema = { findFirst: async ({ where }: any) => { consultas++; return where.id === sistema.id && where.tenant_id === sistema.tenant_id && sistema.ativo ? sistema : null } }
  p.jornada = { findFirst: async ({ where }: any) => { consultas++; return where.id === jornada.id && where.tenant_id === jornada.tenant_id ? jornada : null } }
})

const app = express()
montarParserAutorizacao(app, cors(), cors())
app.use(express.json())
app.use(cookieParser())
app.use('/api/tours', requireAdminAuth, requireAcessoOperacional, toursRouter)
app.use('/api/jornadas', requireAdminAuth, requireAcessoOperacional, jornadasRouter)
app.use('/api/widget', widgetRouter)

let servidor: http.Server
before(async () => { servidor = app.listen(0, '127.0.0.1'); await new Promise(r => servidor.once('listening', r)) })
after(() => { servidor.closeAllConnections(); servidor.close() })

function post(caminho: string, corpo: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; cache: unknown }> {
  const dados = typeof corpo === 'string' ? corpo : JSON.stringify(corpo)
  return new Promise((ok, falha) => {
    const r = http.request({
      host: '127.0.0.1', port: (servidor.address() as AddressInfo).port, path: caminho, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(dados)), ...headers },
    }, res => {
      let b = ''
      res.on('data', d => (b += d))
      res.on('end', () => ok({ status: res.statusCode!, body: b ? JSON.parse(b) : null, cache: res.headers['cache-control'] }))
    })
    r.on('error', falha)
    r.end(dados)
  })
}

const cookie = () => ({ cookie: `up_admin_session=${signSessionToken({ sub: 'adm', email: 'a@exemplo.invalid', role: 'ADMIN' })}` })
const passo = (extra: Record<string, unknown> = {}) => ({ titulo: ' Passo ', seletor: '#a', ...extra })
const pedido = (extra: Record<string, unknown> = {}) => ({ modo: 'previa', sistema_id: 's1', url: `${ORIGEM}/tela`, passos: [passo()], ...extra })
const emitirTour = (extra: Record<string, unknown> = {}) => post('/api/tours/autorizacao', pedido(extra), cookie())
const emitirJornada = (extra: Record<string, unknown> = {}) => post('/api/jornadas/j1/autorizacao-previa', { sistema_id: 's1', url: ORIGEM, ...extra }, cookie())
const resgatar = (rota: string, token: string, origin: string | null = ORIGEM, publicKey = 'pk-a') =>
  post(`/api/widget/autorizacao/${rota}`, { public_key: publicKey, token }, origin ? { origin } : {})
const RECUSA = { erro: 'Autorização inválida ou expirada.', codigo: 'AUTORIZACAO_INVALIDA' }

describe('emissão', () => {
  test('sem sessão do painel → 401', async () => {
    assert.equal((await post('/api/tours/autorizacao', pedido())).status, 401)
    assert.equal((await post('/api/jornadas/j1/autorizacao-previa', { sistema_id: 's1', url: ORIGEM })).status, 401)
  })

  test('VIEWER não autoriza Tour, mas autoriza prévia de Jornada', async () => {
    admin.role = 'VIEWER'
    assert.equal((await emitirTour()).status, 403)
    assert.equal((await emitirJornada()).status, 200)
  })

  test('sistema de outro tenant ou inativo, URL fora do cadastro e domínios vazios são recusados', async () => {
    assert.equal((await emitirTour({ sistema_id: 's-de-outro' })).status, 404)
    assert.equal((await emitirTour({ url: 'https://atacante.test/' })).status, 400)
    assert.equal((await emitirTour({ url: 'https://u:s@app.cliente.test/' })).status, 400)
    sistema.url_base = null
    assert.equal((await emitirTour()).status, 400)
    sistema.ativo = false
    assert.equal((await emitirTour()).status, 404)
  })

  test('schema estrito e rascunho inválido', async () => {
    for (const extra of [{ surpresa: 1 }, { passos: [passo({ id: 'p1' })] }, { modo: 'clique_real' }, { passos: [] }, { passos: [passo({ titulo: ' ' })] }, { passos: [passo({ seletor_tipo: 'xpath' })] }]) {
      assert.equal((await emitirTour(extra)).status, 400, JSON.stringify(extra))
    }
  })

  test('rascunho grande é recusado com orientação, sem truncar', async () => {
    const casos = [
      { passos: Array.from({ length: 101 }, () => passo()) },
      { passos: Array.from({ length: 40 }, () => passo({ descricao: 'x'.repeat(1000) })) },
      { passos: [passo({ descricao: 'x'.repeat(200_000) })] },
    ]
    for (const extra of casos) {
      const r = await emitirTour(extra)
      assert.equal(r.status, 413)
      assert.match(r.body.erro, /Divida em Tours menores/)
    }
  })

  test('Jornada de outro tenant ou de outro sistema não é autorizada', async () => {
    jornada.sistema_id = 's2'
    const r = await emitirJornada()
    assert.equal(r.status, 400)
    assert.match(r.body.erro, /outro sistema/)
    jornada.tenant_id = 'tb'
    assert.equal((await emitirJornada()).status, 404)
  })

  test('corpo inválido não é logado nem ecoado', async () => {
    const logs: unknown[] = []
    const { error, log } = console
    console.error = console.log = (...a: unknown[]) => { logs.push(a) }
    try {
      for (const caminho of ['/api/widget/autorizacao/tour', '/api/tours/autorizacao', '/api/jornadas/j1/autorizacao-previa']) {
        const r = await post(caminho, '{"token":"SEGREDO-NO-CORPO', cookie())
        assert.equal(r.status, 400)
        assert.equal(r.cache, 'no-store')
        assert.doesNotMatch(JSON.stringify(r.body), /SEGREDO/)
      }
    } finally {
      console.error = error
      console.log = log
    }
    assert.equal(logs.length, 0)
  })
})

describe('resgate de Tour e gravador', () => {
  test('prévia devolve rascunho normalizado, sem sessão, sem identificadores internos, no-store', async () => {
    const emitido = await emitirTour()
    assert.equal(emitido.status, 200)
    assert.equal(emitido.cache, 'no-store')
    const r = await resgatar('tour', emitido.body.token)
    assert.equal(r.status, 200)
    assert.equal(r.cache, 'no-store')
    assert.equal(r.body.sistema, 'erp')
    assert.equal(r.body.sessao, undefined)
    assert.equal(r.body.rascunho.passos[0].titulo, 'Passo')
    assert.doesNotMatch(JSON.stringify(r.body), /tenant_id|admin_user_id/)
  })

  test('gravador aceita rascunho vazio, ganha sessão e retoma; tokens não se trocam', async () => {
    const lancamento = (await emitirTour({ modo: 'gravador', passos: undefined })).body.token
    const r = await resgatar('tour', lancamento)
    assert.equal(r.status, 200)
    const sessao = r.body.sessao.token
    const retomada = await resgatar('tour/retomar', sessao)
    assert.equal(retomada.status, 200)
    assert.equal(retomada.body.sessao, undefined)
    assert.equal((await resgatar('tour', sessao)).status, 404)
    assert.equal((await resgatar('tour/retomar', lancamento)).status, 404)
    assert.equal((await resgatar('jornada', lancamento)).status, 404)
  })

  test('sem token, adulterado ou corpo com campo extra: recusa sem consultar o banco', async () => {
    const token = (await emitirTour()).body.token
    consultas = 0
    for (const corpo of [{}, { public_key: 'pk-a' }, { public_key: 'pk-a', token: `${token}x` }, { public_key: 'pk-a', token, tenant_id: 'tb' }]) {
      const r = await post('/api/widget/autorizacao/tour', corpo, { origin: ORIGEM })
      assert.deepEqual([r.status, r.body], [404, RECUSA])
    }
    assert.equal(consultas, 0)
  })

  test('Origin e public_key precisam ser os do vínculo', async () => {
    const token = (await emitirTour()).body.token
    for (const origin of [null, 'null', 'https://atacante.test', `${ORIGEM}:8443`, 'http://app.cliente.test']) {
      assert.equal((await resgatar('tour', token, origin)).status, 404, String(origin))
    }
    assert.equal((await resgatar('tour', token, ORIGEM, 'pk-b')).status, 404)
    tenant.public_key = 'pk-rotacionada'
    assert.equal((await resgatar('tour', token)).status, 404)
  })

  const mudancas: Array<[string, () => void]> = [
    ['usuário desativado', () => { admin.ativo = false }],
    ['usuário rebaixado', () => { admin.role = 'VIEWER' }],
    ['permissão personalizada reduzida', () => { admin.permissoes_personalizadas = true }],
    ['usuário movido de tenant', () => { admin.tenant_id = 'tb' }],
    ['senha trocada depois da emissão', () => { admin.senha_alterada_em = new Date(Date.now() + 60_000) }],
    ['tenant suspenso', () => { tenant.status = 'SUSPENDED' }],
    ['trial vencido', () => { tenant.status = 'TRIAL'; tenant.trial_fim = new Date(Date.now() - 86_400_000) }],
    ['plano sem Tours', () => { tenant.plano = { permite_tours: false } }],
    ['sistema desativado', () => { sistema.ativo = false }],
    ['endereço removido do sistema', () => { sistema.url_base = 'https://novo.cliente.test' }],
  ]
  for (const [nome, mudar] of mudancas) {
    test(`revalidação no resgate e na retomada: ${nome}`, async () => {
      const lancamento = (await emitirTour({ modo: 'gravador' })).body.token
      const sessao = (await resgatar('tour', lancamento)).body.sessao.token
      mudar()
      for (const r of [await resgatar('tour', lancamento), await resgatar('tour/retomar', sessao)]) {
        assert.deepEqual([r.status, r.body], [404, RECUSA])
      }
    })
  }
})

describe('resgate de prévia de Jornada', () => {
  test('conteúdo de outro sistema/tenant vira item indisponível, sem conteúdo nem id', async () => {
    const token = (await emitirJornada()).body.token
    const r = await resgatar('jornada', token)
    assert.equal(r.status, 200)
    assert.equal(r.body.modo_teste, true)
    const etapas = r.body.jornada.blocos[0].etapas
    assert.deepEqual(etapas.map((e: any) => e.indisponivel_no_destino), [false, true, true, false])
    assert.equal(etapas[0].tour.titulo, 'TOUR-DO-DESTINO')
    assert.deepEqual([etapas[1].tour, etapas[1].tour_id, etapas[2].campanha, etapas[2].campanha_id], [null, null, null, null])
    assert.doesNotMatch(JSON.stringify(r.body), /OUTRO-SISTEMA|OUTRO-TENANT|tenant_id/)
  })

  test('SEC-CTA-01: campanha do destino sai sem URL inválida e mantém ids e valores válidos', async () => {
    jornada.blocos[0].etapas[2] = {
      ...jornada.blocos[0].etapas[2], campanha_id: 'c1',
      campanha: {
        id: 'c1', tenant_id: 'ta', sistema: 'erp', url_botao: 'javascript:marcador', video_url: 'javascript:marcador',
        conteudos: [{ id: 'k1', url_botao: 'https://exemplo.invalid/cta', video_url: 'data:text/plain,marcador' }, { id: 'k2', url_botao: 'javascript:marcador', video_url: '/video' }],
        destaques: [{ id: 'd1', url_botao: 'vbscript:marcador' }],
      },
    }
    const r = await resgatar('jornada', (await emitirJornada()).body.token)
    assert.equal(r.status, 200)
    const etapa = r.body.jornada.blocos[0].etapas[2]
    assert.deepEqual([etapa.campanha_id, etapa.indisponivel_no_destino], ['c1', false])
    assert.deepEqual(etapa.campanha, {
      id: 'c1', sistema: 'erp', url_botao: null, video_url: null,
      conteudos: [{ id: 'k1', url_botao: 'https://exemplo.invalid/cta', video_url: null }, { id: 'k2', url_botao: null, video_url: '/video' }],
      destaques: [{ id: 'd1', url_botao: null }],
    })
  })

  test('mudança de escopo ou exclusão depois da emissão recusa', async () => {
    const token = (await emitirJornada()).body.token
    jornada.sistema_id = 's2'
    assert.equal((await resgatar('jornada', token)).status, 404)
    jornada.sistema_id = null
    jornada.id = 'excluida'
    assert.equal((await resgatar('jornada', token)).status, 404)
    jornada.id = 'j1'
    jornada.tenant_id = 'tb'
    assert.equal((await resgatar('jornada', token)).status, 404)
  })

  test('consulta por id e tenant do token, mantém inativos e informa a validade do token', async () => {
    const token = (await emitirJornada()).body.token
    jornada.blocos[0].ativo = false
    jornada.blocos[0].etapas[0].ativo = false
    let consulta: any
    const ler = p.jornada.findFirst
    p.jornada.findFirst = async (args: any) => { consulta = args; return ler(args) }
    const r = await resgatar('jornada', token)
    assert.equal(r.status, 200)
    assert.deepEqual(consulta.where, { id: 'j1', tenant_id: 'ta' })
    assert.equal(consulta.include.blocos.where, undefined)
    assert.equal(consulta.include.blocos.include.etapas.where, undefined)
    assert.deepEqual([r.body.jornada.blocos[0].ativo, r.body.jornada.blocos[0].etapas[0].ativo], [false, false])
    assert.equal(r.body.expira_em, new Date((jwt.decode(token) as { exp: number }).exp * 1000).toISOString())
  })

  test('token expirado, sem exp, de outro segredo ou audiência, ou sem tenant: recusa sem consultar o banco', async () => {
    const claims = jwt.decode((await emitirJornada()).body.token) as Record<string, any>
    const { tenant_id: _tenant, ...semTenant } = claims
    const { exp: _exp, ...semExp } = claims
    const segredo = process.env.ADMIN_JWT_SECRET!
    const agora = Math.floor(Date.now() / 1000)
    const invalidos = [
      jwt.sign({ ...claims, iat: agora - 700, exp: agora - 100 }, segredo),
      jwt.sign(semExp, segredo),
      jwt.sign(claims, 'outro-segredo-sintetico-0123456789abcdef'),
      jwt.sign({ ...claims, aud: 'userpulse:jornada-preview' }, segredo),
      jwt.sign(semTenant, segredo),
    ]
    consultas = 0
    for (const [i, token] of invalidos.entries()) {
      const r = await resgatar('jornada', token)
      assert.deepEqual([r.status, r.body], [404, RECUSA], `caso ${i}`)
    }
    assert.equal(consultas, 0)
  })

  test('falha de leitura responde 500 genérico, sem detalhe na resposta nem no log', async () => {
    const token = (await emitirJornada()).body.token
    p.jornada.findFirst = async () => { throw new Error('DETALHE-SINTETICO') }
    const logs: unknown[] = []
    const { error } = console
    console.error = (...a: unknown[]) => { logs.push(a) }
    try {
      const r = await resgatar('jornada', token)
      assert.equal(r.status, 500)
      assert.doesNotMatch(JSON.stringify([r.body, logs]), /DETALHE-SINTETICO/)
    } finally {
      console.error = error
    }
  })
})

// MOTOR-01D2 — a capacidade vai na query do resgate; o corpo estrito não muda.
describe('resgate com navegação: capacidade do widget e gate do gravador', () => {
  const NAV = { v: 1, rota: '/app/agenda' }
  const passosNav = [passo({ seletor: '', navegacao: NAV }), passo()]

  test('prévia e gravador: widget antigo recusado, nav1 recebe o campo', async () => {
    for (const modo of ['previa', 'gravador']) {
      const token = (await emitirTour({ modo, passos: passosNav })).body.token
      const antigo = await resgatar('tour', token)
      assert.deepEqual([antigo.status, antigo.body], [404, RECUSA], modo)
      const novo = await resgatar('tour?cap=nav1', token)
      assert.equal(novo.status, 200, modo)
      assert.deepEqual(novo.body.rascunho.passos[0].navegacao, NAV)
    }
  })

  test('gravador só anuncia navegação com o recurso ligado; a prévia continua com ele desligado', async () => {
    const antes = process.env.TOUR_NAVEGACAO_ENABLED
    try {
      for (const ligada of [false, true]) {
        if (ligada) process.env.TOUR_NAVEGACAO_ENABLED = 'true'
        else delete process.env.TOUR_NAVEGACAO_ENABLED
        const lancamento = (await emitirTour({ modo: 'gravador', passos: undefined })).body.token
        const r = await resgatar('tour?cap=nav1', lancamento)
        assert.equal(r.body.navegacao, ligada ? true : undefined)
        assert.equal((await resgatar('tour/retomar?cap=nav1', r.body.sessao.token)).body.navegacao, ligada ? true : undefined)
      }
    } finally {
      if (antes === undefined) delete process.env.TOUR_NAVEGACAO_ENABLED
      else process.env.TOUR_NAVEGACAO_ENABLED = antes
    }
  })

  test('MOTOR-01D3: rascunho com transição exige nav=2 e o campo sai íntegro do token assinado', async () => {
    const ida = { v: 2, origem: '/app/home', rota: '/app/agenda' }
    const volta = { v: 2, origem: '/app/agenda', rota: '/app/home' }
    const token = (await emitirTour({ modo: 'previa', passos: [passo({ seletor: '', navegacao: ida }), passo({ seletor: '', navegacao: volta }), passo()] })).body.token
    assert.equal((await resgatar('tour?cap=nav1', token)).status, 404)
    const novo = await resgatar('tour?cap=nav1&nav=2', token)
    assert.equal(novo.status, 200)
    assert.deepEqual(novo.body.rascunho.passos.map((p: any) => p.navegacao ?? null), [ida, volta, null])
  })

  test('Jornada: widget antigo não recebe parte dela; nav1 recebe inteira', async () => {
    jornada.blocos[0].etapas[0].tour.passos = passosNav
    const token = (await emitirJornada()).body.token
    const antigo = await resgatar('jornada', token)
    assert.deepEqual([antigo.status, antigo.body], [404, RECUSA])
    const novo = await resgatar('jornada?cap=nav1', token)
    assert.equal(novo.status, 200)
    assert.equal(novo.body.jornada.blocos[0].etapas.length, 4)
  })
})

// SEC-PREVIEW-01C — a emissão e a consulta antigas (token em query) não existem mais.
describe('rotas legadas de prévia de Jornada', () => {
  const antigo = () => jwt.sign(
    { tenant_id: 'ta', jornada_id: 'j1', admin_user_id: 'adm', nonce: 'n', aud: 'userpulse:jornada-preview' },
    process.env.ADMIN_JWT_SECRET!, { expiresIn: 600 },
  )

  test('GET /jornadas/preview responde 404 sem consultar o banco, mesmo com token antigo bem assinado', async () => {
    const r = await fetch(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/widget/jornadas/preview?token=${antigo()}`)
    assert.equal(r.status, 404)
    assert.equal(consultas, 0)
    await r.text()
  })

  test('POST /jornadas/:id/preview-token não emite nada', async () => {
    // A página 404 padrão do Express repete o caminho (que contém "token"): a prova é pela ausência de credencial.
    const JWT = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/
    let leiturasDeJornada = 0
    const ler = p.jornada.findFirst
    p.jornada.findFirst = async (args: any) => { leiturasDeJornada++; return ler(args) }

    const r = await fetch(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/jornadas/j1/preview-token`, {
      method: 'POST', headers: cookie(),
    })
    const corpo = await r.text()
    assert.equal(r.status, 404)
    assert.doesNotMatch(r.headers.get('content-type') ?? '', /json/)
    assert.equal(r.headers.get('set-cookie'), null)
    assert.doesNotMatch(corpo, JWT)
    assert.doesNotMatch(corpo, /"token"\s*:/)
    assert.equal(leiturasDeJornada, 0, 'nenhuma emissão chega a ler a Jornada')

    // Controle: os mesmos detectores acusam a emissão atual.
    const atual = await emitirJornada()
    assert.match(JSON.stringify(atual.body), JWT)
    assert.match(JSON.stringify(atual.body), /"token"\s*:/)
    assert.equal(leiturasDeJornada, 1)
  })

  test('o token antigo também não é aceito no resgate novo', async () => {
    const r = await resgatar('jornada', antigo())
    assert.deepEqual([r.status, r.body], [404, RECUSA])
  })
})
