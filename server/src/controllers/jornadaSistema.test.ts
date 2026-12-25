import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../lib/prisma'
import { registrarEventoTour, registrarEventoJornada } from './widget'
import {
  concluirEtapaCampanhaEmTransacao, filtroSistemaJornada, motivoSistemaJornadaInvalido, referenciaCompativelComSistema,
  sistemaInformado, sistemaEfetivoConclusao, chaveEventoJornada,
} from '../lib/jornadaConclusao'

// JORNADA-F04 — regras de negócio do escopo por Sistema (sem banco, dados sintéticos). Isolamento de tenant e FK composta
// são do banco (validar no PG descartável); aqui: filtro de sistema, compatibilidade de referências, validação do vínculo
// e os 3 caminhos de evento (evento direto, conclusão por Tour, conclusão por Campanha).

const FILTRO_ERP = { OR: [{ sistema_id: null }, { sistema: { is: { ativo: true, identificador: 'erp' } } }] }

describe('filtroSistemaJornada / sistemaInformado', () => {
  test('omitido, vazio ou não textual só enxerga jornadas globais (nunca a escopada)', () => {
    for (const v of [undefined, null, '', '   ', 7, {}, ['erp']]) assert.deepEqual(filtroSistemaJornada(v), { sistema_id: null })
  })
  test('sistema informado = globais OU o sistema ATIVO com esse identificador (relacional, sem consulta extra)', () => {
    assert.deepEqual(filtroSistemaJornada(' erp '), FILTRO_ERP)
    assert.equal(sistemaInformado(' erp '), 'erp')
  })
})

describe('referenciaCompativelComSistema', () => {
  test('jornada global aceita qualquer referência (legado); escopada só o mesmo sistema', () => {
    assert.equal(referenciaCompativelComSistema(null, 'qualquer'), true)
    assert.equal(referenciaCompativelComSistema('erp', 'erp'), true)
    assert.equal(referenciaCompativelComSistema('erp', 'crm'), false)
    assert.equal(referenciaCompativelComSistema('erp', null), false)
  })
})

describe('motivoSistemaJornadaInvalido (vínculo na criação/edição)', () => {
  const ok = { ativo: true }
  test('legado/todos: null → null é válido e não exige sistema', () => {
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: null, atualId: null, encontrado: null, temEventos: false }), null)
  })
  test('sistema que não é do tenant (não encontrado) é recusado', () => {
    assert.match(motivoSistemaJornadaInvalido({ solicitado: 'sX', atualId: null, encontrado: null, temEventos: false })!, /não encontrado/)
  })
  test('tipo inválido é recusado', () => {
    for (const v of ['', 5, {}]) assert.ok(motivoSistemaJornadaInvalido({ solicitado: v, atualId: null, encontrado: null, temEventos: false }))
  })
  test('sistema inativo não pode ser vinculado de novo, mas o vínculo já existente pode ser mantido', () => {
    assert.match(motivoSistemaJornadaInvalido({ solicitado: 's1', atualId: null, encontrado: { ativo: false }, temEventos: false })!, /inativo/)
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: 's1', atualId: 's1', encontrado: { ativo: false }, temEventos: true }), null)
  })
  test('jornada ativa não troca de sistema (só inativa e sem eventos); mesmo valor segue permitido', () => {
    assert.match(motivoSistemaJornadaInvalido({ solicitado: 's2', atualId: 's1', encontrado: ok, temEventos: false, jornadaAtiva: true })!, /inativa/)
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: 's1', atualId: 's1', encontrado: ok, temEventos: false, jornadaAtiva: true }), null)
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: 's2', atualId: 's1', encontrado: ok, temEventos: false, jornadaAtiva: false }), null)
  })
  test('com eventos o vínculo não muda (inclusive para "todos"); sem eventos pode; mesmo valor sempre pode', () => {
    assert.match(motivoSistemaJornadaInvalido({ solicitado: 's2', atualId: 's1', encontrado: ok, temEventos: true })!, /eventos/)
    assert.match(motivoSistemaJornadaInvalido({ solicitado: null, atualId: 's1', encontrado: null, temEventos: true })!, /eventos/)
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: 's2', atualId: 's1', encontrado: ok, temEventos: false }), null)
    assert.equal(motivoSistemaJornadaInvalido({ solicitado: null, atualId: null, encontrado: null, temEventos: true }), null)
  })
})

