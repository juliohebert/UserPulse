import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import router from '../routes/centralAjudaConfig'
import { configCentralPublica, validarConfigCentral } from '../lib/centralAjuda'
import { montarAparenciaPublica } from './widget'

// UX-AJUDA-04 — validação, cadeia real da rota (RBAC + handler) e entrega pública, com Prisma simulado (sem banco).
// Concorrência e isolamento com PostgreSQL real: sistemasEdicaoConcorrencia.pgitest.ts.

const p = prisma as any
const originais = { tx: p.$transaction, sistema: p.sistema.findFirst, unica: p.aparenciaWidget.findUnique, primeira: p.aparenciaWidget.findFirst }
const flag = process.env.CENTRAL_AJUDA_ENABLED
afterEach(() => {
  p.$transaction = originais.tx; p.sistema.findFirst = originais.sistema
  p.aparenciaWidget.findUnique = originais.unica; p.aparenciaWidget.findFirst = originais.primeira
  if (flag === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = flag
})

const PADRAO = { central_botao_posicao: null, central_botao_inferior: null, central_botao_lateral: null, central_abas_com_conteudo: false }
const CUSTOM = { central_botao_posicao: 'esquerda', central_botao_inferior: 120, central_botao_lateral: 40, central_abas_com_conteudo: true }
const LIDO = '2026-01-01T00:00:00.000Z'

test('validação: exige os quatro campos, limites inclusivos e inteiros; padrão vira null', () => {
  assert.deepEqual(validarConfigCentral(CUSTOM), { valor: CUSTOM })
  assert.deepEqual(validarConfigCentral({ central_botao_posicao: 'direita', central_botao_inferior: 88, central_botao_lateral: 24, central_abas_com_conteudo: false }), { valor: PADRAO })
  for (const [inferior, lateral] of [[16, 16], [240, 160]]) assert.ok('valor' in validarConfigCentral({ ...CUSTOM, central_botao_inferior: inferior, central_botao_lateral: lateral }))
  for (const ruim of [
    { central_botao_posicao: 'centro' }, { central_botao_posicao: '' },
    { central_botao_inferior: 15 }, { central_botao_inferior: 241 }, { central_botao_inferior: 90.5 }, { central_botao_inferior: '90' }, { central_botao_inferior: NaN },
    { central_botao_lateral: 15 }, { central_botao_lateral: 161 }, { central_botao_lateral: -1 },
    { central_abas_com_conteudo: 'true' }, { central_abas_com_conteudo: null },
  ]) assert.ok('erro' in validarConfigCentral({ ...CUSTOM, ...ruim }), JSON.stringify(ruim))
  for (const campo of Object.keys(CUSTOM)) assert.ok('erro' in validarConfigCentral({ ...CUSTOM, [campo]: undefined }), `sem ${campo}`)
  for (const corpo of [undefined, null, [], 'x']) assert.ok('erro' in validarConfigCentral(corpo))
})

test('projeção pública: omite padrão e valor inválido no banco', () => {
  assert.deepEqual(configCentralPublica(PADRAO), {})
  assert.deepEqual(configCentralPublica({}), {})
  assert.deepEqual(configCentralPublica(CUSTOM), CUSTOM)
  assert.deepEqual(configCentralPublica({ central_botao_posicao: 'cima', central_botao_inferior: 9999, central_botao_lateral: 24 }), {})
})

test('/aparencia: só entrega a configuração na Central externa confirmada', async () => {
  let sistema: object = { id: 's1', ativo: true, central_ajuda: true, ...CUSTOM }
  p.sistema.findFirst = async () => sistema
  p.aparenciaWidget.findUnique = async () => null
  p.aparenciaWidget.findFirst = async () => null
  const ler = (interno = false) => montarAparenciaPublica({ tenantId: 'tA', reguaFeedbackOptin: false, interno }, 's')
  const base = { cor_principal: null, logo_url: null }

  process.env.CENTRAL_AJUDA_ENABLED = 'true'
  assert.deepEqual(await ler(), { ...base, central_ajuda: true, ...CUSTOM })
  assert.deepEqual(await ler(true), { ...base, central_ajuda: true }, 'modo interno não recebe')
  sistema = { id: 's1', ativo: true, central_ajuda: true, ...PADRAO }
  assert.deepEqual(await ler(), { ...base, central_ajuda: true })
  for (const s of [{ ativo: true, central_ajuda: false }, { ativo: false, central_ajuda: true }]) {
    sistema = { id: 's1', ...CUSTOM, ...s }
    assert.deepEqual(await ler(), base, JSON.stringify(s))
  }
  process.env.CENTRAL_AJUDA_ENABLED = 'false'
  sistema = { id: 's1', ativo: true, central_ajuda: true, ...CUSTOM }
  assert.deepEqual(await ler(), base)
})

describe('PUT /sistemas/:id/central-config', () => {
  const rota = (router as any).stack.find((l: any) => l.route?.path === '/sistemas/:id/central-config').route
  const tenant = { id: 'tA', status: 'ACTIVE', licenca_fim: null, trial_fim: null, plano: null, plano_downgrade: null }
  const admin = { tenant_id: 'tA', tenant, role: 'ADMIN', permissoes_personalizadas: false, permissoes: [] }

  function falso(extra: object | null = {}) {
    const gravacoes: any[] = []
    const consultas: any[] = []
    let registro: any = extra && { id: 's1', tenant_id: 'tA', atualizado_em: new Date(LIDO), ...PADRAO, ...extra }
    const tx = {
      $queryRaw: async () => [{ valor: '0' }],
      $executeRaw: async () => 0,
      sistema: {
        findFirst: async (a: any) => { consultas.push(a.where); return registro },
        updateMany: async (a: any) => { gravacoes.push(a); registro = { ...registro, ...a.data }; return { count: 1 } },
      },
    }
    p.$transaction = async (fn: any) => fn(tx)
    return { gravacoes, consultas }
  }

  // Executa os middlewares e o handler na ordem registrada na rota.
  async function chamar(body: object, usuario: object = admin) {
    const res = { code: 200, body: undefined as any, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this } }
    const req = { adminUser: usuario, params: { id: 's1' }, body }
    for (const camada of rota.stack) {
      let seguiu = false
      await camada.handle(req, res, () => { seguiu = true })
      if (!seguiu) break
    }
    return res
  }
  const corpo = { ...CUSTOM, atualizado_em: LIDO }

  test('grava só os quatro campos sob o carimbo, no tenant da sessão (tenant do corpo é ignorado)', async () => {
    const f = falso()
    const r = await chamar({ ...corpo, tenant_id: 'tB', central_ajuda: false, nome: 'x' })
    assert.equal(r.code, 200)
    const { where, data } = f.gravacoes[0]
    assert.deepEqual([where.tenant_id, where.id, where.atualizado_em.toISOString()], ['tA', 's1', LIDO])
    assert.deepEqual(Object.keys(data).sort(), [...Object.keys(CUSTOM), 'atualizado_em'].sort())
    assert.ok(data.atualizado_em.getTime() > Date.parse(LIDO))
    assert.ok(f.consultas.every(w => w.tenant_id === 'tA'))
    assert.ok(!('tenant_id' in r.body))
    assert.equal(r.body.central_botao_inferior, 120)
  })

  test('mesmo valor (inclusive padrão explícito) não grava nem muda o carimbo', async () => {
    for (const [atual, envio] of [[CUSTOM, CUSTOM], [PADRAO, { central_botao_posicao: 'direita', central_botao_inferior: 88, central_botao_lateral: 24, central_abas_com_conteudo: false }]]) {
      const f = falso(atual)
      const r = await chamar({ ...envio, atualizado_em: LIDO })
      assert.deepEqual([r.code, r.body.atualizado_em.toISOString(), f.gravacoes.length], [200, LIDO, 0])
    }
  })

  test('409 para versão antiga, 400 sem token ou inválido, 404 sem registro: nada é gravado', async () => {
    for (const [existente, body, code, codigo] of [
      [{}, { ...corpo, atualizado_em: '2025-01-01T00:00:00.000Z' }, 409, 'EDICAO_CONCORRENTE'],
      [{}, CUSTOM, 400, undefined],
      [{}, { ...corpo, atualizado_em: 'ontem' }, 400, undefined],
      [{}, { ...corpo, central_botao_inferior: 500 }, 400, undefined],
      [null, corpo, 404, undefined],
    ] as const) {
      const f = falso(existente)
      const r = await chamar(body)
      assert.deepEqual([r.code, r.body.codigo, f.gravacoes.length], [code, codigo, 0], JSON.stringify(body))
    }
  })

  test('RBAC e bloqueio comercial iguais ao opt-in', async () => {
    for (const usuario of [
      { ...admin, role: 'VIEWER' },
      { ...admin, role: 'EDITOR', permissoes_personalizadas: true, permissoes: [{ modulo: 'CONFIGURACOES', nivel: 'GERENCIAR' }] },
      { ...admin, permissoes_personalizadas: true, permissoes: [{ modulo: 'CONFIGURACOES', nivel: 'VISUALIZAR' }] },
      { ...admin, tenant: { ...tenant, status: 'SUSPENDED' } },
    ]) {
      const f = falso()
      assert.equal((await chamar(corpo, usuario)).code, 403)
      assert.equal(f.consultas.length, 0)
    }
  })
})
