import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'

// UX-SUP-01A — suporte via HTTP real (auth, guards, roteamento) contra PostgreSQL. NÃO entra no `npm test`.
// Exige banco LOCAL descartável já migrado; apaga apenas as próprias linhas (prefixo sup-):
//   SUPORTE_PG_URL=postgresql://USUARIO:SENHA@127.0.0.1:PORTA/suporte_descartavel npx tsx --test src/controllers/suporte.pgitest.ts

const url = process.env.SUPORTE_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('SUPORTE_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
  process.env.ADMIN_JWT_SECRET = 'segredo-somente-de-teste'
}

describe('suporte do painel contra PostgreSQL real', { skip: !url && 'SUPORTE_PG_URL não definido' }, () => {
  let prisma: any
  let server: Server
  let base: string
  const cookies: Record<string, string> = {}
  const TENANTS = ['sup-a', 'sup-b', 'sup-saas']
  // [id, tenant, papel, extras]
  const USUARIOS: Array<[string, string, string, Record<string, unknown>?]> = [
    ['sup-admin', 'sup-a', 'ADMIN'], ['sup-viewer', 'sup-a', 'VIEWER'], ['sup-editor', 'sup-a', 'EDITOR'],
    ['sup-temp', 'sup-a', 'ADMIN', { senha_temporaria: true }], ['sup-off', 'sup-a', 'ADMIN'],
    ['sup-b1', 'sup-b', 'ADMIN'], ['sup-root', 'sup-saas', 'SUPER_ADMIN'],
  ]

  const chamar = async (usuario: string | null, metodo: string, caminho: string, corpo?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + caminho, {
      method: metodo,
      headers: {
        Origin: base, 'Content-Type': 'application/json', ...(usuario ? { Cookie: cookies[usuario] } : {}), ...headers,
      },
      ...(corpo === undefined ? {} : { body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }),
    })
    return { status: res.status, headers: res.headers, body: await res.json() as any }
  }
  const novo = (extra: Record<string, unknown> = {}) => ({ assunto: 'Erro X', categoria: 'ERRO', descricao: '<b>texto</b>', chave_criacao: randomUUID(), ...extra })
  const abrir = async (usuario: string) => {
    const r = await chamar(usuario, 'POST', '/api/suporte', novo())
    assert.equal(r.status, 201)
    return r.body.chamado.id as string
  }
  const naFila = async (id: string) => (await chamar('sup-root', 'GET', `/api/admin/suporte/${id}`)).body
  const limpar = async () => {
    await prisma.chamadoSuporteEvento.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.chamadoSuporte.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.adminUser.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    const express = (await import('express')).default
    const cookieParser = (await import('cookie-parser')).default
    const { montarParserSuporte, montarSuporte } = await import('../routes/suporte')
    const { signSessionToken, ADMIN_SESSION_COOKIE } = await import('../lib/auth')
    await limpar()
    // sup-a com trial vencido: o suporte continua disponível.
    await prisma.tenant.create({ data: { id: 'sup-a', nome: 'Cliente A', slug: 'sup-a', status: 'TRIAL', trial_fim: new Date(Date.now() - 86_400_000) } })
    await prisma.tenant.create({ data: { id: 'sup-b', nome: 'Cliente B', slug: 'sup-b', status: 'SUSPENDED' } })
    await prisma.tenant.create({ data: { id: 'sup-saas', nome: 'SaaS', slug: 'sup-saas', status: 'ACTIVE' } })
    for (const [id, tenant_id, role, extra] of USUARIOS) {
      await prisma.adminUser.create({ data: { id, nome: id, email: `${id}@teste.local`, password_hash: 'x', role, tenant_id, ...extra } })
      cookies[id] = `${ADMIN_SESSION_COOKIE}=${signSessionToken({ sub: id, email: `${id}@teste.local`, role })}`
    }
    await prisma.adminUser.update({ where: { id: 'sup-off' }, data: { ativo: false } })
    const app = express()
    montarParserSuporte(app)
    app.use(express.json())
    app.use(cookieParser())
    montarSuporte(app)
    server = await new Promise<Server>(ok => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(async () => {
    server?.close()
    if (prisma) { await limpar(); await prisma.$disconnect() }
  })

  test('guards: sem sessão, inativo, senha temporária, origem e SaaS só para SUPER_ADMIN', async () => {
    assert.equal((await chamar(null, 'GET', '/api/suporte')).status, 401)
    assert.equal((await chamar('sup-off', 'GET', '/api/suporte')).status, 401)
    assert.equal((await chamar('sup-temp', 'GET', '/api/suporte')).status, 403)
    assert.equal((await chamar('sup-admin', 'POST', '/api/suporte', novo(), { Origin: 'https://malicioso.test' })).status, 403)
    assert.equal((await chamar('sup-admin', 'GET', '/api/admin/suporte')).status, 403)
    assert.equal((await chamar('sup-root', 'GET', '/api/admin/suporte')).status, 200)
    assert.equal((await chamar('sup-admin', 'GET', '/api/suporte/x/y')).status, 404)
    const ruim = await chamar('sup-admin', 'POST', '/api/suporte', '{"assunto":')
    assert.equal(ruim.status, 400)
    assert.ok(ruim.body.erro)
  })

  test('isolamento por titular e tenant; trial vencido e suspenso abrem chamado; ids do body são ignorados', async () => {
    const r = await chamar('sup-viewer', 'POST', '/api/suporte', novo({ tenant_id: 'sup-b', autor_id: 'sup-b1', prioridade: 'ALTA', status: 'RESOLVIDO' }))
    assert.equal(r.status, 201)
    const id = r.body.chamado.id
    const linha = await prisma.chamadoSuporte.findUnique({ where: { id } })
    assert.deepEqual([linha.tenant_id, linha.autor_id, linha.status, linha.prioridade], ['sup-a', 'sup-viewer', 'ABERTO', 'NORMAL'])
    for (const outro of ['sup-admin', 'sup-editor', 'sup-b1', 'sup-root']) {
      assert.equal((await chamar(outro, 'GET', `/api/suporte/${id}`)).status, 404)
      assert.equal((await chamar(outro, 'POST', `/api/suporte/${id}/mensagens`, { texto: 'x', chave_criacao: randomUUID() })).status, 404)
      const lista = await chamar(outro, 'GET', '/api/suporte?tenant_id=sup-a&autor_id=sup-viewer')
      assert.ok(!lista.body.itens.some((c: any) => c.id === id))
    }
    await abrir('sup-b1')
    const fila = await naFila(id)
    assert.equal(fila.chamado.cliente.nome, 'Cliente A')
    assert.equal(fila.eventos[0].texto, '<b>texto</b>')
  })

  test('idempotência: paralelos e resposta perdida não duplicam; conteúdo diferente dá 409', async () => {
    const corpo = novo()
    const rs = await Promise.all(Array.from({ length: 6 }, () => chamar('sup-editor', 'POST', '/api/suporte', corpo)))
    assert.equal(rs.filter(r => r.status === 201).length, 1)
    assert.equal(rs.filter(r => r.status === 200).length, 5)
    assert.equal(new Set(rs.map(r => r.body.chamado.id)).size, 1)
    assert.equal((await chamar('sup-editor', 'POST', '/api/suporte', { ...corpo, descricao: 'outra' })).status, 409)
    const id = rs[0].body.chamado.id
    const msg = { texto: 'resposta', chave_criacao: randomUUID() }
    const envios = await Promise.all(Array.from({ length: 6 }, () => chamar('sup-editor', 'POST', `/api/suporte/${id}/mensagens`, msg)))
    assert.equal(envios.filter(r => r.status === 201).length, 1)
    assert.equal(envios.filter(r => r.status === 200).length, 5)
    assert.equal((await chamar('sup-editor', 'POST', `/api/suporte/${id}/mensagens`, { ...msg, texto: 'outra' })).status, 409)
    assert.equal(await prisma.chamadoSuporteEvento.count({ where: { chamado_id: id } }), 2)
  })

  test('CAS do atendente, reabertura, reenvio com carimbo antigo e prioridade oculta', async () => {
    const id = await abrir('sup-admin')
    const c0 = (await naFila(id)).chamado.atualizado_em
    const patch = (corpo: unknown) => chamar('sup-root', 'PATCH', `/api/admin/suporte/${id}`, corpo)
    assert.equal((await patch({ prioridade: 'ALTA' })).status, 400)
    const p = await patch({ prioridade: 'ALTA', atualizado_em: c0 })
    assert.equal(p.status, 200)
    assert.equal(p.body.chamado.status, 'ABERTO')
    assert.ok(p.body.chamado.atualizado_em > c0)
    assert.equal((await patch({ status: 'RESOLVIDO', atualizado_em: c0 })).status, 409)

    const resposta = { texto: 'olá', chave_criacao: randomUUID(), atualizado_em: p.body.chamado.atualizado_em }
    const enviada = await chamar('sup-root', 'POST', `/api/admin/suporte/${id}/mensagens`, resposta)
    assert.equal(enviada.status, 201)
    assert.equal((await chamar('sup-root', 'POST', `/api/admin/suporte/${id}/mensagens`, resposta)).status, 200)
    const s = await patch({ status: 'RESOLVIDO', atualizado_em: enviada.body.chamado.atualizado_em })
    assert.equal(s.body.chamado.prioridade, 'ALTA')

    const volta = await chamar('sup-admin', 'POST', `/api/suporte/${id}/mensagens`, { texto: 'ainda falha', chave_criacao: randomUUID() })
    assert.equal(volta.body.chamado.status, 'EM_ATENDIMENTO')
    assert.equal((await patch({ status: 'RESOLVIDO', atualizado_em: s.body.chamado.atualizado_em })).status, 409)

    for (const r of [await chamar('sup-admin', 'GET', `/api/suporte/${id}`), await chamar('sup-admin', 'GET', '/api/suporte'), volta]) {
      assert.doesNotMatch(JSON.stringify(r.body), /prioridade|PRIORIDADE|ALTA|atualizado_em|sup-root/)
    }
    assert.match(JSON.stringify((await naFila(id)).eventos), /PRIORIDADE/)
  })

  test('corrida: resolver x resposta do cliente nunca deixa resolvido com mensagem posterior', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await abrir('sup-admin')
      const atualizado_em = (await naFila(id)).chamado.atualizado_em
      const [resolver, cliente] = await Promise.all([
        chamar('sup-root', 'PATCH', `/api/admin/suporte/${id}`, { status: 'RESOLVIDO', atualizado_em }),
        chamar('sup-admin', 'POST', `/api/suporte/${id}/mensagens`, { texto: 'x', chave_criacao: randomUUID() }),
      ])
      assert.equal(cliente.status, 201)
      assert.ok([200, 409].includes(resolver.status))
      assert.equal((await naFila(id)).chamado.status, resolver.status === 200 ? 'EM_ATENDIMENTO' : 'ABERTO')
    }
  })

  test('paginação por cursor sem repetição, filtros e cursor preso ao filtro', async () => {
    const percorrer = async (usuario: string, caminho: string) => {
      const ids: string[] = []
      let cursor = ''
      do {
        const r = await chamar(usuario, 'GET', `${caminho}${caminho.includes('?') ? '&' : '?'}limite=2${cursor ? `&cursor=${cursor}` : ''}`)
        assert.equal(r.status, 200)
        ids.push(...r.body.itens.map((c: any) => c.id))
        cursor = r.body.proximo_cursor
      } while (cursor)
      assert.equal(new Set(ids).size, ids.length)
      return ids
    }
    const meus = await percorrer('sup-admin', '/api/suporte')
    assert.equal(meus.length, await prisma.chamadoSuporte.count({ where: { autor_id: 'sup-admin' } }))
    const altas = await percorrer('sup-root', '/api/admin/suporte?prioridade=ALTA&status=EM_ATENDIMENTO')
    assert.ok(altas.length >= 1)
    const pagina = await chamar('sup-root', 'GET', '/api/admin/suporte?limite=1')
    assert.equal((await chamar('sup-root', 'GET', `/api/admin/suporte?status=ABERTO&cursor=${pagina.body.proximo_cursor}`)).status, 400)
    assert.equal((await chamar('sup-root', 'GET', '/api/admin/suporte?status=X')).status, 400)
  })

  test('autor desativado perde acesso e o histórico permanece para o SaaS', async () => {
    const id = await abrir('sup-editor')
    await prisma.adminUser.update({ where: { id: 'sup-editor' }, data: { ativo: false } })
    assert.equal((await chamar('sup-editor', 'GET', `/api/suporte/${id}`)).status, 401)
    const fila = await naFila(id)
    assert.equal(fila.chamado.autor.ativo, false)
    assert.equal(fila.eventos.length, 1)
  })

  test('limite de abertura: 429 só para escrita nova; reenvio e leitura seguem', async () => {
    const corpo = novo()
    assert.equal((await chamar('sup-viewer', 'POST', '/api/suporte', corpo)).status, 201)
    let ultimo = await chamar('sup-viewer', 'POST', '/api/suporte', novo())
    for (let i = 0; i < 10 && ultimo.status === 201; i++) ultimo = await chamar('sup-viewer', 'POST', '/api/suporte', novo())
    assert.equal(ultimo.status, 429)
    assert.ok(Number(ultimo.headers.get('retry-after')) > 0)
    assert.equal((await chamar('sup-viewer', 'POST', '/api/suporte', corpo)).status, 200)
    assert.equal((await chamar('sup-viewer', 'GET', '/api/suporte')).status, 200)
  })
})