// ─── 3 caminhos de evento ────────────────────────────────────────────────────────────────────────────────────────────
const p = prisma as any
const MODELOS = ['tenant', 'jornada', 'tourGuiado', 'etapaJornada', 'blocoJornada', 'eventoJornada', 'eventoTour']
const salvos: Record<string, unknown> = {}
let vistos: Record<string, any[]> = {}
const errOriginal = console.error

function instalar(ov: Record<string, (a: any) => unknown>) {
  for (const modelo of MODELOS) {
    p[modelo] = new Proxy({}, {
      get: (_t, metodo: string) => async (args: any) => {
        const chave = `${modelo}.${metodo}`
        ;(vistos[chave] ??= []).push(args)
        return ov[chave] ? ov[chave](args) : null
      },
    })
  }
}
beforeEach(() => { vistos = {}; console.error = () => undefined; for (const m of [...MODELOS, '$transaction']) salvos[m] = p[m] })
afterEach(() => { console.error = errOriginal; for (const [m, v] of Object.entries(salvos)) Object.defineProperty(p, m, { value: v, configurable: true, writable: true }) })

const TENANT = { id: 'tenantA', status: 'ACTIVE', licenca_fim: null, trial_fim: null }
const res = () => { const r: any = { code: 200, status(c: number) { r.code = c; return r }, json(b: unknown) { r.body = b; return r } }; return r }
const tenantOk = { 'tenant.findUnique': (a: any) => (a.where.public_key === 'pk' ? TENANT : null) }

describe('evento direto (POST /widget/jornada/evento)', () => {
  const corpo = (extra: Record<string, unknown> = {}) => ({ body: { public_key: 'pk', jornada_id: 'j1', tipo_evento: 'jornada_aberta', usuario_id: 'u1', execucao_jornada_id: 'x1', chave_idempotencia: chaveEventoJornada({ execucao_jornada_id: 'x1', jornada_id: 'j1', tipo_evento: 'jornada_aberta' }), ...extra } })
  test('sistema informado aplica o filtro relacional; jornada escopada de outro sistema/inativo → 404', async () => {
    instalar({ ...tenantOk })
    const r = res()
    await registrarEventoJornada(corpo({ sistema: 'erp' }) as any, r)
    assert.equal(r.code, 404)
    assert.deepEqual(vistos['jornada.findUnique'][0].where, { id: 'j1', ...FILTRO_ERP })
  })
  test('sistema omitido só alcança jornada global', async () => {
    instalar({ ...tenantOk })
    const r = res()
    await registrarEventoJornada(corpo() as any, r)
    assert.equal(r.code, 404)
    assert.deepEqual(vistos['jornada.findUnique'][0].where, { id: 'j1', sistema_id: null })
  })
  test('jornada global legada continua aceitando o evento (omitindo ou informando sistema)', async () => {
    for (const sistema of [undefined, 'erp']) {
      instalar({ ...tenantOk, 'jornada.findUnique': () => ({ id: 'j1', tenant_id: 'tenantA', ativo: true, sistema_id: null }), 'eventoJornada.create': () => ({}) })
      p.$transaction = async (fn: any) => fn(p)
      const r = res()
      await registrarEventoJornada(corpo({ sistema }) as any, r)
      assert.equal(r.code, 201)
    }
  })
})

describe('conclusão por Tour (POST /widget/tour/evento, origem jornada)', () => {
  const TOUR = { id: 't1', tenant_id: 'tenantA', sistema: 'erp', ativo: true, permite_autonomo: true, permite_jornada: true, gatilhos: [{ tipo: 'manual' }] }
  const corpo = { body: { public_key: 'pk', tour_id: 't1', tipo_evento: 'concluido', usuario_id: 'u1', execucao_id: 'ex1', origem: 'jornada', gatilho: 'etapa_jornada', jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'x1' } }
  const filtroUsado = async (sistema: unknown) => {
    instalar({ ...tenantOk, 'tourGuiado.findUnique': () => TOUR })
    const r = res()
    await registrarEventoTour({ body: { ...corpo.body, sistema } } as any, r)
    assert.equal(r.code, 404)
    assert.equal(vistos['eventoTour.create'], undefined)
    return vistos['etapaJornada.findFirst'][0].where.bloco.jornada
  }
  test('sistema informado coincidindo com o do Tour habilita a jornada escopada (ativa, mesmo identificador)', async () => {
    assert.deepEqual(await filtroUsado('erp'), { tenant_id: 'tenantA', ativo: true, ...FILTRO_ERP })
  })
  test('divergente ou omitido só alcança jornadas globais (escopada nunca conclui)', async () => {
    for (const s of ['crm', undefined, '']) assert.deepEqual(await filtroUsado(s), { tenant_id: 'tenantA', ativo: true, sistema_id: null })
  })
})

