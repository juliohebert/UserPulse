// PGT-03A — contratação/upgrade sem duplicidade, ponta a ponta: DOIS processos
// do servidor real sobre o mesmo PostgreSQL, falando HTTP com um Asaas simulado
// (resposta perdida, timeout, 5xx, 4xx certo e ambíguo, criação tardia). Fora de
// `npm test`; aplica as migrations no banco. SOMENTE PostgreSQL DESCARTÁVEL
// local (userpulse_pgt03):
//   npx tsx --test src/services/billingContratacao.e2e.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import type { AddressInfo } from 'node:net'

const url = process.env.PGT03_DATABASE_URL ?? 'postgresql://postgres:pgt03_ficticia@127.0.0.1:55903/userpulse_pgt03'
const alvo = new URL(url)
const local = alvo.hostname === '127.0.0.1' && /^\/userpulse_pgt03b?$/.test(alvo.pathname)
const bancoNoAr = () => new Promise<boolean>(resolve => {
  const s = net.connect(Number(alvo.port), alvo.hostname)
  s.once('connect', () => { s.destroy(); resolve(true) })
  s.once('error', () => resolve(false))
})

// ─── Asaas simulado ────────────────────────────────────────────────────────
// Número = status HTTP devolvido sem criar nada.
type Falha = 'perde_resposta' | 'nao_cria_sem_resposta' | 'acao_invalida' | 400 | 401 | 409 | 429 | 500
const asaas = {
  clientes: [] as any[], assinaturas: [] as any[], cobrancas: [] as any[],
  falhas: {} as Record<string, Falha | undefined>, // chave: "POST /subscriptions"
  atrasoCriacaoMs: 0, seq: 0, truncar: false,
  chamadas: [] as { host: unknown; chave: unknown }[],
}
const linkDe = (id: string) => `https://sandbox.asaas.com/i/${id}`
function novaCobranca(dados: Record<string, unknown>) {
  const id = `pay_${++asaas.seq}`
  const c = {
    id, status: 'PENDING', paymentDate: null, invoiceUrl: linkDe(id),
    dateCreated: new Date().toISOString().slice(0, 10), deleted: false, ...dados,
  }
  asaas.cobrancas.push(c)
  return c as any
}
const lista = (data: unknown[]) => ({ object: 'list', hasMore: asaas.truncar, totalCount: data.length, data })

function iniciarSimulador(): Promise<http.Server> {
  const servidor = http.createServer(async (req, res) => {
    let bruto = ''
    for await (const parte of req) bruto += parte
    asaas.chamadas.push({ host: req.headers['x-asaas-host'], chave: req.headers.access_token })
    const corpo = bruto ? JSON.parse(bruto) : {}
    const u = new URL(req.url!, 'http://x')
    const [, recurso, id] = u.pathname.split('/')
    const chave = `${req.method} /${recurso}`
    const falha = asaas.falhas[chave]
    const responder = (status: number, dados: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(dados))
    }
    const recusar = (status: number, code: string) => responder(status, { errors: [{ code, description: 'DETALHE-INTERNO-ASAAS' }] })
    if (typeof falha === 'number') return recusar(falha, falha === 400 ? 'invalid_value' : 'erro')
    if (falha === 'acao_invalida') return recusar(400, 'invalid_action')
    if (falha === 'nao_cria_sem_resposta') { setTimeout(() => req.socket.destroy(), 4000).unref(); return }

    if (req.method === 'POST' && !id && asaas.atrasoCriacaoMs) await new Promise(r => setTimeout(r, asaas.atrasoCriacaoMs))
    let saida: unknown = null
    const q = u.searchParams
    const filtra = (itens: any[], campo: string) => itens.filter(i => !q.get(campo) || i[campo] === q.get(campo))
    if (recurso === 'customers') {
      if (req.method === 'GET') saida = lista(filtra(asaas.clientes, 'externalReference'))
      else if (id) saida = Object.assign(asaas.clientes.find(c => c.id === id) ?? {}, corpo)
      else { saida = { id: `cus_${++asaas.seq}`, ...corpo }; asaas.clientes.push(saida) }
    } else if (recurso === 'subscriptions') {
      const atual = asaas.assinaturas.find(a => a.id === id)
      if (req.method === 'POST') {
        const nova = { id: `sub_${++asaas.seq}`, status: 'ACTIVE', deleted: false, ...corpo }
        asaas.assinaturas.push(nova)
        novaCobranca({ customer: nova.customer, subscription: nova.id, value: nova.value, dueDate: nova.nextDueDate, billingType: nova.billingType })
        saida = nova
      } else if (req.method === 'PUT') saida = Object.assign(atual, { value: corpo.value })
      else saida = id ? atual : lista(filtra(asaas.assinaturas, 'customer'))
    } else if (recurso === 'payments') {
      const atual = asaas.cobrancas.find(c => c.id === id)
      if (req.method === 'POST') saida = id ? Object.assign(atual, corpo) : novaCobranca(corpo)
      else if (req.method === 'PUT') saida = Object.assign(atual, corpo)
      else if (req.method === 'DELETE') { atual.deleted = true; saida = { deleted: true, id } }
      else if (id) saida = atual
      else saida = lista(filtra(filtra(filtra(asaas.cobrancas, 'subscription'), 'customer'), 'externalReference'))
    }
    if (falha === 'perde_resposta') return void req.socket.destroy()
    if (!saida) return responder(404, { errors: 'nao encontrado' })
    responder(200, saida)
  })
  return new Promise(r => servidor.listen(0, '127.0.0.1', () => r(servidor)))
}

