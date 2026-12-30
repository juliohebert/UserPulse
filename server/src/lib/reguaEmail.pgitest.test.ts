/**
 * REG-06B — prova DIRIGIDA do que depende de SQL: claim atômico, assunção da in-app, limite por endereço e janela de
 * idempotência. Provider falso: nada é enviado. NÃO entra no `npm test`. Exige banco local chamado exatamente
 * `reg06_descartavel`, já migrado (`prisma migrate deploy`), e não roda junto de outra prova no mesmo banco:
 *   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/reg06_descartavel npx tsx --test src/lib/reguaEmail.pgitest.test.ts
 * Só dados sintéticos com prefixo "rg6b".
 */
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

const BANCO = 'reg06_descartavel'
// Antes de qualquer import do Prisma (que leria o .env sozinho se DATABASE_URL faltasse).
const u = new URL(process.env.DATABASE_URL || 'postgresql://ausente/ausente')
if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== `/${BANCO}` || [...u.searchParams.keys()].some(k => !['schema', 'connection_limit'].includes(k))) {
  throw new Error(`DATABASE_URL precisa apontar para o banco local descartável "${BANCO}".`)
}

const ENV = {
  REGUA_FEEDBACK_EMAIL_ENABLED: 'true', APP_URL: 'https://painel.exemplo.test', REGUA_EMAIL_TOKEN_SECRET: 's'.repeat(32),
}
Object.assign(process.env, ENV)
const T = 'rg6bt', S = 'rg6bs', C = 'rg6bc'

