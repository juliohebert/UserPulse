import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import prisma from './prisma'
import { EmailService } from './email/EmailService'
import type { EmailMessage, EnviarOpcoes } from './email/EmailProvider'
import {
  contextoPorToken, enfileirarEmailRegua, enviarEmailsRegua, reguaEmailDisponivel, responderPorToken, sairPorToken, sistemasIntegradosEmail, tokenSeguimento,
} from './reguaEmail'
import { hashEmail } from './reguaIdentidade'
import { runInNewContext } from 'node:vm'
import { contextoPorEmail, paginaRegua, semCacheContexto } from '../controllers/reguaEmail'
import express from 'express'
import type { AddressInfo } from 'node:net'

// REG-06B — regras de negócio com provider falso e Prisma em memória (dados fictícios). Não prova SQL, locks nem
// concorrência: isso está em reguaEmail.pgitest.test.ts.
type Linha = Record<string, any>
const ENV = {
  REGUA_FEEDBACK_EMAIL_ENABLED: 'true', REGUA_FEEDBACK_ENABLED: 'true', APP_URL: 'https://painel.exemplo.test',
  REGUA_EMAIL_TOKEN_SECRET: 's'.repeat(32),
}
const agora = new Date('2026-12-30T12:00:00Z')
const depois = (ms: number) => new Date(agora.getTime() + ms)
const optout = () => ({ tenant_id: 'tA', email_hash: hashEmail('pessoa@exemplo.test') })

let enviados: Array<{ m: EmailMessage; o?: EnviarOpcoes }>
let falhar: boolean
let env: Record<string, string | undefined>
// Roda uma vez logo após a reserva, isto é, entre o claim e o provider.
let naReserva: (() => void) | null
const email = new EmailService({ enviar: async (m, o) => { enviados.push({ m, o }); if (falhar) throw new Error('provider') } })

let db: { entregas: Linha[]; regras: Linha[]; supressoes: Linha[]; prova: Linha }
const salvos: Record<string, unknown> = {}

function casa(l: Linha, where: Linha): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Linha[]).some(w => casa(l, w))
    if (v === null) return l[k] == null
    if (typeof v !== 'object' || v instanceof Date) return l[k] === v
    if ('gt' in v) return l[k] != null && l[k] > v.gt
    if ('not' in v) return l[k] !== v.not
    if (k === 'regra') return db.regras.some(r => r.id === l.regra_id && casa(r, v as Linha)) // relação
    return true
  })
}
function aplicar(l: Linha, data: Linha) {
  for (const [k, v] of Object.entries(data)) l[k] = v && typeof v === 'object' && 'increment' in v ? l[k] + v.increment : v
}

const contato = () => db.prova.contato
const entrega = (extra: Linha = {}): Linha => ({
  id: 'e1', regra_id: 'r-EMAIL', tenant_id: 'tA', feedback_id: 'f1', usuario_id: 'u1', sistema: 'ERP', canal: 'EMAIL', estado: 'PENDENTE', publico: 'TODOS_DA_FAIXA',
  mensagem: 'Pode contar mais?', tentativas: 0, max_tentativas: 3, claim_hash: null, claim_expira_em: null, email_hash: null,
  envio_iniciado_em: null, ultima_tentativa_em: null, token_hash: null, envio_hash: null, primeira_entrega_em: null, disponivel_em: agora, expira_em: depois(72 * 3_600_000), ...extra,
})
const regra = (canal: string, prioridade: number): Linha => ({
  id: `r-${canal}`, status: 'ATIVA', canal, publico: 'TODOS_DA_FAIXA', nota_min: 0, nota_max: 10, prioridade, criado_em: agora,
  versao: 1, mensagem: `msg ${canal}`, atraso_minutos: 0, validade_horas: 24, max_tentativas: 1,
})

/** Uma rodada do worker: o "claim" do fake devolve cada entrega pendente uma vez (a seleção real é SQL). */
async function rodar(quando: Date = agora) {
  const vistas = new Set<string>()
  ;(prisma as any).$queryRaw = async (_sql: unknown, claim: string) => {
    const e = db.entregas.find(x => x.canal === 'EMAIL' && x.estado === 'PENDENTE' && x.tentativas < x.max_tentativas && !vistas.has(x.id))
    if (!e) return []
    vistas.add(e.id)
    Object.assign(e, { claim_hash: claim, claim_expira_em: new Date(quando.getTime() + 300_000) })
    return [{ ...e, regra_versao_atual: db.regras.find(r => r.id === e.regra_id)?.versao }]
  }
  await enviarEmailsRegua(env, email, () => quando)
}

