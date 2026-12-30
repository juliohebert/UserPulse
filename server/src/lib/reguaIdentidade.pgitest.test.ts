/**
 * REG-06A — prova DIRIGIDA contra Postgres descartável do que depende de SQL: restrições da migration, locks e
 * concorrência da credencial/contato/comprovação. Regras puras estão em controllers/reguaIdentidade.test.ts. NÃO entra
 * no `npm test`. Exige banco local chamado exatamente `reg06_descartavel`, já migrado (`prisma migrate deploy`):
 *   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/reg06_descartavel npx tsx --test src/lib/reguaIdentidade.pgitest.test.ts
 * Sem DATABASE_URL, ou com outra, FALHA antes de abrir conexão. Só dados sintéticos com prefixo "rg6"; nada é enviado.
 */
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

const BANCO = 'reg06_descartavel'
// Antes de qualquer import do Prisma (que leria o .env sozinho se DATABASE_URL faltasse).
const u = new URL(process.env.DATABASE_URL || 'postgresql://ausente/ausente')
// Parâmetros como ?host= redirecionariam a conexão para outro servidor: só os inofensivos passam.
if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== `/${BANCO}` || [...u.searchParams.keys()].some(k => !['schema', 'connection_limit'].includes(k))) {
  throw new Error(`DATABASE_URL precisa apontar para o banco local descartável "${BANCO}".`)
}
process.env.REGUA_FEEDBACK_EMAIL_ENABLED = 'true'

const TENANTS = ['rg6t1', 'rg6t2']
const SISTEMAS = [{ id: 'rg6s1', tenant_id: 'rg6t1' }, { id: 'rg6s1b', tenant_id: 'rg6t1' }, { id: 'rg6s2', tenant_id: 'rg6t2' }]
const identificador = (sistemaId: string) => sistemaId === 'rg6s1b' ? 'SIS_B' : 'SIS' // o mesmo "SIS" nos dois tenants

