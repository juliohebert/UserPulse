/**
 * REG-05a — integração DIRIGIDA do claim/ack/resposta da régua in-app contra PG descartável (concorrência, lease,
 * idempotência, prazo, isolamento, pausa, comentário posterior). Regras puras estão em reguaFeedback.test.ts. NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg05a_descartavel npx tsx --test src/lib/reguaFeedbackEntrega.pgitest.test.ts
 * Só dados sintéticos; apaga apenas fixtures com prefixo "rg5". Tempo controlado por parâmetro (sem sleep).
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('reg05a_descartavel')) throw new Error('REF009_PG_URL precisa apontar para o banco local "reg05a_descartavel".')
  process.env.DATABASE_URL = url
}

const TENANTS = ['rg5t1', 'rg5t2', 'rg5t3']
const C1 = '00000000-0000-4000-8000-0000000005a1'
const C3 = '00000000-0000-4000-8000-0000000005a3' // tenant rg5t3 (sem opt-in)
const T0 = new Date('2026-06-01T12:00:00Z')
const minutos = (m: number) => new Date(T0.getTime() + m * 60_000)

describe('REG-05a: claim/ack/resposta in-app', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let S: typeof import('./reguaFeedbackEntrega'); let regra: any
  const id = (o: object = {}) => ({ tenantId: 'rg5t1', sistema: 'SIS', usuarioId: 'u1', ...o })

  const limpar = async () => {
    await prisma.reguaFeedbackEntrega.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.reguaFeedbackRegra.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.feedback.deleteMany({ where: { campanha_id: C1 } })
  }
  const novaRegra = (extra: object = {}) => prisma.reguaFeedbackRegra.create({ data: { tenant_id: 'rg5t1', campanha_id: C1, status: 'ATIVA', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'TODOS_DA_FAIXA', mensagem: 'Mensagem estática.', ...extra } })
  const novaEntrega = async (extra: { entrega?: object; feedback?: object } = {}) => {
    const fb = await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 3, usuario_id: 'u1', sistema: 'SIS', criado_em: minutos(-120), ...extra.feedback } })
    return prisma.reguaFeedbackEntrega.create({ data: { regra_id: regra.id, tenant_id: 'rg5t1', feedback_id: fb.id, usuario_id: fb.usuario_id, sistema: fb.sistema, regra_versao: 1, canal: 'IN_APP',
      publico: 'TODOS_DA_FAIXA', mensagem: 'Mensagem estática.', max_tentativas: 1, disponivel_em: minutos(-60), expira_em: minutos(48 * 60), ...extra.entrega } })
  }
  const linha = (entregaId: string) => prisma.reguaFeedbackEntrega.findUnique({ where: { id: entregaId } })

  before(async () => {
    prisma = (await import('./prisma')).default
    S = await import('./reguaFeedbackEntrega')
    await limpar()
    await prisma.campanha.deleteMany({ where: { id: { in: [C1, C3] } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}`, regua_feedback_optin: t !== 'rg5t3' } })
    for (const [cid, tid] of [[C1, 'rg5t1'], [C3, 'rg5t3']]) await prisma.campanha.create({ data: { id: cid, tenant_id: tid, slug: cid, nome_interno: cid, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
  })
  after(async () => {
    await limpar()
    await prisma?.campanha.deleteMany({ where: { id: { in: [C1, C3] } } })
    await prisma?.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    await prisma?.$disconnect()
  })
  const preparar = async () => { await limpar(); regra = await novaRegra() }

  test('claim concorrente: 1 vencedor, token só guardado como hash, consulta não conta tentativa, payload sem ids/nota', async () => {
    await preparar(); const e = await novaEntrega()
    const rs = await Promise.all(Array.from({ length: 8 }, () => S.reivindicarEntrega(id(), T0)))
    const vencedores = rs.filter(Boolean) as any[]
    assert.equal(vencedores.length, 1)
    assert.deepEqual(Object.keys(vencedores[0]).sort(), ['claimExpiraEm', 'mensagem', 'token'])
    const l = await linha(e.id)
    assert.equal(l.tentativas, 0); assert.equal(l.estado, 'PENDENTE')
    assert.notEqual(l.claim_hash, vencedores[0].token); assert.equal(l.claim_hash.length, 64)
  })

  test('lease: segundo claim nega enquanto vigente; após expirar re-claima e o token antigo perde validade', async () => {
    await preparar(); await novaEntrega()
    const a = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.reivindicarEntrega(id(), minutos(1)), null)
    const b = await S.reivindicarEntrega(id(), minutos(3)) as any // lease de 120s vencido
    assert.ok(b && b.token !== a.token)
    assert.equal(await S.confirmarExibicao(id(), a.token, minutos(3)), 'indisponivel')
    assert.equal(await S.confirmarExibicao(id(), b.token, minutos(3)), 'ok')
  })

  test('ack idempotente: incrementa 1x; reexibição só em disponivel_em reprogramada e até max_tentativas; resposta segue válida', async () => {
    await preparar(); const e = await novaEntrega({ entrega: { max_tentativas: 2 } })
    const a = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.confirmarExibicao(id(), a.token, T0), 'ok')
    assert.equal(await S.confirmarExibicao(id(), a.token, minutos(1)), 'ok')
    let l = await linha(e.id)
    assert.equal(l.tentativas, 1); assert.equal(l.estado, 'ENTREGUE'); assert.ok(l.primeira_entrega_em)
    assert.equal(l.disponivel_em.getTime(), minutos(60).getTime())
    assert.equal(await S.reivindicarEntrega(id(), minutos(30)), null, 'antes da reprogramação')
    const b = await S.reivindicarEntrega(id(), minutos(61)) as any
    assert.ok(b); assert.equal(await S.confirmarExibicao(id(), b.token, minutos(61)), 'ok')
    assert.equal((await linha(e.id)).tentativas, 2)
    assert.equal(await S.reivindicarEntrega(id(), minutos(300)), null, 'tentativas esgotadas')
    assert.equal(await S.responderEntrega(id(), b.token, 'Resposta ok', minutos(300)), 'ok')
  })

  test('resposta: exige ack do mesmo claim, consome 1x, não altera o feedback original; aba perdedora não perde a resposta da vencedora', async () => {
    await preparar(); const e = await novaEntrega()
    const original = await prisma.feedback.findUnique({ where: { id: e.feedback_id } })
    const a = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.reivindicarEntrega(id(), T0), null, 'aba B')
    assert.equal(await S.responderEntrega(id(), a.token, 'antes do ack', T0), 'indisponivel')
    assert.equal(await S.responderEntrega(id(), a.token, '   ', T0), 'invalido')
    await S.confirmarExibicao(id(), a.token, T0)
    const [r1, r2] = await Promise.all([S.responderEntrega(id(), a.token, 'Minha resposta', T0), S.responderEntrega(id(), a.token, 'Duplicada', T0)])
    assert.deepEqual([r1, r2].sort(), ['indisponivel', 'ok'])
    const l = await linha(e.id)
    assert.equal(l.estado, 'RESPONDIDO'); assert.ok(['Minha resposta', 'Duplicada'].includes(l.resposta_texto)); assert.equal(l.claim_hash, null)
    assert.deepEqual(await prisma.feedback.findUnique({ where: { id: e.feedback_id } }), original)
  })

  test('prazo e pausa: expirada não entrega nem confirma; regra pausada não entrega; reativada volta', async () => {
    await preparar(); const e = await novaEntrega({ entrega: { expira_em: minutos(10) } })
    assert.equal(await S.reivindicarEntrega(id(), minutos(11)), null)
    const a = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.confirmarExibicao(id(), a.token, minutos(11)), 'indisponivel')
    await prisma.reguaFeedbackEntrega.update({ where: { id: e.id }, data: { claim_hash: null, claim_expira_em: null } })
    await prisma.reguaFeedbackRegra.update({ where: { id: regra.id }, data: { status: 'PAUSADA' } })
    assert.equal(await S.reivindicarEntrega(id(), T0), null)
    await prisma.reguaFeedbackRegra.update({ where: { id: regra.id }, data: { status: 'ATIVA' } })
    assert.ok(await S.reivindicarEntrega(id(), T0))
  })

  test('isolamento: tenant, sistema e usuário errados nunca reivindicam, confirmam nem respondem', async () => {
    await preparar(); await novaEntrega()
    for (const outro of [{ tenantId: 'rg5t2' }, { sistema: 'OUTRO' }, { usuarioId: 'u2' }]) assert.equal(await S.reivindicarEntrega(id(outro), T0), null, JSON.stringify(outro))
    const a = await S.reivindicarEntrega(id(), T0) as any
    for (const outro of [{ tenantId: 'rg5t2' }, { sistema: 'OUTRO' }, { usuarioId: 'u2' }]) {
      assert.equal(await S.confirmarExibicao(id(outro), a.token, T0), 'indisponivel')
      assert.equal(await S.responderEntrega(id(outro), a.token, 'x', T0), 'indisponivel')
    }
    assert.equal(await S.confirmarExibicao(id(), 'token-malformado', T0), 'indisponivel')
  })

  test('SEM_OBSERVACAO: observação posterior do mesmo usuário/campanha/sistema cancela só o candidato; outros casos não', async () => {
    await preparar()
    const comentou = await novaEntrega({ entrega: { publico: 'SEM_OBSERVACAO' } })
    await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 9, usuario_id: 'u1', sistema: 'SIS', observacao: 'depois', criado_em: minutos(-30) } })
    assert.equal(await S.reivindicarEntrega(id(), T0), null)
    const l = await linha(comentou.id); assert.equal(l.estado, 'CANCELADO'); assert.equal(l.claim_hash, null)

    await limpar(); regra = await novaRegra()
    await novaEntrega({ entrega: { publico: 'SEM_OBSERVACAO' } })
    await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 9, usuario_id: 'outro', sistema: 'SIS', observacao: 'de outro usuário', criado_em: minutos(-30) } })
    await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 9, usuario_id: 'u1', sistema: 'OUTRO', observacao: 'de outro sistema', criado_em: minutos(-30) } })
    await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 9, usuario_id: 'u1', sistema: 'SIS', observacao: 'anterior', criado_em: minutos(-200) } })
    assert.ok(await S.reivindicarEntrega(id(), T0))

    await limpar(); regra = await novaRegra()
    await novaEntrega()
    await prisma.feedback.create({ data: { campanha_id: C1, tipo_avaliacao: 'nps', nota: 9, usuario_id: 'u1', sistema: 'SIS', observacao: 'depois', criado_em: minutos(-30) } })
    assert.ok(await S.reivindicarEntrega(id(), T0), 'TODOS_DA_FAIXA ignora observação posterior')
  })

  test('SEM_OBSERVACAO com feedback original inconsistente: entrega CANCELADA (feedback preservado) e não bloqueia o próximo elegível', async () => {
    await preparar()
    const invalida = await novaEntrega({ feedback: { usuario_id: 'outro' }, entrega: { publico: 'SEM_OBSERVACAO', usuario_id: 'u1', disponivel_em: minutos(-90) } })
    assert.equal(await S.reivindicarEntrega(id(), T0), null)
    const l = await linha(invalida.id)
    assert.equal(l.estado, 'CANCELADO'); assert.equal(l.claim_hash, null)
    assert.ok(await prisma.feedback.findUnique({ where: { id: invalida.feedback_id } }))

    await preparar()
    const ruim = await novaEntrega({ feedback: { usuario_id: 'outro' }, entrega: { publico: 'SEM_OBSERVACAO', usuario_id: 'u1', disponivel_em: minutos(-90) } })
    await novaEntrega({ entrega: { mensagem: 'Elegível depois', disponivel_em: minutos(-30) } })
    const r = await S.reivindicarEntrega(id(), T0)
    assert.equal(r?.mensagem, 'Elegível depois')
    assert.equal((await linha(ruim.id)).estado, 'CANCELADO')
  })

  test('ack exige lease vigente, regra ATIVA e tentativas disponíveis; ack já confirmado segue idempotente', async () => {
    await preparar(); const e = await novaEntrega()
    const a = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.confirmarExibicao(id(), a.token, minutos(3)), 'indisponivel', 'lease expirado sem re-claim')
    assert.equal((await linha(e.id)).tentativas, 0)

    const b = await S.reivindicarEntrega(id(), minutos(3)) as any
    await prisma.reguaFeedbackRegra.update({ where: { id: regra.id }, data: { status: 'PAUSADA' } })
    assert.equal(await S.confirmarExibicao(id(), b.token, minutos(3)), 'indisponivel', 'pausa entre claim e ack')
    await prisma.reguaFeedbackRegra.update({ where: { id: regra.id }, data: { status: 'ATIVA' } })
    await prisma.reguaFeedbackEntrega.update({ where: { id: e.id }, data: { tentativas: 1 } })
    assert.equal(await S.confirmarExibicao(id(), b.token, minutos(3)), 'indisponivel', 'tentativas esgotadas')

    await preparar(); const f = await novaEntrega()
    const c = await S.reivindicarEntrega(id(), T0) as any
    assert.equal(await S.confirmarExibicao(id(), c.token, T0), 'ok')
    await prisma.reguaFeedbackRegra.update({ where: { id: regra.id }, data: { status: 'PAUSADA' } })
    assert.equal(await S.confirmarExibicao(id(), c.token, minutos(10)), 'ok', 'idempotente mesmo após lease/pausa')
    assert.equal((await linha(f.id)).tentativas, 1)
    assert.equal(await S.responderEntrega(id(), c.token, 'Respondo mesmo pausada', minutos(10)), 'ok')
  })

  test('mesma identidade: só 1 reserva entre entregas concorrentes; outra identidade não é bloqueada', async () => {
    await preparar(); await novaEntrega(); await novaEntrega(); await novaEntrega({ feedback: { usuario_id: 'u2' } })
    const rs = await Promise.all([...Array.from({ length: 8 }, () => S.reivindicarEntrega(id(), T0)), S.reivindicarEntrega(id({ usuarioId: 'u2' }), T0)])
    assert.equal(rs.slice(0, 8).filter(Boolean).length, 1)
    assert.ok(rs[8], 'u2 independente')
    assert.equal(await S.reivindicarEntrega(id(), minutos(1)), null, 'lease ativo da identidade')
    assert.ok(await S.reivindicarEntrega(id(), minutos(3)), 'liberada após o lease')
    assert.equal(await prisma.reguaFeedbackEntrega.count({ where: { tenant_id: 'rg5t1', usuario_id: 'u1', claim_expira_em: { gt: minutos(3) } } }), 1, 'um lease vigente para u1')
    assert.ok(await S.reivindicarEntrega(id({ usuarioId: 'u2' }), minutos(3)), 'u2 livre após seu lease')
  })

  test('tokens de exibições confirmadas respondem após novo claim não confirmado e após outros acks; reservado não responde', async () => {
    await preparar(); const e = await novaEntrega({ entrega: { max_tentativas: 3 } })
    const a = await S.reivindicarEntrega(id(), T0) as any
    await S.confirmarExibicao(id(), a.token, T0)
    const b = await S.reivindicarEntrega(id(), minutos(61)) as any // 2ª aba reserva e não exibe
    assert.equal(await S.responderEntrega(id(), b.token, 'reservado', minutos(61)), 'indisponivel')
    assert.equal(await S.responderEntrega(id(), a.token, 'da exibição confirmada', minutos(61)), 'ok')
    assert.equal((await linha(e.id)).estado, 'RESPONDIDO')
    assert.equal(await S.responderEntrega(id(), a.token, 'de novo', minutos(61)), 'indisponivel')

    await preparar(); const f = await novaEntrega({ entrega: { max_tentativas: 3 } })
    const t1 = await S.reivindicarEntrega(id(), T0) as any; await S.confirmarExibicao(id(), t1.token, T0)
    const t2 = await S.reivindicarEntrega(id(), minutos(61)) as any; await S.confirmarExibicao(id(), t2.token, minutos(61))
    const t3 = await S.reivindicarEntrega(id(), minutos(122)) as any; await S.confirmarExibicao(id(), t3.token, minutos(122))
    assert.equal((await linha(f.id)).claim_acks.length, 3)
    assert.equal(await S.responderEntrega(id(), t1.token, 'primeira exibição', minutos(123)), 'ok')
  })

  test('resposta aceita 2000 e recusa 2001 caracteres', async () => {
    await preparar(); const e = await novaEntrega()
    const a = await S.reivindicarEntrega(id(), T0) as any; await S.confirmarExibicao(id(), a.token, T0)
    assert.equal(await S.responderEntrega(id(), a.token, 'a'.repeat(2001), T0), 'invalido')
    assert.equal(await S.responderEntrega(id(), a.token, 'a'.repeat(2000), T0), 'ok')
    assert.equal((await linha(e.id)).resposta_texto.length, 2000)
  })

  test('opt-in e endpoints: ativação IN_APP sob flag liga o opt-in; flag off / sem opt-in / tenant inválido = 204', async () => {
    const anterior = process.env.REGUA_FEEDBACK_ENABLED
    const res = () => ({ statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this }, end() { return this } })
    const chamar = async (fn: any, body: object) => { const r = res(); await fn({ body }, r); return r }
    try {
      await preparar(); await novaEntrega({ entrega: { disponivel_em: new Date(Date.now() - 60_000), expira_em: new Date(Date.now() + 48 * 3_600_000) } })
      const { proximaEntregaRegua, confirmarEntregaRegua, responderEntregaRegua } = await import('../controllers/widget/regua')
      const corpo = { public_key: 'pk-rg5t1', sistema: 'SIS', usuario_id: 'u1' }
      const ack = { ...corpo, claim_token: 'tok-qualquer', resposta: 'x' }
      delete process.env.REGUA_FEEDBACK_ENABLED
      assert.equal((await chamar(proximaEntregaRegua, corpo)).statusCode, 204, 'flag global off')
      assert.equal((await chamar(confirmarEntregaRegua, ack)).statusCode, 404, 'flag off: ack nunca 204')
      assert.equal((await chamar(responderEntregaRegua, ack)).statusCode, 404, 'flag off: resposta nunca 204')
      process.env.REGUA_FEEDBACK_ENABLED = 'true'
      assert.equal((await chamar(proximaEntregaRegua, { ...corpo, public_key: 'pk-inexistente' })).statusCode, 204, 'tenant inválido')
      assert.equal((await chamar(confirmarEntregaRegua, { ...ack, public_key: 'pk-inexistente' })).statusCode, 404, 'tenant inválido: ack')
      assert.equal((await chamar(responderEntregaRegua, { ...ack, public_key: 'pk-rg5t3' })).statusCode, 404, 'sem opt-in: resposta')
      assert.equal((await chamar(proximaEntregaRegua, { ...corpo, public_key: 'pk-rg5t3' })).statusCode, 204, 'sem opt-in')
      // QA always-show: nunca consome régua (nem reserva a entrega do tenant com opt-in)
      const qaAnterior = process.env.USERPULSE_ALWAYS_SHOW_USER_IDS
      process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = 'qa-user'
      try {
        const qa = { ...corpo, usuario_id: 'qa-user' }
        assert.equal((await chamar(proximaEntregaRegua, qa)).statusCode, 204, 'QA: proxima')
        assert.equal((await chamar(confirmarEntregaRegua, { ...qa, claim_token: 't' })).statusCode, 404, 'QA: ack')
        assert.equal((await chamar(responderEntregaRegua, { ...qa, claim_token: 't', resposta: 'x' })).statusCode, 404, 'QA: resposta')
      } finally {
        if (qaAnterior === undefined) delete process.env.USERPULSE_ALWAYS_SHOW_USER_IDS; else process.env.USERPULSE_ALWAYS_SHOW_USER_IDS = qaAnterior
      }
      const ok = await chamar(proximaEntregaRegua, corpo)
      assert.equal(ok.statusCode, 200); assert.deepEqual(Object.keys(ok.body).sort(), ['claim_expira_em', 'claim_token', 'mensagem'])

      const { atualizar } = await import('../controllers/reguaFeedback')
      const t3 = await prisma.tenant.findUnique({ where: { id: 'rg5t3' } })
      const r3 = await prisma.reguaFeedbackRegra.create({ data: { tenant_id: 'rg5t3', campanha_id: C3, status: 'RASCUNHO', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'TODOS_DA_FAIXA', mensagem: 'M' } })
      const admin = { adminUser: { tenant_id: 'rg5t3', tenant: t3, role: 'ADMIN', permissoes_personalizadas: false, permissoes: [] }, params: { id: r3.id }, body: { status: 'ATIVA', versao: 1 } }
      delete process.env.REGUA_FEEDBACK_ENABLED
      const negada = res(); await atualizar(admin as any, negada as any)
      assert.equal(negada.statusCode, 400); assert.equal((await prisma.tenant.findUnique({ where: { id: 'rg5t3' } })).regua_feedback_optin, false)
      process.env.REGUA_FEEDBACK_ENABLED = 'true'
      const ativada = res(); await atualizar(admin as any, ativada as any)
      assert.equal(ativada.statusCode, 200); assert.equal((await prisma.tenant.findUnique({ where: { id: 'rg5t3' } })).regua_feedback_optin, true)
    } finally {
      if (anterior === undefined) delete process.env.REGUA_FEEDBACK_ENABLED; else process.env.REGUA_FEEDBACK_ENABLED = anterior
    }
  })
})