beforeEach(() => {
  enviados = []
  falhar = false
  env = { ...ENV }
  naReserva = null
  const feedback = {
    campanha_id: 'c1', tipo_avaliacao: 'nps', nota: 3, observacao: null, usuario_id: 'u1', sistema: 'ERP', contexto: null,
    criado_em: agora, campanha: { tenant_id: 'tA', sistema: 'ERP', titulo: 'Novo agendamento', nome_interno: 'interno-sentinela' },
  }
  db = {
    entregas: [], regras: [regra('EMAIL', 100)], supressoes: [],
    prova: {
      feedback_id: 'f1', email_pendente_em: agora, versao: 1, chave_id: 'k1', feedback,
      contato: {
        id: 'ct1', tenant_id: 'tA', usuario_id: 'u1', versao: 1, chave_id: 'k1', email: 'pessoa@exemplo.test',
        consentido_em: agora, consentimento_versao: '1', revogado_em: null,
        sistema: { nome: 'Clínica Exemplo', identificador: 'ERP', ativo: true, credencialIntegracao: { chave_id: 'k1' } },
      },
    },
  }
  const entregas = {
    updateMany: async (a: any) => { const alvos = db.entregas.filter(l => casa(l, a.where)); alvos.forEach(l => aplicar(l, a.data)); return { count: alvos.length } },
    findFirst: async (a: any) => db.entregas.find(l => casa(l, a.where)) ?? null,
    createMany: async (a: any) => {
      for (const d of a.data) if (!db.entregas.some(l => l.feedback_id === d.feedback_id)) db.entregas.push(entrega({ ...d, id: 'novo' }))
    },
  }
  const fake: Record<string, unknown> = {
    reguaFeedbackEntrega: entregas,
    feedback: { findFirst: async () => null },
    reguaFeedbackRegra: { findMany: async (a: any) => db.regras.filter(r => a.where.canal.in.includes(r.canal)) },
    reguaComprovacao: { findUnique: async () => db.prova, updateMany: async (a: any) => aplicar(db.prova, a.data) },
    reguaSupressao: {
      findFirst: async (a: any) => db.supressoes.find(l => casa(l, a.where)) ?? null,
      createMany: async (a: any) => { db.supressoes.push(...a.data) },
    },
    tenant: { findUnique: async () => ({ id: 'tA', status: 'ACTIVE', trial_fim: null, licenca_fim: null, cancelamento_confirmado_em: null }) },
    $queryRaw: async () => [],
    $transaction: async (fn: any) => {
      const r = await fn({ reguaFeedbackEntrega: entregas, $queryRaw: async () => [{ ok: true }] })
      naReserva?.()
      naReserva = null
      return r
    },
  }
  const p = prisma as unknown as Record<string, unknown>
  for (const [k, v] of Object.entries(fake)) { salvos[k] = p[k]; Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true }) }
})
afterEach(() => {
  for (const [k, v] of Object.entries(salvos)) Object.defineProperty(prisma, k, { value: v, configurable: true, writable: true })
})

describe('REG-06B disponibilidade e token', () => {
  test('exige flag, provider, segredo e URL', () => {
    assert.equal(reguaEmailDisponivel(ENV, email), true)
    for (const falta of ['REGUA_FEEDBACK_EMAIL_ENABLED', 'APP_URL', 'REGUA_EMAIL_TOKEN_SECRET']) {
      assert.equal(reguaEmailDisponivel({ ...ENV, [falta]: undefined }, email), false, falta)
    }
    assert.equal(reguaEmailDisponivel(ENV, new EmailService(null)), false)
    assert.equal(reguaEmailDisponivel({ ...ENV, REGUA_EMAIL_PILOT_SISTEMA_ID: 'ERP' }, email), false)
  })

  test('com piloto, só ele conta como integrado (ativação de regra EMAIL)', async () => {
    const [a, b] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    ;(prisma as any).$queryRaw = async () => [{ id: a, identificador: 'ERP' }, { id: b, identificador: 'CRM' }]
    assert.deepEqual([...await sistemasIntegradosEmail('tA', { ...ENV, REGUA_EMAIL_PILOT_SISTEMA_ID: a, REGUA_EMAIL_PILOT_EMAIL_HASH: optout().email_hash }, email)], ['ERP'])
    assert.equal((await sistemasIntegradosEmail('tA', ENV, email)).size, 2)
  })

  test('só o token enviado vale; o opt-out sobrevive à expiração', async () => {
    db.entregas = [entrega()]
    await rodar()
    const t = tokenSeguimento('e1', ENV)
    assert.equal(t, tokenSeguimento('e1', ENV))
    const outroSegredo = tokenSeguimento('e1', { ...ENV, REGUA_EMAIL_TOKEN_SECRET: 'o'.repeat(32) })
    for (const ruim of [t.replace('e1', 'e2'), `${t}x`, `${t}.x`, outroSegredo, 'e1', '', undefined]) assert.equal(await sairPorToken(ruim), false)
    db.entregas[0]!.expira_em = depois(-1)
    assert.equal(await sairPorToken(t), true)
    assert.equal(db.supressoes.length, 1)
  })
})