describe('REG-06A no Postgres', () => {
  let prisma: typeof import('./prisma').default
  let C: typeof import('../controllers/reguaIdentidade')
  let L: typeof import('./reguaIdentidade')
  let confirmado = false // cleanup só roda depois de o servidor confirmar o nome do banco

  async function chamar(handler: (req: any, res: any) => unknown, req: object) {
    const r = { status: 200, corpo: undefined as any }
    const res = {
      status(s: number) { r.status = s; return res }, json(c: unknown) { r.corpo = c; return res },
      end() { return res }, setHeader() { return res },
    }
    await handler({ headers: {}, params: {}, body: {}, ...req }, res)
    return r
  }
  const admin = (tenant_id: string) => ({ id: 'rg6adm', tenant_id, tenant: { status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
  const sessao = (sistemaId: string, tenantId = 'rg6t1') => ({ params: { id: sistemaId }, adminUser: admin(tenantId) })
  async function gerar(sistemaId = 'rg6s1', tenantId = 'rg6t1'): Promise<string> {
    const r = await chamar(C.gerarCredencial, sessao(sistemaId, tenantId))
    assert.equal(r.status, 201)
    return r.corpo.segredo
  }
  const emitir = (segredo: string, body: object = {}) => chamar(C.emitirIdentidade, {
    headers: { authorization: `Bearer ${segredo}` },
    body: { usuario_id: 'u1', email: 'pessoa@exemplo.test', email_verificado: true, consentimento: { versao: 'v1', em: '2026-01-01T00:00:00.000Z' }, ...body },
  })
  const prova = async (segredo: string, body: object = {}): Promise<string> => {
    const r = await emitir(segredo, body)
    assert.equal(r.status, 200)
    assert.ok(r.corpo.comprovacao)
    return r.corpo.comprovacao
  }
  const novoFeedback = (sistemaId = 'rg6s1', usuario_id = 'u1') => {
    const tenantId = SISTEMAS.find(s => s.id === sistemaId)!.tenant_id
    return prisma.feedback.create({ data: { campanha_id: `rg6c-${tenantId}`, tipo_avaliacao: 'nps', nota: 3, usuario_id, sistema: identificador(sistemaId) } })
  }
  const vincular = (token: string, fb: Awaited<ReturnType<typeof novoFeedback>>, tenantId = 'rg6t1') => L.vincularComprovacao(prisma, tenantId, fb, token)
  const elegivel = async (feedbackId: string, tenantId = 'rg6t1') => (await L.contatoElegivel(tenantId, feedbackId))?.email ?? null
  /** Feedback já ligado a um atestado válido do sistema. */
  async function vinculado(segredo: string, body: object = {}) {
    const fb = await novoFeedback()
    assert.equal(await vincular(await prova(segredo, body), fb), true)
    return fb
  }
  const contato = () => prisma.reguaContato.findFirst({ where: { tenant_id: 'rg6t1', sistema_id: 'rg6s1', usuario_id: 'u1' } })

  const emEspera = async () => (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.n
  /** Sincroniza pelo próprio Postgres: só retorna quando há `n` sessões paradas em lock (sem sleep por palpite). */
  async function aguardarBloqueadas(n: number) {
    const limite = Date.now() + 3000
    while (await emEspera() < n) {
      assert.ok(Date.now() < limite, `esperava ${n} sessão(ões) bloqueada(s)`)
      await new Promise(r => setTimeout(r, 20))
    }
  }
  /** Mantém um lock numa transação à parte enquanto `durante` roda; o commit o libera. */
  async function segurando(travar: (tx: any) => Promise<unknown>, durante: () => Promise<void>) {
    await prisma.$transaction(async tx => { await travar(tx); await durante() }, { timeout: 10_000 })
  }

  const limpar = async () => {
    await prisma.feedback.deleteMany({ where: { campanha_id: { in: TENANTS.map(t => `rg6c-${t}`) } } })
    await prisma.sistema.deleteMany({ where: { tenant_id: { in: TENANTS } } }) // cascata: credencial, contato, comprovação
    await prisma.reguaSupressao.deleteMany({ where: { tenant_id: { in: TENANTS } } })
  }
  const desmontar = async () => {
    await limpar()
    await prisma.campanha.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
  }

  before(async () => {
    prisma = (await import('./prisma')).default
    const [atual] = await prisma.$queryRaw<{ banco: string }[]>`SELECT current_database() AS banco`
    assert.equal(atual!.banco, BANCO)
    confirmado = true
    C = await import('../controllers/reguaIdentidade')
    L = await import('./reguaIdentidade')
    await desmontar()
    for (const t of TENANTS) {
      await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}` } })
      await prisma.campanha.create({ data: { id: `rg6c-${t}`, tenant_id: t, slug: `rg6c-${t}`, nome_interno: 'rg6', titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA' } })
    }
  })
  beforeEach(async () => {
    await limpar()
    for (const s of SISTEMAS) await prisma.sistema.create({ data: { ...s, nome: s.id, slug: s.id, identificador: identificador(s.id) } })
  })
  after(async () => {
    if (confirmado) await desmontar()
    await prisma?.$disconnect()
  })

  test('migration: aplicada, com FKs compostas, unicidades e cascatas no banco', async () => {
    const [m] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM _prisma_migrations WHERE migration_name = '20270105120000_add_regua_identidade' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`
    assert.equal(m!.n, 1)

    const base = { chave_id: 'k', segredo_hash: 'h1', criado_por: 'x' }
    // sistema de um tenant com tenant_id de outro
    await assert.rejects(prisma.reguaCredencial.create({ data: { ...base, sistema_id: 'rg6s1', tenant_id: 'rg6t2' } }), { code: 'P2003' })
    await assert.rejects(prisma.reguaContato.create({ data: { sistema_id: 'rg6s1', tenant_id: 'rg6t2', usuario_id: 'u1' } }), { code: 'P2003' })

    await prisma.reguaCredencial.create({ data: { ...base, sistema_id: 'rg6s1', tenant_id: 'rg6t1' } })
    await assert.rejects(prisma.reguaCredencial.create({ data: { ...base, sistema_id: 'rg6s2', tenant_id: 'rg6t2' } }), { code: 'P2002' }) // segredo_hash

    const identidade = { sistema_id: 'rg6s1', tenant_id: 'rg6t1', usuario_id: 'u1' }
    const c = await prisma.reguaContato.create({ data: identidade })
    await assert.rejects(prisma.reguaContato.create({ data: identidade }), { code: 'P2002' })

    const fb = await novoFeedback()
    const comprovacao = { contato_id: c.id, chave_id: 'k', versao: 0, expira_em: new Date(Date.now() + 60_000) }
    await prisma.reguaComprovacao.create({ data: { ...comprovacao, token_hash: 't1', feedback_id: fb.id } })
    await assert.rejects(prisma.reguaComprovacao.create({ data: { ...comprovacao, token_hash: 't2', feedback_id: fb.id } }), { code: 'P2002' })
    await assert.rejects(prisma.reguaComprovacao.create({ data: { ...comprovacao, token_hash: 't3', feedback_id: 'inexistente' } }), { code: 'P2003' })

    await prisma.feedback.delete({ where: { id: fb.id } })
    assert.equal(await prisma.reguaComprovacao.count({ where: { contato_id: c.id } }), 0, 'cascata do feedback')
    await prisma.reguaComprovacao.create({ data: { ...comprovacao, token_hash: 't4' } })
    await prisma.sistema.delete({ where: { id: 'rg6s1' } })
    assert.equal(await prisma.reguaCredencial.count({ where: { sistema_id: 'rg6s1' } }), 0)
    assert.equal(await prisma.reguaContato.count({ where: { id: c.id } }), 0)
    assert.equal(await prisma.reguaComprovacao.count({ where: { contato_id: c.id } }), 0, 'cascata do sistema')
  })

  test('isolamento tenant+sistema: mesmo usuario_id e identificador não cruzam; banco guarda só hashes', async () => {
    assert.equal((await chamar(C.gerarCredencial, sessao('rg6s1', 'rg6t2'))).status, 404)
    const s1 = await gerar(); const s2 = await gerar('rg6s2', 'rg6t2')
    const token = await prova(s1)
    const credencial = await prisma.reguaCredencial.findUnique({ where: { sistema_id: 'rg6s1' } })
    assert.notEqual(credencial!.segredo_hash, s1)
    assert.equal(await prisma.reguaComprovacao.count({ where: { token_hash: token } }), 0)

    assert.equal(await vincular(token, await novoFeedback('rg6s2'), 'rg6t2'), false, 'outro tenant')
    assert.equal(await vincular(token, await novoFeedback('rg6s1b')), false, 'outro sistema do mesmo tenant')
    assert.equal(await vincular(token, await novoFeedback('rg6s1', 'u2')), false, 'outro usuário')
    const fb = await novoFeedback()
    assert.equal(await vincular(token, fb), true, 'as recusas acima não consomem a prova')
    assert.equal(await elegivel(fb.id), 'pessoa@exemplo.test')
    assert.equal(await elegivel(fb.id, 'rg6t2'), null)

    await prova(s2, { email: 'outra@exemplo.test' })
    assert.equal(await elegivel(fb.id), 'pessoa@exemplo.test', 'atestado de outro tenant não altera este contato')
    await chamar(C.revogarCredencial, sessao('rg6s1', 'rg6t2'))
    assert.equal(await elegivel(fb.id), 'pessoa@exemplo.test', 'outro tenant não revoga')

    await prisma.sistema.update({ where: { id: 'rg6s1' }, data: { ativo: false } })
    assert.equal(await elegivel(fb.id), null)
    assert.equal((await emitir(s1)).status, 401)
  })

  test('uso único: duas tentativas concorrentes sobre a mesma prova, só uma consome', async () => {
    const segredo = await gerar()
    for (let rodada = 0; rodada < 5; rodada++) {
      const token = await prova(segredo)
      const feedbacks = [await novoFeedback(), await novoFeedback()]
      const resultados = await Promise.all(feedbacks.map(fb => vincular(token, fb)))
      assert.deepEqual([...resultados].sort(), [false, true])
      const linhas = await prisma.reguaComprovacao.findMany({ where: { feedback_id: { in: feedbacks.map(f => f.id) } } })
      assert.deepEqual(linhas.map(l => l.feedback_id), [feedbacks[resultados.indexOf(true)]!.id])
    }
  })

  test('emissões simultâneas de identidade nova: um único contato, sem erro', async () => {
    const segredo = await gerar()
    const rs = await Promise.all([emitir(segredo), emitir(segredo)])
    assert.deepEqual(rs.map(r => r.status), [200, 200])
    assert.equal(await prisma.reguaContato.count({ where: { tenant_id: 'rg6t1' } }), 1)
    assert.equal((await contato())!.versao, 1)
  })

  test('lock do contato: atestado que espera outra gravação decide sobre o estado já commitado', async () => {
    const segredo = await gerar()
    await prova(segredo)
    let pendente!: ReturnType<typeof emitir>
    await segurando(
      // Revogação em andamento (mesma linha que o endpoint trava), ainda sem commit.
      tx => tx.reguaContato.updateMany({ where: { tenant_id: 'rg6t1' }, data: { email: null, consentido_em: null, consentimento_versao: null, chave_id: null, revogado_em: new Date(), versao: { increment: 1 } } }),
      async () => { pendente = emitir(segredo); await aguardarBloqueadas(1) },
    )
    assert.equal((await pendente).status, 409)
    assert.equal((await contato())!.email, null)
  })

  for (const [nome, acao, status] of [['rotação', 'gerarCredencial', 201], ['revogação', 'revogarCredencial', 204]] as const) {
    test(`${nome} espera a emissão em curso; o atestado dela fica inelegível`, async () => {
      const segredo = await gerar()
      await prova(segredo) // cria o contato a travar
      let emissao!: ReturnType<typeof emitir>
      let troca!: ReturnType<typeof chamar>
      await segurando(
        tx => tx.reguaContato.updateMany({ where: { tenant_id: 'rg6t1' }, data: { versao: { increment: 0 } } }),
        async () => {
          emissao = emitir(segredo); await aguardarBloqueadas(1) // emissão: FOR SHARE na credencial, parada no contato
          let terminou = false
          troca = chamar(C[acao], sessao('rg6s1')).finally(() => { terminou = true })
          await aguardarBloqueadas(2)
          assert.equal(terminou, false)
        },
      )
      const [r, t] = await Promise.all([emissao, troca])
      assert.equal(r.status, 200)
      assert.equal(t.status, status)
      const fb = await novoFeedback()
      assert.equal(await vincular(r.corpo.comprovacao, fb), false)
      assert.equal(await elegivel(fb.id), null)
      assert.equal((await emitir(segredo)).status, 401)
    })

    test(`emissão que espera a ${nome} é recusada e não grava contato`, async () => {
      const segredo = await gerar()
      let emissao!: ReturnType<typeof emitir>
      await segurando(
        tx => acao === 'gerarCredencial'
          ? tx.reguaCredencial.update({ where: { sistema_id: 'rg6s1' }, data: { chave_id: 'rg6-nova', segredo_hash: 'rg6-novo' } })
          : tx.reguaCredencial.delete({ where: { sistema_id: 'rg6s1' } }),
        // Autentica (a troca ainda não foi commitada) e para no FOR SHARE.
        async () => { emissao = emitir(segredo); await aguardarBloqueadas(1) },
      )
      assert.equal((await emissao).status, 401)
      assert.equal(await prisma.reguaContato.count({ where: { tenant_id: 'rg6t1' } }), 0)
    })
  }

  test('contato alterado ou revogado invalida o atestado antigo, vinculado ou pendente', async () => {
    const segredo = await gerar()
    const fb = await vinculado(segredo)
    const pendente = await prova(segredo)
    const novo = { email: 'novo@exemplo.test', consentimento: { versao: 'v1', em: '2026-02-01T00:00:00.000Z' } }
    await prova(segredo, novo)
    assert.equal(await elegivel(fb.id), null)
    assert.equal(await vincular(pendente, await novoFeedback()), false)

    const atual = await vinculado(segredo, novo)
    assert.equal(await elegivel(atual.id), 'novo@exemplo.test')
    assert.equal((await emitir(segredo, { revogar: true })).status, 204)
    assert.equal(await elegivel(atual.id), null)
    assert.equal((await emitir(segredo, novo)).status, 409)
    assert.equal((await contato())!.email, null)
  })

  test('supressão por endereço no tenant: vale em outro sistema/usuário/caixa, é idempotente e não cruza tenant', async () => {
    const s1 = await gerar(); const s1b = await gerar('rg6s1b'); const s2 = await gerar('rg6s2', 'rg6t2')
    const fb = await vinculado(s1)
    const hash = L.hashEmail(' Pessoa@Exemplo.test ')
    await Promise.all([L.registrarOptout('rg6t1', hash), L.registrarOptout('rg6t1', hash)])
    assert.equal(await prisma.reguaSupressao.count({ where: { tenant_id: 'rg6t1' } }), 1)
    assert.equal(await elegivel(fb.id), null)
    for (const segredo of [s1, s1b]) {
      const r = await emitir(segredo, { usuario_id: 'u9', email: 'PESSOA@exemplo.test' })
      assert.equal(r.status, 200)
      assert.equal(r.corpo.comprovacao, null)
    }
    await prova(s2) // outro tenant segue emitindo
  })
})
