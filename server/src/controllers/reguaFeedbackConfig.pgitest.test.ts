/**
 * REG-03 — integração DIRIGIDA (tenancy, RBAC real, concorrência de versão) da API de configuração da régua, contra PG
 * descartável. Chama os handlers reais (sem HTTP). NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg03_descartavel npx tsx --test src/controllers/reguaFeedbackConfig.pgitest.test.ts
 * Só dados sintéticos; apaga apenas as linhas de fixture com prefixo "rg3".
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

const C1 = '00000000-0000-4000-8000-0000000003a1' // NPS, tenant 1
const C2 = '00000000-0000-4000-8000-0000000003a2' // CSAT, tenant 1
const C3 = '00000000-0000-4000-8000-0000000003a3' // NPS sem feedback habilitado, tenant 1
const CX = '00000000-0000-4000-8000-0000000003b1' // NPS, tenant 2
const CAMPANHAS = [C1, C2, C3, CX]
const TENANTS = ['rg3t1', 'rg3t2']

function res() {
  return { statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this } }
}

describe('REG-03: API de configuração da régua', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let C: typeof import('./reguaFeedback'); let t1: any; let t2: any
  const req = (tenant: any, o: { body?: any; params?: any; query?: any } = {}) => ({ adminUser: { tenant_id: tenant.id, tenant, role: 'ADMIN', permissoes_personalizadas: false, permissoes: [] }, body: o.body ?? {}, params: o.params ?? {}, query: o.query ?? {} }) as any
  const chamar = async (fn: (a: any, b: any) => Promise<unknown>, r: any) => { const s = res(); await fn(r, s); return s }
  const nova = (corpo: any = {}) => ({ campanha_id: C1, nota_min: 0, nota_max: 6, mensagem: 'Conte mais sobre sua nota.', ...corpo })

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    C = await import('./reguaFeedback')
    await prisma.reguaFeedbackRegra.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.campanha.deleteMany({ where: { id: { in: CAMPANHAS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const id of TENANTS) await prisma.tenant.create({ data: { id, nome: id, slug: id, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
    t1 = await prisma.tenant.findUnique({ where: { id: 'rg3t1' } }); t2 = await prisma.tenant.findUnique({ where: { id: 'rg3t2' } })
    const camp = (id: string, tenant_id: string, extra: object = {}) => prisma.campanha.create({ data: { id, tenant_id, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA', ...extra } })
    await camp(C1, 'rg3t1'); await camp(C2, 'rg3t1', { tipo_avaliacao_feedback: 'csat' }); await camp(C3, 'rg3t1', { feedback_habilitado: false }); await camp(CX, 'rg3t2')
  })
  after(async () => {
    await prisma?.reguaFeedbackRegra.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma?.$disconnect()
  })

  test('criação: rascunho por padrão (tenant da sessão, nunca do body); só campanha NPS habilitada do próprio tenant', async () => {
    const ok = await chamar(C.criar, req(t1, { body: nova({ tenant_id: 'rg3t2', status: 'ATIVA' }) }))
    assert.equal(ok.statusCode, 201); assert.equal(ok.body.status, 'RASCUNHO'); assert.equal(ok.body.canal, 'IN_APP'); assert.equal(ok.body.versao, 1)
    assert.equal((await prisma.reguaFeedbackRegra.findUnique({ where: { id: ok.body.id } })).tenant_id, 'rg3t1')
    assert.equal((await chamar(C.criar, req(t1, { body: nova({ campanha_id: CX }) }))).statusCode, 404, 'campanha de outro tenant')
    assert.equal((await chamar(C.criar, req(t1, { body: nova({ campanha_id: C2 }) }))).statusCode, 400, 'CSAT')
    assert.equal((await chamar(C.criar, req(t1, { body: nova({ campanha_id: C3 }) }))).statusCode, 400, 'feedback desabilitado')
    assert.equal((await chamar(C.criar, req(t1, { body: nova({ nota_min: 8, nota_max: 3 }) }))).statusCode, 400)
  })

  test('leitura isolada por tenant: listagem paginada e get só do próprio tenant; sem exclusão de histórico', async () => {
    const minha = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const dele = (await chamar(C.criar, req(t2, { body: nova({ campanha_id: CX }) }))).body
    const l1 = await chamar(C.listar, req(t1, { query: { limite: '1', pagina: '1' } }))
    assert.equal(l1.body.itens.length, 1); assert.ok(l1.body.total >= 2); assert.equal(l1.body.capacidades.email_ativavel, false)
    const ids1 = (await chamar(C.listar, req(t1, { query: { limite: '100' } }))).body.itens.map((i: any) => i.id)
    assert.ok(ids1.includes(minha.id) && !ids1.includes(dele.id))
    assert.equal((await chamar(C.buscarPorId, req(t1, { params: { id: dele.id } }))).statusCode, 404)
    assert.equal((await chamar(C.buscarPorId, req(t1, { params: { id: minha.id } }))).statusCode, 200)
    const alheia = await chamar(C.atualizar, req(t1, { params: { id: dele.id }, body: { versao: 1, mensagem: 'x' } }))
    assert.equal(alheia.statusCode, 404); assert.equal((await prisma.reguaFeedbackRegra.findUnique({ where: { id: dele.id } })).mensagem, 'Conte mais sobre sua nota.')
  })

  test('edição: campanha imutável; pausar/editar mantém snapshot; ativar in-app só com a flag; externos nunca ativam', async () => {
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const put = (corpo: any) => chamar(C.atualizar, req(t1, { params: { id: r.id }, body: corpo }))
    assert.equal((await put({ versao: 1, campanha_id: C3 })).statusCode, 400)
    assert.equal((await put({ mensagem: 'sem versão' })).statusCode, 400)
    assert.equal((await put({ versao: 1, status: 'ATIVA' })).statusCode, 400, 'flag desligada (padrão)')
    assert.equal((await put({ versao: 1, canal: 'EMAIL', status: 'PAUSADA' })).statusCode, 200, 'externo pode ficar como configuração inativa')
    const antes = process.env.REGUA_FEEDBACK_ENABLED
    process.env.REGUA_FEEDBACK_ENABLED = 'true'
    try {
      assert.equal((await put({ versao: 2, status: 'ATIVA' })).statusCode, 400, 'EMAIL nunca ativa, nem com a flag')
      const ativa = await put({ versao: 2, canal: 'IN_APP', status: 'ATIVA' })
      assert.equal(ativa.statusCode, 200); assert.equal(ativa.body.status, 'ATIVA'); assert.equal(ativa.body.versao, 3)
    } finally { if (antes === undefined) delete process.env.REGUA_FEEDBACK_ENABLED; else process.env.REGUA_FEEDBACK_ENABLED = antes }
    const pausada = await put({ versao: 3, status: 'PAUSADA' })
    assert.equal(pausada.statusCode, 200); assert.equal(pausada.body.status, 'PAUSADA'); assert.equal(pausada.body.versao, 4)
  })

  test('pausa explícita (só status+versão) funciona mesmo com campanha que deixou de ser NPS, feedback desligado ou flag desligada; edição/ativação continuam barradas', async () => {
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const put = (corpo: any, tenant = t1) => chamar(C.atualizar, req(tenant, { params: { id: r.id }, body: corpo }))
    await prisma.campanha.update({ where: { id: C1 }, data: { tipo_avaliacao_feedback: 'csat', feedback_habilitado: false } })
    try {
      assert.equal((await put({ versao: 1, mensagem: 'nova' })).statusCode, 400, 'edição de conteúdo segue validada')
      assert.equal((await put({ versao: 1, status: 'ATIVA' })).statusCode, 400, 'ativação segue barrada')
      assert.equal((await put({ versao: 1, status: 'PAUSADA', mensagem: 'misturado' })).statusCode, 400, 'pausa com outros campos não é pausa explícita')
      assert.equal((await put({ versao: 1, status: 'PAUSADA' }, t2)).statusCode, 404, 'outro tenant')
      const p = await put({ versao: 1, status: 'PAUSADA' })
      assert.equal(p.statusCode, 200); assert.equal(p.body.status, 'PAUSADA'); assert.equal(p.body.versao, 2); assert.equal(p.body.mensagem, 'Conte mais sobre sua nota.')
      assert.equal((await put({ versao: 1, status: 'PAUSADA' })).statusCode, 409, 'versão velha')
      assert.equal((await put({ versao: 2, status: 'PAUSADA' }, { ...t1, status: 'SUSPENDED' })).statusCode, 403, 'tenant suspenso')
    } finally { await prisma.campanha.update({ where: { id: C1 }, data: { tipo_avaliacao_feedback: 'nps', feedback_habilitado: true } }) }
  })

  test('entradas absurdas viram 400 (nunca 500): paginação e versão fora da faixa', async () => {
    for (const query of [{ pagina: '0' }, { pagina: 'abc' }, { pagina: '99999999999999999999' }, { limite: '101' }, { limite: '-1' }]) {
      assert.equal((await chamar(C.listar, req(t1, { query }))).statusCode, 400, JSON.stringify(query))
    }
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    for (const versao of [0, -1, 1.5, 2_147_483_647, 99999999999999, '1', null]) {
      assert.equal((await chamar(C.atualizar, req(t1, { params: { id: r.id }, body: { versao, mensagem: 'x' } }))).statusCode, 400, String(versao))
    }
  })

  test('conflito de edição: versão velha → 409; duas edições simultâneas na mesma versão → exatamente uma vence', async () => {
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const put = (corpo: any) => chamar(C.atualizar, req(t1, { params: { id: r.id }, body: corpo }))
    const rs = await Promise.all([put({ versao: 1, mensagem: 'A' }), put({ versao: 1, mensagem: 'B' }), put({ versao: 1, prioridade: 7 })])
    assert.deepEqual(rs.map((x) => x.statusCode).sort(), [200, 409, 409])
    assert.equal((await prisma.reguaFeedbackRegra.findUnique({ where: { id: r.id } })).versao, 2)
    assert.equal((await put({ versao: 1, mensagem: 'velha' })).statusCode, 409)
  })

  const CONFLITO = { codigo: 'EDICAO_CONCORRENTE', erro: 'A regra foi alterada por outra pessoa. Recarregue e tente novamente.' }

  test('409 das duas rotas traz código e texto legado; versão velha vence a validação de conteúdo/estado; 400 e 404 preservados', async () => {
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const put = (corpo: any, tenant = t1) => chamar(C.atualizar, req(tenant, { params: { id: r.id }, body: corpo }))
    assert.equal((await put({ versao: 1, mensagem: 'atual' })).statusCode, 200)
    for (const corpo of [
      { versao: 1, status: 'PAUSADA' }, { versao: 1, mensagem: 'velha' }, { versao: 1, mensagem: '' },
      { versao: 1, campanha_id: C3 }, { versao: 1, status: 'ATIVA', canal: 'EMAIL' },
    ]) {
      const s = await put(corpo)
      assert.equal(s.statusCode, 409, JSON.stringify(corpo)); assert.deepEqual(s.body, CONFLITO)
    }
    await prisma.campanha.update({ where: { id: C1 }, data: { tipo_avaliacao_feedback: 'csat' } })
    try { assert.deepEqual((await put({ versao: 1, mensagem: 'velha' })).body, CONFLITO) }
    finally { await prisma.campanha.update({ where: { id: C1 }, data: { tipo_avaliacao_feedback: 'nps' } }) }
    assert.equal((await put({ versao: '1', mensagem: 'x' })).statusCode, 400, 'versão inválida')
    assert.equal((await put({ versao: 1, mensagem: 'x' }, t2)).statusCode, 404, 'outro tenant não vê conflito')
    assert.equal((await put({ versao: 1, status: 'PAUSADA' }, t2)).statusCode, 404)
    const final = await prisma.reguaFeedbackRegra.findUnique({ where: { id: r.id } })
    assert.equal(final.versao, 2); assert.equal(final.mensagem, 'atual'); assert.equal(final.status, 'RASCUNHO')
  })

  test('corridas na mesma versão entre pausa e edição: exatamente uma vence', async () => {
    const r = (await chamar(C.criar, req(t1, { body: nova() }))).body
    const put = (corpo: any) => chamar(C.atualizar, req(t1, { params: { id: r.id }, body: corpo }))
    for (const [versao, corpos] of [
      [1, [{ status: 'PAUSADA' }, { status: 'PAUSADA' }]],
      [2, [{ status: 'PAUSADA' }, { mensagem: 'corrida' }]],
    ] as const) {
      const rs = await Promise.all(corpos.map((c) => put({ versao, ...c })))
      assert.deepEqual(rs.map((x) => x.statusCode).sort(), [200, 409])
      assert.deepEqual(rs.find((x) => x.statusCode === 409)!.body, CONFLITO)
      assert.equal((await prisma.reguaFeedbackRegra.findUnique({ where: { id: r.id } })).versao, versao + 1)
    }
  })

  // Força a janela em que a leitura antecipada ainda vê a versão antiga: só o UPDATE condicional pode barrar.
  test('CAS: versão que muda entre a leitura e a escrita → 409 sem gravar nem ligar o opt-in', async () => {
    const antes = process.env.REGUA_FEEDBACK_ENABLED
    process.env.REGUA_FEEDBACK_ENABLED = 'true'
    try {
      for (const corpo of [{ status: 'ATIVA' }, { status: 'PAUSADA' }]) {
        const r = (await chamar(C.criar, req(t2, { body: nova({ campanha_id: CX }) }))).body
        let pedido!: ReturnType<typeof chamar>
        await prisma.$transaction(async (tx: any) => {
          await tx.reguaFeedbackRegra.update({ where: { id: r.id }, data: { versao: { increment: 1 } } })
          pedido = chamar(C.atualizar, req(t2, { params: { id: r.id }, body: { versao: 1, ...corpo } }))
          let esperando = 0
          for (let i = 0; i < 100 && !esperando; i++) {
            await new Promise((ok) => setTimeout(ok, 20))
            const [linha] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
            esperando = linha.n
          }
          assert.ok(esperando, 'a escrita concorrente deveria estar esperando o lock da linha')
        }, { timeout: 10_000 })
        const s = await pedido
        assert.equal(s.statusCode, 409); assert.deepEqual(s.body, CONFLITO)
        const final = await prisma.reguaFeedbackRegra.findUnique({ where: { id: r.id } })
        assert.equal(final.versao, 2); assert.equal(final.status, 'RASCUNHO')
        assert.equal((await prisma.tenant.findUnique({ where: { id: 'rg3t2' } })).regua_feedback_optin, false)
      }
    } finally { if (antes === undefined) delete process.env.REGUA_FEEDBACK_ENABLED; else process.env.REGUA_FEEDBACK_ENABLED = antes }
  })

  test('RBAC (guards reais):VIEWER lê mas não escreve; EDITOR escreve; permissão personalizada NENHUM nem lê', async () => {
    const { requireEscritaConteudo } = await import('../middleware/requireEscritaTenant')
    const { requireAcessoModulo } = await import('../middleware/requireAcessoModulo')
    const passa = (mw: any, adminUser: any) => { const s = res(); let chamou = false; mw({ adminUser }, s, () => { chamou = true }); return { chamou, status: s.statusCode } }
    const base = { permissoes_personalizadas: false, permissoes: [] }
    assert.equal(passa(requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), { ...base, role: 'VIEWER' }).chamou, true)
    assert.deepEqual(passa(requireEscritaConteudo('REGUA_FEEDBACK'), { ...base, role: 'VIEWER' }), { chamou: false, status: 403 })
    assert.equal(passa(requireEscritaConteudo('REGUA_FEEDBACK'), { ...base, role: 'EDITOR' }).chamou, true)
    const semAcesso = { role: 'ADMIN', permissoes_personalizadas: true, permissoes: [{ modulo: 'CAMPANHAS', nivel: 'GERENCIAR' }] }
    assert.deepEqual(passa(requireAcessoModulo('REGUA_FEEDBACK', 'VISUALIZAR'), semAcesso), { chamou: false, status: 403 })
    assert.equal(passa(requireEscritaConteudo('REGUA_FEEDBACK'), semAcesso).chamou, false)
  })

  test('seletor de campanhas: só do tenant da sessão, elegíveis ou já com regra, campos mínimos', async () => {
    const lista = async () => (await chamar(C.listarCampanhas, req(t1))).body as any[]
    const antes = await lista()
    assert.deepEqual(antes.map((c) => c.id), [C1], 'sem CSAT, sem feedback desligado, sem outro tenant')
    assert.deepEqual(Object.keys(antes[0]).sort(), ['feedback_habilitado', 'id', 'nome_interno', 'sistema', 'tipo_avaliacao_feedback', 'titulo'])
    await prisma.campanha.update({ where: { id: C1 }, data: { feedback_habilitado: false } })
    try {
      assert.deepEqual((await lista()).map((c) => c.id), [C1], 'inelegível com regra continua para exibir o nome')
    } finally { await prisma.campanha.update({ where: { id: C1 }, data: { feedback_habilitado: true } }) }
  })

  test('tenant suspenso não escreve (guard de licenciamento existente)', async () => {
    const suspenso = { ...t1, status: 'SUSPENDED' }
    assert.equal((await chamar(C.criar, req(suspenso, { body: nova() }))).statusCode, 403)
  })
})
