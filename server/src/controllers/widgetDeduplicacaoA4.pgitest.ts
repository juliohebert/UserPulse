import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

// A4 — confirmação de leitura e conclusão de evento simultâneas contra PostgreSQL real (lock advisory transacional).
// NÃO entra no `npm test`. Exige banco descartável, vazio e já migrado:
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel?connection_limit=10 npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('A4: duplicação sob concorrência real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let ctl: any
  const errOriginal = console.error
  const rodar = async (fn: string, body: any) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl[fn]({ body, params: {}, query: {} }, res)
    return out
  }
  const codigos = (rs: Array<{ code: number }>) => rs.reduce((a: Record<string, number>, r) => { a[r.code] = (a[r.code] ?? 0) + 1; return a }, {})

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    ctl = await import('./widget')
    for (const m of ['feedback', 'confirmacaoLeitura', 'eventoCampanha', 'campanha', 'tenant']) await prisma[m].deleteMany()
    await prisma.tenant.create({ data: { id: 'tA4', nome: 'tA4', slug: 'ta4', status: 'ACTIVE', public_key: 'pk-a4' } })
    for (const id of ['cA', 'cB']) {
      await prisma.campanha.create({ data: {
        id, tenant_id: 'tA4', slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home',
        status: 'ATIVA', exige_confirmacao_leitura: true, encerrar_apos_evento: true, evento_conclusao: 'fim',
        regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
      } })
    }
    // política restritiva: depois de um feedback, nova resposta é bloqueada (409); sem confirmação de leitura
    await prisma.campanha.create({ data: {
      id: 'cC', tenant_id: 'tA4', slug: 'cC', nome_interno: 'cC', titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home',
      status: 'ATIVA', politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: false, feedback_habilitado: true,
      regras: { create: [{ modo_identificacao: 'sistema_tela', tela: 'home', ordem: 0 }] },
    } })
    console.error = () => undefined
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('5 confirmações simultâneas do mesmo usuário/campanha → 1 linha; usuários distintos (controle) → 1 cada', async () => {
    const conf = (u: string) => rodar('registrarConfirmacao', { public_key: 'pk-a4', campanha_id: 'cA', usuario_id: u })
    const t0 = Date.now()
    const rs = await Promise.all([...Array.from({ length: 5 }, () => conf('u1')), conf('u2'), conf('u3')])
    console.log('CONFIRMACAO', JSON.stringify(codigos(rs)), `${Date.now() - t0}ms`)
    assert.deepEqual(codigos(rs), { 201: 7 })
    for (const u of ['u1', 'u2', 'u3']) assert.equal(await prisma.confirmacaoLeitura.count({ where: { campanha_id: 'cA', usuario_id: u } }), 1, u)
    assert.equal(await prisma.confirmacaoLeitura.count(), 3)
  })

  test('feedback sob política restritiva: 5 simultâneas do mesmo usuário → 1×201 e 4×409, 1 linha; controle (outro usuário) → 201', async () => {
    const fb = (u: string) => rodar('registrarFeedback', { public_key: 'pk-a4', campanha_id: 'cC', usuario_id: u, nota: 9 })
    const t0 = Date.now()
    const rs = await Promise.all([...Array.from({ length: 5 }, () => fb('u1')), fb('u2')])
    console.log('FEEDBACK', JSON.stringify(codigos(rs)), `${Date.now() - t0}ms`)
    assert.deepEqual(codigos(rs), { 201: 2, 409: 4 })
    assert.equal(await prisma.feedback.count({ where: { campanha_id: 'cC', usuario_id: 'u1' } }), 1)
    assert.equal(await prisma.feedback.count({ where: { campanha_id: 'cC', usuario_id: 'u2' } }), 1)
  })

  test('5 conclusões simultâneas do mesmo usuário → 1 por campanha; usuários distintos (controle) → 1 cada', async () => {
    const concl = (u: string) => rodar('registrarConclusaoEvento', { public_key: 'pk-a4', evento: 'fim', sistema: 'erp', usuario_id: u })
    const t0 = Date.now()
    const rs = await Promise.all([...Array.from({ length: 5 }, () => concl('u1')), concl('u2'), concl('u3')])
    console.log('CONCLUSAO', JSON.stringify(codigos(rs)), `${Date.now() - t0}ms`)
    assert.deepEqual(codigos(rs), { 201: 7 })
    for (const c of ['cA', 'cB']) for (const u of ['u1', 'u2', 'u3']) {
      assert.equal(await prisma.eventoCampanha.count({ where: { campanha_id: c, usuario_id: u, tipo_evento: 'conclusao' } }), 1, `${c}/${u}`)
    }
    assert.equal(await prisma.eventoCampanha.count({ where: { tipo_evento: 'conclusao' } }), 6)
  })
})
