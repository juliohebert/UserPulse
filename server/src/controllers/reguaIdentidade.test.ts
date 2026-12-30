import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Request, Response } from 'express'
import prisma from '../lib/prisma'
import { emitirIdentidade, gerarCredencial, revogarCredencial } from './reguaIdentidade'
import { contatoElegivel, hashEmail, registrarOptout, vincularComprovacao } from '../lib/reguaIdentidade'

// REG-06A — sem banco: Prisma substituído por tabelas em memória (dados fictícios). Não prova SQL, índices nem
// concorrência real do Postgres.
type Linha = Record<string, any>
let db: Record<'sistema' | 'credencial' | 'contato' | 'comprovacao' | 'feedback' | 'supressao', Linha[]>
const salvos: Record<string, unknown> = {}

const RELACOES: Record<string, (l: Linha) => Linha | null> = {
  sistema: l => db.sistema.find(s => s.id === l.sistema_id) ?? null,
  contato: l => db.contato.find(c => c.id === l.contato_id) ?? null,
  feedback: l => db.feedback.find(f => f.id === l.feedback_id) ?? null,
  credencialIntegracao: l => db.credencial.find(c => c.sistema_id === l.id) ?? null,
}
const ler = (l: Linha, k: string) => (k in l ? l[k] : RELACOES[k]?.(l))
function casa(l: Linha, where: Linha): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Linha[]).some(w => casa(l, w))
    const atual = ler(l, k)
    if (v === null) return atual == null
    if (typeof v !== 'object' || v instanceof Date) return atual === v
    if ('gt' in v) return atual != null && atual > v.gt
    if ('lt' in v) return atual != null && atual < v.lt
    if ('lte' in v) return atual != null && atual <= v.lte
    return atual != null && casa(atual, v)
  })
}
// `include`/`select` viram um proxy que resolve qualquer relação sob demanda. Como no Prisma real, a linha lida é um
// snapshot: gravação posterior não altera o objeto já devolvido.
const vista = (l: Linha | null | undefined): any => l && new Proxy({ ...l }, { get: (alvo, k: string) => {
  const v = ler(alvo, k)
  return v && typeof v === 'object' && !(v instanceof Date) ? vista(v) : v
} })
const tabela = (nome: keyof typeof db, padrao: () => Linha = () => ({})) => ({
  findUnique: async (a: any) => vista(db[nome].find(l => casa(l, a.where))) ?? null,
  findFirst: async (a: any) => vista(db[nome].find(l => casa(l, a.where))) ?? null,
  create: async (a: any) => { const l = { ...padrao(), ...a.data }; db[nome].push(l); return l },
  createMany: async (a: any) => {
    for (const d of a.data) if (!db[nome].some(l => casa(l, d))) db[nome].push({ ...padrao(), ...d })
  },
  updateMany: async (a: any) => {
    const alvos = db[nome].filter(l => casa(l, a.where))
    for (const l of alvos) {
      for (const [k, v] of Object.entries(a.data as Linha)) l[k] = v && typeof v === 'object' && 'increment' in v ? l[k] + v.increment : v
    }
    return { count: alvos.length }
  },
  upsert: async (a: any) => {
    const l = db[nome].find(x => casa(x, a.where))
    if (l) Object.assign(l, a.update); else db[nome].push({ ...a.create })
  },
  deleteMany: async (a: any) => { db[nome] = db[nome].filter(l => !casa(l, a.where)) },
})