describe('REG-06B enqueue', () => {
  const inApp = () => entrega({ canal: 'IN_APP', regra_id: 'r-IN_APP' })

  test('regra de e-mail vencedora assume a in-app intocada', async () => {
    db.regras = [regra('IN_APP', 100), regra('EMAIL', 200)]
    db.entregas = [inApp()]
    await enfileirarEmailRegua('f1', ENV, email)
    assert.deepEqual(db.entregas.map(e => [e.canal, e.regra_id]), [['EMAIL', 'r-EMAIL']])
    assert.equal(db.prova.email_pendente_em, null)
  })

  test('in-app permanece: prioridade maior, já reivindicada ou contato sem elegibilidade', async () => {
    const casos: Array<() => void> = [
      () => { db.regras = [regra('IN_APP', 300), regra('EMAIL', 200)] },
      () => { db.entregas[0]!.claim_hash = 'lease' },
      () => { db.supressoes = [optout()] },
      () => { contato().versao = 2 },
    ]
    for (const preparar of casos) {
      db.regras = [regra('EMAIL', 200)]
      db.entregas = [inApp()]
      db.supressoes = []
      contato().versao = 1
      db.prova.email_pendente_em = agora
      preparar()
      await enfileirarEmailRegua('f1', ENV, email)
      assert.deepEqual(db.entregas.map(e => e.canal), ['IN_APP'])
    }
  })

  test('sem in-app, cria uma única entrega de e-mail', async () => {
    db.regras = [regra('EMAIL', 100)]
    await enfileirarEmailRegua('f1', ENV, email)
    db.prova.email_pendente_em = agora
    await enfileirarEmailRegua('f1', ENV, email)
    assert.equal(db.entregas.length, 1)
  })
})

