/**
 * REG-04 — integração DIRIGIDA do enqueue transacional da régua contra PG descartável (concorrência, tenancy, snapshot,
 * rollback). A regra de elegibilidade/seleção é do REG-02 (já testada): aqui só o que exige banco. NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg04_descartavel npx tsx --test src/lib/reguaFeedbackEnqueue.pgitest.test.ts
 * Só dados sintéticos; apaga apenas as linhas de fixture com prefixo "rg4". A flag é passada por parâmetro (env), nunca global.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('reg04_descartavel')) throw new Error('REF009_PG_URL precisa apontar para o banco local "reg04_descartavel".')
  process.env.DATABASE_URL = url
}

const ON = { REGUA_FEEDBACK_ENABLED: 'true' }
const OFF = {}
const TENANTS = ['rg4t1', 'rg4t2']
const C1 = '00000000-0000-4000-8000-0000000004a1' // NPS, tenant 1
const CX = '00000000-0000-4000-8000-0000000004b1' // NPS, tenant 2
const C4 = '00000000-0000-4000-8000-0000000004a4' // NPS, tenant 1, política restritiva + regra de exibição (teste via registrarFeedback)
const CAMPANHAS = [C1, CX, C4]

describe('REG-04: enqueue transacional da régua', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let enfileirar: typeof import('./reguaFeedbackEnqueue').enfileirarReguaPosFeedback
  let seq = 0

  const limpar = async () => {
    await prisma.reguaFeedbackEntrega.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.reguaFeedbackRegra.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.feedback.deleteMany({ where: { campanha_id: { in: CAMPANHAS } } })
  }
  const regra = (extra: object = {}) => prisma.reguaFeedbackRegra.create({ data: { tenant_id: 'rg4t1', campanha_id: C1, status: 'ATIVA', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'TODOS_DA_FAIXA', mensagem: 'Conte mais.', atraso_minutos: 30, validade_horas: 48, max_tentativas: 2, ...extra } })
  const novoFeedback = (extra: object = {}) => prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 3, usuario_id: `u${++seq}`, sistema: 'SIS', usuario_nome: 'Nome Real', usuario_email: 'real@example.com', ...extra } })
  const entregas = () => prisma.reguaFeedbackEntrega.findMany({ where: { tenant_id: { in: TENANTS } } })
  const enfileirarTx = (fb: any, env: Record<string, string> = ON, tenant = 'rg4t1') => prisma.$transaction((tx: any) => enfileirar(tx, tenant, fb, env))

  before(async () => {
    prisma = (await import('./prisma')).default
    enfileirar = (await import('./reguaFeedbackEnqueue')).enfileirarReguaPosFeedback
    await limpar()
    await prisma.campanha.deleteMany({ where: { id: { in: CAMPANHAS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const id of TENANTS) await prisma.tenant.create({ data: { id, nome: id, slug: id, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${id}` } })
    const camp = (id: string, tenant_id: string) => prisma.campanha.create({ data: { id, tenant_id, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
    await camp(C1, 'rg4t1'); await camp(CX, 'rg4t2')
    await prisma.campanha.create({ data: { id: C4, tenant_id: 'rg4t1', slug: C4, nome_interno: 'c4', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', status: 'ATIVA',
      politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: false, feedback_habilitado: true, regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] } } })
  })
  after(async () => {
    await limpar()
    await prisma?.campanha.deleteMany({ where: { id: { in: CAMPANHAS } } })
    await prisma?.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    await prisma?.$disconnect()
  })

  test('feedback elegível gera 1 entrega com snapshot, datas do criado_em e sem PII de contato; feedback original intacto', async () => {
    await limpar()
    const r = await regra()
    const fb = await novoFeedback()
    assert.equal(await enfileirarTx(fb), true)
    const [e, ...resto] = await entregas()
    assert.equal(resto.length, 0)
    assert.deepEqual([e.regra_id, e.tenant_id, e.feedback_id, e.usuario_id, e.sistema, e.regra_versao, e.canal, e.publico, e.mensagem, e.max_tentativas, e.estado, e.tentativas],
      [r.id, 'rg4t1', fb.id, fb.usuario_id, 'SIS', 1, 'IN_APP', 'TODOS_DA_FAIXA', 'Conte mais.', 2, 'PENDENTE', 0])
    assert.equal(e.disponivel_em.getTime(), fb.criado_em.getTime() + 30 * 60_000)
    assert.equal(e.expira_em.getTime(), e.disponivel_em.getTime() + 48 * 3_600_000)
    assert.equal(JSON.stringify(e).includes('real@example.com') || JSON.stringify(e).includes('Nome Real'), false)
    const depois = await prisma.feedback.findUnique({ where: { id: fb.id } })
    assert.deepEqual(depois, fb)
    // snapshot: editar a regra depois não altera a entrega já enfileirada
    await prisma.reguaFeedbackRegra.update({ where: { id: r.id }, data: { mensagem: 'Outra', versao: 2 } })
    assert.equal((await entregas())[0].mensagem, 'Conte mais.')
  })

  test('concorrência: o mesmo feedback enfileirado em paralelo gera exatamente 1 entrega', async () => {
    await limpar()
    await regra()
    const fb = await novoFeedback()
    const rs = await Promise.all(Array.from({ length: 8 }, () => enfileirarTx(fb)))
    assert.equal(rs.filter(Boolean).length, 1)
    assert.equal((await entregas()).length, 1)
  })

  test('duas regras sobrepostas: só a de maior prioridade vence (1 entrega)', async () => {
    await limpar()
    await regra({ prioridade: 100, mensagem: 'baixa' })
    const alta = await regra({ prioridade: 500, mensagem: 'alta' })
    await enfileirarTx(await novoFeedback())
    const es = await entregas()
    assert.equal(es.length, 1); assert.equal(es[0].regra_id, alta.id)
  })

  test('tenancy: regra de outro tenant ou de outra campanha nunca é usada', async () => {
    await limpar()
    await prisma.reguaFeedbackRegra.create({ data: { tenant_id: 'rg4t2', campanha_id: CX, status: 'ATIVA', canal: 'IN_APP', nota_min: 0, nota_max: 10, publico: 'TODOS_DA_FAIXA', mensagem: 'alheia' } })
    assert.equal(await enfileirarTx(await novoFeedback()), false)
    assert.equal((await entregas()).length, 0)
  })

  test('tenant incoerente: regra de outro tenant apontando a C1 não vale, nem chamada com tenant errado; regra anterior alheia não vence a legítima', async () => {
    await limpar()
    const alheia = await prisma.reguaFeedbackRegra.create({ data: { tenant_id: 'rg4t2', campanha_id: C1, status: 'ATIVA', canal: 'IN_APP', nota_min: 0, nota_max: 10, publico: 'TODOS_DA_FAIXA', mensagem: 'alheia', prioridade: 1000 } })
    assert.equal(await enfileirarTx(await novoFeedback(), ON, 'rg4t1'), false, 'chamada correta: regra alheia ignorada')
    assert.equal(await enfileirarTx(await novoFeedback(), ON, 'rg4t2'), false, 'chamada com tenant errado: campanha é do t1')
    assert.equal((await entregas()).length, 0)
    const propria = await regra({ prioridade: 1 })
    await enfileirarTx(await novoFeedback())
    const es = await entregas()
    assert.equal(es.length, 1); assert.equal(es[0].regra_id, propria.id); assert.notEqual(es[0].regra_id, alheia.id)
  })

  test('não enfileira: flag off, sem regra, rascunho/pausada, e-mail/whatsapp, fora da faixa, observação (SEM_OBSERVACAO), anônimo, sem sistema, SUPER_USUARIO', async () => {
    await limpar()
    const r = await regra({ publico: 'SEM_OBSERVACAO' })
    assert.equal(await enfileirarTx(await novoFeedback(), OFF), false, 'flag off')
    assert.equal(await enfileirarTx(await novoFeedback({ nota: 9 })), false, 'fora da faixa')
    assert.equal(await enfileirarTx(await novoFeedback({ observacao: 'comentou' })), false, 'público SEM_OBSERVACAO')
    assert.equal(await enfileirarTx(await novoFeedback({ usuario_id: null })), false, 'anônimo')
    assert.equal(await enfileirarTx(await novoFeedback({ sistema: null })), false, 'sem sistema')
    assert.equal(await enfileirarTx(await novoFeedback({ contexto: { usuario_tipo: 'SUPER_USUARIO' } })), false, 'SUPER_USUARIO')
    assert.equal(await enfileirarTx(await novoFeedback({ usuario_id: '   ' })), false, 'usuario_id só espaços')
    assert.equal(await enfileirarTx(await novoFeedback({ sistema: '  ' })), false, 'sistema só espaços')
    for (const status of ['RASCUNHO', 'PAUSADA']) { await prisma.reguaFeedbackRegra.update({ where: { id: r.id }, data: { status } }); assert.equal(await enfileirarTx(await novoFeedback()), false, status) }
    for (const canal of ['EMAIL', 'WHATSAPP']) { await prisma.reguaFeedbackRegra.update({ where: { id: r.id }, data: { status: 'ATIVA', canal } }); assert.equal(await enfileirarTx(await novoFeedback()), false, canal) }
    assert.equal((await entregas()).length, 0)
  })

  test('flag off não consulta regras nem toca a fila', async () => {
    const falha = new Proxy({}, { get() { throw new Error('não deveria tocar o banco') } }) as any
    assert.equal(await enfileirar(falha, 'rg4t1', { id: 'x', campanha_id: C1, tipo_avaliacao: 'nps', nota: 1, observacao: null, usuario_id: 'u', sistema: 'S', contexto: null, criado_em: new Date() }, OFF), false)
  })

  test('registrarFeedback real: flag on → feedback 201 + 1 entrega (repetição = 409 sem 2ª entrega); flag off → feedback 201, 0 entrega', async () => {
    await limpar()
    await regra({ campanha_id: C4 })
    const ctl = await import('../controllers/widget')
    const errOriginal = console.error; console.error = () => undefined
    const rodar = async (usuario: string) => {
      const out: { code: number; body: any } = { code: 200, body: undefined }
      const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
      await ctl.registrarFeedback({ body: { public_key: 'pk-rg4t1', campanha_id: C4, usuario_id: usuario, sistema: 'erp', nota: 3 }, params: {}, query: {} } as any, res)
      return out
    }
    const anterior = process.env.REGUA_FEEDBACK_ENABLED
    try {
      process.env.REGUA_FEEDBACK_ENABLED = 'true'
      const a = await rodar('ua')
      assert.equal(a.code, 201); assert.equal(a.body.nota, 3)
      const [ra, rb] = await Promise.all([rodar('ua'), rodar('ua')]) // repetição legítima: política restritiva → 409 (não grava de novo)
      assert.deepEqual([ra.code, rb.code], [409, 409])
      assert.equal(await prisma.feedback.count({ where: { campanha_id: C4, usuario_id: 'ua' } }), 1)
      const es = await entregas()
      assert.equal(es.length, 1); assert.equal(es[0].feedback_id, a.body.id); assert.equal(es[0].sistema, 'erp')

      delete process.env.REGUA_FEEDBACK_ENABLED
      const off = await rodar('ub')
      assert.equal(off.code, 201); assert.equal(await prisma.feedback.count({ where: { campanha_id: C4, usuario_id: 'ub' } }), 1)
      assert.equal((await entregas()).length, 1, 'flag off não cria entrega')
    } finally {
      console.error = errOriginal
      if (anterior === undefined) delete process.env.REGUA_FEEDBACK_ENABLED; else process.env.REGUA_FEEDBACK_ENABLED = anterior
    }
  })

  test('falha inesperada com flag on: rollback do tx inteiro (feedback incluso), erro propagado', async () => {
    await limpar()
    await regra()
    const usuario = `u-rollback-${++seq}`
    await assert.rejects(prisma.$transaction(async (tx: any) => {
      const fb = await tx.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 2, usuario_id: usuario, sistema: 'SIS' } })
      const quebrado = { reguaFeedbackRegra: tx.reguaFeedbackRegra, reguaFeedbackEntrega: { createMany: async () => { throw new Error('falha simulada') } } }
      await enfileirar(quebrado as any, 'rg4t1', fb, ON)
    }), /falha simulada/)
    assert.equal(await prisma.feedback.count({ where: { usuario_id: usuario } }), 0)
    assert.equal((await entregas()).length, 0)
  })
})