const tenantA = { id: 'tA', status: 'ACTIVE', onboarding_interno: false, trial_fim: null, licenca_fim: null, cancelamento_confirmado_em: null }
let sequencia = 0
beforeEach(() => {
  process.env.REGUA_FEEDBACK_EMAIL_ENABLED = 'true'
  db = {
    sistema: [
      { id: 's1', tenant_id: 'tA', identificador: 'ERP', ativo: true, tenant: tenantA },
      { id: 's2', tenant_id: 'tA', identificador: 'CRM', ativo: true, tenant: tenantA },
      { id: 's3', tenant_id: 'tB', identificador: 'ERP', ativo: true, tenant: { ...tenantA, id: 'tB' } },
    ],
    credencial: [], contato: [], comprovacao: [], feedback: [], supressao: [],
  }
  const p = prisma as unknown as Record<string, any>
  const fake: Record<string, unknown> = {
    sistema: tabela('sistema'), reguaCredencial: tabela('credencial'), reguaComprovacao: tabela('comprovacao', () => ({ feedback_id: null })),
    reguaContato: tabela('contato', () => ({ id: `c${++sequencia}`, email: null, consentido_em: null, consentimento_versao: null, revogado_em: null, chave_id: null, versao: 0 })),
    reguaSupressao: tabela('supressao'),
    $queryRaw: async (_sql: unknown, sistemaId: string, chaveId: string) => db.credencial.filter(c => c.sistema_id === sistemaId && c.chave_id === chaveId),
    $transaction: async (fn: any) => fn(p),
  }
  for (const [k, v] of Object.entries(fake)) { salvos[k] = p[k]; Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true }) }
})
afterEach(() => {
  for (const [k, v] of Object.entries(salvos)) Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true })
  delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
  delete process.env.REGUA_EMAIL_PILOT_SISTEMA_ID
  delete process.env.REGUA_EMAIL_PILOT_EMAIL_HASH
})

async function chamar(handler: (q: Request, r: Response) => Promise<unknown>, req: Record<string, unknown>) {
  let status = 200; let corpo: any
  const res = { status(c: number) { status = c; return res }, json(b: unknown) { corpo = b; return res }, end() { return res }, setHeader() {} }
  await handler({ params: {}, body: {}, headers: {}, ...req } as unknown as Request, res as unknown as Response)
  return { status, corpo }
}
const admin = (tenant_id = 'tA', tenant: Linha = tenantA) => ({ id: 'adm', tenant_id, tenant })
const gerar = async (sistema = 's1', tenant = 'tA') =>
  (await chamar(gerarCredencial, { params: { id: sistema }, adminUser: admin(tenant) })).corpo.segredo as string
const emitir = (segredo: string, body: Linha = {}) => chamar(emitirIdentidade, {
  headers: { authorization: `Bearer ${segredo}` },
  body: { usuario_id: 'u1', email: 'u1@exemplo.invalid', email_verificado: true, consentimento: { versao: 'v1', em: new Date(Date.now() - 1000).toISOString() }, ...body },
})
const revogar = (segredo: string) => emitir(segredo, { revogar: true })
async function feedback(token: unknown, extra: Linha = {}, tenant = 'tA') {
  const f = { id: `f${++sequencia}`, tipo_avaliacao: 'nps', usuario_id: 'u1', sistema: 'ERP', campanha: { tenant_id: tenant, sistema: extra.sistema ?? 'ERP' }, ...extra }
  db.feedback.push(f)
  const vinculou = await vincularComprovacao(prisma as any, tenant, f, token)
  return { vinculou, email: (await contatoElegivel(tenant, f.id))?.email ?? null, id: f.id }
}
const emailDe = async (id: string) => (await contatoElegivel('tA', id))?.email ?? null