describe('REG-06B no Postgres', () => {
  let prisma: typeof import('./prisma').default
  let E: typeof import('./reguaEmail')
  let email: import('./email/EmailService').EmailService
  let enviados: string[] = []
  let confirmado = false
  let sequencia = 0

  const desmontar = async () => {
    await prisma.feedback.deleteMany({ where: { campanha_id: C } }) // cascata: entregas e comprovações
    await prisma.campanha.deleteMany({ where: { id: C } }) // cascata: regras
    await prisma.sistema.deleteMany({ where: { tenant_id: T } })
    await prisma.reguaSupressao.deleteMany({ where: { tenant_id: T } })
    await prisma.tenant.deleteMany({ where: { id: T } })
  }

  /** Feedback já com comprovação consumida e enqueue pendente, como o fluxo real deixa após o vínculo. */
  async function feedbackVinculado(usuario: string, endereco = `${usuario}@exemplo.test`) {
    const n = ++sequencia
    const contato = await prisma.reguaContato.upsert({
      where: { tenant_id_sistema_id_usuario_id: { tenant_id: T, sistema_id: S, usuario_id: usuario } },
      create: { tenant_id: T, sistema_id: S, usuario_id: usuario, email: endereco, consentimento_versao: '1', consentido_em: new Date(), chave_id: 'k', versao: 1 },
      update: {},
    })
    const fb = await prisma.feedback.create({ data: { campanha_id: C, tipo_avaliacao: 'nps', nota: 3, usuario_id: usuario, sistema: 'SIS' } })
    await prisma.reguaComprovacao.create({
      data: { token_hash: `rg6b-${n}`, contato_id: contato.id, chave_id: 'k', versao: 1, expira_em: new Date(), feedback_id: fb.id, email_pendente_em: new Date() },
    })
    return fb.id
  }
  const entrega = (feedbackId: string) => prisma.reguaFeedbackEntrega.findFirstOrThrow({ where: { feedback_id: feedbackId } })
  const enviar = (quando = new Date()) => E.enviarEmailsRegua(ENV, email, () => quando)

  before(async () => {
    prisma = (await import('./prisma')).default
    const [atual] = await prisma.$queryRaw<{ banco: string }[]>`SELECT current_database() AS banco`
    assert.equal(atual!.banco, BANCO)
    confirmado = true
    E = await import('./reguaEmail')
    const { EmailService } = await import('./email/EmailService')
    email = new EmailService({ enviar: async m => { enviados.push(m.to) } })
  })
  beforeEach(async () => {
    await desmontar()
    enviados = []
    await prisma.tenant.create({ data: { id: T, nome: T, slug: T, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${T}` } })
    await prisma.sistema.create({ data: { id: S, tenant_id: T, nome: S, slug: S, identificador: 'SIS' } })
    await prisma.reguaCredencial.create({ data: { sistema_id: S, tenant_id: T, chave_id: 'k', segredo_hash: 'rg6b', criado_por: 'x' } })
    await prisma.campanha.create({ data: { id: C, tenant_id: T, slug: C, nome_interno: 'rg6b', titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
    await prisma.reguaFeedbackRegra.create({ data: { tenant_id: T, campanha_id: C, status: 'ATIVA', canal: 'EMAIL', nota_min: 0, nota_max: 10, mensagem: 'm', atraso_minutos: 0, max_tentativas: 2 } })
  })
  after(async () => {
    if (confirmado) await desmontar()
    await prisma?.$disconnect()
  })

  test('migration aplicada', async () => {
    const [m] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM _prisma_migrations WHERE migration_name = '20270106120000_add_regua_email' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`
    assert.equal(m!.n, 1)
  })

  test('enqueue concorrente cria uma entrega; dois workers enviam uma vez', async () => {
    const id = await feedbackVinculado('u1')
    await Promise.all([E.enfileirarEmailRegua(id, ENV, email), E.enfileirarEmailRegua(id, ENV, email)])
    assert.equal(await prisma.reguaFeedbackEntrega.count({ where: { feedback_id: id } }), 1)
    await Promise.all([enviar(), enviar()])
    assert.deepEqual(enviados, ['u1@exemplo.test'])
    assert.equal((await entrega(id)).estado, 'ENTREGUE')
  })

  test('mesmo endereço em duas identidades, dois workers: um e-mail', async () => {
    const ids = [await feedbackVinculado('u1', 'igual@exemplo.test'), await feedbackVinculado('u2', 'igual@exemplo.test')]
    for (const id of ids) await E.enfileirarEmailRegua(id, ENV, email)
    await Promise.all([enviar(), enviar()])
    // Quem perdeu o lock é adiado; na rodada seguinte o limite o cancela.
    await enviar(new Date(Date.now() + 3_700_000))
    assert.equal(enviados.length, 1)
    assert.deepEqual((await Promise.all(ids.map(entrega))).map(e => e.estado).sort(), ['CANCELADO', 'ENTREGUE'])
  })

  test('envio ambíguo fora da janela de idempotência nunca é repetido', async () => {
    const id = await feedbackVinculado('u1')
    await E.enfileirarEmailRegua(id, ENV, email)
    await prisma.reguaFeedbackEntrega.updateMany({ where: { feedback_id: id }, data: { tentativas: 1, envio_iniciado_em: new Date(Date.now() - 24 * 3_600_000) } })
    await enviar()
    assert.equal(enviados.length, 0)
  })

  test('regra pausada durante a reserva: não envia e devolve a tentativa', async () => {
    const id = await feedbackVinculado('u1')
    await E.enfileirarEmailRegua(id, ENV, email)
    // Pausa a regra logo após o commit da reserva (SQL real).
    let reservas = 0
    const transacao = prisma.$transaction.bind(prisma) as any
    ;(prisma as any).$transaction = async (...args: unknown[]) => {
      const r = await transacao(...args)
      reservas += 1
      await prisma.reguaFeedbackRegra.updateMany({ where: { tenant_id: T }, data: { status: 'PAUSADA' } })
      return r
    }
    try { await enviar() } finally { ;(prisma as any).$transaction = transacao }
    assert.equal(reservas, 1)
    assert.equal(enviados.length, 0)
    const e = await entrega(id)
    assert.deepEqual([e.estado, e.tentativas, e.email_hash, e.token_hash, e.claim_hash], ['PENDENTE', 0, null, null, null])
  })

  test('integrado só com contato atestado pela credencial vigente; link sobrevive à rotação do segredo', async () => {
    const integrados = async () => [...await E.sistemasIntegradosEmail(T, ENV, email)]
    const id = await feedbackVinculado('u1')
    await prisma.reguaContato.updateMany({ where: { tenant_id: T }, data: { chave_id: null } })
    assert.deepEqual(await integrados(), []) // credencial sem atestação
    await prisma.reguaContato.updateMany({ where: { tenant_id: T }, data: { chave_id: 'k' } })
    assert.deepEqual(await integrados(), ['SIS'])
    await E.enfileirarEmailRegua(id, ENV, email)
    await enviar()
    const token = E.tokenSeguimento((await entrega(id)).id, ENV)
    await prisma.reguaCredencial.update({ where: { sistema_id: S }, data: { chave_id: 'k2' } })
    assert.deepEqual(await integrados(), [])
    process.env.REGUA_EMAIL_TOKEN_SECRET = 'o'.repeat(32)
    try { assert.equal(await E.sairPorToken(token), true) } finally { process.env.REGUA_EMAIL_TOKEN_SECRET = ENV.REGUA_EMAIL_TOKEN_SECRET }
  })

  test('retomada: pendência não processada é enfileirada e a antiga é descartada', async () => {
    const nova = await feedbackVinculado('u1')
    const velha = await feedbackVinculado('u2')
    await prisma.reguaComprovacao.updateMany({ where: { feedback_id: velha }, data: { email_pendente_em: new Date(Date.now() - 25 * 3_600_000) } })
    await E.retomarEnfileiramentos(ENV, new Date(), email)
    assert.equal(await prisma.reguaFeedbackEntrega.count({ where: { feedback_id: nova } }), 1)
    assert.equal(await prisma.reguaFeedbackEntrega.count({ where: { feedback_id: velha } }), 0)
  })
})
