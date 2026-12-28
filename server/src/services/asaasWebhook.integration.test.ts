// PGT-02 — integração com PostgreSQL DESCARTÁVEL e Asaas simulado (fetch falso).
// Fora de `npm test` de propósito: só roda com PGT02_DATABASE_URL apontando pra
// um banco local chamado userpulse_pgt02 (apaga os dados dele a cada teste).
//   PGT02_DATABASE_URL=postgresql://...@127.0.0.1:<porta>/userpulse_pgt02 \
//     npx tsx --test src/services/asaasWebhook.integration.test.ts
import { test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Request, Response } from 'express'

const url = process.env.PGT02_DATABASE_URL ?? ''
const alvo = url ? new URL(url) : null
const habilitado = alvo?.hostname === '127.0.0.1' && /^\/userpulse_pgt0(2|3b)$/.test(alvo.pathname)
const opcoes = { skip: habilitado ? false : 'PGT02_DATABASE_URL local (userpulse_pgt02) ausente' }

// Antes de qualquer import do Prisma: nunca herdar DATABASE_URL do ambiente.
process.env.DATABASE_URL = habilitado ? url : 'postgresql://desativado@127.0.0.1:1/desativado'
process.env.ASAAS_ENV = 'sandbox'
process.env.ASAAS_API_KEY = 'chave-ficticia'

type Chamada = { metodo: string; caminho: string; corpo: any }
let chamadas: Chamada[] = []
let responder: (c: Chamada) => unknown | Promise<unknown>

globalThis.fetch = (async (entrada: any, init?: RequestInit) => {
  const alvoFetch = new URL(String(entrada))
  assert.equal(alvoFetch.hostname, 'api-sandbox.asaas.com')
  const chamada = {
    metodo: init?.method ?? 'GET',
    caminho: alvoFetch.pathname.replace('/v3', ''),
    corpo: init?.body ? JSON.parse(String(init.body)) : null,
  }
  chamadas.push(chamada)
  return new Response_(JSON.stringify(await responder(chamada)), { status: 200 })
}) as typeof fetch
const Response_ = globalThis.Response

let prisma: typeof import('../lib/prisma').default
let tratar: typeof import('./asaasClient').tratarWebhookAsaas
let billing: typeof import('../controllers/billing')
let admin: typeof import('../controllers/adminTenantsAsaas')
let starter: { id: string }
let growth: { id: string }

before(async () => {
  if (!habilitado) return
  prisma = (await import('../lib/prisma')).default
  tratar = (await import('./asaasClient')).tratarWebhookAsaas
  billing = await import('../controllers/billing')
  admin = await import('../controllers/adminTenantsAsaas')
})

beforeEach(async () => {
  if (!habilitado) return
  chamadas = []
  responder = () => ({})
  await prisma.asaasWebhookEvent.deleteMany()
  await prisma.tenant.deleteMany({ where: { slug: { startsWith: 'pgt02-' } } })
  await prisma.plano.deleteMany({ where: { nome: { startsWith: 'PGT02 ' } } })
  starter = await prisma.plano.create({ data: { nome: 'PGT02 Starter', slug: 'pgt02-starter', asaas_subscription_value: 100, asaas_billing_cycle: 'MONTHLY' } })
  growth = await prisma.plano.create({ data: { nome: 'PGT02 Growth', slug: 'pgt02-growth', asaas_subscription_value: 200, asaas_billing_cycle: 'MONTHLY' } })
})

after(async () => { if (habilitado) await prisma.$disconnect() })

const LICENCA = new Date('2030-02-10T00:00:00.000Z')

function criarTenant(sufixo: string, extra: Record<string, unknown> = {}) {
  return prisma.tenant.create({
    data: {
      nome: `PGT02 ${sufixo}`, slug: `pgt02-${sufixo}`, status: 'ACTIVE', plano_id: starter.id,
      licenca_fim: LICENCA, proxima_cobranca: LICENCA,
      asaas_customer_id: `cus_${sufixo}`, asaas_subscription_id: `sub_${sufixo}`, asaas_status: 'ACTIVE',
      ...extra,
    },
  })
}

