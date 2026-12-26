import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import cookieParser from 'cookie-parser'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import prisma from '../lib/prisma'
import { ADMIN_SESSION_COOKIE, signSessionToken } from '../lib/auth'
import { contextoDocumentoOnboarding, derivarUsuarioOnboarding } from '../lib/onboardingInterno'
import { requireAdminAuth } from '../middleware/requireAdminAuth'
import { requireAcessoOperacional } from '../middleware/requireAcessoOperacional'
import onboardingWidgetRouter from '../routes/onboardingWidget'

// PERF-01C — integração do router interno REAL (auth → acesso → contexto → handler) em loopback, com Prisma simulado (sem
// banco): quem é negado não consulta conteúdo, e a resposta única é igual à soma das duas rotas anteriores.

process.env.ADMIN_JWT_SECRET = 'segredo-de-teste-perf01c'
process.env.ONBOARDING_INTERNO_HABILITADO = 'true'
process.env.ONBOARDING_INTERNO_SISTEMA = 'painel'

const CONTEXTO = contextoDocumentoOnboarding('t-cliente', 'adm-1')

let optIn = true
let statusCliente = 'ACTIVE'
let falharJornadas = false
let consultas: Array<{ modelo: string; args: any }> = []

const jornada = (id: string, perfis: string[]) => ({
  id, tenant_id: 't-interno', sistema_id: null, titulo: id, feedback_habilitado: false,
  segmentar_cliente_ids: [], segmentar_unidade_ids: [], segmentar_perfis: perfis, segmentar_usuario_tipos: [],
  segmentar_estados: [], segmentar_dominios: [],
  blocos: [{ id: `${id}-b`, ativo: true, obrigatorio: true, etapas: [{ id: `${id}-e`, tipo: 'link', url: 'https://exemplo.test', obrigatoria: true }] }],
})

function simular(modelo: string, metodo: string, resposta: (args: any) => unknown) {
  const delegate = (prisma as any)[modelo]
  const original = delegate[metodo]
  delegate[metodo] = async (args: any) => { consultas.push({ modelo, args }); return resposta(args) }
  return () => { delegate[metodo] = original }
}

let servidor: Server
let base = ''
let restaurar: Array<() => void> = []

before(async () => {
  restaurar = [
    simular('adminUser', 'findUnique', () => ({
      id: 'adm-1', tenant_id: 't-cliente', role: 'ADMIN', ativo: true, senha_alterada_em: null, permissoes: [],
      tenant: { id: 't-cliente', status: statusCliente, trial_fim: null, licenca_fim: null, plano: null, plano_downgrade: null },
    })),
    simular('tenant', 'findMany', () => [{ id: 't-interno', status: 'ACTIVE', onboarding_interno: true, sistemas: [{ identificador: 'painel', ativo: true }] }]),
    simular('tenant', 'findUnique', () => ({ id: 't-interno', status: 'ACTIVE', onboarding_interno: true })),
    simular('sistema', 'findFirst', () => ({ id: 's-1', ativo: true, central_ajuda: optIn })),
    simular('aparenciaWidget', 'findUnique', () => ({ cor_principal: '#112233', logo_url: null })),
    simular('aparenciaWidget', 'findFirst', () => null), // nenhuma consulta do caminho pode escapar para um banco
    simular('jornada', 'findMany', () => {
      if (falharJornadas) throw new Error('falha simulada')
      return [jornada('visivel', ['ADMIN']), jornada('outro-perfil', ['VIEWER'])]
    }),
    simular('eventoJornada', 'findMany', () => [{ etapa_id: 'visivel-e', tipo_evento: 'etapa_concluida' }]),
  ]
  const app = express()
  app.use(cookieParser())
  app.use('/api/onboarding/widget', requireAdminAuth, requireAcessoOperacional, onboardingWidgetRouter)
  await new Promise<void>(r => { servidor = app.listen(0, '127.0.0.1', () => r()) })
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/onboarding/widget`
})

after(async () => {
  restaurar.forEach(f => f())
  await new Promise(r => servidor.close(r))
})

beforeEach(() => { optIn = true; statusCliente = 'ACTIVE'; falharJornadas = false; consultas = [] })

async function get(caminho: string, opcoes: { cookie?: boolean; contexto?: string } = {}) {
  const headers: Record<string, string> = { 'X-UserPulse-Onboarding-Context': opcoes.contexto ?? CONTEXTO }
  if (opcoes.cookie !== false) headers.Cookie = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: 'adm-1', email: 'a@exemplo.test', role: 'ADMIN' })}`
  const r = await fetch(base + caminho, { headers })
  return { status: r.status, corpo: await r.json() as any }
}

const consultouConteudo = () => consultas.some(c => ['jornada', 'eventoJornada', 'sistema', 'aparenciaWidget'].includes(c.modelo))

describe('GET /api/onboarding/widget/central', () => {
  test('uma resposta igual às duas rotas anteriores, com segmentação e progresso do usuário derivado no servidor', async () => {
    const aparencia = await get('/aparencia?sistema=x')
    const jornadas = await get('/jornadas?sistema=x')
    consultas = []
    const r = await get('/central?sistema=forjado&usuario_id=forjado&perfil=VIEWER&public_key=pk_forjada')
    assert.equal(r.status, 200)
    assert.deepEqual(r.corpo, { aparencia: aparencia.corpo, jornadas: jornadas.corpo })
    assert.deepEqual(r.corpo.jornadas.map((j: any) => j.id), ['visivel'])
    assert.equal(r.corpo.jornadas[0].progresso.concluida, true)
    assert.ok(!('tenant_id' in r.corpo.jornadas[0]))
    assert.equal(consultas.find(c => c.modelo === 'jornada')!.args.where.tenant_id, 't-interno')
    const usuario = derivarUsuarioOnboarding(process.env.ADMIN_JWT_SECRET!, 't-cliente', 'adm-1')
    assert.ok(JSON.stringify(consultas.find(c => c.modelo === 'eventoJornada')!.args).includes(usuario))
    assert.equal(consultas.filter(c => c.modelo === 'adminUser').length, 1)
  })

  test('sem opt-in não consulta jornadas nem progresso', async () => {
    optIn = false
    const r = await get('/central')
    assert.equal(r.status, 200)
    assert.deepEqual(r.corpo, { aparencia: { cor_principal: '#112233', logo_url: null } })
    assert.ok(!consultas.some(c => c.modelo === 'jornada' || c.modelo === 'eventoJornada'))
  })

  test('sessão ausente, contexto divergente, conta suspensa e flag desligada: negados antes do conteúdo', async () => {
    assert.equal((await get('/central', { cookie: false })).status, 401)
    assert.equal((await get('/central', { contexto: 'f'.repeat(64) })).status, 409)
    statusCliente = 'SUSPENDED'
    assert.equal((await get('/central')).status, 404)
    statusCliente = 'ACTIVE'
    process.env.ONBOARDING_INTERNO_HABILITADO = 'false'
    try { assert.equal((await get('/central')).status, 404) } finally { process.env.ONBOARDING_INTERNO_HABILITADO = 'true' }
    assert.equal(consultouConteudo(), false)
  })

  test('falha só das jornadas preserva a aparência e sinaliza jornadas: null', async () => {
    falharJornadas = true
    const r = await get('/central')
    assert.equal(r.status, 200)
    assert.equal(r.corpo.aparencia.central_ajuda, true)
    assert.equal(r.corpo.jornadas, null)
  })
})
