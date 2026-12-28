// PGT-02 — ponta a ponta: sobe o servidor REAL (src/index.ts), fala com ele por
// HTTP (webhook com token, login, Gestão SaaS) e espera o scheduler real de
// 60 s. Só o Asaas é simulado; qualquer outro host externo falha.
// Fora de `npm test`. PostgreSQL DESCARTÁVEL local, banco userpulse_pgt02:
//   PGT02_DATABASE_URL=... npx tsx --test src/services/asaasWebhook.e2e.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const url = process.env.PGT02_DATABASE_URL ?? ''
const alvo = url ? new URL(url) : null
const habilitado = alvo?.hostname === '127.0.0.1' && /^\/userpulse_pgt0(2|3b)$/.test(alvo.pathname)

test('webhook → vínculo pela Gestão SaaS → scheduler real → histórico visível; legado intocado', {
  skip: habilitado ? false : 'PGT02_DATABASE_URL local (userpulse_pgt02) ausente', timeout: 120_000,
}, async () => {
  Object.assign(process.env, {
    DATABASE_URL: url, PORT: '0', ADMIN_JWT_SECRET: 'segredo-ficticio-pgt02',
    ASAAS_ENV: 'sandbox', ASAAS_API_KEY: 'chave-ficticia', ASAAS_WEBHOOK_TOKEN: 'token-ficticio',
  })

  const fetchReal = globalThis.fetch
  let asaasForaDoAr = false
  globalThis.fetch = (async (entrada: any, init?: RequestInit) => {
    const destino = new URL(String(entrada))
    if (destino.hostname === '127.0.0.1') return fetchReal(entrada, init)
    assert.equal(destino.hostname, 'api-sandbox.asaas.com')
    if (asaasForaDoAr) return new Response('{"errors":"simulado"}', { status: 500 })
    // PGT-03A — antes de criar, a Gestão SaaS lista o que o cliente já tem.
    if ((init?.method ?? 'GET') === 'GET' && destino.pathname === '/v3/subscriptions') {
      return new Response(JSON.stringify({ data: [], hasMore: false }), { status: 200 })
    }
    return new Response(JSON.stringify({ id: 'sub_e2e', status: 'ACTIVE', nextDueDate: '2030-02-10' }), { status: 200 })
  }) as typeof fetch

  // Os timers do servidor não podem impedir o processo de teste de terminar.
  const setIntervalReal = globalThis.setInterval
  globalThis.setInterval = ((fn: () => void, ms: number) => setIntervalReal(fn, ms).unref()) as typeof setInterval

  const { default: prisma } = await import('../lib/prisma')
  const bcrypt = (await import('bcryptjs')).default

  await prisma.asaasWebhookEvent.deleteMany({ where: { asaas_event_id: { startsWith: 'e2e_' } } })
  await prisma.adminUser.deleteMany({ where: { email: 'super@pgt02.invalid' } })
  await prisma.tenant.deleteMany({ where: { slug: { startsWith: 'e2e-' } } })
  await prisma.plano.deleteMany({ where: { slug: { startsWith: 'e2e-' } } })
  const [plano, maior] = await Promise.all([['e2e-a', 100], ['e2e-b', 200]].map(([slug, valor]) => prisma.plano.create({
    data: { nome: String(slug), slug: String(slug), asaas_subscription_value: Number(valor), asaas_billing_cycle: 'MONTHLY' },
  })))
  const plataforma = await prisma.tenant.create({ data: { nome: 'E2E plataforma', slug: 'e2e-plataforma', status: 'ACTIVE' } })
  await prisma.adminUser.create({
    data: {
      nome: 'Super fictício', email: 'super@pgt02.invalid', role: 'SUPER_ADMIN', tenant_id: plataforma.id,
      password_hash: await bcrypt.hash('senha-ficticia-pgt02', 10),
    },
  })
  const cliente = await prisma.tenant.create({
    data: { nome: 'E2E cliente', slug: 'e2e-cliente', status: 'TRIAL', plano_id: plano.id, asaas_customer_id: 'cus_e2e' },
  })
  const falho = await prisma.tenant.create({
    data: {
      nome: 'E2E falha', slug: 'e2e-falha', status: 'ACTIVE', plano_id: plano.id, plano_pendente_id: maior.id,
      asaas_customer_id: 'cus_e2f', asaas_subscription_id: 'sub_e2f', asaas_status: 'ACTIVE',
    },
  })
  // Linhas anteriores à migration, quando o banco veio de um upgrade semeado.
  const legadosAntes = await prisma.asaasWebhookEvent.findMany({ where: { id: { startsWith: 'legado-' } }, orderBy: { id: 'asc' } })

  let servidor!: http.Server
  const listen = http.Server.prototype.listen
  http.Server.prototype.listen = function (this: http.Server, ...args: any[]) {
    servidor = this
    return (listen as any).apply(this, args)
  } as any
  await import('../index') // boot real: roda a primeira varredura
  if (!servidor.listening) await new Promise(r => servidor.once('listening', r))
  const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`

  const webhook = (id: string, sufixo: string, token = 'token-ficticio') => fetch(`${base}/api/webhooks/asaas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'asaas-access-token': token },
    body: JSON.stringify({
      id, event: 'PAYMENT_CONFIRMED',
      payment: { id: `pay_${id}`, customer: `cus_${sufixo}`, subscription: `sub_${sufixo}`, dueDate: '2030-02-10', paymentDate: '2030-02-10' },
    }),
  })

  try {
    assert.equal((await webhook('e2e_cedo', 'e2e', 'errado')).status, 401)
    const cedo = await webhook('e2e_cedo', 'e2e')
    assert.equal(cedo.status, 200)
    assert.equal(((await cedo.json()) as any).semTenantVinculado, true)

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@pgt02.invalid', senha: 'senha-ficticia-pgt02' }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const eventos = async (tenantId: string) => {
      const r = await fetch(`${base}/api/admin/tenants/${tenantId}/asaas/events`, { headers: { cookie } })
      assert.equal(r.status, 200)
      return JSON.stringify(await r.json())
    }

    const vinculo = await fetch(`${base}/api/admin/tenants/${cliente.id}/asaas/subscription`, {
      method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}',
    })
    assert.equal(vinculo.status, 201)

    // Legados (proxima_em nulo): um já vinculado e nunca reenviado; outro sem
    // vínculo, reenviado explicitamente pelo provedor.
    const semear = (id: string, sufixo: string) => prisma.asaasWebhookEvent.create({
      data: {
        asaas_event_id: id, evento: 'PAYMENT_CONFIRMED', customer_id: `cus_${sufixo}`, subscription_id: `sub_${sufixo}`,
        payload: { id, event: 'PAYMENT_CONFIRMED', payment: { id: `pay_${id}`, customer: `cus_${sufixo}`, subscription: `sub_${sufixo}`, dueDate: '2030-09-10' } },
      },
    })
    await semear('e2e_legado_parado', 'e2f')
    await semear('e2e_legado_reenviado', 'e2l')
    assert.equal((await webhook('e2e_legado_reenviado', 'e2l')).status, 200)
    const naFila = await prisma.asaasWebhookEvent.findUniqueOrThrow({ where: { asaas_event_id: 'e2e_legado_reenviado' } })
    assert.ok(naFila.reprocessamento_proxima_em)
    assert.equal(naFila.reprocessamento_tentativas, 0)
    const tardio = await prisma.tenant.create({
      data: {
        nome: 'E2E vinculo tardio', slug: 'e2e-tardio', status: 'ACTIVE', plano_id: plano.id,
        asaas_customer_id: 'cus_e2l', asaas_subscription_id: 'sub_e2l', asaas_status: 'ACTIVE',
      },
    })

    asaasForaDoAr = true
    assert.equal((await webhook('e2e_falha', 'e2f')).status, 400)
    assert.match(await eventos(falho.id), /Falha ao sincronizar assinatura Asaas/)

    const limite = Date.now() + 75_000
    const lerEvento = (id: string) => prisma.asaasWebhookEvent.findUniqueOrThrow({ where: { asaas_event_id: id } })
    while (!(await lerEvento('e2e_cedo')).processado || !(await lerEvento('e2e_legado_reenviado')).processado
      || !(await lerEvento('e2e_falha')).reprocessamento_tentativas) {
      assert.ok(Date.now() < limite, 'o scheduler não processou os eventos em 75 s')
      await new Promise(r => setTimeout(r, 1000))
    }
    // tratar + registrar a falha terminam depois da reserva
    await new Promise(r => setTimeout(r, 1000))

    assert.equal((await prisma.tenant.findUniqueOrThrow({ where: { id: cliente.id } })).status, 'ACTIVE')
    assert.match(await eventos(cliente.id), /"processado":true/)
    assert.match(await eventos(falho.id), /tentativa 1\/12 falhou/)
    assert.match(await eventos(tardio.id), /"processado":true/)
    const parado = await lerEvento('e2e_legado_parado')
    assert.deepEqual([parado.processado, parado.reprocessamento_tentativas, parado.reprocessamento_proxima_em], [false, 0, null])

    const legadosDepois = await prisma.asaasWebhookEvent.findMany({ where: { id: { startsWith: 'legado-' } }, orderBy: { id: 'asc' } })
    assert.deepEqual(legadosDepois, legadosAntes)
    console.log(`legados conferidos após boot e tick reais: ${legadosDepois.length}`)
  } finally {
    servidor.close()
    servidor.closeAllConnections()
    await prisma.$disconnect()
  }
})