function pagamento(eventId: string, sufixo: string, extra: Record<string, unknown> = {}, event = 'PAYMENT_CONFIRMED') {
  return {
    id: eventId, event,
    payment: {
      id: `pay_${eventId}`, customer: `cus_${sufixo}`, subscription: `sub_${sufixo}`,
      status: 'CONFIRMED', dueDate: '2030-02-10', paymentDate: '2030-02-10', ...extra,
    },
  }
}

const ler = (id: string) => prisma.tenant.findUniqueOrThrow({ where: { id } })
const evento = (id: string) => prisma.asaasWebhookEvent.findUniqueOrThrow({ where: { asaas_event_id: id } })
const dia = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null

// ─── H1: cobrança avulsa de upgrade ─────────────────────────────────────────

// Mesmo formato da cobrança criada por solicitarUpgrade (sem subscription).
const AVULSA = {
  id: 'pay_upgrade', subscription: null, dueDate: '2030-01-25', paymentDate: '2030-01-25',
  description: 'Upgrade de plano: PGT02 Starter para PGT02 Growth (proporcional do ciclo atual)',
}

// Varredura periódica de eventos pendentes (inexistente antes da correção).
async function reprocessar(agora?: Date) {
  const modulo: any = await import('./asaasClient')
  await modulo.reprocessarEventosAsaasPendentes?.(agora)
}

const daqui = (minutos: number) => new Date(Date.now() + minutos * 60_000)
const minutosAgendados = async (id: string) => {
  const e = await evento(id)
  return e.reprocessamento_proxima_em && (e.reprocessamento_proxima_em.getTime() - e.reprocessamento_reservado_em!.getTime()) / 60_000
}
const puts = () => chamadas.filter(c => c.metodo === 'PUT').length

test('H1: upgrade avulso aplica o plano pendente sem alterar licenca_fim/proxima_cobranca', opcoes, async () => {
  const t = await criarTenant('a', { plano_pendente_id: growth.id, plano_pendente_payment_id: 'pay_upgrade' })

  await tratar(pagamento('evt_up', 'a', AVULSA))

  const depois = await ler(t.id)
  assert.equal(depois.plano_id, growth.id)
  assert.equal(depois.plano_pendente_id, null)
  assert.equal(depois.plano_pendente_payment_id, null)
  assert.equal(Number(depois.valor_assinatura_atual), 200)
  assert.equal(dia(depois.licenca_fim), '2030-02-10')
  assert.equal(dia(depois.proxima_cobranca), '2030-02-10')
  assert.deepEqual(chamadas.map(c => [c.metodo, c.caminho, c.corpo.value]), [['PUT', '/subscriptions/sub_a', 200]])
})

test('H1: PAYMENT_RECEIVED posterior da mesma avulsa (pendência já limpa) não estende a licença', opcoes, async () => {
  const t = await criarTenant('a', { plano_pendente_id: growth.id, plano_pendente_payment_id: 'pay_upgrade' })

  await tratar(pagamento('evt_up_c', 'a', AVULSA))
  await tratar(pagamento('evt_up_r', 'a', AVULSA, 'PAYMENT_RECEIVED'))

  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-02-10')
})

// ─── H2: evento antes do vínculo ────────────────────────────────────────────

test('H2: evento sem tenant fica pendente, reentrega não duplica e o efeito é aplicado depois do vínculo', opcoes, async () => {
  const payload = pagamento('evt_cedo', 'a')

  assert.equal((await tratar(payload)).semTenantVinculado, true)
  assert.equal((await evento('evt_cedo')).processado, false)
  assert.equal((await tratar(payload)).semTenantVinculado, true)

  await reprocessar() // ainda sem dono: continua pendente
  assert.equal((await evento('evt_cedo')).processado, false)

  const t = await criarTenant('a', { licenca_fim: null, proxima_cobranca: null })
  await reprocessar() // sem nenhuma reentrega do Asaas
  assert.equal((await evento('evt_cedo')).processado, true)
  assert.equal((await tratar(payload)).duplicado, true)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
  assert.equal(await prisma.asaasWebhookEvent.count(), 1)
})

function resposta() {
  const r = { codigo: 200, corpo: null as any }
  const res = {
    status(c: number) { r.codigo = c; return res },
    json(b: unknown) { r.corpo = b; return res },
  } as unknown as Response
  return { r, res }
}

