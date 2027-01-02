/**
 * REG-08 — integração DIRIGIDA dos resultados da régua contra PG descartável: contagem sem duplicidade, expiração no mesmo
 * "agora", pausa ≠ cancelada, isolamento por tenant (404 cruzado) e paginação por cursor. NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg05a_descartavel npx tsx --test src/lib/reguaFeedbackResultados.pgitest.test.ts
 * Só dados sintéticos; apaga apenas fixtures com prefixo "rg8".
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('reg05a_descartavel')) throw new Error('REF009_PG_URL precisa apontar para o banco local "reg05a_descartavel".')
  process.env.DATABASE_URL = url
}

const TENANTS = ['rg8t1', 'rg8t2']
const CAMP = { rg8t1: '00000000-0000-4000-8000-0000000008a1', rg8t2: '00000000-0000-4000-8000-0000000008a2' } as const
const T0 = new Date('2026-06-01T12:00:00Z')
const min = (m: number) => new Date(T0.getTime() + m * 60_000)

describe('REG-08: resultados da régua', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let R: typeof import('./reguaFeedbackResultados'); let C: typeof import('../controllers/reguaFeedback')
  let regra1: any; let regra2: any

  const limpar = async () => {
    await prisma.reguaFeedbackEntrega.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.reguaFeedbackRegra.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.feedback.deleteMany({ where: { campanha_id: { in: Object.values(CAMP) } } })
  }
  const novaRegra = (t: 'rg8t1' | 'rg8t2', extra: object = {}) => prisma.reguaFeedbackRegra.create({ data: { tenant_id: t, campanha_id: CAMP[t], status: 'ATIVA', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'TODOS_DA_FAIXA', mensagem: 'Mensagem estática.', ...extra } })
  const entregas = async (t: 'rg8t1' | 'rg8t2', regraId: string, itens: object[]) => {
    const fbs = itens.map(() => randomUUID())
    await prisma.feedback.createMany({ data: fbs.map((id) => ({ id, campanha_id: CAMP[t], tipo_avaliacao: 'nps', nota: 3, usuario_id: 'u1', sistema: 'SIS', criado_em: min(-300) })) })
    await prisma.reguaFeedbackEntrega.createMany({ data: itens.map((extra, i) => ({
      regra_id: regraId, tenant_id: t, feedback_id: fbs[i], usuario_id: 'u1', sistema: 'SIS', regra_versao: 1, canal: 'IN_APP', publico: 'TODOS_DA_FAIXA',
      mensagem: 'Mensagem estática.', max_tentativas: 1, disponivel_em: min(-60), expira_em: min(48 * 60), ...extra })) })
  }
  const res = () => ({ statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this } })
  const chamar = async (fn: any, tenantId: string, id: string, query: object = {}) => { const r = res(); await fn({ adminUser: { tenant_id: tenantId }, params: { id }, query }, r); return r }

  before(async () => {
    prisma = (await import('./prisma')).default
    R = await import('./reguaFeedbackResultados'); C = await import('../controllers/reguaFeedback')
    await limpar()
    await prisma.campanha.deleteMany({ where: { id: { in: Object.values(CAMP) } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}` } })
    for (const t of TENANTS) await prisma.campanha.create({ data: { id: CAMP[t as keyof typeof CAMP], tenant_id: t, slug: CAMP[t as keyof typeof CAMP], nome_interno: t, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
  })
  after(async () => {
    await limpar()
    await prisma?.campanha.deleteMany({ where: { id: { in: Object.values(CAMP) } } })
    await prisma?.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    await prisma?.$disconnect()
  })

  test('resumo: grupos exclusivos somam o total; exibidas cumulativa; esgotadas ⊂ aguardando; vencida no mesmo agora; pausa ≠ cancelada', async () => {
    await limpar(); regra1 = await novaRegra('rg8t1'); regra2 = await novaRegra('rg8t2')
    await entregas('rg8t1', regra1.id, [
      { estado: 'PENDENTE' }, // pendente válida
      { estado: 'PENDENTE', expira_em: min(-1) }, // vencida sem exibir
      { estado: 'PENDENTE', expira_em: T0 }, // vence EXATAMENTE em agora (<=)
      { estado: 'ENTREGUE', primeira_entrega_em: min(-30), tentativas: 1, max_tentativas: 1 }, // aguardando + esgotada
      { estado: 'ENTREGUE', primeira_entrega_em: min(-30), tentativas: 1, max_tentativas: 2 }, // aguardando, não esgotada
      { estado: 'ENTREGUE', primeira_entrega_em: min(-90), tentativas: 1, expira_em: min(-1) }, // exibida e vencida
      { estado: 'RESPONDIDO', primeira_entrega_em: min(-30), tentativas: 1, respondido_em: min(-10), resposta_texto: 'ok' },
      { estado: 'CANCELADO' },
      { estado: 'EXPIRADO', primeira_entrega_em: min(-90), tentativas: 1 },
    ])
    await entregas('rg8t2', regra2.id, [{ estado: 'CANCELADO' }, { estado: 'PENDENTE' }]) // outro tenant nunca entra
    const esperado = { total: 9, exibidas: 5, respondidas: 1, canceladas: 1, expiradas: 4, pendentes: 1, aguardando: 2, esgotadas: 1, pendentes_esgotadas: 0 }
    assert.deepEqual(await R.resumirRegra('rg8t1', regra1.id, T0), esperado)
    const r = esperado
    assert.equal(r.pendentes + r.aguardando + r.respondidas + r.canceladas + r.expiradas, r.total)
    await prisma.reguaFeedbackRegra.update({ where: { id: regra1.id }, data: { status: 'PAUSADA' } })
    assert.deepEqual(await R.resumirRegra('rg8t1', regra1.id, T0), esperado, 'pausar a regra não cancela entregas')
    assert.equal((await R.resumirRegra('rg8t1', regra2.id, T0)).total, 0, 'regra de outro tenant: nada')
  })

  test('endpoints: 404 cruzado entre tenants (resumo e respostas); cursor inválido = 400', async () => {
    assert.equal((await chamar(C.resumo, 'rg8t1', regra2.id)).statusCode, 404)
    assert.equal((await chamar(C.respostas, 'rg8t1', regra2.id)).statusCode, 404)
    assert.equal((await chamar(C.resumo, 'rg8t1', 'inexistente')).statusCode, 404)
    assert.equal((await chamar(C.respostas, 'rg8t1', regra1.id, { cursor: '%%%' })).statusCode, 400)
    const ok = await chamar(C.resumo, 'rg8t1', regra1.id)
    assert.equal(ok.statusCode, 200); assert.equal(ok.body.total, 9)
  })

  test('respostas: só 4 campos, páginas de 50 por cursor estável (empates de data) sem repetir nem perder; só RESPONDIDO do tenant/regra', async () => {
    await limpar(); regra1 = await novaRegra('rg8t1'); regra2 = await novaRegra('rg8t2')
    const respondidas = Array.from({ length: 120 }, (_, i) => ({ estado: 'RESPONDIDO', primeira_entrega_em: min(-30), tentativas: 1, respondido_em: min(-(i % 40)), resposta_texto: `r${i}` })) // 40 datas, 3 por data
    await entregas('rg8t1', regra1.id, [...respondidas, { estado: 'ENTREGUE', primeira_entrega_em: min(-30), tentativas: 1 }])
    await entregas('rg8t2', regra2.id, [{ estado: 'RESPONDIDO', respondido_em: min(0), resposta_texto: 'outro' }])
    const todos: any[] = []; let cursor: string | undefined; let paginas = 0
    do {
      const r = await chamar(C.respostas, 'rg8t1', regra1.id, cursor ? { cursor } : {})
      assert.equal(r.statusCode, 200); paginas++
      assert.ok(r.body.itens.length <= 50)
      for (const i of r.body.itens) assert.deepEqual(Object.keys(i).sort(), ['canal', 'id', 'mensagem', 'respondido_em', 'resposta_texto'])
      todos.push(...r.body.itens); cursor = r.body.proximo_cursor ?? undefined
    } while (cursor)
    assert.equal(paginas, 3); assert.equal(todos.length, 120)
    assert.equal(new Set(todos.map((i) => i.id)).size, 120, 'sem repetição')
    assert.ok(!todos.some((i) => i.resposta_texto === 'outro'))
    for (let i = 1; i < todos.length; i++) {
      const a = todos[i - 1]; const b = todos[i]
      assert.ok(a.respondido_em > b.respondido_em || (+a.respondido_em === +b.respondido_em && a.id > b.id), 'ordem (data, id) decrescente estável')
    }
  })

  test('resumo e-mail: pendentes_esgotadas ⊂ pendentes; só EMAIL válida, sem confirmação, do tenant', async () => {
    await limpar()
    const r1 = await novaRegra('rg8t1', { canal: 'EMAIL' }); const r2 = await novaRegra('rg8t2', { canal: 'EMAIL' })
    const esgotada = { canal: 'EMAIL', estado: 'PENDENTE', tentativas: 3, max_tentativas: 3 }
    await entregas('rg8t1', r1.id, [
      esgotada,
      { ...esgotada, tentativas: 1 }, // ainda tem tentativas
      { ...esgotada, claim_hash: 'claim-ficticio', claim_expira_em: min(1) }, // última tentativa ainda em curso
      { ...esgotada, claim_hash: 'claim-vencido', claim_expira_em: T0 }, // claim já expirou
      { ...esgotada, estado: 'ENTREGUE', primeira_entrega_em: min(-30) }, // esgotada após envio
      { ...esgotada, estado: 'RESPONDIDO', primeira_entrega_em: min(-10), respondido_em: min(-10), resposta_texto: 'ok' },
      { ...esgotada, expira_em: T0 }, // vencida
    ])
    await entregas('rg8t2', r2.id, [esgotada, esgotada])
    assert.deepEqual(await R.resumirRegra('rg8t1', r1.id, T0), { total: 7, exibidas: 2, respondidas: 1, canceladas: 0, expiradas: 1, pendentes: 4, aguardando: 1, esgotadas: 1, pendentes_esgotadas: 2 })
    assert.equal((await R.resumirRegra('rg8t1', r2.id, T0)).total, 0, 'regra de outro tenant: nada')
  })
})