describe('credencial', () => {
  test('segredo só na resposta (banco guarda hash); sistema de outro tenant = 404; flag off = 404 sem gravar', async () => {
    const segredo = await gerar()
    assert.match(segredo, /^upi_[A-Za-z0-9_-]{43}$/)
    assert.equal(JSON.stringify(db.credencial).includes(segredo.slice(4)), false)
    assert.equal((await chamar(gerarCredencial, { params: { id: 's3' }, adminUser: admin() })).status, 404)
    assert.equal((await chamar(revogarCredencial, { params: { id: 's1' }, adminUser: admin('tB') })).status, 404)
    assert.equal(db.credencial.length, 1)
    delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
    assert.equal((await chamar(gerarCredencial, { params: { id: 's2' }, adminUser: admin() })).status, 404)
    assert.equal((await emitir(segredo)).status, 404)
    assert.equal(db.contato.length, 0)
  })
  test('credencial ausente, trocada, revogada, de sistema inativo ou tenant suspenso = 401', async () => {
    const antiga = await gerar()
    const nova = await gerar()
    assert.equal((await emitir(antiga)).status, 401)
    assert.equal((await emitir('qualquer')).status, 401)
    db.sistema[0]!.ativo = false
    assert.equal((await emitir(nova)).status, 401)
    db.sistema[0]!.ativo = true; db.sistema[0]!.tenant = { ...tenantA, status: 'SUSPENDED' }
    assert.equal((await emitir(nova)).status, 401)
    db.sistema[0]!.tenant = tenantA
    await chamar(revogarCredencial, { params: { id: 's1' }, adminUser: admin() })
    assert.equal((await emitir(nova)).status, 401)
    assert.equal(db.contato.length, 0)
  })
  test('revogar vale com bloqueio comercial e flag desligada (gerar não); rota montada antes do bloqueio operacional', async () => {
    await gerar()
    const bloqueado = admin('tA', { ...tenantA, status: 'TRIAL', trial_fim: new Date(Date.now() - 1000) })
    assert.equal((await chamar(gerarCredencial, { params: { id: 's2' }, adminUser: bloqueado })).status, 403)
    delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
    assert.equal((await chamar(revogarCredencial, { params: { id: 's1' }, adminUser: bloqueado })).status, 204)
    assert.equal(db.credencial.length, 0)
    // index.ts sobe o servidor ao ser importado: a montagem é conferida no fonte.
    const index = readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8')
    const rota = index.indexOf("app.delete('/api/sistemas/:id/credencial-integracao', corsAdmin, requireAdminAuth, requireGerenciarModuloConfiguracoes, revogarCredencial)")
    assert.ok(rota > -1 && rota < index.indexOf("app.use('/api/sistemas',"))
  })
  test('atestação incompleta = 400: e-mail não verificado, sem consentimento ou datada no futuro', async () => {
    const segredo = await gerar()
    for (const body of [{ email_verificado: 'true' }, { consentimento: undefined }, { email: 'x' }, { usuario_id: ' u1' },
      { consentimento: { versao: 'v1', em: new Date(Date.now() + 3_600_000).toISOString() } }]) {
      assert.equal((await emitir(segredo, body)).status, 400, JSON.stringify(body))
    }
  })
})

describe('comprovação', () => {
  test('uso único e presa a tenant, sistema e usuário; sem ela o contato nunca é elegível', async () => {
    const segredo = await gerar()
    const token = (await emitir(segredo)).corpo.comprovacao
    for (const [extra, tenant] of [[{ usuario_id: 'u2' }, 'tA'], [{ sistema: 'CRM' }, 'tA'], [{}, 'tB'], [{ tipo_avaliacao: 'csat' }, 'tA']] as const) {
      assert.equal((await feedback(token, extra, tenant)).vinculou, false, JSON.stringify([extra, tenant]))
    }
    assert.equal((await feedback(undefined)).email, null, 'feedback forjado sem comprovação')
    const ok = await feedback(token)
    assert.deepEqual([ok.vinculou, ok.email], [true, 'u1@exemplo.invalid'])
    assert.equal((await feedback(token)).vinculou, false, 'replay')
    assert.equal(await contatoElegivel('tB', ok.id), null)
  })
  test('expirada ou com a flag desligada não vincula', async () => {
    const token = (await emitir(await gerar())).corpo.comprovacao
    delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
    assert.equal((await feedback(token)).vinculou, false)
    process.env.REGUA_FEEDBACK_EMAIL_ENABLED = 'true'
    db.comprovacao[0]!.expira_em = new Date(Date.now() - 1)
    assert.equal((await feedback(token)).vinculou, false)
  })
})

const agoraMenos = (ms: number) => new Date(Date.now() - ms).toISOString()
const aceite = (em: string, versao = 'v1') => ({ consentimento: { versao, em } })