function asaasCriandoAssinatura(aoCriar: () => Promise<unknown>) {
  responder = async c => {
    if (c.metodo === 'POST' && c.caminho === '/subscriptions') {
      await aoCriar() // webhook chega ANTES de o vínculo ser persistido
      return { id: 'sub_a', status: 'ACTIVE', nextDueDate: '2030-02-10' }
    }
    return { data: [] }
  }
}

for (const origem of ['self-service', 'Gestão SaaS'] as const) {
  test(`H2: ${origem} — pagamento recebido antes de persistir a assinatura é recuperado após o vínculo`, opcoes, async () => {
    const t = await criarTenant('a', {
      status: 'TRIAL', licenca_fim: null, proxima_cobranca: null, asaas_subscription_id: null, asaas_status: null,
    })
    await criarTenant('b', { asaas_subscription_id: null, asaas_status: null })
    await tratar(pagamento('evt_b', 'outro')) // evento sem dono: nunca pode ser consumido por A/B
    asaasCriandoAssinatura(() => tratar(pagamento('evt_cedo', 'a')))

    const { r, res } = resposta()
    if (origem === 'self-service') {
      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: t.id }, include: { plano: true } })
      await billing.criarAssinatura(
        { adminUser: { tenant }, body: { plano_id: growth.id, forma_pagamento: 'PIX' } } as unknown as Request, res)
    } else {
      await admin.criarAssinatura({ params: { id: t.id }, body: {} } as unknown as Request, res)
    }

    assert.equal(r.codigo, 201)
    await reprocessar()
    const depois = await ler(t.id)
    assert.equal(depois.status, 'ACTIVE')
    assert.equal(dia(depois.licenca_fim), '2030-03-10')
    assert.equal(depois.plano_id, origem === 'self-service' ? growth.id : starter.id)
    assert.equal((await evento('evt_cedo')).processado, true)
    assert.equal((await evento('evt_b')).processado, false)
  })
}

test('H2: falha no reprocessamento é retentada; varreduras paralelas não duplicam efeito', opcoes, async () => {
  await tratar(pagamento('evt_cedo', 'a'))
  const t = await criarTenant('a', { plano_pendente_id: growth.id, licenca_fim: null, proxima_cobranca: null })
  responder = () => { throw new Error('Asaas simulado fora do ar') }

  await reprocessar()
  assert.equal((await evento('evt_cedo')).processado, false)
  assert.equal((await ler(t.id)).plano_id, starter.id)

  responder = () => ({})
  const depoisDaEspera = daqui(2) // a 1ª falha agenda a próxima pra +1 min
  await Promise.all([reprocessar(depoisDaEspera), reprocessar(depoisDaEspera), reprocessar(depoisDaEspera)])
  assert.equal(puts(), 2) // a falha + uma única nova chamada
  assert.equal((await evento('evt_cedo')).processado, true)
  assert.equal((await ler(t.id)).plano_id, growth.id)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
  assert.equal(await prisma.asaasWebhookEvent.count(), 1)
})

// ─── Limites da retentativa ─────────────────────────────────────────────────

async function eventoQueSempreFalha() {
  await tratar(pagamento('evt_falha', 'a'))
  await criarTenant('a', { plano_pendente_id: growth.id })
  responder = () => { throw new Error('Asaas simulado fora do ar') }
}

test('retentativa: espera progressiva persistida, sem chamada antes da hora', opcoes, async () => {
  await eventoQueSempreFalha()
  const inicio = daqui(0).getTime()
  const em = (min: number) => new Date(inicio + min * 60_000)

  await reprocessar(em(0))
  await reprocessar(em(0.9))
  assert.equal(puts(), 1)
  await reprocessar(em(1)) // 2ª tentativa: próxima só 2 min depois
  await reprocessar(em(2.9))
  assert.equal(puts(), 2)
  await reprocessar(em(3))
  assert.equal(puts(), 3)

  const salvo = await evento('evt_falha')
  assert.equal(salvo.reprocessamento_tentativas, 3)
  assert.equal(salvo.reprocessamento_reservado_em!.getTime(), em(3).getTime())
  assert.equal(salvo.reprocessamento_proxima_em!.getTime(), em(7).getTime()) // UTC, com sessão do PG fora de UTC
  assert.deepEqual(salvo.payload, pagamento('evt_falha', 'a')) // payload exatamente como recebido
  assert.match(salvo.erro!, /tentativa 3\/12 falhou/)
})

