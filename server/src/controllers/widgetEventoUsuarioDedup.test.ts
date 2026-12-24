import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { registrarEventoUsuario } from './widget'

// EVT-01 — o dedup de 5 s de POST /api/widget/eventos compara também perfil, usuario_tipo e estado (os mesmos valores
// que são persistidos e que a conclusão global segmentada lê). Janela e demais campos da chave seguem como antes.
// Sem banco: eventoUsuario é uma lista em memória com a semântica do `where` do Prisma (null = IS NULL; campo fora do
// `where` não filtra), então omitir um campo da chave faria o segundo teste de cada grupo falhar.

const AGORA = new Date('2026-07-10T12:00:00.000Z')
const p = prisma as any
const salvos: Record<string, unknown> = {}
const errOriginal = console.error
let linhas: any[] = []
let consultas: any[] = []

const casa = (linha: any, where: any) => Object.entries(where).every(([campo, valor]: [string, any]) => {
  if (campo === 'criado_em') return linha.criado_em.getTime() >= valor.gte.getTime()
  return (linha[campo] ?? null) === valor
})

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: AGORA })
  linhas = []; consultas = []
  for (const m of ['tenant', 'eventoUsuario']) salvos[m] = p[m]
  console.error = () => undefined
  p.tenant = { findUnique: async (a: any) => ({ pkA: { id: 'tenantA' }, pkB: { id: 'tenantB' } } as any)[a.where.public_key] && { ...(({ pkA: { id: 'tenantA' }, pkB: { id: 'tenantB' } }) as any)[a.where.public_key], status: 'ACTIVE', licenca_fim: null, trial_fim: null } }
  p.eventoUsuario = {
    findFirst: async (a: any) => { consultas.push(a); return linhas.find(l => casa(l, a.where)) ?? null },
    create: async (a: any) => { linhas.push({ ...a.data, criado_em: new Date() }); return a.data },
  }
})
afterEach(() => {
  mock.timers.reset(); console.error = errOriginal
  for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true })
})

const corpo = (extra: Record<string, unknown> = {}) => ({
  public_key: 'pkA', evento: 'login', sistema: 'erp', usuario_id: 'u1', cliente_id: 'k1', unidade_id: 'un1',
  perfil: 'Admin', usuario_tipo: 'INTERNO', estado: 'RN', ...extra,
})
async function enviar(extra: Record<string, unknown> = {}) {
  const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }
  await registrarEventoUsuario({ body: corpo(extra) } as any, r)
  return r
}

describe('EVT-01: dedup de /eventos considera perfil, usuario_tipo e estado', () => {
  test('mesmo contexto dentro de 5 s continua deduplicado (200, sem nova linha)', async () => {
    assert.equal((await enviar()).code, 201)
    mock.timers.tick(1000)
    const r = await enviar()
    assert.equal(r.code, 200)
    assert.deepEqual(r.body, { ok: true, deduplicado: true })
    assert.equal(linhas.length, 1)
  })

  for (const [campo, outro] of [['perfil', 'Gestor'], ['usuario_tipo', 'EXTERNO'], ['estado', 'SP']] as const) {
    test(`${campo} diferente dentro de 5 s vira evento separado`, async () => {
      assert.equal((await enviar()).code, 201)
      const r = await enviar({ [campo]: outro })
      assert.equal(r.code, 201)
      assert.equal(linhas.length, 2)
      assert.deepEqual(linhas.map(l => l[campo]), [corpo()[campo], outro])
    })
  }

  test('null vs valor: ausente e informado são eventos distintos; ausente repetido continua deduplicado', async () => {
    const semContexto = { perfil: undefined, usuario_tipo: undefined, estado: undefined }
    assert.equal((await enviar(semContexto)).code, 201)
    assert.equal((await enviar(semContexto)).code, 200)
    assert.equal((await enviar()).code, 201)
    assert.equal(linhas.length, 2)
    assert.deepEqual([linhas[0].perfil, linhas[0].usuario_tipo, linhas[0].estado], [null, null, null])
  })

  test('comparação usa o valor normalizado e persistido: contexto.Perfil/Estado equivale ao campo direto; caixa diferente é outro valor', async () => {
    assert.equal((await enviar()).code, 201)
    const viaContexto = await enviar({ perfil: undefined, estado: undefined, contexto: { Perfil: 'Admin', Estado: 'RN' } })
    assert.equal(viaContexto.code, 200)
    assert.equal((await enviar({ perfil: 'admin' })).code, 201)
    assert.equal(linhas.length, 2)
  })

  test('a consulta leva tenant, sistema, usuário, evento, cliente, unidade, perfil, tipo, estado e a janela de 5 s', async () => {
    await enviar()
    assert.deepEqual(consultas[0].where, {
      tenant_id: 'tenantA', sistema: 'erp', usuario_id: 'u1', evento: 'login', cliente_id: 'k1', unidade_id: 'un1',
      perfil: 'Admin', usuario_tipo: 'INTERNO', estado: 'RN', criado_em: { gte: new Date(AGORA.getTime() - 5000) },
    })
  })

  test('isolamento por tenant: mesmo evento e contexto em outro tenant não é deduplicado', async () => {
    assert.equal((await enviar()).code, 201)
    assert.equal((await enviar({ public_key: 'pkB' })).code, 201)
    assert.deepEqual(linhas.map(l => l.tenant_id), ['tenantA', 'tenantB'])
  })

  test('janela preservada: depois de 5 s o mesmo evento é gravado de novo', async () => {
    assert.equal((await enviar()).code, 201)
    mock.timers.tick(5001)
    assert.equal((await enviar()).code, 201)
    assert.equal(linhas.length, 2)
  })

  test('demais campos da chave seguem separando eventos: usuário, evento, sistema, cliente e unidade', async () => {
    await enviar()
    for (const extra of [{ usuario_id: 'u2' }, { evento: 'logout' }, { sistema: 'crm' }, { cliente_id: 'k2' }, { unidade_id: 'un2' }])
      assert.equal((await enviar(extra)).code, 201, JSON.stringify(extra))
    assert.equal(linhas.length, 6)
  })
})