describe('versão do contato, revogação e opt-out', () => {
  test('atestado antigo ou de mesma data com dados divergentes não sobrescreve; idêntico é aceito', async () => {
    const segredo = await gerar()
    const em = agoraMenos(10_000)
    await emitir(segredo, aceite(em))
    assert.equal((await emitir(segredo, aceite(agoraMenos(20_000)))).status, 409)
    assert.equal((await emitir(segredo, { ...aceite(em), email: 'outro@exemplo.invalid' })).status, 409)
    assert.equal((await emitir(segredo, aceite(em, 'v2'))).status, 409)
    assert.equal(db.contato[0]!.email, 'u1@exemplo.invalid')
    assert.equal((await emitir(segredo, aceite(em))).status, 200)
  })
  test('troca de e-mail ou de texto do consentimento invalida provas pendentes e consumidas; renovar a data não', async () => {
    for (const troca of [{ email: 'novo@exemplo.invalid' }, aceite(agoraMenos(500), 'v2')]) {
      db.contato = []; db.comprovacao = []
      const segredo = await gerar()
      const usado = await feedback((await emitir(segredo, aceite(agoraMenos(10_000)))).corpo.comprovacao)
      const pendente = (await emitir(segredo, aceite(agoraMenos(5_000)))).corpo.comprovacao
      assert.equal(await emailDe(usado.id), 'u1@exemplo.invalid')
      await emitir(segredo, troca)
      assert.equal(await emailDe(usado.id), null)
      assert.equal((await feedback(pendente)).vinculou, false)
    }
    assert.equal(JSON.stringify(db.comprovacao).includes('@'), false, 'prova não guarda e-mail')
  })
  test('aceite datado à frente do relógio não volta depois da revogação', async () => {
    const segredo = await gerar()
    const em = new Date(Date.now() + 60_000).toISOString()
    await emitir(segredo, aceite(em))
    await revogar(segredo)
    assert.equal((await emitir(segredo, aceite(em))).status, 409)
    await revogar(segredo)
    assert.equal((await emitir(segredo, aceite(em))).status, 409, 'repetir a revogação não recua a marca')
  })
  test('rotação entre a autenticação e a gravação recusa a credencial antiga', async () => {
    const segredo = await gerar()
    const p = prisma as unknown as Record<string, any>
    Object.defineProperty(prisma, '$transaction', { configurable: true, writable: true, value: async (fn: any) => { db.credencial[0]!.chave_id = 'outra'; return fn(p) } })
    assert.equal((await emitir(segredo)).status, 401)
    assert.equal(db.contato.length, 0)
  })
  test('dois envios simultâneos com a mesma prova: só um consome', async () => {
    const token = (await emitir(await gerar())).corpo.comprovacao
    const envios = await Promise.all([feedback(token), feedback(token)])
    assert.equal(envios.filter(e => e.vinculou).length, 1)
  })
  test('revogar apaga o e-mail, anula o já vinculado e o pendente, e recusa consentimento antigo', async () => {
    const segredo = await gerar()
    const usado = await feedback((await emitir(segredo)).corpo.comprovacao)
    const pendente = (await emitir(segredo)).corpo.comprovacao
    assert.equal((await revogar(segredo)).status, 204)
    assert.equal(db.contato[0]!.email, null)
    assert.equal(await emailDe(usado.id), null)
    assert.equal((await feedback(pendente)).vinculou, false)
    assert.equal((await emitir(segredo)).status, 409, 'replay do consentimento anterior')
    assert.equal(db.contato[0]!.email, null)

    db.contato[0]!.revogado_em = new Date(Date.now() - 60_000)
    const novo = (await emitir(segredo)).corpo.comprovacao
    assert.equal((await feedback(novo)).email, 'u1@exemplo.invalid', 'consentimento novo vale')
    assert.equal(await emailDe(usado.id), null, 'o feedback anterior à revogação não volta')
  })
  test('opt-out vale para o endereço no tenant (outro usuario_id, sistema e caixa) e a integração não desfaz', async () => {
    const erp = await gerar()
    const crm = await gerar('s2')
    const usado = await feedback((await emitir(erp)).corpo.comprovacao)
    await registrarOptout('tA', (await contatoElegivel('tA', usado.id))!.emailHash)
    assert.equal(await emailDe(usado.id), null)
    const alias = { usuario_id: 'u9', email: ' U1@Exemplo.Invalid ' }
    for (const segredo of [erp, crm]) assert.equal((await emitir(segredo, alias)).corpo.comprovacao, null)
    await revogar(erp)
    db.contato[0]!.revogado_em = new Date(Date.now() - 60_000)
    assert.equal((await emitir(erp)).corpo.comprovacao, null)
    assert.equal(db.supressao.length, 1)

    const outroTenant = await gerar('s3', 'tB')
    assert.equal(typeof (await emitir(outroTenant)).corpo.comprovacao, 'string', 'supressão não atravessa tenant')
  })
  test('trocar ou revogar a credencial bloqueia o que a chave anterior atestou, mesmo após nova atestação', async () => {
    const usado = await feedback((await emitir(await gerar())).corpo.comprovacao)
    const nova = await gerar()
    assert.equal(await emailDe(usado.id), null)
    await emitir(nova)
    assert.equal(await emailDe(usado.id), null)
    const atual = await feedback((await emitir(nova)).corpo.comprovacao)
    assert.equal(atual.email, 'u1@exemplo.invalid')
    await chamar(revogarCredencial, { params: { id: 's1' }, adminUser: admin() })
    assert.equal(await emailDe(atual.id), null)
  })
})