test('retentativa: para no limite, preserva o evento e um reenvio do Asaas ainda o processa', opcoes, async () => {
  await eventoQueSempreFalha()

  const esperas: unknown[] = []
  for (let dias = 0; dias < 15; dias++) {
    await reprocessar(daqui(dias * 24 * 60))
    esperas.push(await minutosAgendados('evt_falha'))
  }

  assert.deepEqual(esperas.slice(0, 12), [1, 2, 4, 8, 16, 32, 64, 128, 256, 360, 360, null])
  assert.equal(puts(), 12)
  const esgotado = await evento('evt_falha')
  assert.equal(esgotado.processado, false)
  assert.equal(esgotado.reprocessamento_tentativas, 12)
  assert.match(esgotado.erro!, /esgotado após 12 tentativas/)

  await assert.rejects(tratar(pagamento('evt_falha', 'a'))) // reenvio que falha: estado final continua visível
  assert.match((await evento('evt_falha')).erro!, /^Retentativas automáticas esgotadas/)
  await reprocessar(daqui(60 * 24 * 60))
  assert.equal(puts(), 13) // só o reenvio; a fila não volta

  responder = () => ({})
  await tratar(pagamento('evt_falha', 'a'))
  assert.equal((await evento('evt_falha')).processado, true)
})

test('retentativa: lote limitado; eventos sem vínculo não ocupam lote, tentativa nem chamada', opcoes, async () => {
  for (let i = 0; i < 25; i++) await tratar(pagamento(`evt_orfao_${i}`, 'ninguem'))
  for (let i = 0; i < 25; i++) await tratar(pagamento(`evt_a_${i}`, 'a'))
  await criarTenant('a')
  const processados = () => prisma.asaasWebhookEvent.count({ where: { processado: true } })

  await reprocessar()
  assert.equal(await processados(), 20)
  await reprocessar()
  assert.equal(await processados(), 25)
  assert.equal(chamadas.length, 0)
  assert.equal(await prisma.asaasWebhookEvent.count({ where: { reprocessamento_tentativas: { gt: 0 }, processado: false } }), 0)
})

test('retentativa: varreduras simultâneas reservam o evento uma única vez', opcoes, async () => {
  await eventoQueSempreFalha()
  const agora = daqui(0)

  await Promise.all(Array.from({ length: 5 }, () => reprocessar(agora)))

  assert.equal(puts(), 1)
  assert.equal((await evento('evt_falha')).reprocessamento_tentativas, 1)
})

// Outro processo Node, com Prisma e conexões próprias, rodando a mesma varredura.
const VARREDURA_EM_PROCESSO_SEPARADO = `
  const chamadas = []
  globalThis.fetch = async (url) => {
    const alvo = new URL(String(url))
    if (alvo.hostname !== 'api-sandbox.asaas.com') throw new Error('host inesperado')
    chamadas.push(alvo.pathname)
    await new Promise(r => setTimeout(r, 300))
    return new Response('{}', { status: 200 })
  }
  const prisma = require('./src/lib/prisma').default
  const { reprocessarEventosAsaasPendentes } = require('./src/services/asaasClient')
  ;(async () => {
    await prisma.$connect()
    await new Promise(r => setTimeout(r, Number(process.env.PGT02_INICIO) - Date.now()))
    await reprocessarEventosAsaasPendentes()
    await prisma.$disconnect()
    process.stdout.write(JSON.stringify(chamadas))
  })()
`

test('dois processos: cada evento é reservado e aplicado por um só', opcoes, async () => {
  for (let i = 0; i < 10; i++) await tratar(pagamento(`evt_p${i}`, `p${i}`))
  for (let i = 0; i < 10; i++) await criarTenant(`p${i}`, { plano_pendente_id: growth.id })
  const env = { ...process.env, PGT02_INICIO: String(Date.now() + 8_000) }
  const rodar = () => promisify(execFile)(process.execPath, ['-r', 'tsx/cjs', '-e', VARREDURA_EM_PROCESSO_SEPARADO], { env })

  const porProcesso: string[][] = (await Promise.all([rodar(), rodar()])).map(r => JSON.parse(r.stdout))

  console.log(`chamadas ao Asaas por processo: ${porProcesso.map(c => c.length).join(' + ')}`)
  assert.ok(porProcesso.every(c => c.length > 0), 'os dois processos precisam ter concorrido')
  assert.equal(porProcesso.flat().length, 10)
  assert.equal(new Set(porProcesso.flat()).size, 10)
  assert.equal(await prisma.asaasWebhookEvent.count({ where: { processado: true, reprocessamento_tentativas: 1 } }), 10)
})