describe('sistemaEfetivoConclusao (conclusão por Campanha/Tour)', () => {
  test('CTA/feedback: identidade informada precisa combinar com a da campanha; omissão/divergência = só globais', () => {
    assert.equal(sistemaEfetivoConclusao({ sistemaCampanha: 'erp', sistemaInformado: 'erp' }), 'erp')
    assert.equal(sistemaEfetivoConclusao({ sistemaCampanha: 'erp', sistemaInformado: 'crm' }), null)
    assert.equal(sistemaEfetivoConclusao({ sistemaCampanha: 'erp' }), null)
  })
  test('/confirmacao (sem sistema no cliente): fallback pelo sistema da campanha', () => {
    assert.equal(sistemaEfetivoConclusao({ sistemaCampanha: 'erp', usarSistemaDaCampanha: true }), 'erp')
  })
  test('sem escopo ou campanha sem sistema: só globais (legado intacto)', () => {
    assert.equal(sistemaEfetivoConclusao(), null)
    assert.equal(sistemaEfetivoConclusao({ sistemaCampanha: '', usarSistemaDaCampanha: true }), null)
  })
})

describe('conclusão por Campanha (concluirEtapaCampanhaEmTransacao)', () => {
  const contexto = { __up_jornada: { jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', execucao_jornada_id: 'x1' } }
  // Sem `campanha` no tx: o helper NÃO relê a campanha (o handler já leu e passa o sistema em `escopo`).
  function fakeTx(etapa: unknown) {
    const visto: any = { etapa: [] }
    const tx: any = { etapaJornada: { findFirst: async (a: any) => { visto.etapa.push(a); return etapa } } }
    return { tx, visto }
  }
  const jornadaDoFiltro = async (escopo?: Parameters<typeof concluirEtapaCampanhaEmTransacao>[5]) => {
    const { tx, visto } = fakeTx(null)
    const r = await concluirEtapaCampanhaEmTransacao(tx, 'tenantA', 'c1', 'u1', contexto, escopo)
    assert.equal(r.aplicada, false)
    return visto.etapa[0].where.bloco.jornada
  }
  test('CTA/feedback: identidade informada igual à da campanha habilita a escopada', async () => {
    assert.deepEqual(await jornadaDoFiltro({ sistemaCampanha: 'erp', sistemaInformado: 'erp' }), { tenant_id: 'tenantA', ativo: true, ...FILTRO_ERP })
  })
  test('CTA/feedback: divergente ou omitida só alcança jornadas globais', async () => {
    const soGlobais = { tenant_id: 'tenantA', ativo: true, sistema_id: null }
    assert.deepEqual(await jornadaDoFiltro({ sistemaCampanha: 'erp', sistemaInformado: 'crm' }), soGlobais)
    assert.deepEqual(await jornadaDoFiltro({ sistemaCampanha: 'erp' }), soGlobais)
  })
  test('/confirmacao: sem sistema do cliente, fallback explícito pelo sistema da campanha', async () => {
    assert.deepEqual(await jornadaDoFiltro({ sistemaCampanha: 'erp', usarSistemaDaCampanha: true }), { tenant_id: 'tenantA', ativo: true, ...FILTRO_ERP })
  })
  test('legado: sem escopo a jornada global continua alcançável', async () => {
    assert.deepEqual(await jornadaDoFiltro(), { tenant_id: 'tenantA', ativo: true, sistema_id: null })
  })
  test('sem contexto de jornada nada é consultado (caminho legado intacto)', async () => {
    const { tx, visto } = fakeTx(null)
    const r = await concluirEtapaCampanhaEmTransacao(tx, 'tenantA', 'c1', 'u1', { foo: 1 }, { sistemaCampanha: 'erp', usarSistemaDaCampanha: true })
    assert.deepEqual(r, { aplicada: false })
    assert.equal(visto.etapa.length, 0)
  })
})