describe('piloto por sistema', () => {
  const PILOTO = '11111111-1111-4111-8111-111111111111'
  test('só o sistema do piloto opera; o outro do mesmo tenant só revoga; flag off ou ID inválido fecham', async () => {
    db.sistema[0]!.id = PILOTO
    // Antes do piloto o outro sistema já tinha credencial, prova consumida e prova pendente.
    const erp = await gerar(PILOTO)
    const crm = await gerar('s2')
    const doCrm = { sistema: 'CRM' }
    const usado = await feedback((await emitir(crm)).corpo.comprovacao, doCrm)
    const pendente = (await emitir(crm)).corpo.comprovacao

    process.env.REGUA_EMAIL_PILOT_SISTEMA_ID = PILOTO
    process.env.REGUA_EMAIL_PILOT_EMAIL_HASH = hashEmail('u1@exemplo.invalid')
    assert.equal(await emailDe(usado.id), null)
    assert.equal((await feedback(pendente, doCrm)).vinculou, false)
    assert.equal(db.comprovacao[1]!.feedback_id, null, 'prova não consumida')
    assert.equal((await emitir(crm)).status, 404)
    assert.equal((await chamar(gerarCredencial, { params: { id: 's2' }, adminUser: admin() })).status, 404)
    assert.equal((await revogar(crm)).status, 204)
    const token = (await emitir(erp)).corpo.comprovacao
    assert.equal((await feedback(token)).email, 'u1@exemplo.invalid')

    delete process.env.REGUA_FEEDBACK_EMAIL_ENABLED
    assert.equal((await emitir(erp)).status, 404)
    process.env.REGUA_FEEDBACK_EMAIL_ENABLED = 'true'
    for (const invalido of ['', 'ERP', 'tA', ` ${PILOTO}`]) {
      process.env.REGUA_EMAIL_PILOT_SISTEMA_ID = invalido
      assert.equal((await emitir(erp)).status, 404, JSON.stringify(invalido))
      assert.equal((await chamar(gerarCredencial, { params: { id: PILOTO }, adminUser: admin() })).status, 404)
    }
  })

  test('mesmo sistema: só o destinatário do hash atesta e é elegível; config incompleta ou malformada fecha', async () => {
    db.sistema[0]!.id = PILOTO
    const erp = await gerar(PILOTO)
    const outro = { usuario_id: 'u2', email: 'u2@exemplo.invalid' }
    const antigo = await feedback((await emitir(erp, outro)).corpo.comprovacao, { usuario_id: 'u2' })
    const hash = hashEmail('u1@exemplo.invalid')
    process.env.REGUA_EMAIL_PILOT_SISTEMA_ID = PILOTO
    process.env.REGUA_EMAIL_PILOT_EMAIL_HASH = hash

    assert.equal(await emailDe(antigo.id), null)
    const antes = structuredClone(db.contato)
    assert.equal((await emitir(erp, outro)).status, 404)
    assert.deepEqual(db.contato, antes, 'nada gravado')
    assert.equal((await emitir(erp, { ...outro, revogar: true })).status, 204)
    const permitido = await emitir(erp, { email: 'U1@Exemplo.invalid' })
    assert.equal((await feedback(permitido.corpo.comprovacao)).email, 'U1@Exemplo.invalid')

    for (const invalido of [undefined, '', 'u1@exemplo.invalid', hash.toUpperCase(), hash.slice(1), `${hash} `]) {
      if (invalido === undefined) delete process.env.REGUA_EMAIL_PILOT_EMAIL_HASH
      else process.env.REGUA_EMAIL_PILOT_EMAIL_HASH = invalido
      assert.equal((await emitir(erp)).status, 404, JSON.stringify(invalido))
    }
    delete process.env.REGUA_EMAIL_PILOT_SISTEMA_ID
    process.env.REGUA_EMAIL_PILOT_EMAIL_HASH = hash
    assert.equal((await emitir(erp)).status, 404, 'hash sem sistema')
  })
})