for (const desfecho of ['conclui', 'falha'] as const) {
  test(`mesmo evento reenviado durante a reserva, varredura ${desfecho} depois: um efeito só`, opcoes, async () => {
    await tratar(pagamento('evt_meio', 'a'))
    const t = await criarTenant('a', { plano_pendente_id: growth.id })
    let liberar!: () => void
    let chegou!: () => void
    const noPut = new Promise<void>(r => { chegou = r })
    const trava = new Promise<void>(r => { liberar = r })
    let primeira = true
    responder = async () => {
      if (!primeira) return {}
      primeira = false
      chegou()
      await trava
      if (desfecho === 'falha') throw new Error('Asaas simulado fora do ar')
      return {}
    }

    const varredura = reprocessar()
    await noPut
    assert.deepEqual(await tratar(pagamento('evt_meio', 'a')), { ok: true })
    const aposReenvio = await ler(t.id)
    liberar()
    await varredura

    const final = await ler(t.id)
    assert.equal(final.plano_id, growth.id)
    assert.equal(final.plano_pendente_id, null)
    assert.equal(Number(final.valor_assinatura_atual), 200)
    assert.equal(dia(final.licenca_fim), '2030-03-10') // um ciclo, não dois
    assert.equal(final.licenca_fim!.getTime(), aposReenvio.licenca_fim!.getTime())
    const e = await evento('evt_meio')
    assert.deepEqual([e.processado, e.erro, e.reprocessamento_tentativas], [true, null, 1])
    assert.equal(await prisma.asaasWebhookEvent.count(), 1)
    // A chamada se repete (mesmo valor, PUT idempotente); o efeito local não.
    assert.deepEqual(chamadas.map(c => [c.metodo, c.corpo.value]), [['PUT', 200], ['PUT', 200]])
  })
}

// ─── Legado (anterior à migration: proxima_em NULL) ─────────────────────────

const legado = (id: string, sufixo: string) => prisma.asaasWebhookEvent.create({
  data: {
    asaas_event_id: id, evento: 'PAYMENT_CONFIRMED', customer_id: `cus_${sufixo}`, subscription_id: `sub_${sufixo}`,
    payment_id: `pay_${id}`, payload: pagamento(id, sufixo),
  },
})

test('legado: pendente vinculado nunca é recuperado sozinho; reenvio do provedor processa uma vez', opcoes, async () => {
  const t = await criarTenant('a')
  await legado('evt_velho', 'a')

  await reprocessar(daqui(365 * 24 * 60))
  assert.equal((await evento('evt_velho')).processado, false)
  assert.equal((await evento('evt_velho')).reprocessamento_tentativas, 0)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-02-10')

  assert.deepEqual(await tratar(pagamento('evt_velho', 'a')), { ok: true })
  assert.equal((await tratar(pagamento('evt_velho', 'a'))).duplicado, true)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
})

test('legado: reenvio sem vínculo (respondemos 2xx) entra na fila sem gastar tentativa', opcoes, async () => {
  await legado('evt_velho', 'a')

  assert.equal((await tratar(pagamento('evt_velho', 'a'))).semTenantVinculado, true)
  await reprocessar()
  assert.equal((await evento('evt_velho')).reprocessamento_tentativas, 0)

  await criarTenant('a')
  await reprocessar()
  assert.equal((await evento('evt_velho')).processado, true)
})

// ─── H3: ciclo antigo ───────────────────────────────────────────────────────

test('H3: renovação legítima avança; ciclo anterior atrasado/repetido não retrocede', opcoes, async () => {
  const t = await criarTenant('a')
  const b = await criarTenant('b')

  await tratar(pagamento('evt_fev', 'a'))
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
  await tratar(pagamento('evt_jan', 'a', { dueDate: '2030-01-10' }))
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
  await tratar(pagamento('evt_fev_r', 'a', { id: 'pay_evt_fev' }, 'PAYMENT_RECEIVED'))

  const depois = await ler(t.id)
  assert.equal(dia(depois.licenca_fim), '2030-03-10')
  assert.equal(dia(depois.proxima_cobranca), '2030-03-10')
  assert.equal(dia((await ler(b.id)).licenca_fim), '2030-02-10')
})

