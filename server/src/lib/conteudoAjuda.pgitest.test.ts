/**
 * HELP-04 — integração DIRIGIDA do catálogo da Central contra PG descartável: FK composta tenant×sistema, isolamento por
 * tenant (404 cruzado), publicação/arquivo, paginação estável (>50) e gate do endpoint público (flag global + opt-in do
 * MESMO sistema). NÃO entra no `npm test`:
 *   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/reg05a_descartavel npx tsx --test src/lib/conteudoAjuda.pgitest.test.ts
 * Requer a migration 20260924120000 aplicada nesse banco. Só dados sintéticos; apaga apenas fixtures com prefixo "ca4".
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.REF009_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('reg05a_descartavel')) throw new Error('REF009_PG_URL precisa apontar para o banco local "reg05a_descartavel".')
  process.env.DATABASE_URL = url
}

const TENANTS = ['ca4t1', 'ca4t2']
const flagAnterior = process.env.CENTRAL_AJUDA_ENABLED

describe('HELP-04: catálogo da Central de Ajuda', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any; let C: typeof import('../controllers/conteudosAjuda'); let W: typeof import('../controllers/widget/ajuda')
  const sis: Record<string, any> = {}; const tenants: Record<string, any> = {}

  const limpar = async () => {
    await prisma.conteudoAjuda.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.aparenciaWidget.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.sistema.deleteMany({ where: { tenant_id: { in: TENANTS } } })
  }
  const res = () => ({ statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this } })
  const admin = async (fn: any, t: string, req: object = {}) => { const r = res(); await fn({ adminUser: { tenant_id: t, tenant: tenants[t] }, params: {}, query: {}, body: {}, ...req }, r); return r }
  const publico = async (query: object) => { const r = res(); await W.buscarConteudosAjuda({ query } as any, r as any); return r }
  const optIn = (chave: string, valor: boolean) => prisma.sistema.update({ where: { id: sis[chave].id }, data: { central_ajuda: valor } })
  const novo = (t: string, extra: object = {}) => admin(C.criar, t, { body: { tipo: 'DOCUMENTACAO', sistema_id: sis[`${t}a`].id, titulo: 'T', resumo: 'R', url: 'https://docs.exemplo.com/x', ...extra } })

  before(async () => {
    prisma = (await import('./prisma')).default
    C = await import('../controllers/conteudosAjuda'); W = await import('../controllers/widget/ajuda')
    await limpar(); await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    for (const t of TENANTS) {
      tenants[t] = await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}` } })
      for (const s of ['a', 'b']) sis[`${t}${s}`] = await prisma.sistema.create({ data: { tenant_id: t, nome: s, slug: s, identificador: `SIS-${s}` } })
    }
    process.env.CENTRAL_AJUDA_ENABLED = 'true'
  })
  after(async () => {
    if (flagAnterior === undefined) delete process.env.CENTRAL_AJUDA_ENABLED; else process.env.CENTRAL_AJUDA_ENABLED = flagAnterior
    await limpar()
    await prisma?.tenant.deleteMany({ where: { id: { in: TENANTS } } })
    await prisma?.$disconnect()
  })

  test('sistema de OUTRO tenant é recusado (400 no controller; FK composta recusa direto no banco)', async () => {
    const r = await admin(C.criar, 'ca4t1', { body: { tipo: 'DOCUMENTACAO', sistema_id: sis.ca4t2a.id, titulo: 'T', resumo: 'R', url: 'https://x.com' } })
    assert.equal(r.statusCode, 400)
    await assert.rejects(prisma.conteudoAjuda.create({ data: { tenant_id: 'ca4t1', sistema_id: sis.ca4t2a.id, tipo: 'NOVIDADE', titulo: 'T', resumo: 'R' } }))
  })

  test('CRUD: nasce RASCUNHO, id cruzado = 404, sem mudar tipo/sistema/status por PUT, arquivado não edita, publicar/arquivar', async () => {
    const criado = await novo('ca4t1'); assert.equal(criado.statusCode, 201); assert.equal(criado.body.status, 'RASCUNHO')
    const id = criado.body.id
    assert.equal((await admin(C.buscarPorId, 'ca4t2', { params: { id } })).statusCode, 404)
    assert.equal((await admin(C.atualizar, 'ca4t2', { params: { id }, body: { titulo: 'X' } })).statusCode, 404)
    assert.equal((await admin(C.publicar, 'ca4t2', { params: { id } })).statusCode, 404)
    assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body: { status: 'PUBLICADO' } })).statusCode, 400)
    assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body: { sistema_id: sis.ca4t1b.id } })).statusCode, 400)
    assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body: { titulo: '<b>x</b>' } })).statusCode, 400)
    assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body: { titulo: 'Novo' } })).body.titulo, 'Novo')
    const pub = await admin(C.publicar, 'ca4t1', { params: { id } }); assert.equal(pub.body.status, 'PUBLICADO'); assert.ok(pub.body.publicado_em)
    assert.equal((await admin(C.publicar, 'ca4t1', { params: { id } })).statusCode, 409)
    assert.equal((await admin(C.arquivar, 'ca4t1', { params: { id } })).body.status, 'ARQUIVADO')
    assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body: { titulo: 'Y' } })).statusCode, 409)
    assert.ok(await prisma.conteudoAjuda.findUnique({ where: { id } }), 'arquivar não apaga')
    assert.equal((await admin(C.listar, 'ca4t2', { query: { sistema_id: sis.ca4t1a.id } })).body.itens.length, 0, 'tenant cruzado: sistema alheio não devolve dados')
    assert.equal((await admin(C.listar, 'ca4t1', { query: { sistema_id: sis.ca4t1a.id } })).body.itens.length, 1)
    assert.equal((await admin(C.listar, 'ca4t1')).statusCode, 400, 'sistema_id é obrigatório na lista')
  })

  test('corpo JSON que não é objeto → 400 (criar/atualizar), antes de qualquer acesso', async () => {
    const id = (await novo('ca4t1')).body.id
    for (const body of [null, undefined, [], 'texto', 7]) {
      assert.equal((await admin(C.criar, 'ca4t1', { body })).statusCode, 400)
      assert.equal((await admin(C.atualizar, 'ca4t1', { params: { id }, body })).statusCode, 400)
    }
  })

  test('CHECKs do banco: tipo/status inválidos, PUBLICADO sem publicado_em e DOCUMENTACAO sem URL são recusados', async () => {
    const base = { tenant_id: 'ca4t1', sistema_id: sis.ca4t1a.id, titulo: 'T', resumo: 'R' }
    await assert.rejects(prisma.conteudoAjuda.create({ data: { ...base, tipo: 'OUTRO' } }))
    await assert.rejects(prisma.conteudoAjuda.create({ data: { ...base, tipo: 'NOVIDADE', status: 'XPTO' } }))
    await assert.rejects(prisma.conteudoAjuda.create({ data: { ...base, tipo: 'NOVIDADE', status: 'PUBLICADO' } }))
    await assert.rejects(prisma.conteudoAjuda.create({ data: { ...base, tipo: 'DOCUMENTACAO' } }))
    await prisma.conteudoAjuda.create({ data: { ...base, tipo: 'NOVIDADE', status: 'PUBLICADO', publicado_em: new Date() } })
  })

  test('opt-in por sistema (HELP-06): só ADMIN (guard real), tenant da sessão, booleano estrito, sistema ativo; EDITOR gere conteúdo mas não ativa', async () => {
    const { requireEscritaConfiguracao, requireEscritaConteudo } = await import('../middleware/requireEscritaTenant')
    const roteador = (await import('../routes/centralAjudaConfig')).default
    const rota = (roteador as any).stack.find((l: any) => l.route?.path === '/sistemas/:id/central-ajuda' && l.route.methods.put)
    assert.ok(rota.route.stack.some((l: any) => l.handle === requireEscritaConfiguracao), 'rota de opt-in protegida por requireEscritaConfiguracao')
    const guard = (g: any, role: string, extra: object = {}) => { let passou = false; const r = res(); g({ adminUser: { role, ...extra } } as any, r as any, () => { passou = true }); return passou ? 200 : r.statusCode }
    const { requireGerenciarModuloConfiguracoes } = await import('../middleware/requireEscritaTenant')
    assert.ok(rota.route.stack.some((l: any) => l.handle === requireGerenciarModuloConfiguracoes), 'e por permissão CONFIGURACOES')
    assert.equal(guard(requireGerenciarModuloConfiguracoes, 'ADMIN', { permissoes_personalizadas: true, permissoes: [] }), 403, 'ADMIN personalizado sem CONFIGURACOES GERENCIAR é negado')
    assert.equal(guard(requireGerenciarModuloConfiguracoes, 'ADMIN', { permissoes_personalizadas: true, permissoes: [{ modulo: 'CONFIGURACOES', nivel: 'GERENCIAR' }] }), 200)
    assert.equal(guard(requireGerenciarModuloConfiguracoes, 'ADMIN'), 200, 'ADMIN padrão passa')
    assert.equal(guard(requireEscritaConfiguracao, 'ADMIN'), 200)
    for (const role of ['EDITOR', 'VIEWER']) assert.equal(guard(requireEscritaConfiguracao, role), 403, `${role} não ativa`)
    assert.equal(guard(requireEscritaConteudo('JORNADAS'), 'EDITOR'), 200, 'EDITOR gere conteúdo')
    assert.equal(guard(requireEscritaConteudo('JORNADAS'), 'VIEWER'), 403, 'leitor só consulta')

    const K = await import('../controllers/centralAjudaConfig')
    const definir = (t: string, id: string, body: unknown) => admin(K.definirOptIn, t, { params: { id }, body })
    assert.equal((await definir('ca4t1', sis.ca4t1a.id, { central_ajuda: true })).statusCode, 200)
    assert.equal((await prisma.sistema.findUnique({ where: { id: sis.ca4t1a.id } })).central_ajuda, true)
    assert.equal((await definir('ca4t2', sis.ca4t1a.id, { central_ajuda: false })).statusCode, 404, 'sistema de outro tenant')
    assert.equal((await prisma.sistema.findUnique({ where: { id: sis.ca4t1a.id } })).central_ajuda, true, 'tenant cruzado não altera')
    for (const body of [{}, { central_ajuda: 'true' }, null, []]) assert.equal((await definir('ca4t1', sis.ca4t1a.id, body)).statusCode, 400)
    await prisma.sistema.update({ where: { id: sis.ca4t1b.id }, data: { ativo: false } })
    try {
      assert.equal((await definir('ca4t1', sis.ca4t1b.id, { central_ajuda: true })).statusCode, 400, 'inativo não liga')
      assert.equal((await definir('ca4t1', sis.ca4t1b.id, { central_ajuda: false })).statusCode, 200, 'desligar sempre pode')
    } finally { await prisma.sistema.update({ where: { id: sis.ca4t1b.id }, data: { ativo: true } }) }
    await optIn('ca4t1a', false)
  })

  test('sistema inativo (soft delete): não cria/publica nem aparece no público/aparência; histórico segue no admin', async () => {
    const criado = await novo('ca4t1', { url: 'https://docs.exemplo.com/inativo' }); const id = criado.body.id
    // opt-in no SISTEMA; a aparência (default do tenant) só fornece cor e NÃO é criada/alterada para o sistema
    await optIn('ca4t1a', true)
    await prisma.aparenciaWidget.deleteMany({ where: { tenant_id: 'ca4t1' } })
    await prisma.aparenciaWidget.create({ data: { tenant_id: 'ca4t1', sistema_id: null, cor_principal: '#123456' } })
    await admin(C.publicar, 'ca4t1', { params: { id } })
    const q = { public_key: 'pk-ca4t1', sistema: 'SIS-a', tipo: 'DOCUMENTACAO' }
    assert.equal((await publico(q)).statusCode, 200)
    const aparencia = async () => { const r = res(); await (await import('../controllers/widget')).buscarAparencia({ query: { public_key: 'pk-ca4t1', sistema: 'SIS-a' } } as any, r as any); return r.body }
    const ativo = await aparencia(); assert.equal(ativo.central_ajuda, true); assert.equal(ativo.cor_principal, '#123456', 'cor default herdada continua (sem aparência específica criada)')
    assert.equal(await prisma.aparenciaWidget.count({ where: { tenant_id: 'ca4t1', sistema_id: { not: null } } }), 0)

    await prisma.sistema.update({ where: { id: sis.ca4t1a.id }, data: { ativo: false } })
    try {
      assert.equal((await publico(q)).statusCode, 404, 'catálogo público negado')
      const ap = await aparencia(); assert.equal(ap.central_ajuda, undefined, 'sem nova descoberta da Central'); assert.equal(ap.cor_principal, '#123456', 'cor/logo legado intactos')
      assert.equal((await novo('ca4t1')).statusCode, 400, 'não cria')
      const rasc = await prisma.conteudoAjuda.create({ data: { tenant_id: 'ca4t1', sistema_id: sis.ca4t1a.id, tipo: 'NOVIDADE', titulo: 'R', resumo: 'R' } })
      assert.equal((await admin(C.publicar, 'ca4t1', { params: { id: rasc.id } })).statusCode, 409, 'não publica')
      assert.ok((await admin(C.listar, 'ca4t1', { query: { sistema_id: sis.ca4t1a.id } })).body.itens.length >= 2, 'histórico preservado no admin')
      assert.equal((await admin(C.buscarPorId, 'ca4t1', { params: { id } })).statusCode, 200)
    } finally {
      await prisma.sistema.update({ where: { id: sis.ca4t1a.id }, data: { ativo: true } })
    }
  })

  test('corrida: update/publicar com atualizado_em já lido não sobrescreve alteração concorrente', async () => {
    const criado = await novo('ca4t1'); const id = criado.body.id
    const lido = await prisma.conteudoAjuda.findUnique({ where: { id } })
    await prisma.conteudoAjuda.update({ where: { id }, data: { titulo: 'Concorrente', atualizado_em: new Date(lido.atualizado_em.getTime() + 1000) } }) // outro admin altera depois da leitura (atualizado_em explícito: sem empate de ms)
    const { count } = await prisma.conteudoAjuda.updateMany({ where: { id, tenant_id: 'ca4t1', status: lido.status, atualizado_em: lido.atualizado_em }, data: { status: 'PUBLICADO', publicado_em: new Date() } })
    assert.equal(count, 0, 'condição com atualizado_em antigo não casa')
    assert.equal((await prisma.conteudoAjuda.findUnique({ where: { id } })).status, 'RASCUNHO')
  })

  test('público: 404 sem flag/opt-in/sistema cadastrado/chave; com opt-in lista só PUBLICADO do sistema+tipo certos, só campos públicos', async () => {
    await prisma.conteudoAjuda.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await prisma.aparenciaWidget.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    for (const k of ['ca4t1a', 'ca4t1b', 'ca4t2a']) await optIn(k, false) // isolamento: testes anteriores podem deixar opt-in
    const mk = async (t: string, s: string, tipo: string, status: string, extra: object = {}) => prisma.conteudoAjuda.create({ data: { tenant_id: t, sistema_id: sis[`${t}${s}`].id, tipo, titulo: `${t}${s}${tipo}${status}`, resumo: 'R', url: 'https://docs.exemplo.com/x', status, publicado_em: status === 'PUBLICADO' ? new Date() : null, ...extra } })
    await mk('ca4t1', 'a', 'DOCUMENTACAO', 'PUBLICADO'); await mk('ca4t1', 'a', 'DOCUMENTACAO', 'RASCUNHO'); await mk('ca4t1', 'a', 'DOCUMENTACAO', 'ARQUIVADO')
    await mk('ca4t1', 'a', 'NOVIDADE', 'PUBLICADO'); await mk('ca4t1', 'b', 'DOCUMENTACAO', 'PUBLICADO'); await mk('ca4t2', 'a', 'DOCUMENTACAO', 'PUBLICADO')
    await mk('ca4t1', 'a', 'DOCUMENTACAO', 'PUBLICADO', { url: 'http://legado.invalido' })
    const q = { public_key: 'pk-ca4t1', sistema: 'SIS-a', tipo: 'DOCUMENTACAO' }

    assert.equal((await publico(q)).statusCode, 404, 'sem opt-in')
    await optIn('ca4t1b', true)
    assert.equal((await publico(q)).statusCode, 404, 'opt-in de OUTRO sistema não vale')
    await optIn('ca4t1a', true)
    assert.equal(await prisma.aparenciaWidget.count({ where: { tenant_id: 'ca4t1' } }), 0, 'opt-in de sistema NÃO cria aparência')
    assert.equal((await publico({ ...q, public_key: 'pk-invalida' })).statusCode, 404)
    assert.equal((await publico({ ...q, sistema: 'NAO-CADASTRADO' })).statusCode, 404)
    const ok = await publico(q); assert.equal(ok.statusCode, 200)
    assert.deepEqual(ok.body.itens.map((i: any) => i.titulo), ['ca4t1aDOCUMENTACAOPUBLICADO'], 'só PUBLICADO válido do sistema+tipo; legado http fica de fora')
    assert.deepEqual(Object.keys(ok.body.itens[0]).sort(), ['categoria', 'id', 'publicado_em', 'resumo', 'tipo', 'titulo', 'url'])
    assert.equal((await publico({ ...q, tipo: 'NOVIDADE' })).body.itens.length, 1)
    assert.equal((await publico({ ...q, tipo: 'X' })).statusCode, 400)
    assert.equal((await publico({ ...q, cursor: 'lixo' })).statusCode, 400)
    process.env.CENTRAL_AJUDA_ENABLED = 'false'
    assert.equal((await publico(q)).statusCode, 404, 'flag global desligada')
    process.env.CENTRAL_AJUDA_ENABLED = 'true'
  })

  test('paginação: página máx 50, cursor estável sem repetir/pular, inclusive com publicado_em idêntico', async () => {
    await prisma.conteudoAjuda.deleteMany({ where: { tenant_id: 'ca4t1' } }); await optIn('ca4t1a', true)
    const iguais = new Date('2026-06-01T12:00:00Z')
    await prisma.conteudoAjuda.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ tenant_id: 'ca4t1', sistema_id: sis.ca4t1a.id, tipo: 'DOCUMENTACAO', titulo: `p${i}`, resumo: 'R', url: 'https://docs.exemplo.com/x', status: 'PUBLICADO', publicado_em: i < 60 ? iguais : new Date(iguais.getTime() + i * 1000) })) })
    const q = { public_key: 'pk-ca4t1', sistema: 'SIS-a', tipo: 'DOCUMENTACAO' }
    const vistos: string[] = []; let cursor: string | undefined; let paginas = 0
    do {
      const r = await publico({ ...q, ...(cursor ? { cursor } : {}) }); assert.equal(r.statusCode, 200)
      assert.ok(r.body.itens.length <= 50); vistos.push(...r.body.itens.map((i: any) => i.id)); cursor = r.body.proximo_cursor ?? undefined; paginas++
    } while (cursor && paginas < 10)
    assert.equal(paginas, 3); assert.equal(vistos.length, 120); assert.equal(new Set(vistos).size, 120)
    const adm = await admin(C.listar, 'ca4t1', { query: { sistema_id: sis.ca4t1a.id } }); assert.equal(adm.body.itens.length, 50); assert.ok(adm.body.proximo_cursor)
  })

  test('busca (UX-HELP-01): catálogo inteiro antes de paginar; título, resumo e categoria; curingas literais; escopo mantido', async () => {
    await prisma.conteudoAjuda.deleteMany({ where: { tenant_id: { in: TENANTS } } })
    await optIn('ca4t1a', true)
    const antigo = new Date('2026-01-01T00:00:00Z')
    const linha = (i: number, extra: object = {}) => ({ tenant_id: 'ca4t1', sistema_id: sis.ca4t1a.id, tipo: 'NOVIDADE', titulo: `n${i}`, resumo: 'R', status: 'PUBLICADO', publicado_em: new Date(antigo.getTime() + i * 1000), ...extra })
    await prisma.conteudoAjuda.createMany({ data: [
      ...Array.from({ length: 60 }, (_, i) => linha(i + 100)), // mais novos, sem o termo
      ...Array.from({ length: 55 }, (_, i) => linha(i, { titulo: `Fatura ${i}` })),
      linha(56, { titulo: 'no-resumo', resumo: 'sobre FATURA' }),
      linha(57, { titulo: 'na-categoria', categoria: 'Faturamento' }),
      linha(58, { titulo: 'literal 50%_a\\b' }),
      linha(59, { titulo: 'Fatura rascunho', status: 'RASCUNHO', publicado_em: null }),
      linha(61, { titulo: 'Fatura outro sistema', sistema_id: sis.ca4t1b.id }),
      linha(62, { titulo: 'Fatura outro tenant', tenant_id: 'ca4t2', sistema_id: sis.ca4t2a.id }),
    ] })
    const q = { public_key: 'pk-ca4t1', sistema: 'SIS-a', tipo: 'NOVIDADE' }
    const p1 = await publico({ ...q, busca: 'fatura' }); assert.equal(p1.statusCode, 200); assert.equal(p1.body.itens.length, 50)
    const p2 = await publico({ ...q, busca: 'fatura', cursor: p1.body.proximo_cursor }); assert.equal(p2.body.proximo_cursor, null)
    const titulos = [...p1.body.itens, ...p2.body.itens].map((i: any) => i.titulo)
    assert.equal(titulos.length, 57); assert.equal(new Set(titulos).size, 57)
    assert.ok(titulos.includes('no-resumo') && titulos.includes('na-categoria'))
    assert.ok(!titulos.some((t: string) => /outro|rascunho/.test(t)))
    for (const busca of ['%', '_', '50%_a\\b']) {
      assert.deepEqual((await publico({ ...q, busca })).body.itens.map((i: any) => i.titulo), ['literal 50%_a\\b'], busca)
    }
    assert.equal((await publico({ ...q, busca: 'fatura', tipo: 'DOCUMENTACAO' })).body.itens.length, 0)
  })
})
