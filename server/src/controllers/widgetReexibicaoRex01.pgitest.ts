import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

// REX-01 — ciclo de confirmação e escopo de feedback por regra contra PostgreSQL real (lock advisory da A4).
// NÃO entra no `npm test`. Exige banco descartável, vazio e já migrado (dados sintéticos; só apaga as próprias linhas):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel?connection_limit=10 npx tsx --test <este arquivo>

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

describe('REX-01: ciclo de confirmação e feedback por regra sob concorrência real', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let Prisma: any
  let ctl: any
  const errOriginal = console.error
  const DIA = 86_400_000
  const rodar = async (fn: string, body: any) => {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    await ctl[fn]({ body, params: {}, query: {} }, res)
    return out
  }
  const codigos = (rs: Array<{ code: number }>) => rs.reduce((a: Record<string, number>, r) => { a[r.code] = (a[r.code] ?? 0) + 1; return a }, {})
  const regraSt = (tela: string, ordem: number) => ({ modo_identificacao: 'sistema_tela', tela, ordem })
  const camp = (id: string, extra: Record<string, unknown>) => prisma.campanha.create({ data: {
    id, tenant_id: 'tRx1', slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', status: 'ATIVA', ...extra,
  } })
  const viz = (campanha_id: string, usuario_id: string, tela: string, chave: string) => prisma.eventoCampanha.create({ data: {
    campanha_id, usuario_id, tipo_evento: 'visualizacao', sistema: 'erp', tela, contexto: { __up_regra: chave },
  } })
  const feedbackAntigo = (campanha_id: string, usuario_id: string, contexto: unknown) => prisma.feedback.create({ data: {
    campanha_id, usuario_id, tipo_avaliacao: 'nps', nota: 9, ...(contexto === undefined ? {} : { contexto }),
  } })

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    Prisma = (await import('@prisma/client')).Prisma
    ctl = await import('./widget')
    const ids = ['cRxCiclo', 'cRxMulti']
    for (const m of ['feedback', 'confirmacaoLeitura', 'eventoCampanha']) await prisma[m].deleteMany({ where: { campanha_id: { in: ids } } })
    await prisma.campanha.deleteMany({ where: { id: { in: ids } } })
    await prisma.tenant.deleteMany({ where: { id: 'tRx1' } })
    await prisma.tenant.create({ data: { id: 'tRx1', nome: 'tRx1', slug: 'trx1', status: 'ACTIVE', public_key: 'pk-rx1' } })
    await camp('cRxCiclo', {
      politica_reexibicao: 'reexibir_apos_dias', reexibir_apos_dias: 30, exige_confirmacao_leitura: true,
      regras: { create: [regraSt('home', 0)] },
    })
    await camp('cRxMulti', {
      politica_reexibicao: 'ate_responder_ou_confirmar', exige_confirmacao_leitura: false, feedback_habilitado: true,
      regras: { create: [regraSt('home', 0), regraSt('saude', 1)] },
    })
    console.error = () => undefined
  })
  after(async () => { console.error = errOriginal; await prisma?.$disconnect() })

  test('ciclo vencido: 5 confirmações simultâneas → exatamente 1 nova linha; dentro da janela (controle) → nenhuma nova', async () => {
    const conf = (u: string) => rodar('registrarConfirmacao', { public_key: 'pk-rx1', campanha_id: 'cRxCiclo', usuario_id: u })
    await prisma.confirmacaoLeitura.create({ data: { campanha_id: 'cRxCiclo', usuario_id: 'u1', criado_em: new Date(Date.now() - 45 * DIA) } })
    await prisma.confirmacaoLeitura.create({ data: { campanha_id: 'cRxCiclo', usuario_id: 'u2', criado_em: new Date(Date.now() - 5 * DIA) } })
    const rs = await Promise.all([...Array.from({ length: 5 }, () => conf('u1')), conf('u2')])
    assert.deepEqual(codigos(rs), { 201: 6 })
    assert.equal(await prisma.confirmacaoLeitura.count({ where: { campanha_id: 'cRxCiclo', usuario_id: 'u1' } }), 2, '1 antiga + exatamente 1 nova')
    assert.equal(await prisma.confirmacaoLeitura.count({ where: { campanha_id: 'cRxCiclo', usuario_id: 'u2' } }), 1)
  })

  test('feedback da 2ª regra com exposição válida: 1×201 e 4×409; legados sem chave bloqueiam; chave inválida/tela divergente não abrem escopo', async () => {
    const fb = (u: string, chave: string, extra: Record<string, unknown> = {}) => rodar('registrarFeedback', {
      public_key: 'pk-rx1', campanha_id: 'cRxMulti', usuario_id: u, nota: 9, sistema: 'erp', tela: 'saude', contexto: { __up_regra: chave }, ...extra,
    })

    // u1: respondeu na regra home (com chave) e viu a regra saude → saude é legítima, exatamente 1 resposta vence
    await feedbackAntigo('cRxMulti', 'u1', { __up_regra: 'st|home' }); await viz('cRxMulti', 'u1', 'saude', 'st|saude')
    const rs = await Promise.all(Array.from({ length: 5 }, () => fb('u1', 'st|saude')))
    assert.deepEqual(codigos(rs), { 201: 1, 409: 4 })
    assert.equal(await prisma.feedback.count({ where: { campanha_id: 'cRxMulti', usuario_id: 'u1' } }), 2)

    // legados sem chave (coluna nula, JSON null, objeto vazio, marcador vazio) contam para todas as regras
    const legados: Array<[string, unknown]> = [
      ['uL1', undefined], ['uL2', Prisma.JsonNull], ['uL3', {}], ['uL4', { __up_regra: '' }],
      ['uL5', { __up_regra: 7 }], ['uL6', { __up_regra: true }], ['uL7', { __up_regra: { a: 1 } }], ['uL8', { __up_regra: [1] }], ['uL9', { __up_regra: null }],
    ]
    for (const [u, ctx] of legados) {
      await feedbackAntigo('cRxMulti', u, ctx); await viz('cRxMulti', u, 'saude', 'st|saude')
      assert.equal((await fb(u, 'st|saude')).code, 409, `legado ${u}`)
    }

    // chave inventada, tela divergente e visualização de outra regra: o escopo não abre → guarda por campanha (409)
    for (const u of ['uI1', 'uI2', 'uI3']) await feedbackAntigo('cRxMulti', u, { __up_regra: 'st|home' })
    await viz('cRxMulti', 'uI1', 'saude', 'st|saude'); await viz('cRxMulti', 'uI2', 'saude', 'st|saude'); await viz('cRxMulti', 'uI3', 'home', 'st|home')
    assert.equal((await fb('uI1', 'st|inventada')).code, 409)
    assert.equal((await fb('uI2', 'st|saude', { tela: 'outra' })).code, 409)
    assert.equal((await fb('uI3', 'st|saude')).code, 409)
  })
})
