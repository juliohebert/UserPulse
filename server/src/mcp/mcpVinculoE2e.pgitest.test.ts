/**
 * MCP-P04 — ponta a ponta LOCAL: serviço de vínculo/revogação + adapters Prisma + handler MCP + facade,
 * contra PostgreSQL descartável. NÃO entra no `npm test` (explícito) e fica SKIP sem REF009_PG_URL:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/x_descartavel npx tsx --test src/mcp/mcpVinculoE2e.pgitest.test.ts
 * Fica em src/mcp/ para não violar o teste de isolamento do módulo (nada fora de src/mcp o importa).
 *
 * Tudo sintético: o "IdP" é um par de chaves em memória usado só aqui para assinar provas e tokens; não existe
 * provedor, endpoint nem OAuth real. O state de uso único usa o store REAL do P05 (PostgreSQL): o state é criado por
 * uma instância Prisma/serviço (A) e concluído por outra (B). Não valida ChatGPT.
 * Caso OPCIONAL P06 (MCP_PILOTO_CLAUDE=1): cliente real Claude Code em subprocesso (--restricted, --strict-mcp-config,
 * só listar_campanhas), contra este MCP em loopback, com token sintético — NÃO é OAuth real nem IdP.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer as criarHttp, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { SignJWT, generateKeyPair, jwtVerify, type CryptoKey } from 'jose'
import { criarMcpReadFacade } from '../services/mcpReadFacade'
import { criarServicoMcpVinculo, McpVinculoError, type VerificadorProvaIdentidade } from '../services/mcpVinculoService'
import { criarHandlerMcpHttp } from './httpHandler'
import { criarLimitadorConcorrencia } from './limitadorConcorrencia'
import { criarRateLimiter } from './rateLimiter'
import { criarValidadorToken } from './tokenValidator'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('REF009_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

const ISSUER = 'http://127.0.0.1:9/issuer-sintetico'
const AUDIENCE = 'http://127.0.0.1:9/mcp'
const AUD_PROVA = 'userpulse-vinculo-sintetico'
const SCOPES_TODOS = 'userpulse:connection:read userpulse:campaigns:read userpulse:campaigns:metrics:read'
// aVe1/aVe1c: ADMIN do tenant 1; aVe2: ADMIN do tenant 2; aVe1b EDITOR, aVe1v VIEWER, aVe1d ADMIN inativo, aVe2s SUPER_ADMIN.
const ADMINS = ['aVe1', 'aVe1b', 'aVe1c', 'aVe1v', 'aVe1d', 'aVe2', 'aVe2s']
const TENANTS = ['tVe1', 'tVe2']
const C1 = '00000000-0000-4000-8000-0000000000c1'
const C2 = '00000000-0000-4000-8000-0000000000c2'
const C3 = '00000000-0000-4000-8000-0000000000c3'
const CAMPANHAS = [C1, C2, C3]

const erro = (codigo: string) => (e: unknown) => e instanceof McpVinculoError && e.codigo === codigo

describe('MCP-P04: vínculo próprio e revogação, ponta a ponta local', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let pA: any
  let pB: any
  let privada: CryptoKey
  let publica: CryptoKey
  let chaveOutroIdp: CryptoKey
  let servidor: Server
  let base: string
  type Servico = ReturnType<typeof criarServicoMcpVinculo>
  let servicoA: Servico // "réplica" A: cria o state (iniciar) e revoga
  let servicoB: Servico // "réplica" B: conclui o vínculo com outra instância Prisma
  let servico: Servico // iniciar/revogar em A, concluir em B
  // Só avança o relógio na CONCLUSÃO (expiração). iniciar sempre roda com deslocamento 0, então expira_em fica no
  // futuro em relação ao criado_em do banco (CHECK expira_em > criado_em do P05).
  let deslocamentoMs = 0
  const eventosTool: Array<{ tool: string; resultado: string }> = [] // evento real do handler (hook onTool)

  const sessao = (adminUserId: string, sessaoId = `sessao-${adminUserId}`) => ({ adminUserId, sessaoId })
  const prova = (nonce: string, sub: string, o: { iss?: string; chave?: CryptoKey; semExp?: boolean; semNonce?: boolean } = {}) => {
    const jwt = new SignJWT(o.semNonce ? {} : { nonce })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(o.iss ?? ISSUER).setAudience(AUD_PROVA).setSubject(sub).setIssuedAt()
    if (!o.semExp) jwt.setExpirationTime('5m')
    return jwt.sign(o.chave ?? privada)
  }
  const idsLista = (r: { json: any }): string[] => (r.json?.result?.structuredContent?.items ?? []).map((i: any) => i.campaign_id)
  async function vincular(principal: { adminUserId: string; sessaoId: string }, sub: string) {
    const { state } = await servico.iniciar(principal)
    await servico.concluir(principal, { state, prova: await prova(state, sub), consentimento: true })
  }
  const emitir = (sub: string, scope = SCOPES_TODOS, jti = `jti-${Math.random().toString(36).slice(2)}`) => {
    const agora = Math.floor(Date.now() / 1000)
    return new SignJWT({ scope, client_id: 'cliente-sintetico' }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt' })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(sub).setIssuedAt(agora).setExpirationTime(agora + 300).setJti(jti).sign(privada)
  }
  async function rpc(token: string, body: unknown) {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const texto = await res.text()
    const bruto = res.headers.get('content-type')?.includes('text/event-stream') ? (texto.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() ?? '') : texto
    let json: any = null
    try { json = JSON.parse(bruto) } catch { /* corpo não JSON */ }
    return { status: res.status, texto, json }
  }
  const chamar = (token: string, name: string, args: unknown = {}) => rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const falhou = (r: { json: any }) => Boolean(r.json?.error) || r.json?.result?.isError === true

  before(async () => {
    const { PrismaClient } = await import('@prisma/client')
    const { McpReadPrismaRepository } = await import('../services/mcpReadPrismaRepository')
    const { McpVinculoPrismaRepository } = await import('../services/mcpVinculoPrismaRepository')
    const { VinculoIdentidadePrismaStore, RevogacaoPrismaStore } = await import('../services/mcpIdentidadePrismaStores')
    pA = new PrismaClient({ datasources: { db: { url } } })
    pB = new PrismaClient({ datasources: { db: { url } } }) // 2ª instância, como uma réplica
    ;({ privateKey: privada, publicKey: publica } = await generateKeyPair('RS256'))
    ;({ privateKey: chaveOutroIdp } = await generateKeyPair('RS256'))

    await pA.mcpRevogacao.deleteMany({ where: { OR: [{ issuer: ISSUER }, { admin_user_id: { in: ADMINS } }] } })
    await pA.mcpVinculoIdentidade.deleteMany({ where: { OR: [{ issuer: ISSUER }, { admin_user_id: { in: ADMINS } }] } })
    await pA.campanha.deleteMany({ where: { id: { in: CAMPANHAS } } })
    await pA.adminUser.deleteMany({ where: { id: { in: ADMINS } } })
    await pA.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) {
      await pA.tenant.create({ data: { id: t, nome: t, slug: t.toLowerCase(), status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000) } })
    }
    const admin = (id: string, role: string, tenant: string, ativo = true) => pA.adminUser.create({ data: { id, nome: id, email: `${id}@example.invalid`, password_hash: 'SINTETICO_NAO_E_SENHA', role, tenant_id: tenant, ativo } })
    await admin('aVe1', 'ADMIN', 'tVe1'); await admin('aVe1b', 'EDITOR', 'tVe1'); await admin('aVe1c', 'ADMIN', 'tVe1')
    await admin('aVe1v', 'VIEWER', 'tVe1'); await admin('aVe1d', 'ADMIN', 'tVe1', false)
    await admin('aVe2', 'ADMIN', 'tVe2'); await admin('aVe2s', 'SUPER_ADMIN', 'tVe2')
    const camp = (id: string, tenant: string) => pA.campanha.create({ data: {
      id, tenant_id: tenant, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'PESQUISA', sistema: 'SIS', tela: 'tela', status: 'ATIVA',
    } })
    await camp(C1, 'tVe1'); await camp(C2, 'tVe1'); await camp(C3, 'tVe2')

    const { EstadoVinculoPrismaStore } = await import('../services/mcpEstadoVinculoPrismaStore')
    await pA.mcpEstadoVinculo.deleteMany({ where: { admin_user_id: { in: ADMINS } } })
    const verificador: VerificadorProvaIdentidade = {
      async verificar(p, nonce) {
        try {
          const { payload } = await jwtVerify(p, publica, {
            issuer: ISSUER, audience: AUD_PROVA, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
          })
          if (payload.nonce !== nonce || typeof payload.sub !== 'string') return null
          return { issuer: String(payload.iss), subject: payload.sub }
        } catch { return null }
      },
    }
    const montar = (db: any) => criarServicoMcpVinculo({
      repo: new McpVinculoPrismaRepository(db), estados: new EstadoVinculoPrismaStore(db), verificador, issuerEsperado: ISSUER,
      agora: () => new Date(Date.now() + deslocamentoMs),
    })
    servicoA = montar(pA); servicoB = montar(pB)
    servico = {
      iniciar: (p) => servicoA.iniciar(p),
      concluir: (p, e) => servicoB.concluir(p, e),
      revogar: (p, e) => servicoA.revogar(p, e),
    }

    const handler = criarHandlerMcpHttp({
      facade: criarMcpReadFacade(new McpReadPrismaRepository(pB), { cursorSecret: Uint8Array.from(Buffer.alloc(32, 7)), now: () => new Date() }),
      validarToken: criarValidadorToken({ issuer: ISSUER, audience: AUDIENCE, chaves: publica }),
      vinculos: new VinculoIdentidadePrismaStore(pB),
      revogacoes: new RevogacaoPrismaStore(pB),
      recursoUrl: AUDIENCE, segredoPseudonimo: Uint8Array.from(Buffer.alloc(32, 9)),
      limitadorConcorrencia: criarLimitadorConcorrencia({ global: 64, porChave: 16 }),
      authorizationServers: [ISSUER], scopesSuportados: SCOPES_TODOS.split(' '),
      hostsPermitidos: ['127.0.0.1', 'localhost'], originsPermitidas: [],
      limitePorPrincipal: criarRateLimiter({ limite: 1000, janelaMs: 60_000 }),
      limitePorOrigemRede: criarRateLimiter({ limite: 100_000, janelaMs: 60_000 }),
      onTool: (e) => eventosTool.push({ tool: e.tool, resultado: e.resultado }),
    })
    servidor = criarHttp((req, res) => { void handler(req, res) })
    await new Promise<void>((ok) => servidor['listen'](0, '127.0.0.1', ok))
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  })
  after(async () => { servidor?.close(); await pA?.$disconnect(); await pB?.$disconnect() })

  test('antes do vínculo: token válido sem vínculo → 403 e nenhum dado', async () => {
    const r = await chamar(await emitir('ext-1'), 'listar_campanhas')
    assert.equal(r.status, 403)
    assert.doesNotMatch(r.texto, new RegExp(`${C1}|${C3}`))
  })

  test('vínculo próprio com state/prova/consentimento; tenant vem do banco; só leitura e só o tenant do admin', async () => {
    await vincular(sessao('aVe1'), 'ext-1')
    const v = await pA.mcpVinculoIdentidade.findUnique({ where: { issuer_subject: { issuer: ISSUER, subject: 'ext-1' } } })
    assert.equal(v.admin_user_id, 'aVe1'); assert.equal(v.aprovado_por_admin_user_id, 'aVe1'); assert.equal(v.status, 'ATIVO')

    const lista = await chamar(await emitir('ext-1'), 'listar_campanhas')
    assert.equal(lista.status, 200); assert.equal(falhou(lista), false)
    assert.deepEqual(idsLista(lista).sort(), [C1, C2])

    const tools = await rpc(await emitir('ext-1'), { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    assert.deepEqual(tools.json.result.tools.map((t: any) => t.name).sort(), ['consultar_conexao', 'consultar_indicadores_campanha', 'listar_campanhas'])
    for (const t of tools.json.result.tools) assert.equal(t.annotations?.readOnlyHint, true)
    const escrita = await chamar(await emitir('ext-1'), 'criar_campanha', { titulo: 'x' })
    assert.equal(falhou(escrita), true)
    assert.equal(await pA.campanha.count({ where: { tenant_id: 'tVe1' } }), 2, 'nenhuma escrita de campanha')
  })

  test('scope insuficiente não acessa outras tools', async () => {
    const r = await chamar(await emitir('ext-1', 'userpulse:connection:read'), 'listar_campanhas')
    assert.equal(falhou(r) || r.status >= 400, true)
    assert.doesNotMatch(r.texto, new RegExp(C1))
  })

  test('RBAC do vínculo: EDITOR, VIEWER, SUPER_ADMIN e ADMIN inativo não vinculam (sem linha criada)', async () => {
    for (const a of ['aVe1b', 'aVe1v', 'aVe2s', 'aVe1d']) {
      await assert.rejects(vincular(sessao(a), `ext-rbac-${a}`), erro('admin_invalido'), a)
    }
    assert.equal(await pA.mcpVinculoIdentidade.count({ where: { issuer: ISSUER, subject: { startsWith: 'ext-rbac-' } } }), 0)
  })

  test('negativas do vínculo: replay, outro admin, outra sessão, expirado, sem prova, prova/nonce/IdP errados, sem consentimento', async () => {
    const p = sessao('aVe1c')
    const nova = async () => (await servico.iniciar(p)).state
    let s = await nova(); const ok = await prova(s, 'ext-neg')
    await assert.rejects(servico.concluir(p, { state: s, prova: ok, consentimento: false }), erro('consentimento_requerido'))
    await servico.concluir(p, { state: s, prova: ok, consentimento: true })
    await assert.rejects(servico.concluir(p, { state: s, prova: ok, consentimento: true }), erro('estado_invalido'), 'replay')

    s = await nova()
    await assert.rejects(servico.concluir(sessao('aVe2'), { state: s, prova: await prova(s, 'ext-x'), consentimento: true }), erro('estado_invalido'), 'outro admin')
    s = await nova()
    await assert.rejects(servico.concluir(sessao('aVe1c', 'outra-sessao'), { state: s, prova: await prova(s, 'ext-x'), consentimento: true }), erro('estado_invalido'), 'outra sessão')
    s = await nova(); deslocamentoMs = 6 * 60_000
    try { await assert.rejects(servico.concluir(p, { state: s, prova: await prova(s, 'ext-x'), consentimento: true }), erro('estado_invalido'), 'expirado') } finally { deslocamentoMs = 0 }
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: '', consentimento: true }), erro('entrada_invalida'), 'sem prova')
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: await prova('nonce-de-outro', 'ext-x'), consentimento: true }), erro('prova_invalida'), 'nonce divergente')
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: await prova(s, 'ext-x', { chave: chaveOutroIdp }), consentimento: true }), erro('prova_invalida'), 'IdP/chave diferente')
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: await prova(s, 'ext-x', { iss: 'http://outro.test' }), consentimento: true }), erro('prova_invalida'), 'outro issuer')
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: await prova(s, 'ext-x', { semExp: true }), consentimento: true }), erro('prova_invalida'), 'prova sem exp')
    s = await nova()
    await assert.rejects(servico.concluir(p, { state: s, prova: await prova(s, 'ext-x', { semNonce: true }), consentimento: true }), erro('prova_invalida'), 'prova sem nonce')
    assert.equal(await pA.mcpVinculoIdentidade.count({ where: { subject: 'ext-x' } }), 0)
  })

  test('mesmo subject não vira vínculo de outro admin (sem e-mail/sub digitado); corrida: exatamente 1 vence', async () => {
    await assert.rejects(vincular(sessao('aVe2'), 'ext-1'), erro('vinculo_indisponivel'))
    const rs = await Promise.allSettled([vincular(sessao('aVe2'), 'ext-corrida'), vincular(sessao('aVe1c'), 'ext-corrida')]) // dois ADMINs ativos: a perda é só pelo único (iss, sub)
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1)
    const perdedor = rs.find((r) => r.status === 'rejected') as PromiseRejectedResult
    assert.ok(erro('vinculo_indisponivel')(perdedor.reason), 'rejeição por conflito, não por RBAC')
    assert.equal(await pA.mcpVinculoIdentidade.count({ where: { issuer: ISSUER, subject: 'ext-corrida' } }), 1)
  })

  test('mesmo state em 6 conclusões simultâneas (replay concorrente) → 1 vínculo', async () => {
    const p = sessao('aVe1c'); const { state } = await servico.iniciar(p)
    const pr = await prova(state, 'ext-replay')
    const rs = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (i % 2 ? servicoA : servicoB).concluir(p, { state, prova: pr, consentimento: true })))
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(await pA.mcpVinculoIdentidade.count({ where: { issuer: ISSUER, subject: 'ext-replay' } }), 1)
  })

  test('isolamento de tenant: tenant 2 só vê o seu; revogar vínculo de outro tenant → nao_encontrado; não-dono não-ADMIN → proibido', async () => {
    await vincular(sessao('aVe2'), 'ext-2')
    const r2 = await chamar(await emitir('ext-2'), 'listar_campanhas')
    assert.deepEqual(idsLista(r2), [C3])

    const v1 = await pA.mcpVinculoIdentidade.findUnique({ where: { issuer_subject: { issuer: ISSUER, subject: 'ext-1' } } })
    await assert.rejects(servico.revogar(sessao('aVe2'), { vinculoId: v1.id }), erro('nao_encontrado'))
    await assert.rejects(servico.revogar(sessao('aVe1b'), { vinculoId: v1.id }), erro('proibido'))
    await assert.rejects(servico.revogar(sessao('aVe1'), { vinculoId: 'inexistente' }), erro('nao_encontrado'))
    assert.equal((await chamar(await emitir('ext-1'), 'consultar_conexao')).status, 200, 'vínculo intacto')
    assert.equal(await pA.mcpRevogacao.count({ where: { issuer: ISSUER, subject: 'ext-1' } }), 0)
  })

  // P06 — OPCIONAL: cliente Claude Code REAL (subprocesso) chamando este MCP local. Só roda com MCP_PILOTO_CLAUDE=1.
  // Token sintético (chaves em memória deste teste), servidor em 127.0.0.1, config temporário 0600 removido no finally.
  // NÃO é OAuth real nem IdP: o token é assinado aqui mesmo. Binário: MCP_PILOTO_CLAUDE_BIN (padrão `claude` no PATH).
  test('P06: Claude Code real lista só as campanhas do tenant 1 via MCP local (token sintético, sem OAuth real)', {
    skip: process.env.MCP_PILOTO_CLAUDE !== '1' && 'MCP_PILOTO_CLAUDE=1 não definido',
  }, async () => {
    assert.ok(base.startsWith('http://127.0.0.1:'), 'somente loopback')
    await vincular(sessao('aVe1c'), 'ext-claude')
    const vinculo = await pA.mcpVinculoIdentidade.findUnique({ where: { issuer_subject: { issuer: ISSUER, subject: 'ext-claude' } } })
    const token = await emitir('ext-claude', 'userpulse:connection:read userpulse:campaigns:read', 'jti-claude')
    const bin = process.env.MCP_PILOTO_CLAUDE_BIN || 'claude'
    const dir = await mkdtemp(join(tmpdir(), 'up-claude-'))
    const cfg = join(dir, 'mcp.json')
    // Diagnóstico só por categorias/flags: nenhum texto do CLI (stdout/stderr) entra na mensagem de falha.
    let stderrComTexto = false
    let falhaSpawn = false
    let saidaNaoJson = false
    let saida = ''
    try {
      await writeFile(cfg, JSON.stringify({ mcpServers: { userpulse_piloto: { type: 'http', url: `${base}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 })
      await chmod(cfg, 0o600)
      const antes = eventosTool.length
      const prompt = 'Chame a ferramenta mcp__userpulse_piloto__listar_campanhas uma única vez e responda somente com os campaign_id retornados, um por linha.'
      const args = ['--print', prompt, '--no-session-persistence', '--restricted', '--strict-mcp-config', '--mcp-config', cfg, '--tools', '',
        '--allowedTools', 'mcp__userpulse_piloto__listar_campanhas', '--output-format', 'json']
      const codigo = await new Promise<number | null>((ok) => {
        // cwd temporário (sem CLAUDE.md/.mcp.json do repo) e ambiente mínimo; stdout/stderr só em memória.
        const p = spawn(bin, args, { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 })
        p.stdout.on('data', (d) => { saida += d.toString() })
        p.stderr.on('data', () => { stderrComTexto = true }) // descartado: nunca guardado nem impresso
        p.on('error', () => { falhaSpawn = true; ok(null) })
        p.on('close', (c) => ok(c))
      })
      const novos = eventosTool.slice(antes)
      let texto = ''
      try { texto = String(JSON.parse(saida)?.result ?? '') } catch { saidaNaoJson = true }
      const ok = codigo === 0 && novos.some((e) => e.tool === 'listar_campanhas' && e.resultado === 'ok')
        && texto.includes(C1) && texto.includes(C2) && !texto.includes(C3)
      if (!ok) assert.fail(`Claude CLI: exit=${codigo}, eventos onTool=${JSON.stringify(novos)}, ids tenant1=${texto.includes(C1) && texto.includes(C2)}, vazou tenant2=${texto.includes(C3)}, falhaSpawn=${falhaSpawn}, stderrComTexto=${stderrComTexto}, saidaNaoJson=${saidaNaoJson}`)
    } finally {
      await rm(dir, { recursive: true, force: true })
      await servico.revogar(sessao('aVe1c'), { vinculoId: vinculo.id, motivo: 'fim_piloto_p06' })
    }
    assert.equal((await chamar(token, 'listar_campanhas')).status, 401, 'token do piloto revogado ao final')
  })

  test('revogação: 6 simultâneas → 1 revogado + idempotentes, 1 SUBJECT; token 401 (qualquer jti); sem reativação; outro tenant intacto', async () => {
    const v1 = await pA.mcpVinculoIdentidade.findUnique({ where: { issuer_subject: { issuer: ISSUER, subject: 'ext-1' } } })
    await pA.adminUser.update({ where: { id: 'aVe1' }, data: { role: 'EDITOR' } }) // dono perde o papel e ainda revoga o próprio vínculo
    const rs = await Promise.all(Array.from({ length: 6 }, () => servico.revogar(sessao('aVe1'), { vinculoId: v1.id, motivo: 'teste' })))
    assert.deepEqual(rs.slice().sort(), ['ja_revogado', 'ja_revogado', 'ja_revogado', 'ja_revogado', 'ja_revogado', 'revogado'])
    assert.equal(await servico.revogar(sessao('aVe1'), { vinculoId: v1.id }), 'ja_revogado')
    assert.equal(await pA.mcpRevogacao.count({ where: { issuer: ISSUER, subject: 'ext-1', escopo: 'SUBJECT' } }), 1)
    const depois = await pA.mcpVinculoIdentidade.findUnique({ where: { id: v1.id } })
    assert.equal(depois.status, 'REVOGADO'); assert.ok(depois.revogado_em)

    const r = await chamar(await emitir('ext-1'), 'listar_campanhas')
    assert.equal(r.status, 401); assert.doesNotMatch(r.texto, new RegExp(C1))
    assert.equal((await chamar(await emitir('ext-1', SCOPES_TODOS, 'jti-novo'), 'consultar_conexao')).status, 401)

    await assert.rejects(vincular(sessao('aVe1c'), 'ext-1'), erro('vinculo_indisponivel'), 'reautorização fora do piloto')
    assert.equal((await pA.mcpVinculoIdentidade.findUnique({ where: { id: v1.id } })).status, 'REVOGADO')
    assert.equal((await chamar(await emitir('ext-2'), 'consultar_conexao')).status, 200, 'outro tenant não é afetado')
  })
})