function iniciarInstancia(env: NodeJS.ProcessEnv): Promise<{ filho: ChildProcess; base: string }> {
  const filho = fork(path.join(__dirname, 'billingContratacao.e2e.servidor.ts'), [], {
    execArgv: ['--import', 'tsx'], env, stdio: ['ignore', 'ignore', process.env.PGT03_LOG ? 'inherit' : 'ignore', 'ipc'],
  })
  return new Promise((resolve, reject) => {
    filho.once('message', (m: any) => resolve({ filho, base: `http://127.0.0.1:${m.porta}` }))
    filho.once('exit', code => reject(new Error(`instância encerrou (${code})`)))
  })
}

test('contratação e upgrade sem duplicidade, com recuperação segura', { timeout: 500_000 }, async t => {
  if (!local || !(await bancoNoAr())) return t.skip('PostgreSQL descartável userpulse_pgt03 em 127.0.0.1 ausente')

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.join(__dirname, '../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
  })
  const simulador = await iniciarSimulador()
  const env: NodeJS.ProcessEnv = {
    ...process.env, DATABASE_URL: url, PORT: '0', ADMIN_JWT_SECRET: 'segredo-ficticio-pgt03',
    ASAAS_ENV: 'sandbox', ASAAS_API_KEY: 'chave-ficticia', ASAAS_WEBHOOK_TOKEN: 'token-ficticio', ASAAS_TIMEOUT_MS: '1500',
    // Sem e-mail nem alertas de trial (também impede que um .env local os ligue).
    EMAIL_PROVIDER: '', TRIAL_ALERTAS_SCHEDULER: 'off',
    PGT03_ASAAS_SIMULADO: `http://127.0.0.1:${(simulador.address() as AddressInfo).port}`,
  }
  Object.assign(process.env, { DATABASE_URL: url, ADMIN_JWT_SECRET: env.ADMIN_JWT_SECRET })
  const { default: prisma } = await import('../lib/prisma')
  const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')
  const instancias = await Promise.all([iniciarInstancia(env), iniciarInstancia(env)])

  await prisma.asaasWebhookEvent.deleteMany({ where: { asaas_event_id: { startsWith: 'pgt03_' } } })
  await prisma.adminUser.deleteMany({ where: { email: { endsWith: '@pgt03.invalid' } } })
  await prisma.tenant.deleteMany({ where: { slug: { startsWith: 'pgt03-' } } })
  await prisma.plano.deleteMany({ where: { slug: { startsWith: 'pgt03-' } } })
  const criarPlano = (slug: string, valor: number, nivel: number) => prisma.plano.create({
    data: { nome: slug, slug, nivel, asaas_subscription_value: valor, asaas_billing_cycle: 'MONTHLY' },
  })
  const mini = await criarPlano('pgt03-mini', 50, 0)
  const basico = await criarPlano('pgt03-basico', 100, 1)
  const maior = await criarPlano('pgt03-maior', 300, 2)

  const comCookie = (cookie: string) => async (metodo: string, rota: string, corpo?: unknown, instancia = 0) => {
    const r = await fetch(`${instancias[instancia].base}/api${rota}`, {
      method: metodo, headers: { cookie, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
    })
    const texto = await r.text()
    let dados: any = null
    try { dados = JSON.parse(texto) } catch { dados = texto }
    return { status: r.status, dados, texto }
  }

  let n = 0
  async function conta(extra: Record<string, unknown> = {}, role: 'ADMIN' | 'VIEWER' | 'SUPER_ADMIN' = 'ADMIN') {
    const k = ++n
    const tenant = await prisma.tenant.create({
      data: {
        nome: `PGT03 ${k}`, slug: `pgt03-${k}`, status: 'TRIAL', trial_fim: new Date(Date.now() + 5 * 86_400_000),
        plano_id: basico.id, billing_nome_responsavel: 'Pessoa Fictícia', billing_cpf_cnpj: '11111111111', ...extra,
      },
    })
    const usuario = await prisma.adminUser.create({
      data: { nome: 'Fictício', email: `u${k}@pgt03.invalid`, role, tenant_id: tenant.id, password_hash: 'x' },
    })
    const cookie = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: usuario.id, email: usuario.email, role })}`
    const api = comCookie(cookie)
    const banco = () => prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } })
    const cliente = () => asaas.clientes.filter(c => c.externalReference === tenant.id)
    const assinaturas = () => asaas.assinaturas.filter(a => cliente().some(c => c.id === a.customer))
    const avulsas = () => asaas.cobrancas.filter(c => !c.subscription && cliente().some(cl => cl.id === c.customer))
    const operacoes = () => prisma.operacaoCobranca.findMany({ where: { tenant_id: tenant.id }, orderBy: { criado_em: 'asc' } })
    const verificar = async (instancia = 0) => (await api('POST', '/billing/pendencia/verificar', {}, instancia)).dados
    return { tenant, api, banco, cliente, assinaturas, avulsas, operacoes, verificar }
  }
  type Conta = Awaited<ReturnType<typeof conta>>
  /** Conta já pagante no plano básico (pré-requisito de upgrade). */
  async function contaPagante() {
    const cus = `cus_p${n + 1}`
    const sub = `sub_p${n + 1}`
    const c = await conta({
      status: 'ACTIVE', trial_fim: null, licenca_fim: new Date(Date.now() + 20 * 86_400_000),
      asaas_customer_id: cus, asaas_subscription_id: sub, asaas_status: 'ACTIVE', valor_assinatura_atual: 100,
    })
    asaas.clientes.push({ id: cus, externalReference: c.tenant.id })
    asaas.assinaturas.push({ id: sub, customer: cus, status: 'ACTIVE', value: 100, cycle: 'MONTHLY', nextDueDate: '2030-01-10' })
    return c
  }
  const contratar = { plano_id: basico.id, forma_pagamento: 'PIX' }
  const limparFalhas = () => { asaas.falhas = {}; asaas.atrasoCriacaoMs = 0 }
  /** Passa o tempo: nada pode ser liberado só por isso. */
  const envelhecer = (c: Conta, horas = 24) => prisma.operacaoCobranca.updateMany({
    where: { tenant_id: c.tenant.id, ativa: true }, data: { criado_em: new Date(Date.now() - horas * 3_600_000) },
  })
  const semDetalheInterno = (texto: string) => assert.doesNotMatch(texto, /DETALHE-INTERNO|Asaas respondeu|fetch failed|aborted/i)
  const bloqueado = async (c: Conta) => {
    const r = await c.api('POST', '/billing/assinatura', contratar, 1)
    assert.equal(r.status, 409)
    semDetalheInterno(r.texto)
  }

  const cenario = async (nome: string, fn: () => Promise<void>) => { limparFalhas(); await t.test(nome, fn); limparFalhas() }

  try {
    await cenario('primeiro cliente pagante: cadastro, trial vencido, PIX e liberação só após a confirmação', async () => {
      // O cadastro público exige exatamente um plano de trial no banco.
      const trial = await prisma.plano.findFirst({ where: { eh_plano_trial: true } })
        ?? await prisma.plano.create({ data: { nome: 'pgt03-trial', slug: 'pgt03-trial', eh_plano_trial: true, trial_dias: 14 } })

      const cadastro = await fetch(`${instancias[0].base}/api/auth/cadastro`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: 'Pessoa Fictícia', empresa: 'PGT03 Primeiro Cliente',
          email: 'primeiro@pgt03.invalid', senha: 'Senha-Ficticia-1',
        }),
      })
      assert.equal(cadastro.status, 201)
      const novo = (await cadastro.json()) as any
      const tenantId: string = novo.tenant.id
      assert.equal(novo.role, 'ADMIN')
      assert.equal(novo.tenant.situacao_comercial, 'trial_ativo')
      assert.equal(novo.tenant.plano.id, trial.id)
      const api = comCookie(cadastro.headers.get('set-cookie')!.split(';')[0])
      const banco = () => prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })
      const produto = () => api('GET', '/campanhas')
      assert.equal((await produto()).status, 200)

      // Trial vence antes do pagamento: produto bloqueado, billing disponível.
      await prisma.tenant.update({ where: { id: tenantId }, data: { trial_fim: new Date(Date.now() - 60_000) } })
      const produtoBloqueado = async () => {
        const r = await produto()
        assert.equal(r.status, 403)
        assert.equal(r.dados.codigo, 'TRIAL_EXPIRADO')
      }
      await produtoBloqueado()
      assert.equal((await api('GET', '/auth/me')).dados.tenant.situacao_comercial, 'trial_vencido')
      assert.equal((await api('GET', '/billing/situacao')).status, 200)
      const planos = await api('GET', '/billing/planos-disponiveis')
      assert.equal(planos.status, 200)
      assert.equal(Number(planos.dados.find((p: any) => p.id === basico.id)?.valor), 100)
      assert.ok(!planos.dados.some((p: any) => p.id === trial.id), 'trial não é contratável')

      const dadosCobranca = await api('PUT', '/billing/dados-cobranca', {
        billing_nome_responsavel: 'Pessoa Fictícia', billing_cpf_cnpj: '111.111.111-11',
      })
      assert.equal(dadosCobranca.status, 200)

      const criada = await api('POST', '/billing/assinatura', contratar)
      assert.equal(criada.status, 201)
      assert.equal((await api('POST', '/billing/assinatura', contratar, 1)).status, 400, 'não contrata duas vezes')
      const clientes = asaas.clientes.filter(c => c.externalReference === tenantId)
      assert.equal(clientes.length, 1)
      const assinaturas = () => asaas.assinaturas.filter(a => a.customer === clientes[0].id)
      const cobrancas = () => asaas.cobrancas.filter(c => c.customer === clientes[0].id)
      assert.equal(assinaturas().length, 1)
      assert.equal(assinaturas()[0].billingType, 'PIX')
      assert.equal(cobrancas().length, 1)
      const [cobranca] = cobrancas()
      assert.equal(cobranca.subscription, assinaturas()[0].id)
      assert.equal(criada.dados.invoiceUrl, cobranca.invoiceUrl)

      const semLiberacao = async () => {
        const t = await banco()
        assert.deepEqual(
          [t.status, t.plano_id, t.plano_pendente_id, t.licenca_fim], ['TRIAL', trial.id, basico.id, null],
        )
        await produtoBloqueado()
      }
      await semLiberacao()

      Object.assign(cobranca, { status: 'CONFIRMED', paymentDate: new Date().toISOString().slice(0, 10) })
      const eventId = `pgt03_primeiro_${cobranca.id}`
      const webhook = (token: string, instancia: number) => fetch(`${instancias[instancia].base}/api/webhooks/asaas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': token },
        body: JSON.stringify({ id: eventId, event: 'PAYMENT_CONFIRMED', payment: cobranca }),
      })
      assert.equal((await webhook('token-errado', 0)).status, 401)
      await semLiberacao()

      const confirmado = await webhook('token-ficticio', 0)
      assert.equal(confirmado.status, 200)
      assert.deepEqual(await confirmado.json(), { ok: true })
      const ativo = await banco()
      assert.deepEqual(
        [ativo.status, ativo.plano_id, ativo.plano_pendente_id, Number(ativo.valor_assinatura_atual)],
        ['ACTIVE', basico.id, null, 100],
      )
      assert.ok(ativo.licenca_fim && ativo.licenca_fim.getTime() > Date.now())

      const repetido = await webhook('token-ficticio', 1)
      assert.equal(repetido.status, 200)
      assert.deepEqual(await repetido.json(), { ok: true, duplicado: true })
      assert.deepEqual(await banco(), ativo, 'reentrega não altera o tenant')
      assert.equal(await prisma.asaasWebhookEvent.count({ where: { asaas_event_id: eventId } }), 1)
      assert.equal(assinaturas().length, 1)
      assert.equal(cobrancas().length, 1)

      const me = await api('GET', '/auth/me', undefined, 1)
      assert.equal(me.status, 200)
      assert.deepEqual(
        [me.dados.tenant.status, me.dados.tenant.situacao_comercial, me.dados.tenant.plano.id],
        ['ACTIVE', 'licenca_ativa', basico.id],
      )
      assert.equal(me.dados.tenant.licenca_fim, ativo.licenca_fim!.toISOString())
      assert.equal((await produto()).status, 200)
    })

    await cenario('contratação concorrente em dois processos cria uma única assinatura', async () => {
      const c = await conta()
      asaas.atrasoCriacaoMs = 400
      const respostas = await Promise.all([0, 1, 0, 1].map(i => c.api('POST', '/billing/assinatura', contratar, i)))
      assert.equal(c.cliente().length, 1, 'clientes no Asaas')
      assert.equal(c.assinaturas().length, 1, 'assinaturas no Asaas')
      assert.equal(respostas.filter(r => r.status === 201).length, 1)
      assert.ok(respostas.every(r => r.status === 201 || r.status === 409 || r.status === 400))
      const ops = await c.operacoes()
      assert.deepEqual(ops.map(o => [o.estado, o.ativa, o.provedor_id]), [['CONCLUIDA', null, c.assinaturas()[0].id]])
    })

    await cenario('o banco recusa duas operações ativas no mesmo tenant e escopo', async () => {
      const c = await conta()
      const data = { tenant_id: c.tenant.id, escopo: 'UPGRADE' as const, plano_id: maior.id }
      await prisma.operacaoCobranca.create({ data })
      await assert.rejects(prisma.operacaoCobranca.create({ data }), { code: 'P2002' })
      await prisma.operacaoCobranca.create({ data: { ...data, escopo: 'ASSINATURA' } })
      await prisma.operacaoCobranca.create({ data: { ...data, ativa: null } })
      await prisma.operacaoCobranca.create({ data: { ...data, ativa: null } })
      await assert.rejects(prisma.operacaoCobranca.create({ data: { ...data, ativa: false } }))
    })

    await cenario('resposta perdida: não recria; a verificação reaproveita a mesma cobrança', async () => {
      const c = await conta()
      asaas.falhas['POST /subscriptions'] = 'perde_resposta'
      const primeira = await c.api('POST', '/billing/assinatura', contratar)
      assert.equal(primeira.status, 502)
      semDetalheInterno(primeira.texto)
      limparFalhas()
      await bloqueado(c)
      assert.equal(c.assinaturas().length, 1, 'assinaturas no Asaas')
      const situacao = await c.api('GET', '/billing/situacao')
      assert.equal(situacao.dados.operacao?.estado, 'incerta')
      assert.match(situacao.dados.operacao.referencia, /^[0-9A-F]{8}$/)
      assert.equal((await c.banco()).plano_pendente_payment_id, null, 'sem marcador no campo de ID real')
      assert.doesNotMatch(situacao.texto, /op:|cus_|sandbox\.asaas/)
      const verificada = await c.verificar(1)
      assert.equal(verificada.situacao, 'aguardando_pagamento')
      assert.equal(verificada.invoiceUrl, asaas.cobrancas.find(p => p.subscription === c.assinaturas()[0].id)!.invoiceUrl)
      const depois = await c.banco()
      assert.equal(depois.asaas_subscription_id, c.assinaturas()[0].id)
      assert.equal(depois.plano_pendente_id, basico.id)
      assert.equal(depois.plano_pendente_payment_id, null)
    })

    await cenario('timeout: tempo e listagem vazia não liberam, nem após reiniciar; criação tardia é adotada', async () => {
      const c = await conta()
      asaas.falhas['POST /subscriptions'] = 'nao_cria_sem_resposta'
      const primeira = await c.api('POST', '/billing/assinatura', contratar)
      assert.equal(primeira.status, 502)
      semDetalheInterno(primeira.texto)
      limparFalhas()
      await bloqueado(c)
      await envelhecer(c)
      assert.equal((await c.verificar()).situacao, 'incerta')
      await bloqueado(c)

      instancias[0].filho.kill()
      instancias[0] = await iniciarInstancia(env)
      assert.equal((await c.verificar()).situacao, 'incerta')
      assert.equal((await c.api('GET', '/billing/situacao')).dados.operacao.estado, 'incerta')
      assert.equal(c.assinaturas().length, 0)
      // O bloqueio é só da contratação: o restante do painel responde.
      for (const rota of ['/auth/me', '/suporte', '/billing/planos-disponiveis']) {
        assert.equal((await c.api('GET', rota)).status, 200, rota)
      }

      // O provedor materializa o pedido atrasado.
      const [op] = await c.operacoes()
      const tardia = {
        id: `sub_tardia_${++asaas.seq}`, customer: c.cliente()[0].id, status: 'ACTIVE', deleted: false,
        value: 100, cycle: 'MONTHLY', externalReference: `op:${op.id}`,
      }
      asaas.assinaturas.push(tardia)
      novaCobranca({ customer: tardia.customer, subscription: tardia.id, value: 100, dueDate: '2030-01-10' })
      assert.equal((await c.verificar()).situacao, 'aguardando_pagamento')
      assert.equal(c.assinaturas().length, 1)
      assert.equal((await c.banco()).asaas_subscription_id, tardia.id)
      assert.equal(c.cliente().length, 1)
    })

    await cenario('5xx, 409, 429 e invalid_action são ambíguos: bloqueio mantido', async () => {
      for (const falha of [500, 409, 429, 'acao_invalida'] as const) {
        const c = await conta()
        asaas.falhas['POST /subscriptions'] = falha
        const primeira = await c.api('POST', '/billing/assinatura', contratar)
        assert.equal(primeira.status, 502, String(falha))
        semDetalheInterno(primeira.texto)
        limparFalhas()
        await envelhecer(c)
        await bloqueado(c)
        assert.equal((await c.verificar()).situacao, 'incerta', String(falha))
        assert.equal((await c.operacoes())[0].estado, 'INCERTA')
        assert.equal(c.assinaturas().length, 0)
      }
    })

    await cenario('recusa inequívoca (400 de validação, 401) libera nova tentativa', async () => {
      for (const falha of [400, 401] as const) {
        const c = await conta()
        asaas.falhas['POST /subscriptions'] = falha
        const primeira = await c.api('POST', '/billing/assinatura', contratar)
        assert.equal(primeira.status, 502)
        semDetalheInterno(primeira.texto)
        limparFalhas()
        assert.equal((await c.api('POST', '/billing/assinatura', contratar)).status, 201)
        assert.deepEqual((await c.operacoes()).map(o => o.estado), ['REJEITADA', 'CONCLUIDA'])
        assert.equal(c.cliente().length, 1)
        assert.equal(c.assinaturas().length, 1)
      }
    })

    await cenario('falha antes de enviar e queda antes do envio liberam; cadastro incerto não', async () => {
      const a = await conta()
      asaas.falhas['GET /subscriptions'] = 500
      assert.equal((await a.api('POST', '/billing/assinatura', contratar)).status, 502)
      limparFalhas()
      assert.equal((await a.api('POST', '/billing/assinatura', contratar)).status, 201)
      assert.deepEqual((await a.operacoes()).map(o => o.estado), ['LIBERADA', 'CONCLUIDA'])

      const velha = new Date(Date.now() - 3_600_000)
      const b = await conta()
      await prisma.operacaoCobranca.create({ data: { tenant_id: b.tenant.id, escopo: 'ASSINATURA', plano_id: basico.id, criado_em: velha } })
      assert.equal((await b.verificar()).situacao, 'liberada')

      const c = await conta()
      await prisma.operacaoCobranca.create({
        data: { tenant_id: c.tenant.id, escopo: 'ASSINATURA', plano_id: basico.id, criado_em: velha, cliente_enviado: true },
      })
      assert.equal((await c.verificar()).situacao, 'incerta')
      await bloqueado(c)
      assert.equal(c.cliente().length, 0)
    })

    await cenario('assinatura excluída só libera sem cobrança viva, liquidada ou assinatura conflitante', async () => {
      const c = await conta()
      asaas.falhas['POST /subscriptions'] = 'perde_resposta'
      await c.api('POST', '/billing/assinatura', contratar)
      limparFalhas()
      const assinatura = c.assinaturas()[0]
      const cobranca = asaas.cobrancas.find(p => p.subscription === assinatura.id)!
      assinatura.deleted = true
      const recusado = async (motivo: string) => {
        assert.equal((await c.verificar()).situacao, 'conferencia', motivo)
        assert.equal((await c.api('POST', '/billing/assinatura', contratar)).status, 409, motivo)
        assert.equal((await c.operacoes())[0].ativa, true, motivo)
      }

      await recusado('cobrança ainda pendente')
      for (const status of ['RECEIVED', 'CONFIRMED', 'AWAITING_RISK_ANALYSIS', 'REFUNDED']) {
        Object.assign(cobranca, { deleted: true, status })
        await recusado(`excluída com status ${status}`)
      }
      Object.assign(cobranca, { status: 'PENDING', paymentDate: '2026-12-28' })
      await recusado('com data de pagamento')
      cobranca.paymentDate = null

      const outra = { id: `sub_outra_${++asaas.seq}`, customer: c.cliente()[0].id, status: 'ACTIVE', value: 100, cycle: 'MONTHLY' }
      asaas.assinaturas.push(outra)
      await recusado('outra assinatura ativa')
      asaas.assinaturas.splice(asaas.assinaturas.indexOf(outra), 1)

      asaas.truncar = true
      await recusado('listagem truncada')
      asaas.truncar = false

      const evento = await prisma.asaasWebhookEvent.create({
        data: { asaas_event_id: `pgt03_conf_${assinatura.id}`, evento: 'PAYMENT_CONFIRMED', subscription_id: assinatura.id, payload: {} },
      })
      await recusado('webhook já informou pagamento')
      await prisma.asaasWebhookEvent.delete({ where: { id: evento.id } })

      assert.equal((await c.verificar()).situacao, 'liberada')
      assert.equal((await c.api('POST', '/billing/assinatura', contratar)).status, 201)
      assert.equal(c.assinaturas().filter(a => !a.deleted).length, 1)
    })

    await cenario('upgrade excluído só libera se não houver liquidação nem outra cobrança aberta', async () => {
      const c = await contaPagante()
      asaas.falhas['POST /payments'] = 'perde_resposta'
      await c.api('POST', '/billing/upgrade', { plano_id: maior.id })
      limparFalhas()
      const excluida = c.avulsas()[0]
      const recusado = async (motivo: string) => {
        assert.equal((await c.verificar()).situacao, 'conferencia', motivo)
        assert.equal((await c.api('POST', '/billing/upgrade', { plano_id: maior.id })).status, 409, motivo)
        assert.equal((await c.banco()).plano_id, basico.id, motivo)
      }

      Object.assign(excluida, { deleted: true, status: 'RECEIVED' })
      await recusado('excluída já recebida')
      excluida.status = 'PENDING'
      const outra = novaCobranca({ customer: excluida.customer, value: 90, description: excluida.description })
      await recusado('outra cobrança de upgrade aberta')
      outra.deleted = true

      assert.equal((await c.verificar()).situacao, 'liberada')
      assert.equal((await c.api('POST', '/billing/upgrade', { plano_id: maior.id })).status, 201)
      assert.equal(c.avulsas().filter(p => !p.deleted).length, 1)
    })

    await cenario('retorno ao pagamento após recarregar; isolamento entre tenants e papéis', async () => {
      const a = await conta()
      const b = await conta()
      const criada = await a.api('POST', '/billing/assinatura', contratar)
      assert.equal(criada.status, 201)
      assert.equal((await a.verificar(1)).invoiceUrl, criada.dados.invoiceUrl)
      const outro = await b.api('POST', '/billing/pendencia/verificar', { tenant_id: a.tenant.id })
      assert.equal(outro.dados.situacao, 'nenhuma')
      assert.equal(outro.dados.invoiceUrl ?? null, null)
      const cobrancaDeA = asaas.cobrancas.find(p => p.subscription === a.assinaturas()[0].id)!
      const alheia = await b.api('POST', `/billing/cobrancas/${cobrancaDeA.id}/pagar`, { forma_pagamento: 'PIX' })
      assert.equal(alheia.status, 400)
      assert.doesNotMatch(alheia.texto, /sandbox\.asaas/)
      const leitor = await conta({}, 'VIEWER')
      assert.equal((await leitor.api('POST', '/billing/pendencia/verificar', {})).status, 403)

      // Item de outro cliente com a identificação desta operação não é adotado.
      const d = await conta()
      asaas.falhas['POST /subscriptions'] = 'nao_cria_sem_resposta'
      await d.api('POST', '/billing/assinatura', contratar)
      limparFalhas()
      const [op] = await d.operacoes()
      asaas.assinaturas.push({
        id: 'sub_alheia', customer: a.cliente()[0].id, status: 'ACTIVE', value: 100, cycle: 'MONTHLY', externalReference: `op:${op.id}`,
      })
      await envelhecer(d)
      assert.equal((await d.verificar()).situacao, 'incerta')
      assert.equal((await d.banco()).asaas_subscription_id, null)
      asaas.assinaturas.splice(asaas.assinaturas.findIndex(x => x.id === 'sub_alheia'), 1)
    })

    await cenario('URL fora do domínio do Asaas não chega ao cliente', async () => {
      const c = await conta()
      await c.api('POST', '/billing/assinatura', contratar)
      const cobranca = asaas.cobrancas.find(p => p.subscription === c.assinaturas()[0].id)!
      cobranca.invoiceUrl = 'https://asaas.com.invasor.invalid/i/x'
      const r = await c.api('POST', '/billing/pendencia/verificar', {})
      assert.equal(r.dados.situacao, 'conferencia')
      assert.doesNotMatch(r.texto, /invasor/)
    })

    await cenario('upgrade concorrente em dois processos gera uma única cobrança, retomável', async () => {
      const c = await contaPagante()
      asaas.atrasoCriacaoMs = 400
      const respostas = await Promise.all([0, 1, 0, 1].map(i => c.api('POST', '/billing/upgrade', { plano_id: maior.id }, i)))
      assert.equal(c.avulsas().length, 1, 'cobranças avulsas no Asaas')
      assert.equal(respostas.filter(r => r.status === 201).length, 1)
      limparFalhas()
      assert.equal((await c.verificar()).invoiceUrl, c.avulsas()[0].invoiceUrl)
      assert.equal((await c.banco()).plano_id, basico.id, 'plano só muda com pagamento')
    })

    await cenario('upgrade: evento tardio e ausência na listagem após 15 min não liberam; depois aplica uma vez', async () => {
      const c = await contaPagante()
      asaas.falhas['POST /payments'] = 'perde_resposta'
      const primeira = await c.api('POST', '/billing/upgrade', { plano_id: maior.id })
      assert.equal(primeira.status, 502)
      semDetalheInterno(primeira.texto)
      limparFalhas()
      const paga = c.avulsas()[0]
      asaas.cobrancas.splice(asaas.cobrancas.indexOf(paga), 1) // ainda não aparece no provedor
      await envelhecer(c, 1)
      assert.equal((await c.verificar()).situacao, 'incerta')
      assert.equal((await c.api('POST', '/billing/upgrade', { plano_id: maior.id }, 1)).status, 409)

      for (const downgrade of [
        await c.api('GET', `/billing/downgrade/preview?plano_id=${mini.id}`),
        await c.api('POST', '/billing/downgrade', { plano_id: mini.id }),
      ]) {
        assert.equal(downgrade.status, 409, downgrade.texto)
        assert.match(downgrade.dados.erro, /upgrade aguardando confirmação/)
      }
      assert.equal((await c.banco()).plano_downgrade_id, null)

      Object.assign(paga, { status: 'RECEIVED', paymentDate: new Date().toISOString().slice(0, 10) })
      asaas.cobrancas.push(paga)
      const webhook = () => fetch(`${instancias[0].base}/api/webhooks/asaas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': 'token-ficticio' },
        body: JSON.stringify({ id: `pgt03_${paga.id}`, event: 'PAYMENT_RECEIVED', payment: paga }),
      })
      assert.equal((await webhook()).status, 200)
      const evento = () => prisma.asaasWebhookEvent.findUniqueOrThrow({ where: { asaas_event_id: `pgt03_${paga.id}` } })
      assert.equal((await evento()).processado, false, 'aguarda o registro da cobrança')
      assert.equal((await c.verificar()).situacao, 'pago_em_confirmacao')
      assert.equal((await webhook()).status, 200)
      assert.equal((await c.banco()).plano_id, maior.id)
      assert.equal(c.avulsas().length, 1)
    })

    await cenario('cobrança pendente anterior à tabela (ID real) continua retomável e intocada', async () => {
      const c = await contaPagante()
      const legado = novaCobranca({ customer: c.cliente()[0].id, value: 120, description: 'Upgrade legado' })
      await prisma.tenant.update({ where: { id: c.tenant.id }, data: { plano_pendente_id: maior.id, plano_pendente_payment_id: legado.id } })
      const r = await c.verificar()
      assert.equal(r.invoiceUrl, legado.invoiceUrl)
      assert.equal((await c.api('POST', '/billing/upgrade', { plano_id: maior.id })).status >= 400, true)
      assert.equal((await c.banco()).plano_pendente_payment_id, legado.id)
      assert.equal(c.avulsas().length, 1)
      assert.equal((await c.operacoes()).length, 0)
    })

    await cenario('Gestão SaaS não duplica assinatura em cliques concorrentes', async () => {
      const alvoTenant = await conta({ asaas_customer_id: `cus_saas${n}` })
      asaas.clientes.push({ id: (await alvoTenant.banco()).asaas_customer_id, externalReference: alvoTenant.tenant.id })
      const superadmin = await conta({}, 'SUPER_ADMIN')
      asaas.atrasoCriacaoMs = 400
      await Promise.all([0, 1].map(i => superadmin.api('POST', `/admin/tenants/${alvoTenant.tenant.id}/asaas/subscription`, {}, i)))
      assert.equal(alvoTenant.assinaturas().length, 1)
    })

    await cenario('Gestão SaaS: vê o pedido sem confirmação e o reconcilia sem criar outro', async () => {
      const alvoTenant = await conta({ asaas_customer_id: `cus_saas${n}` })
      asaas.clientes.push({ id: (await alvoTenant.banco()).asaas_customer_id, externalReference: alvoTenant.tenant.id })
      const superadmin = await conta({}, 'SUPER_ADMIN')
      const rota = `/admin/tenants/${alvoTenant.tenant.id}/asaas/subscription`
      asaas.falhas['POST /subscriptions'] = 'perde_resposta'
      await superadmin.api('POST', rota, {})
      limparFalhas()
      const vinculo = await superadmin.api('GET', `/admin/tenants/${alvoTenant.tenant.id}/asaas`)
      assert.equal(vinculo.dados.operacoes[0].estado, 'incerta')
      assert.equal(vinculo.dados.operacoes[0].ativa, true)
      assert.doesNotMatch(JSON.stringify(vinculo.dados.operacoes), /sub_|cus_|asaas\.com/)
      assert.equal((await alvoTenant.api('GET', `/admin/tenants/${alvoTenant.tenant.id}/asaas`)).status, 403)
      assert.equal((await superadmin.api('POST', rota, {})).status, 409)
      const depois = await alvoTenant.banco()
      assert.equal(alvoTenant.assinaturas().length, 1)
      assert.equal(depois.asaas_subscription_id, alvoTenant.assinaturas()[0].id)
      assert.equal(depois.plano_pendente_id, null)
      assert.equal(depois.plano_pendente_payment_id, null)
    })

    // Por último: sobe uma terceira instância em modo produção, ainda contra o simulador local.
    await cenario('produção: só o piloto contrata; bloqueio e credencial inválida não reservam nem chamam', async () => {
      assert.ok(asaas.chamadas.length > 0 && asaas.chamadas.every(x => x.host === 'api-sandbox.asaas.com'))
      // Evento pendente dos cenários acima seria reprocessado pela instância nova.
      await prisma.asaasWebhookEvent.deleteMany({ where: { asaas_event_id: { startsWith: 'pgt03_' } } })

      const piloto = await conta()
      const outro = await conta()
      const pagante = await contaPagante()
      const comCliente = await conta({ asaas_customer_id: `cus_saas${n}` })
      const superadmin = await conta({}, 'SUPER_ADMIN')
      const chave = '$aact_prod_ficticia'
      const token = 'token-producao-ficticio'
      const envProducao: NodeJS.ProcessEnv = {
        ...env, ASAAS_ENV: 'production', ASAAS_PRODUCTION_API_KEY: chave, ASAAS_PRODUCTION_WEBHOOK_TOKEN: token,
        ASAAS_PRODUCTION_CONTRATACAO_LIBERADA: '', ASAAS_PRODUCTION_TENANT_PILOTO: piloto.tenant.id,
      }
      const PROD = instancias.length
      instancias.push(await iniciarInstancia(envProducao))
      asaas.chamadas.length = 0

      const recusado = async (c: Conta, rota: string, corpo: unknown, por = c) => {
        const r = await por.api('POST', rota, corpo, PROD)
        assert.equal(r.status, 503, `${rota}: ${r.texto}`)
        assert.equal(r.dados.codigo, 'CONTRATACAO_NAO_LIBERADA')
        assert.equal((await c.operacoes()).length, 0, rota)
      }
      const todasRecusadas = async () => {
        await recusado(outro, '/billing/assinatura', contratar)
        await recusado(pagante, '/billing/upgrade', { plano_id: maior.id })
        await recusado(comCliente, `/admin/tenants/${comCliente.tenant.id}/asaas/subscription`, {}, superadmin)
        assert.equal(asaas.chamadas.length, 0)
      }

      // Gate geral fechado.
      await todasRecusadas()

      assert.equal((await piloto.api('POST', '/billing/assinatura', contratar, PROD)).status, 201)
      assert.ok(asaas.chamadas.length > 0 && asaas.chamadas.every(x => x.host === 'api.asaas.com' && x.chave === chave))
      assert.equal(piloto.assinaturas().length, 1)
      const cobranca = asaas.cobrancas.find(p => p.subscription === piloto.assinaturas()[0].id)!
      Object.assign(cobranca, { status: 'CONFIRMED', paymentDate: new Date().toISOString().slice(0, 10) })
      const webhook = (tokenEnviado: string) => fetch(`${instancias[PROD].base}/api/webhooks/asaas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': tokenEnviado },
        body: JSON.stringify({ id: `pgt03_prod_${cobranca.id}`, event: 'PAYMENT_CONFIRMED', payment: cobranca }),
      })
      assert.equal((await webhook('token-ficticio')).status, 401, 'token do sandbox')
      assert.equal((await piloto.banco()).status, 'TRIAL')
      assert.equal((await webhook(token)).status, 200)
      const ativo = await piloto.banco()
      assert.deepEqual([ativo.status, ativo.plano_id, ativo.plano_pendente_id], ['ACTIVE', basico.id, null])
      assert.ok(ativo.licenca_fim && ativo.licenca_fim.getTime() > Date.now())

      // Mesmo com o gate geral aberto, chave ou token inválidos recusam.
      for (const invalida of [{ ASAAS_PRODUCTION_API_KEY: 'chave-ficticia' }, { ASAAS_PRODUCTION_WEBHOOK_TOKEN: 'token-ficticio' }]) {
        instancias[PROD].filho.kill()
        instancias[PROD] = await iniciarInstancia({ ...envProducao, ASAAS_PRODUCTION_CONTRATACAO_LIBERADA: 'true', ...invalida })
        asaas.chamadas.length = 0
        await todasRecusadas()
      }
    })
  } finally {
    instancias.forEach(i => i.filho.kill())
    simulador.closeAllConnections()
    simulador.close()
    await prisma.$disconnect()
  }
})