describe('REG-06B envio', () => {
  test('campanha de outro sistema do tenant: não enfileira e cancela a entrega legada', async () => {
    db.prova.feedback.campanha.sistema = 'CRM'
    await enfileirarEmailRegua('f1', ENV, email)
    assert.equal(db.entregas.length, 0)
    db.entregas = [entrega()]
    await rodar()
    assert.equal(db.entregas[0]!.estado, 'CANCELADO')
    assert.equal(enviados.length, 0)
  })

  test('envia ao contato atestado, com chave estável, sem PII no corpo, e nunca reenvia o aceito', async () => {
    // Sentinelas que não surgem por acaso no HMAC do token.
    const usuario = 'usuario-sentinela#1'
    const comentario = 'comentario sentinela do cliente'
    Object.assign(db.prova.feedback, { usuario_id: usuario, observacao: comentario })
    contato().usuario_id = usuario
    db.entregas = [entrega({ usuario_id: usuario })]
    await rodar()
    await rodar()
    assert.equal(enviados.length, 1)
    const { m, o } = enviados[0]!
    assert.equal(m.to, 'pessoa@exemplo.test')
    assert.equal(o?.idempotencyKey, 'regua:e1')
    assert.match(m.text, /\/email\/regua#t=e1\./)
    for (const pii of ['pessoa@', usuario, comentario, 'interno-sentinela']) assert.ok(!`${m.subject}${m.html}${m.text}`.includes(pii), pii)
    // Texto exato: nada além do contexto público, da mensagem da regra, dos links e dos avisos fixos (nem nota).
    const link = `https://painel.exemplo.test/email/regua#t=${tokenSeguimento('e1', ENV)}`
    assert.equal(m.text, [
      'Olá.', '', 'Você avaliou “Novo agendamento” no Clínica Exemplo.', '', 'Pode contar mais?', '', `Responder: ${link}`, '',
      'Você recebeu este e-mail porque autorizou contato sobre o seu feedback.', `Não quero mais receber estes e-mails: ${link}&sair=1`,
      '', 'Enviado pela plataforma UserPulse.',
    ].join('\n'))
    assert.equal(db.entregas[0]!.estado, 'ENTREGUE')
  })

  test('contexto vem do cadastro: escapado no HTML, em uma linha no assunto e nunca do navegador', async () => {
    Object.assign(db.prova.feedback, { contexto: { titulo: 'titulo do navegador', sistema_nome: 'sistema do navegador' } })
    db.prova.feedback.campanha.titulo = ' Agenda <b>nova</b>\r\n& "rápida" '
    contato().sistema.nome = "Clínica\nD'Ávila"
    db.entregas = [entrega()]
    await rodar()
    const { m } = enviados[0]!
    assert.equal(m.subject, "Sobre a sua avaliação no Clínica D'Ávila")
    assert.ok(m.text.includes(`Você avaliou “Agenda <b>nova</b> & "rápida"” no Clínica D'Ávila.`))
    assert.ok(m.html.includes('Você avaliou “Agenda &lt;b&gt;nova&lt;/b&gt; &amp; &quot;rápida&quot;” no Clínica D&#39;Ávila.'))
    assert.doesNotMatch(m.html, /<b>|do navegador|Mensagens in-app/)
    assert.match(m.html, />Clínica D&#39;Ávila<\/span>/)
    assert.match(m.html, /Enviado pela plataforma UserPulse/)
  })

  test('sem título ou sem nome do sistema, o texto fica neutro', async () => {
    const casos = [
      ['', 'Clínica Exemplo', 'Sobre a sua avaliação no Clínica Exemplo', 'Você enviou uma avaliação no Clínica Exemplo.'],
      ['Novo agendamento', ' ', 'Sobre o seu feedback', 'Você avaliou “Novo agendamento”.'],
      [null, null, 'Sobre o seu feedback', null],
    ] as const
    for (const [titulo, nome, assunto, frase] of casos) {
      enviados = []
      db.prova.feedback.campanha.titulo = titulo as string
      contato().sistema.nome = nome
      db.entregas = [entrega()]
      await rodar()
      const { m } = enviados[0]!
      assert.equal(m.subject, assunto)
      assert.equal(m.text.split('\n')[2], frase ?? 'Pode contar mais?')
      assert.doesNotMatch(m.subject + m.text + m.html, /null|undefined|“”/)
    }
  })

  test('título ou sistema renomeado após envio ambíguo não reenvia corpo diferente', async () => {
    for (const renomear of [() => { db.prova.feedback.campanha.titulo = 'Outro título' }, () => { contato().sistema.nome = 'Outro nome' }]) {
      enviados = []
      db.entregas = [entrega()]
      falhar = true
      await rodar()
      falhar = false
      renomear()
      await rodar(depois(3_600_000))
      assert.equal(enviados.length, 1)
      assert.deepEqual([db.entregas[0]!.estado, db.entregas[0]!.tentativas], ['PENDENTE', 3])
    }
  })

  test('falha do provider adia; a retentativa repete chave e corpo idênticos', async () => {
    db.entregas = [entrega()]
    falhar = true
    await rodar()
    assert.equal(db.entregas[0]!.estado, 'PENDENTE')
    assert.equal(db.entregas[0]!.disponivel_em.getTime(), depois(3_600_000).getTime())
    falhar = false
    await rodar(depois(3_600_000))
    assert.deepEqual(enviados[1], enviados[0])
    assert.equal(db.entregas[0]!.tentativas, 2)
    assert.equal(db.entregas[0]!.envio_iniciado_em, agora)
  })

  test('config diferente após envio ambíguo não reenvia; o link antigo ainda responde e registra a entrega', async () => {
    for (const mudanca of [{ APP_URL: 'https://outro.exemplo.test' }, { REGUA_EMAIL_TOKEN_SECRET: 'o'.repeat(32) }]) {
      enviados = []
      env = { ...ENV }
      db.entregas = [entrega()]
      falhar = true
      await rodar()
      falhar = false
      Object.assign(env, mudanca)
      await rodar(depois(3_600_000))
      assert.equal(enviados.length, 1)
      assert.deepEqual([db.entregas[0]!.estado, db.entregas[0]!.tentativas], ['PENDENTE', 3])
      assert.equal(await responderPorToken(tokenSeguimento('e1', ENV), 'chegou', depois(3_600_000)), 'ok')
      assert.deepEqual(db.entregas[0]!.primeira_entrega_em, depois(3_600_000))
    }
  })

  test('mudança entre a reserva e o provider não envia nem consome a tentativa', async () => {
    const casos: Array<[string, () => void]> = [
      ['PENDENTE', () => { db.regras[0]!.status = 'PAUSADA' }],
      ['PENDENTE', () => { db.regras[0]!.versao = 2 }],
      ['PENDENTE', () => { db.entregas[0]!.expira_em = depois(-1) }],
      ['PENDENTE', () => { delete env.REGUA_FEEDBACK_EMAIL_ENABLED }],
      ['CANCELADO', () => { db.supressoes = [optout()] }],
      ['CANCELADO', () => { contato().email = null }],
    ]
    const limpo = structuredClone(contato())
    for (const [estado, mudar] of casos) {
      env = { ...ENV }
      db.prova.contato = structuredClone(limpo)
      db.supressoes = []
      db.regras = [regra('EMAIL', 100)]
      db.entregas = [entrega()]
      naReserva = mudar
      await rodar()
      const e = db.entregas[0]!
      assert.deepEqual([e.estado, e.tentativas, e.ultima_tentativa_em, e.email_hash, e.token_hash], [estado, 0, null, null, null], String(mudar))
    }
    assert.equal(enviados.length, 0)
  })

  test('lease tomado por outro worker: não envia nem mexe no claim alheio', async () => {
    db.entregas = [entrega()]
    naReserva = () => { db.entregas[0]!.claim_hash = 'outro' }
    await rodar()
    assert.equal(enviados.length, 0)
    assert.equal(db.entregas[0]!.claim_hash, 'outro')
  })

  test('cancela sem enviar: revogação, troca de versão, credencial, opt-out, observação posterior', async () => {
    const casos: Array<() => void> = [
      () => { contato().email = null },
      () => { contato().versao = 2; contato().email = 'outro@exemplo.test' },
      () => { contato().sistema.credencialIntegracao = null },
      () => { db.supressoes = [optout()] },
      // Sem o feedback original (fake devolve null) a checagem de observação posterior falha fechada.
      () => { db.entregas[0]!.publico = 'SEM_OBSERVACAO' },
    ]
    const limpo = structuredClone(contato())
    for (const preparar of casos) {
      db.prova.contato = structuredClone(limpo)
      db.supressoes = []
      db.entregas = [entrega()]
      preparar()
      await rodar()
      assert.equal(db.entregas[0]!.estado, 'CANCELADO')
    }
    assert.equal(enviados.length, 0)
  })

  test('no máximo um e-mail por endereço no tenant dentro do intervalo', async () => {
    db.entregas = [entrega(), entrega({ id: 'e2', feedback_id: 'f1' })]
    await rodar()
    assert.equal(enviados.length, 1)
    assert.equal(db.entregas[1]!.estado, 'CANCELADO')
  })
})

describe('REG-06C destinatário do piloto', () => {
  const PILOTO = { REGUA_EMAIL_PILOT_SISTEMA_ID: '11111111-1111-4111-8111-111111111111', REGUA_EMAIL_PILOT_EMAIL_HASH: hashEmail('pessoa@exemplo.test') }

  test('retentativa pendente de outro endereço é cancelada; a do permitido sai', async () => {
    for (const [endereco, esperado] of [['outra@exemplo.test', 'CANCELADO'], ['pessoa@exemplo.test', 'ENTREGUE']] as const) {
      enviados = []
      env = { ...ENV }
      contato().sistema_id = PILOTO.REGUA_EMAIL_PILOT_SISTEMA_ID
      contato().email = endereco
      db.entregas = [entrega()]
      falhar = true
      await rodar()
      assert.equal(enviados.length, 1)

      falhar = false
      env = { ...ENV, ...PILOTO }
      await rodar(depois(3_600_000))
      assert.equal(db.entregas[0]!.estado, esperado, endereco)
      assert.equal(enviados.length, esperado === 'ENTREGUE' ? 2 : 1)
    }
  })
})

describe('REG-06C contexto na página de resposta', () => {
  const t = () => tokenSeguimento('e1', ENV)
  const ler = (quando: Date = agora) => contextoPorToken(t(), env, quando)
  async function enviar() {
    db.entregas = [entrega()]
    db.prova.feedback.campanha.pergunta_feedback = 'De 0 a 10, quanto recomenda?'
    db.prova.feedback.nota = 4
    await rodar()
  }

  test('link já enviado devolve só o contexto público e a nota original, sem gravar nada', async () => {
    await enviar()
    Object.assign(db.prova.feedback, { observacao: 'comentario sentinela', contexto: { titulo: 'do navegador' } })
    const antes = structuredClone(db.entregas)
    const esperado = { sistema: 'Clínica Exemplo', titulo: 'Novo agendamento', pergunta: 'De 0 a 10, quanto recomenda?', avaliacao: { nota: 4, min: 0, max: 10 } }
    assert.deepEqual(await ler(), esperado)
    assert.deepEqual(await ler(), esperado)
    assert.deepEqual(db.entregas, antes)
    assert.equal(db.supressoes.length, 0)
    assert.equal(await responderPorToken(t(), 'ok', agora), 'ok')
    assert.deepEqual(await ler(), esperado)
  })

  test('nota zero, escala CSAT e dados ausentes ou fora da escala', async () => {
    await enviar()
    const f = db.prova.feedback
    f.nota = 0
    assert.deepEqual((await ler())!.avaliacao, { nota: 0, min: 0, max: 10 })
    Object.assign(f, { tipo_avaliacao: 'csat', nota: 5 })
    assert.deepEqual((await ler())!.avaliacao, { nota: 5, min: 1, max: 5 })
    for (const [tipo, nota] of [['nps', null], ['nps', 11], ['outro', 3]] as const) {
      Object.assign(f, { tipo_avaliacao: tipo, nota })
      assert.equal((await ler())!.avaliacao, null, `${tipo} ${nota}`)
    }
    Object.assign(f.campanha, { titulo: ' ', pergunta_feedback: null })
    contato().sistema.nome = ''
    assert.deepEqual(await ler(), { sistema: null, titulo: null, pergunta: null, avaliacao: null })
  })

  test('token inválido, entrega expirada ou encerrada, outro tenant/sistema ou consentimento perdido: nada', async () => {
    await enviar()
    for (const ruim of [`${t()}x`, t().replace('e1', 'e2'), '', undefined, { t: 1 }]) assert.equal(await contextoPorToken(ruim, env, agora), null)
    assert.equal(await ler(depois(73 * 3_600_000)), null)
    const casos: Array<() => void> = [
      () => { db.entregas[0]!.estado = 'CANCELADO' },
      () => { Object.assign(db.entregas[0]!, { estado: 'PENDENTE', tentativas: 0 }) },
      () => { db.entregas[0]!.email_hash = hashEmail('outra@exemplo.test') },
      () => { contato().tenant_id = 'tB' },
      () => { db.prova.feedback.campanha.tenant_id = 'tB' },
      () => { db.prova.feedback.campanha.sistema = 'CRM' },
      () => { contato().sistema.ativo = false },
      () => { contato().revogado_em = depois(1) },
      () => { contato().versao = 2 },
      () => { contato().sistema.credencialIntegracao = null },
      () => { db.supressoes = [optout()] },
      () => { delete env.REGUA_FEEDBACK_EMAIL_ENABLED },
    ]
    const limpo = structuredClone({ prova: db.prova, entregas: db.entregas })
    for (const preparar of casos) {
      Object.assign(db, structuredClone(limpo), { supressoes: [] })
      env = { ...ENV }
      preparar()
      assert.equal(await ler(), null, String(preparar))
    }
  })

  test('rota de contexto: no-store no 404, no erro interno e no corpo recusado pelo parser', async () => {
    const app = express()
    app.use('/api/regua-email/contexto', semCacheContexto)
    app.use(express.json())
    app.post('/api/regua-email/contexto', contextoPorEmail)
    const servidor = app.listen(0, '127.0.0.1')
    await new Promise(r => servidor.once('listening', r))
    const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/regua-email/contexto`
    const pedir = async (body: string) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      await r.text()
      return [r.status, r.headers.get('cache-control')]
    }
    try {
      assert.deepEqual(await pedir('{"token":"x"}'), [404, 'no-store'])
      assert.deepEqual(await pedir('{'), [400, 'no-store'])
      ;(prisma as any).reguaFeedbackEntrega.findFirst = async () => { throw new Error('banco') }
      assert.deepEqual(await pedir(JSON.stringify({ token: t() })), [500, 'no-store'])
    } finally {
      servidor.close()
    }
  })

  /** Plano e aparência em memória: nenhuma destas leituras chega ao banco. */
  function comAparencia(plano: Linha | null | undefined, aparencia: Linha | null) {
    const consultas: unknown[] = []
    const p = prisma as any
    for (const k of ['sistema', 'aparenciaWidget']) salvos[k] ??= p[k]
    const definir = (k: string, value: unknown) => Object.defineProperty(prisma, k, { value, configurable: true, writable: true })
    definir('tenant', { findUnique: async (a: any) => ({ id: a.where.id, plano }) })
    definir('sistema', { findFirst: async (a: any) => { consultas.push(a.where); return { id: 's1' } } })
    definir('aparenciaWidget', { findUnique: async (a: any) => { consultas.push(a.where); return aparencia }, findFirst: async () => null })
    return consultas
  }
  const elegivel = { permite_white_label: true }
  const LOGO = 'https://painel.exemplo.test/marcas/logo.png'

  test('white label: consulta o tenant e o sistema da entrega e expõe só cor, contraste e caminho local', async () => {
    await enviar()
    const consultas = comAparencia(elegivel, { id: 'a1', tenant_id: 'tA', cor_principal: '#FFDD00', logo_url: LOGO })
    assert.deepEqual((await ler())!.aparencia, { cor: '#ffdd00', texto: '#000000', destaque: '#0a1317', logo: '/marcas/logo.png' })
    assert.deepEqual(consultas, [{ tenant_id: 'tA', identificador: 'ERP' }, { tenant_id_sistema_id: { tenant_id: 'tA', sistema_id: 's1' } }])
    comAparencia(elegivel, { cor_principal: '#123456', logo_url: null })
    assert.deepEqual((await ler())!.aparencia, { cor: '#123456', texto: '#ffffff', destaque: '#123456' })
  })

  test('white label: plano inelegível, ausente ou sem identidade válida mantém a resposta padrão', async () => {
    await enviar()
    const padrao = await ler()
    for (const plano of [{ permite_white_label: false }, {}, null, undefined]) {
      const consultas = comAparencia(plano, { cor_principal: '#123456', logo_url: LOGO })
      assert.deepEqual(await ler(), padrao)
      assert.equal(consultas.length, 0)
    }
    for (const cor of [null, '123456', '#123', 'red', '#12345g', '#123456;x']) {
      comAparencia(elegivel, { cor_principal: cor, logo_url: null })
      assert.deepEqual(await ler(), padrao, String(cor))
    }
  })

  test('white label: logo externa ou insegura não é exposta', async () => {
    await enviar()
    for (const logo of [
      'https://cdn.exemplo.test/logo.png', 'http://painel.exemplo.test/logo.png', 'https://u:s@painel.exemplo.test/logo.png',
      `${LOGO}?v=1`, `${LOGO}?`, `${LOGO}#x`, 'https://painel.exemplo.test/api/logo.png', 'https://painel.exemplo.test/logo', '/logo.png',
    ]) {
      comAparencia(elegivel, { cor_principal: null, logo_url: logo })
      assert.equal((await ler())!.aparencia, undefined, logo)
    }
  })

  test('white label: token inválido ou expirado não consulta aparência', async () => {
    await enviar()
    const consultas = comAparencia(elegivel, { cor_principal: '#123456', logo_url: null })
    assert.equal(await contextoPorToken(`${t()}x`, env, agora), null)
    assert.equal(await ler(depois(73 * 3_600_000)), null)
    assert.equal(consultas.length, 0)
  })

  /** Executa o script real da página sobre um DOM mínimo. */
  async function abrir(hash: string, resposta?: { ok: boolean; corpo?: unknown }) {
    let html = ''
    let csp = ''
    paginaRegua({} as never, { set: (h: Linha) => { csp = h['Content-Security-Policy'] }, type: () => ({ send: (s: string) => { html = s } }) } as never)
    const els: Record<string, Linha> = {}
    for (const [tag, id] of html.matchAll(/<[a-z0-9]+ [^>]*?id="([^"]+)"[^>]*>/g)) els[id!] = { textContent: '', hidden: / hidden/.test(tag), className: / class="([^"]*)"/.exec(tag)?.[1] ?? '' }
    const chamadas: string[] = []
    const cores: Record<string, string> = {}
    runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)![1]!, {
      // Sem `resposta`, o pedido fica pendente (e o limite de tempo não segura o processo de teste).
      URLSearchParams, AbortController, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms).unref(), clearTimeout,
      location: { hash }, document: { getElementById: (id: string) => els[id], documentElement: { style: { setProperty: (k: string, v: string) => { cores[k] = v } } } },
      fetch: async (url: string) => { chamadas.push(url); if (!resposta) return new Promise(() => {}); return { ok: resposta.ok, json: async () => resposta.corpo } },
    })
    await new Promise(r => setImmediate(r))
    return { els, chamadas, html, csp, cores }
  }

  test('render: card acima do campo, texto puro, CSP só libera imagem local', async () => {
    const xss = '<img src=x onerror=alert(1)>'
    const { els, chamadas, html, csp } = await abrir('#t=abc', { ok: true, corpo: { sistema: xss, titulo: xss, pergunta: null, avaliacao: { nota: 0, min: 0, max: 10 } } })
    assert.deepEqual(chamadas, ['/api/regua-email/contexto'])
    assert.equal(els['ctx-titulo']!.textContent, xss)
    assert.equal(els['ctx-valor']!.textContent, '0/10')
    assert.equal(els['ctx-escala']!.textContent, 'Sua nota: 0, em uma escala de 0 a 10.')
    assert.deepEqual([els.marca!.textContent, els.plataforma!.hidden, els.frase!.textContent], [xss, false, `Ajude a melhorar sua experiência com ${xss}.`])
    assert.doesNotMatch(html, /Textos atuais/)
    assert.deepEqual([els.contexto!.hidden, els['ctx-pergunta']!.hidden], [false, true])
    assert.ok(html.indexOf('id="contexto"') < html.indexOf('id="texto"'))
    assert.doesNotMatch(html, /innerHTML/)
    assert.match(html, /<a href="https:\/\/userpulse\.com\.br\/apresentacao" target="_blank" rel="noopener noreferrer">/)
    assert.match(csp, /^default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-[^']+'$/)
  })

  test('render: marca própria aplica cores e logo e omite "via UserPulse"', async () => {
    const aparencia = { cor: '#ffdd00', texto: '#000000', destaque: '#0a1317', logo: '/marcas/logo.png' }
    const { els, cores } = await abrir('#t=abc', { ok: true, corpo: { sistema: 'ERP', titulo: null, pergunta: null, avaliacao: null, aparencia } })
    assert.deepEqual(cores, { '--cor': '#ffdd00', '--texto': '#000000', '--texto-card': '#000000', '--destaque': '#0a1317' })
    assert.deepEqual([els.marca!.textContent, els.logo!.src, els.logo!.hidden, els.plataforma!.hidden], ['ERP', '/marcas/logo.png', false, true])
    els.logo!.onerror()
    assert.equal(els.logo!.hidden, true)
  })

  test('render: CSAT sobre o máximo; sem sistema nem nota, marca neutra e nada inventado', async () => {
    const csat = await abrir('#t=abc', { ok: true, corpo: { sistema: 'ERP', titulo: null, pergunta: null, avaliacao: { nota: 4, min: 1, max: 5 } } })
    assert.equal(csat.els['ctx-valor']!.textContent, '4/5')
    assert.equal(csat.els['ctx-escala']!.textContent, 'Sua nota: 4, em uma escala de 1 a 5.')
    const vazio = await abrir('#t=abc', { ok: true, corpo: { sistema: null, titulo: null, pergunta: null, avaliacao: null } })
    assert.deepEqual([vazio.els['ctx-nota']!.hidden, vazio.els['ctx-semnota']!.hidden, vazio.els.plataforma!.hidden, vazio.els.frase!.hidden], [true, false, true, true])
    assert.equal(vazio.els.marca!.textContent, '')
    assert.match(vazio.html, /<span id="marca">UserPulse<\/span>/)
  })

  test('render: formulário oculto enquanto carrega e revelado ao concluir, com ou sem sucesso; saída sempre visível', async () => {
    const pendente = await abrir('#t=abc')
    assert.deepEqual([pendente.els.responder!.className, pendente.els.marca!.className], ['oculto', 'oculto'])
    assert.equal(pendente.els.carregando!.textContent, 'Carregando sua avaliação…')
    // Antes de qualquer script, o formulário já nasce oculto na marcação.
    assert.match(pendente.html, /<section id="responder" class="oculto">/)
    assert.doesNotMatch(pendente.html, /id="sair"[^>]*oculto/)
    for (const r of [{ ok: true, corpo: { sistema: 'ERP', titulo: null, pergunta: null, avaliacao: null } }, { ok: false }]) {
      const { els } = await abrir('#t=abc', r)
      assert.deepEqual([els.responder!.className, els.marca!.className === 'oculto', els.carregando!.textContent], ['', false, ''])
    }
    assert.equal((await abrir('')).els.responder!.className, '')
  })

  test('render: indisponível fica genérico; saída e link sem token não pedem contexto', async () => {
    const falha = await abrir('#t=abc', { ok: false })
    assert.equal(falha.els.contexto!.hidden, true)
    assert.equal(falha.els['ctx-falha']!.textContent, 'Não foi possível mostrar os detalhes desta avaliação.')
    for (const hash of ['#t=abc&sair=1', '']) assert.deepEqual((await abrir(hash, { ok: true })).chamadas, [], hash)
  })
})

describe('REG-06B destinatário', () => {
  test('resposta grava uma vez, sem sobrescrever; opt-out registra o endereço do envio', async () => {
    db.entregas = [entrega()]
    await rodar()
    const t = tokenSeguimento('e1', ENV)
    assert.equal(await responderPorToken(t, '  ', agora), 'invalido')
    assert.equal(await responderPorToken(`${t}x`, 'oi', agora), 'indisponivel')
    assert.equal(await responderPorToken(t, 'primeira', agora), 'ok')
    assert.equal(await responderPorToken(t, 'segunda', agora), 'ok')
    assert.equal(db.entregas[0]!.resposta_texto, 'primeira')
    assert.equal(await sairPorToken(t), true)
    assert.deepEqual(db.supressoes, [{ tenant_id: 'tA', email_hash: db.entregas[0]!.email_hash }])
  })
})