test('H3: ciclo antigo que leu o tenant antes do novo gravar não sobrescreve (intercalação forçada)', opcoes, async () => {
  const t = await criarTenant('a', { plano_pendente_id: growth.id }) // sem payment_id: passa pelo PUT
  let liberar!: () => void
  let chegou!: () => void
  const noPut = new Promise<void>(r => { chegou = r })
  const trava = new Promise<void>(r => { liberar = r })
  let primeira = true
  responder = async () => { if (primeira) { primeira = false; chegou(); await trava } return {} }

  const antigo = tratar(pagamento('evt_jan', 'a', { dueDate: '2030-01-10' }))
  await noPut
  await tratar(pagamento('evt_mar', 'a', { dueDate: '2030-03-10' }))
  liberar()
  await antigo

  const depois = await ler(t.id)
  assert.equal(dia(depois.licenca_fim), '2030-04-10')
  assert.equal(depois.plano_id, growth.id)
})

// ─── Idempotência, concorrência, preservação ────────────────────────────────

test('mesmo evento em paralelo: uma linha, um efeito; reentrega das falhas é segura', opcoes, async () => {
  const t = await criarTenant('a')
  const payload = pagamento('evt_par', 'a')

  const resultados = await Promise.allSettled(Array.from({ length: 8 }, () => tratar(payload)))
  assert.ok(resultados.some(r => r.status === 'fulfilled'))
  await tratar(payload) // reentrega de qualquer 4xx

  assert.equal(await prisma.asaasWebhookEvent.count(), 1)
  assert.equal((await evento('evt_par')).processado, true)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
})

test('preserva: avulsa manual (não é o upgrade) mantém o comportamento comercial atual', opcoes, async () => {
  const t = await criarTenant('a')
  await tratar(pagamento('evt_manual', 'a', { subscription: null, description: 'Cobrança manual' }))
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-03-10')
})

test('preserva: validade manual posterior; payload guardado como recebido', opcoes, async () => {
  const manual = new Date('2030-12-31T00:00:00.000Z')
  const recebido = { ...pagamento('evt_m', 'a'), _reprocessamento: { tentativas: 'x' } }
  await tratar(recebido)
  const t = await criarTenant('a', { licenca_fim: manual, proxima_cobranca: manual })

  await reprocessar()

  assert.equal((await evento('evt_m')).processado, true)
  assert.deepEqual((await evento('evt_m')).payload, recebido)
  assert.equal(dia((await ler(t.id)).licenca_fim), '2030-12-31')
  assert.equal(dia((await ler(t.id)).proxima_cobranca), '2030-12-31')
})

test('preserva: SUSPENDED não reativa; renovação não mexe em downgrade agendado nem aplica upgrade pendente', opcoes, async () => {
  const s = await criarTenant('s', { status: 'SUSPENDED' })
  const d = await criarTenant('d', {
    plano_downgrade_id: growth.id, downgrade_efetivar_em: LICENCA, downgrade_valor_origem: 100, downgrade_valor_destino: 50,
  })
  const u = await criarTenant('u', { plano_pendente_id: growth.id, plano_pendente_payment_id: 'pay_upgrade' })

  await tratar(pagamento('evt_s', 's'))
  await tratar(pagamento('evt_d', 'd'))
  await tratar(pagamento('evt_u', 'u'))

  assert.equal((await ler(s.id)).status, 'SUSPENDED')
  assert.equal(dia((await ler(s.id)).licenca_fim), '2030-02-10')
  assert.equal((await ler(d.id)).plano_downgrade_id, growth.id)
  assert.equal(dia((await ler(d.id)).licenca_fim), '2030-03-10')
  assert.equal((await ler(u.id)).plano_id, starter.id)
  assert.equal((await ler(u.id)).plano_pendente_payment_id, 'pay_upgrade')
  assert.equal(dia((await ler(u.id)).licenca_fim), '2030-03-10')
  assert.equal(chamadas.length, 0)
})
