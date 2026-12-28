// PGT-03B — cancelamento voluntário ponta a ponta: DOIS processos do servidor
// real sobre o mesmo PostgreSQL, falando HTTP com um Asaas simulado (resposta
// perdida, pedido ignorado, pior caso "inativar apaga cobranças em aberto",
// webhooks atrasados). Fora de `npm test`; aplica as migrations no banco.
// SOMENTE PostgreSQL DESCARTÁVEL local (userpulse_pgt03b):
//   npx tsx --test src/services/billingCancelamento.e2e.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import type { AddressInfo } from 'node:net'

const url = process.env.PGT03B_DATABASE_URL ?? 'postgresql://postgres:pgt03b_ficticia@127.0.0.1:55904/userpulse_pgt03b'
const alvo = new URL(url)
const local = alvo.hostname === '127.0.0.1' && alvo.pathname === '/userpulse_pgt03b'
const bancoNoAr = () => new Promise<boolean>(resolve => {
  const s = net.connect(Number(alvo.port), alvo.hostname)
  s.once('connect', () => { s.destroy(); resolve(true) })
  s.once('error', () => resolve(false))
})

// ─── Asaas simulado ────────────────────────────────────────────────────────
// Número = status HTTP devolvido sem aplicar. 'ignora' = 200 sem aplicar.
type Falha = 'perde_resposta' | 'nao_aplica_sem_resposta' | 'ignora' | 400 | 500
const asaas = {
  assinaturas: [] as any[], cobrancas: [] as any[], chamadas: [] as string[],
  falhas: {} as Record<string, Falha | undefined>, // chave: "PUT /subscriptions"
  atrasoEscritaMs: 0, semFim: false, inativarApagaAbertas: false, seq: 0,
}

function iniciarSimulador(): Promise<http.Server> {
  const servidor = http.createServer(async (req, res) => {
    let bruto = ''
    for await (const parte of req) bruto += parte
    const corpo = bruto ? JSON.parse(bruto) : {}
    const u = new URL(req.url!, 'http://x')
    const [, recurso, id] = u.pathname.split('/')
    const chave = `${req.method} /${recurso}`
    asaas.chamadas.push(`${req.method} ${u.pathname}`)
    const falha = asaas.falhas[chave]
    const responder = (status: number, dados: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(dados))
    }
    if (typeof falha === 'number') {
      return responder(falha, { errors: [{ code: falha === 400 ? 'invalid_value' : 'erro', description: 'DETALHE-INTERNO-ASAAS' }] })
    }
    if (falha === 'nao_aplica_sem_resposta') return void req.socket.destroy()
    if (req.method !== 'GET' && asaas.atrasoEscritaMs) await new Promise(r => setTimeout(r, asaas.atrasoEscritaMs))
    const aplica = falha !== 'ignora'
    let saida: unknown = null
    if (recurso === 'subscriptions') {
      const atual = asaas.assinaturas.find(a => a.id === id)
      if (req.method === 'PUT' && atual) {
        if (aplica) {
          Object.assign(atual, corpo)
          if (corpo.status === 'INACTIVE' && asaas.inativarApagaAbertas) {
            for (const c of asaas.cobrancas) if (c.subscription === id && ['PENDING', 'OVERDUE'].includes(c.status)) c.deleted = true
          }
        }
        saida = atual
      } else if (req.method === 'GET') saida = atual
    } else if (recurso === 'payments') {
      const atual = asaas.cobrancas.find(c => c.id === id)
      if (req.method === 'DELETE' && atual && !atual.deleted) {
        if (aplica) atual.deleted = true
        saida = { deleted: true, id }
      } else if (req.method === 'POST' && !id) {
        const nova = { id: `pay_pgt03b_${++asaas.seq}`,status: 'PENDING', paymentDate: null, deleted: false, ...corpo }
        asaas.cobrancas.push(nova)
        saida = nova
      } else if (req.method === 'GET' && id) saida = atual
      else if (req.method === 'PUT') saida = Object.assign(atual, corpo)
      else if (req.method === 'GET') {
        const offset = Number(u.searchParams.get('offset') ?? 0)
        const limit = Number(u.searchParams.get('limit') ?? 10)
        const [assinaturaId, clienteId] = [u.searchParams.get('subscription'), u.searchParams.get('customer')]
        const todas = asaas.cobrancas.filter(c => !c.deleted
          && (assinaturaId ? c.subscription === assinaturaId : c.customer === clienteId))
        saida = {
          object: 'list', totalCount: todas.length,
          hasMore: asaas.semFim || offset + limit < todas.length, data: todas.slice(offset, offset + limit),
        }
      }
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

/** Dia civil (Brasília) deslocado de hoje, como o provedor devolve. */
const dia = (desloca: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
  .format(new Date(Date.now() + desloca * 86_400_000))

test('cancelamento voluntário: período pago preservado, débito intocado, sem cobrança nova', { timeout: 500_000 }, async t => {
  if (!local || !(await bancoNoAr())) return t.skip('PostgreSQL descartável userpulse_pgt03b em 127.0.0.1 ausente')

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.join(__dirname, '../..'), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
  })
  const simulador = await iniciarSimulador()
  const env: NodeJS.ProcessEnv = {
    ...process.env, DATABASE_URL: url, PORT: '0', ADMIN_JWT_SECRET: 'segredo-ficticio-pgt03b',
    ASAAS_ENV: 'sandbox', ASAAS_API_KEY: 'chave-ficticia', ASAAS_WEBHOOK_TOKEN: 'token-ficticio', ASAAS_TIMEOUT_MS: '1500',
    PGT03_ASAAS_SIMULADO: `http://127.0.0.1:${(simulador.address() as AddressInfo).port}`,
  }
  Object.assign(process.env, { DATABASE_URL: url, ADMIN_JWT_SECRET: env.ADMIN_JWT_SECRET })
  const { default: prisma } = await import('../lib/prisma')
  const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')
  const limparBanco = async () => {
    await prisma.asaasWebhookEvent.deleteMany({ where: { asaas_event_id: { startsWith: 'pgt03b_' } } })
    await prisma.adminUser.deleteMany({ where: { email: { endsWith: '@pgt03b.invalid' } } })
    // O scheduler real de alertas grava linhas para o tenant fictício em trial.
    await prisma.trialEmailAlerta.deleteMany({ where: { tenant: { slug: { startsWith: 'pgt03b-' } } } })
    await prisma.tenant.deleteMany({ where: { slug: { startsWith: 'pgt03b-' } } })
    await prisma.plano.deleteMany({ where: { slug: { startsWith: 'pgt03b-' } } })
  }
  // Antes das instâncias: o scheduler de trial delas gravaria durante a limpeza.
  await limparBanco().catch(erro => {
    simulador.close()
    throw erro
  })
  const instancias = await Promise.all([iniciarInstancia(env), iniciarInstancia(env)])
  const criarPlano = (slug: string, valor: number, nivel: number) => prisma.plano.create({
    data: { nome: slug, slug, nivel, asaas_subscription_value: valor, asaas_billing_cycle: 'MONTHLY' },
  })
  const basico = await criarPlano('pgt03b-basico', 100, 1)
  const mini = await criarPlano('pgt03b-mini', 50, 0)
  const maior = await criarPlano('pgt03b-maior', 300, 2)

  let n = 0
  let eventos = 0
  async function conta(extra: Record<string, unknown> = {}, opcoes: { diasPagos?: number; role?: 'ADMIN' | 'EDITOR' | 'VIEWER' } = {}) {
    const k = ++n
    // IDs com prefixo próprio: o webhook acha o tenant por eles e o banco pode
    // ter resíduos de outras suítes (o PGT-03A usa cus_N/sub_N).
    const cus = `cus_pgt03b_${k}`
    const sub = `sub_pgt03b_${k}`
    const fim = dia(opcoes.diasPagos ?? 20)
    const role = opcoes.role ?? 'ADMIN'
    const tenant = await prisma.tenant.create({
      data: {
        nome: `PGT03B ${k}`, slug: `pgt03b-${k}`, status: 'ACTIVE', plano_id: basico.id, licenca_fim: new Date(fim),
        proxima_cobranca: new Date(fim), asaas_customer_id: cus, asaas_subscription_id: sub, asaas_status: 'ACTIVE',
        valor_assinatura_atual: 100, ...extra,
      },
    })
    const usuario = await prisma.adminUser.create({
      data: { nome: 'Fictício', email: `u${k}@pgt03b.invalid`, role, tenant_id: tenant.id, password_hash: 'x' },
    })
    const cookie = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: usuario.id, email: usuario.email, role })}`
    const api = async (metodo: string, rota: string, corpo?: unknown, instancia = 0) => {
      const r = await fetch(`${instancias[instancia].base}/api${rota}`, {
        method: metodo, headers: { cookie, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined,
      })
      const texto = await r.text()
      assert.doesNotMatch(texto, /DETALHE-INTERNO|Asaas respondeu|fetch failed|aborted/i)
      let dados: any = null
      try { dados = JSON.parse(texto) } catch { dados = texto }
      return { status: r.status, dados }
    }
    asaas.assinaturas.push({ id: sub, customer: cus, status: 'ACTIVE', value: 100, cycle: 'MONTHLY', nextDueDate: fim })
    const cobranca = (status: string, dueDate: string, dados: Record<string, unknown> = {}) => {
      const c = { id: `pay_pgt03b_${++asaas.seq}`, customer: cus, subscription: sub, status, dueDate, value: 100, paymentDate: null, deleted: false, ...dados }
      asaas.cobrancas.push(c)
      return c
    }
    // Como em produção: a licença termina um ciclo depois do vencimento pago.
    const anterior = new Date(fim)
    anterior.setUTCMonth(anterior.getUTCMonth() - 1)
    const paga = cobranca('RECEIVED', anterior.toISOString().slice(0, 10))
    const futura = cobranca('PENDING', fim)
    const banco = () => prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } })
    const operacoes = () => prisma.operacaoCobranca.findMany({ where: { tenant_id: tenant.id }, orderBy: { criado_em: 'asc' } })
    const assinatura = () => asaas.assinaturas.find(a => a.id === sub)
    const cancelar = (instancia = 0, corpo: unknown = { confirmar: true }) => api('POST', '/billing/cancelamento', corpo, instancia)
    const verificar = async (instancia = 1) => (await api('POST', '/billing/cancelamento/verificar', {}, instancia)).dados
    const webhook = async (event: string, dados: Record<string, unknown>) => {
      const r = await fetch(`${instancias[1].base}/api/webhooks/asaas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': 'token-ficticio' },
        body: JSON.stringify({ id: `pgt03b_${process.pid}_${++eventos}`, event, ...dados }),
      })
      assert.equal(r.status, 200, await r.clone().text())
      return r.json()
    }
    const assinaturaEncerrada = (event = 'SUBSCRIPTION_INACTIVATED') => webhook(event, { subscription: { id: sub, customer: cus } })
    const pago = (c: { id: string; dueDate: string }) => webhook('PAYMENT_CONFIRMED', {
      payment: { id: c.id, customer: cus, subscription: sub, status: 'CONFIRMED', dueDate: c.dueDate, paymentDate: dia(0) },
    })
    return { tenant, sub, cus, fim, paga, futura, cobranca, api, banco, operacoes, assinatura, cancelar, verificar, assinaturaEncerrada, pago, webhook }
  }

  const escritas = () => asaas.chamadas.filter(c => !c.startsWith('GET'))
  const limpar = () => Object.assign(asaas, { falhas: {}, atrasoEscritaMs: 0, semFim: false, inativarApagaAbertas: false, chamadas: [] })
  const cenario = async (nome: string, fn: () => Promise<void>) => { limpar(); await t.test(nome, fn) }
  type Conta = Awaited<ReturnType<typeof conta>>
  const naoCancelou = async (c: Conta) => {
    const b = await c.banco()
    assert.equal(b.cancelamento_confirmado_em, null)
    assert.equal(b.status, 'ACTIVE')
  }
  /** Nada foi escrito no provedor e nada ficou registrado como cancelamento. */
  const intocado = async (c: Conta) => {
    await naoCancelou(c)
    assert.equal((await c.banco()).cancelamento_solicitado_em, null)
    assert.deepEqual(escritas(), [])
    assert.equal(c.futura.deleted, false)
    assert.equal(c.assinatura().status, 'ACTIVE')
  }

  try {
    await cenario('controle (comportamento anterior): sem pedido do cliente, inativação suspende', async () => {
      const c = await conta()
      await c.assinaturaEncerrada()
      assert.equal((await c.banco()).status, 'SUSPENDED')
    })

    await cenario('caminho feliz: encerra renovação, mantém período pago, plano e preço', async () => {
      const c = await conta()
      const antes = await c.banco()
      const avulsa = c.cobranca('OVERDUE', dia(-3), { subscription: null })
      const r = await c.cancelar()
      assert.equal(r.status, 200, JSON.stringify(r.dados))
      assert.equal(r.dados.situacao, 'confirmado')
      assert.equal(r.dados.acessoAte.slice(0, 10), c.fim)
      assert.deepEqual(escritas(), [`PUT /subscriptions/${c.sub}`, `DELETE /payments/${c.futura.id}`])
      assert.equal(c.assinatura().status, 'INACTIVE')
      assert.deepEqual([c.paga.deleted, avulsa.deleted], [false, false], 'histórico e débito avulso preservados')
      const b = await c.banco()
      assert.deepEqual(
        [b.status, b.plano_id, b.licenca_fim, b.valor_assinatura_atual?.toString(), b.asaas_subscription_id],
        [antes.status, antes.plano_id, antes.licenca_fim, '100', c.sub],
      )
      assert.ok(b.cancelamento_confirmado_em && b.proxima_cobranca === null)
      assert.deepEqual((await c.operacoes()).map(o => [o.escopo, o.estado, o.ativa]), [['CANCELAMENTO', 'CONCLUIDA', null]])
      const tela = (await c.api('GET', '/billing/situacao')).dados
      assert.equal(tela.cancelamento.situacao, 'confirmado')
      assert.equal(tela.proximaCobranca, null)
      assert.equal(tela.situacaoComercial, 'licenca_ativa')
      assert.equal((await c.api('GET', '/campanhas')).status, 200)
      // Repetir o pedido não escreve de novo.
      asaas.chamadas = []
      assert.equal((await c.cancelar(1)).dados.situacao, 'confirmado')
      assert.deepEqual(escritas(), [])
    })

    await cenario('pior caso do provedor (inativar apaga as abertas): não havia débito a perder', async () => {
      const c = await conta()
      asaas.inativarApagaAbertas = true
      assert.equal((await c.cancelar()).dados.situacao, 'confirmado')
      assert.equal(c.paga.deleted, false)
    })

    await cenario('sem confirmação explícita, sem sessão ou sem papel ADMIN: nada acontece', async () => {
      const c = await conta()
      assert.equal((await c.cancelar(0, {})).status, 400)
      assert.equal((await c.cancelar(0, { confirmar: 'true' })).status, 400)
      for (const rota of ['/billing/cancelamento', '/billing/cancelamento/verificar']) {
        const semSessao = await fetch(`${instancias[0].base}/api${rota}`, { method: 'POST' })
        assert.equal(semSessao.status, 401)
        for (const role of ['EDITOR', 'VIEWER'] as const) {
          const outro = await conta({}, { role })
          assert.equal((await outro.api('POST', rota, { confirmar: true })).status, 403)
        }
      }
      await intocado(c)
    })

    await cenario('isolamento: corpo com outro tenant é ignorado', async () => {
      const [a, b] = [await conta(), await conta()]
      const r = await a.cancelar(0, { confirmar: true, tenant_id: b.tenant.id, asaas_subscription_id: b.sub })
      assert.equal(r.dados.situacao, 'confirmado')
      assert.equal((await b.banco()).cancelamento_solicitado_em, null)
      assert.equal(b.assinatura().status, 'ACTIVE')
      assert.equal(b.futura.deleted, false)
      assert.equal((await b.verificar()).situacao, 'nenhum')
    })

    await cenario('concorrência em dois processos: uma operação, uma inativação', async () => {
      const c = await conta()
      asaas.atrasoEscritaMs = 500
      const respostas = await Promise.all([0, 1, 0, 1, 0, 1].map(i => c.cancelar(i)))
      assert.ok(respostas.every(r => r.status === 200), JSON.stringify(respostas.map(r => r.dados)))
      assert.ok(respostas.every(r => ['processando', 'confirmado'].includes(r.dados.situacao)))
      assert.equal(escritas().filter(x => x.startsWith('PUT')).length, 1)
      assert.equal(escritas().filter(x => x.startsWith('DELETE')).length, 1)
      assert.equal((await c.operacoes()).length, 1)
      assert.equal((await c.verificar()).situacao, 'confirmado')
    })

    await cenario('resposta perdida (aplicada): incerto até outro processo comprovar', async () => {
      const c = await conta()
      asaas.falhas['PUT /subscriptions'] = 'perde_resposta'
      assert.equal((await c.cancelar()).dados.situacao, 'incerta')
      await naoCancelou(c)
      assert.equal((await c.api('GET', '/billing/situacao')).dados.cancelamento.situacao, 'incerta')
      // Eco do provedor durante a incerteza não suspende nem confirma.
      await c.assinaturaEncerrada()
      await naoCancelou(c)
      asaas.falhas = {}
      assert.equal((await c.verificar()).situacao, 'confirmado')
      assert.equal(escritas().filter(x => x.startsWith('PUT')).length, 1)
      assert.ok(escritas().every(x => !x.startsWith('POST')), 'nenhuma cobrança criada')
    })

    for (const falha of ['nao_aplica_sem_resposta', 500, 'ignora'] as const) {
      await cenario(`provedor sem aplicar (${falha}): nunca confirma; verificar reenvia com segurança`, async () => {
        const c = await conta()
        asaas.falhas['PUT /subscriptions'] = falha
        assert.equal((await c.cancelar()).dados.situacao, 'incerta')
        assert.equal((await c.verificar()).situacao, 'incerta')
        await naoCancelou(c)
        assert.equal(c.futura.deleted, false)
        asaas.falhas = {}
        assert.equal((await c.verificar()).situacao, 'confirmado')
        assert.equal(c.futura.deleted, true)
      })
    }

    await cenario('falha ao remover a cobrança futura: perdida confirma, não aplicada fica incerta', async () => {
      const perdida = await conta()
      asaas.falhas['DELETE /payments'] = 'perde_resposta'
      assert.equal((await perdida.cancelar()).dados.situacao, 'confirmado')
      const recusada = await conta()
      asaas.falhas['DELETE /payments'] = 500
      assert.equal((await recusada.cancelar()).dados.situacao, 'incerta')
      await naoCancelou(recusada)
      asaas.falhas = {}
      assert.equal((await recusada.verificar()).situacao, 'confirmado')
      assert.equal(recusada.futura.deleted, true)
    })

    await cenario('recusa inequívoca e provedor fora do ar antes de escrever: nada registrado', async () => {
      const recusado = await conta()
      asaas.falhas['PUT /subscriptions'] = 400
      assert.equal((await recusado.cancelar()).status, 502)
      assert.equal((await recusado.banco()).cancelamento_solicitado_em, null)
      assert.deepEqual((await recusado.operacoes()).map(o => [o.estado, o.ativa]), [['REJEITADA', null]])
      limpar()
      const fora = await conta()
      asaas.falhas['GET /payments'] = 500
      assert.equal((await fora.cancelar()).status, 502)
      await intocado(fora)
    })

    const foto = (c: { status: string; dueDate: string; value: number; deleted: boolean }) =>
      [c.status, c.dueDate, c.value, c.deleted]

    for (const [status, vence] of [['OVERDUE', -40], ['PENDING', -1]] as const) {
      await cenario(`dívida antiga (${status}) + renovação futura: cancela, preserva e deixa pagar`, async () => {
        const c = await conta()
        const debito = c.cobranca(status, dia(vence))
        const antes = foto(debito)
        const r = await c.cancelar()
        assert.equal(r.dados.situacao, 'confirmado', JSON.stringify(r.dados))
        assert.deepEqual(foto(debito), antes, 'saldo, status e vencimento intactos')
        assert.equal(c.futura.deleted, true)
        assert.deepEqual(escritas(), [`PUT /subscriptions/${c.sub}`, `DELETE /payments/${c.futura.id}`])
        const tela = (await c.api('GET', '/billing/situacao')).dados
        assert.deepEqual(tela.cobrancasEmAberto.map((x: { id: string }) => x.id), [debito.id])
        const pagar = await c.api('POST', `/billing/cobrancas/${debito.id}/pagar`, { forma_pagamento: 'PIX' })
        assert.equal(pagar.status, 200, JSON.stringify(pagar.dados))
      })
    }

    for (const [nome, status, extra] of [
      ['análise de risco', 'AWAITING_RISK_ANALYSIS', {}], ['chargeback', 'CHARGEBACK_REQUESTED', {}],
      ['negativação', 'DUNNING_REQUESTED', {}], ['aberta com data de pagamento', 'PENDING', { paymentDate: dia(-2) }],
    ] as const) {
      await cenario(`cobrança indefinida (${nome}): bloqueia sem tocar no provedor`, async () => {
        const c = await conta()
        const cobranca = c.cobranca(status, dia(-5), extra)
        const r = await c.cancelar()
        assert.equal(r.status, 409)
        assert.equal(r.dados.codigo, 'COBRANCA_INDEFINIDA')
        assert.equal(cobranca.deleted, false)
        await intocado(c)
      })
    }

    for (const falha of ['perde_resposta', 'nao_aplica_sem_resposta', 500] as const) {
      await cenario(`dívida com falha do provedor (${falha}): retentativa confirma preservando`, async () => {
        const c = await conta()
        const debito = c.cobranca('OVERDUE', dia(-40))
        const antes = foto(debito)
        asaas.falhas['PUT /subscriptions'] = falha
        assert.equal((await c.cancelar()).dados.situacao, 'incerta')
        await naoCancelou(c)
        asaas.falhas = {}
        assert.equal((await c.verificar()).situacao, 'confirmado')
        assert.deepEqual(foto(debito), antes)
      })
    }

    for (const respostaPerdida of [false, true]) {
      await cenario(`provedor apaga a dívida${respostaPerdida ? ' e a resposta se perde' : ''}: nunca confirma`, async () => {
        const c = await conta()
        const debito = c.cobranca('OVERDUE', dia(-40))
        asaas.inativarApagaAbertas = true
        if (respostaPerdida) asaas.falhas['PUT /subscriptions'] = 'perde_resposta'
        assert.equal((await c.cancelar()).dados.situacao, respostaPerdida ? 'incerta' : 'conferencia')
        assert.equal(debito.deleted, true, 'o simulador apagou de fato')
        asaas.falhas = {}
        // Outro processo, já sem ver a dívida: o retrato gravado impede o falso sucesso.
        for (const instancia of [1, 0]) assert.equal((await c.verificar(instancia)).situacao, 'conferencia')
        await c.assinaturaEncerrada('SUBSCRIPTION_DELETED')
        await naoCancelou(c)
        assert.ok(!escritas().some(x => !x.startsWith('PUT')), 'nada excluído nem criado por nós')
        assert.deepEqual((await c.operacoes()).map(o => [o.estado, o.ativa]), [['CONFERENCIA', true]])
      })
    }

    await cenario('dívida alterada no provedor durante o pedido: fica em conferência', async () => {
      const c = await conta()
      const debito = c.cobranca('OVERDUE', dia(-40))
      asaas.falhas['PUT /subscriptions'] = 'perde_resposta'
      await c.cancelar()
      asaas.falhas = {}
      debito.value = 1
      assert.equal((await c.verificar()).situacao, 'conferencia')
      await naoCancelou(c)
    })

    await cenario('pagamento ainda não refletido na licença e lista truncada: bloqueiam', async () => {
      const transito = await conta()
      transito.futura.status = 'CONFIRMED'
      const r = await transito.cancelar()
      assert.equal(r.dados.codigo, 'PAGAMENTO_EM_CONFIRMACAO')
      await intocado(transito)
      limpar()
      const truncada = await conta()
      asaas.semFim = true
      assert.equal((await truncada.cancelar()).status, 409)
      await intocado(truncada)
    })

    await cenario('histórico longo é paginado e a cobrança além da 1ª página é vista', async () => {
      const c = await conta()
      for (let i = 0; i < 130; i++) c.cobranca('RECEIVED', dia(-400 - i))
      const antiga = c.cobranca('AWAITING_RISK_ANALYSIS', dia(-900))
      assert.equal((await c.cancelar()).dados.codigo, 'COBRANCA_INDEFINIDA')
      antiga.status = 'OVERDUE'
      assert.equal((await c.cancelar()).dados.situacao, 'confirmado')
      assert.equal(antiga.deleted, false)
    })

    await cenario('situações sem política definida ficam com o suporte', async () => {
      const casos: [string, Record<string, unknown>, number?][] = [
        ['trial', { status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) }],
        ['suspenso', { status: 'SUSPENDED' }],
        ['cancelado pelo admin', { status: 'CANCELED' }],
        ['período vencido', {}, -2],
        ['upgrade pendente', { plano_pendente_id: maior.id }],
        ['downgrade agendado', { plano_downgrade_id: mini.id }],
      ]
      for (const [nome, extra, diasPagos] of casos) {
        limpar()
        const c = await conta(extra, { diasPagos })
        const r = await c.cancelar()
        assert.ok(r.status === 403 || r.status === 409, `${nome}: ${r.status}`)
        assert.equal((await c.banco()).cancelamento_solicitado_em, null, nome)
        assert.deepEqual(escritas(), [], nome)
      }
      const aberta = await conta()
      await prisma.operacaoCobranca.create({ data: { tenant_id: aberta.tenant.id, escopo: 'UPGRADE', plano_id: maior.id } })
      assert.equal((await aberta.cancelar()).status, 409)
    })

    await cenario('cancelado não troca de plano nem paga ciclo não adquirido', async () => {
      const c = await conta()
      asaas.falhas['PUT /subscriptions'] = 500
      await c.cancelar()
      asaas.falhas = {}
      assert.equal((await c.api('POST', `/billing/cobrancas/${c.futura.id}/pagar`, { forma_pagamento: 'PIX' })).status, 409)
      assert.deepEqual((await c.api('GET', '/billing/situacao')).dados.cobrancasEmAberto, [], 'não oferece o que seria recusado')
      for (const rota of [`/billing/upgrade/preview?plano_id=${maior.id}`, `/billing/downgrade/preview?plano_id=${mini.id}`]) {
        assert.equal((await c.api('GET', rota)).status, 409, rota)
      }
      assert.equal((await c.api('POST', '/billing/upgrade', { plano_id: maior.id })).status, 409)
      assert.equal((await c.api('POST', '/billing/downgrade', { plano_id: mini.id })).status, 409)
      assert.ok(!escritas().some(x => x.startsWith('POST')))
    })

    await cenario('corrida cancelamento x downgrade/upgrade: nunca os dois', async () => {
      for (let i = 0; i < 4; i++) {
        const c = await conta()
        const [cancelamento, troca] = await Promise.all([
          c.cancelar(0),
          i % 2 ? c.api('POST', '/billing/upgrade', { plano_id: maior.id }, 1) : c.api('POST', '/billing/downgrade', { plano_id: mini.id }, 1),
        ])
        const b = await c.banco()
        const trocou = Boolean(b.plano_downgrade_id || b.plano_pendente_id)
        assert.ok(!(trocou && b.cancelamento_solicitado_em), `corrida ${i}: ${JSON.stringify([cancelamento.dados, troca.dados])}`)
      }
    })

    await cenario('webhooks atrasados não suspendem, não religam a renovação nem retrocedem', async () => {
      const c = await conta()
      await c.cancelar()
      asaas.chamadas = []
      await c.assinaturaEncerrada('SUBSCRIPTION_DELETED')
      await c.assinaturaEncerrada('SUBSCRIPTION_INACTIVATED')
      await c.webhook('PAYMENT_OVERDUE', { payment: { id: c.futura.id, customer: c.cus, subscription: c.sub, status: 'OVERDUE' } })
      await c.pago(c.paga) // reentrega do ciclo anterior
      let b = await c.banco()
      assert.deepEqual([b.status, b.licenca_fim?.toISOString().slice(0, 10), b.proxima_cobranca, b.asaas_status], ['ACTIVE', c.fim, null, 'INACTIVE'])
      assert.deepEqual(escritas(), [], 'webhook não escreve no provedor')
    })

    /** Tudo o que um pagamento tardio não pode mexer sem período adquirido. */
    const situacaoFinal = async (c: Conta) => {
      const b = await c.banco()
      return {
        status: b.status, licenca_fim: b.licenca_fim?.toISOString().slice(0, 10), proxima_cobranca: b.proxima_cobranca,
        asaas_status: b.asaas_status, confirmado: Boolean(b.cancelamento_confirmado_em),
        operacoes: (await c.operacoes()).map(o => [o.escopo, o.estado, o.ativa]),
      }
    }
    const cancelada = (c: Conta, licenca = c.fim) => ({
      status: 'ACTIVE', licenca_fim: licenca, proxima_cobranca: null, asaas_status: 'INACTIVE', confirmado: true,
      operacoes: [['CANCELAMENTO', 'CONCLUIDA', null]],
    })
    const evento = (id: string) => prisma.asaasWebhookEvent.findUniqueOrThrow({ where: { asaas_event_id: id } })
    type Cobranca = { id: string; dueDate: string; subscription?: string | null }
    /** Confirmação com id de evento e datas escolhidos (para reenvio e ordem). */
    const confirmacao = (c: Conta, cobranca: Cobranca, id: string, datas: Record<string, unknown>, event = 'PAYMENT_CONFIRMED') =>
      c.webhook(event, {
        id,
        payment: { id: cobranca.id, customer: c.cus, subscription: cobranca.subscription ?? null, status: 'CONFIRMED', dueDate: cobranca.dueDate, ...datas },
      })

    for (const [status, vence] of [['OVERDUE', -40], ['PENDING', -1]] as const) {
      await cenario(`pagar débito anterior (${status}) depois de cancelar não renova nem religa`, async () => {
        const c = await conta()
        const debito = c.cobranca(status, dia(vence))
        assert.equal((await c.cancelar()).dados.situacao, 'confirmado')
        asaas.chamadas = []
        const id = `pgt03b_debito_${c.tenant.id}`
        await confirmacao(c, debito, id, { paymentDate: dia(0) })
        assert.deepEqual(await situacaoFinal(c), cancelada(c))
        // Reenvio do mesmo evento, RECEIVED depois, fora de ordem e nova entrega.
        assert.equal((await confirmacao(c, debito, id, { paymentDate: dia(0) }) as { duplicado?: boolean }).duplicado, true)
        await confirmacao(c, debito, `${id}_r`, { paymentDate: dia(1) }, 'PAYMENT_RECEIVED')
        await c.assinaturaEncerrada('SUBSCRIPTION_DELETED')
        await c.pago(c.paga)
        await confirmacao(c, debito, `${id}_2`, { paymentDate: dia(0) })
        assert.deepEqual(await situacaoFinal(c), cancelada(c))
        assert.equal((await evento(id)).erro, null, 'quitar débito é esperado, sem alerta')
        assert.deepEqual(escritas(), [])
      })
    }

    await cenario('débito pago com data retroativa continua sem renovar (retrato do cancelamento)', async () => {
      const c = await conta()
      const debito = c.cobranca('OVERDUE', dia(-1))
      await c.cancelar()
      const id = `pgt03b_retro_${c.tenant.id}`
      await confirmacao(c, debito, id, { paymentDate: dia(-1) })
      assert.deepEqual(await situacaoFinal(c), cancelada(c))
      assert.match((await evento(id)).erro ?? '', /suporte/i)
    })

    await cenario('período adquirido antes de cancelar: confirmação tardia vale o período real, sem retroceder', async () => {
      const c = await conta({}, { diasPagos: 5 })
      // Paga antes do pedido, com o webhook ainda por chegar.
      const adquirida = c.cobranca('RECEIVED', dia(-3), { paymentDate: dia(-2) })
      assert.equal((await c.cancelar()).dados.situacao, 'confirmado')
      const esperado = new Date(adquirida.dueDate)
      esperado.setUTCMonth(esperado.getUTCMonth() + 1)
      const id = `pgt03b_tardia_${c.tenant.id}`
      await confirmacao(c, adquirida, id, { paymentDate: dia(-2) })
      const fim = esperado.toISOString().slice(0, 10)
      assert.deepEqual(await situacaoFinal(c), cancelada(c, fim))
      await confirmacao(c, adquirida, id, { paymentDate: dia(-2) })
      // Cartão: o repasse vem depois, mas o cliente pagou antes do pedido.
      await confirmacao(c, adquirida, `${id}_r`, { paymentDate: dia(3), clientPaymentDate: dia(-2) }, 'PAYMENT_RECEIVED')
      await c.pago(c.paga)
      assert.deepEqual(await situacaoFinal(c), cancelada(c, fim))
      assert.equal((await evento(`${id}_r`)).erro, null)
    })

    for (const [nome, datas] of [
      ['paga depois', { paymentDate: dia(1) }], ['paga no dia do pedido', { paymentDate: dia(0) }], ['sem data de pagamento', {}],
    ] as const) {
      await cenario(`renovação removida e ${nome}: não estende, registra para o suporte`, async () => {
        const c = await conta()
        await c.cancelar()
        asaas.chamadas = []
        const id = `pgt03b_indevida_${c.tenant.id}`
        await confirmacao(c, c.futura, id, datas)
        await confirmacao(c, c.futura, id, datas)
        await confirmacao(c, c.futura, `${id}_r`, datas, 'PAYMENT_RECEIVED')
        assert.deepEqual(await situacaoFinal(c), cancelada(c))
        const registro = await evento(id)
        assert.equal(registro.processado, true)
        assert.match(registro.erro ?? '', /licença não estendida.*suporte/i)
        assert.deepEqual(escritas(), [], 'sem reembolso nem escrita no provedor')
      })
    }

    await cenario('com cancelamento ainda incerto, débito e avulsa antigos não renovam', async () => {
      const c = await conta()
      const debito = c.cobranca('OVERDUE', dia(-1))
      const avulsa = c.cobranca('OVERDUE', dia(-1), { subscription: null })
      asaas.falhas['PUT /subscriptions'] = 500
      assert.equal((await c.cancelar()).dados.situacao, 'incerta')
      const antes = await situacaoFinal(c)
      await confirmacao(c, debito, `pgt03b_inc_${debito.id}`, { paymentDate: dia(0) })
      await confirmacao(c, avulsa, `pgt03b_inc_${avulsa.id}`, { paymentDate: dia(0) })
      assert.deepEqual(await situacaoFinal(c), antes)
      debito.status = 'RECEIVED'
      asaas.falhas = {}
      assert.equal((await c.verificar()).situacao, 'confirmado')
      assert.deepEqual(await situacaoFinal(c), cancelada(c))
    })

    await cenario('suspensão administrativa posterior continua valendo contra pagamento tardio', async () => {
      const c = await conta()
      await c.cancelar()
      await prisma.tenant.update({ where: { id: c.tenant.id }, data: { status: 'SUSPENDED' } })
      await c.pago(c.futura)
      assert.equal((await c.banco()).status, 'SUSPENDED')
    })

    await cenario('acesso termina no fim do dia pago, sem tolerância de inadimplência', async () => {
      const c = await conta()
      await c.cancelar()
      const licenca = (d: string) => prisma.tenant.update({ where: { id: c.tenant.id }, data: { licenca_fim: new Date(d) } })
      await licenca(dia(0))
      assert.equal((await c.api('GET', '/campanhas')).status, 200, 'último dia pago')
      await licenca(dia(-1))
      const encerrada = await c.api('GET', '/campanhas')
      assert.deepEqual([encerrada.status, encerrada.dados.codigo], [403, 'ASSINATURA_ENCERRADA'])
      assert.equal((await c.api('GET', '/billing/situacao')).status, 200, 'Minha Assinatura continua acessível')
      // Inadimplente (sem cancelamento) mantém a tolerância de sempre.
      const atrasado = await conta({}, { diasPagos: -2 })
      assert.equal((await atrasado.api('GET', '/campanhas')).status, 200)
    })
    await cenario('regressão PGT-02/03A: sem cancelamento, upgrade concorrente e renovação seguem iguais', async () => {
      const c = await conta()
      asaas.atrasoEscritaMs = 300
      const respostas = await Promise.all([0, 1, 0, 1].map(i => c.api('POST', '/billing/upgrade', { plano_id: maior.id }, i)))
      assert.equal(respostas.filter(r => r.status === 201).length, 1, JSON.stringify(respostas.map(r => r.dados)))
      const avulsas = asaas.cobrancas.filter(x => x.customer === c.cus && !x.subscription)
      assert.equal(avulsas.length, 1, 'uma única cobrança de upgrade')
      asaas.atrasoEscritaMs = 0
      // Renovação confirmada: licença avança; upgrade continua aguardando a cobrança certa.
      await c.pago(c.futura)
      const b = await c.banco()
      assert.ok(b.licenca_fim!.toISOString().slice(0, 10) > c.fim)
      assert.ok(b.proxima_cobranca! > new Date(c.fim))
      assert.deepEqual([b.plano_id, b.plano_pendente_id], [basico.id, maior.id])
      // Com upgrade pendente o cancelamento é recusado sem efeito.
      asaas.chamadas = []
      assert.equal((await c.cancelar()).status, 409)
      assert.deepEqual(escritas(), [])
    })
  } finally {
    instancias.forEach(i => i.filho.kill())
    simulador.close()
    await prisma.$disconnect()
  }
})
