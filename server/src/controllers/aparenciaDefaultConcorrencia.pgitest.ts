import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// ARQ-01 (DOC04-A2) — primeiras gravações concorrentes da aparência padrão contra PostgreSQL real. NÃO entra no
// `npm test`. Exige o banco local descartável "userpulse_arq01", já com as migrações aplicadas:
//   ARQ_DATABASE_URL=postgresql://...@127.0.0.1:PORTA/userpulse_arq01 npx tsx --test <este arquivo>
// A barreira segura somente o retorno do findFirst; create/update continuam sendo executados no PostgreSQL.

const url = process.env.ARQ_DATABASE_URL
if (!url) throw new Error('ARQ_DATABASE_URL é obrigatória.')
// sem repassar a URL nas mensagens de erro: ela pode conter senha
if (!URL.canParse(url)) throw new Error('ARQ_DATABASE_URL inválida.')
const alvo = new URL(url)
if (
  !['postgres:', 'postgresql:'].includes(alvo.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(alvo.hostname) ||
  alvo.pathname !== '/userpulse_arq01' ||
  url.includes('?') || url.includes('#')
) throw new Error('ARQ_DATABASE_URL precisa ser postgres em loopback, banco "userpulse_arq01", sem query nem hash.')
process.env.DATABASE_URL = url // antes de qualquer import do Prisma

describe('salvarDefault: primeiras gravações concorrentes (PostgreSQL real)', () => {
  let prisma: typeof import('../lib/prisma').default
  let salvarDefault: typeof import('./aparenciaWidget').salvarDefault

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    salvarDefault = (await import('./aparenciaWidget')).salvarDefault
  })
  after(async () => { await prisma?.$disconnect() })

  type Corpo = { cor_principal?: string | null; logo_url?: string | null }
  const VAZIO: Corpo = { cor_principal: '', logo_url: '' }
  const AZUL: Corpo = { cor_principal: '#112233', logo_url: 'https://exemplo.invalid/azul.png' }
  const VERDE: Corpo = { cor_principal: '#445566', logo_url: 'https://exemplo.invalid/verde.png' }
  const SEM_CONFIG = { sistema_id: null, sistema: null, cor_principal: null, logo_url: null }
  const par = (c: Corpo) => ({ cor_principal: c.cor_principal, logo_url: c.logo_url })

  async function salvar(tenantId: string, body: Corpo) {
    const out: { code: number; body: any } = { code: 200, body: undefined }
    const res: any = { status(s: number) { out.code = s; return res }, json(b: unknown) { out.body = b; return res } }
    const tenant = { id: tenantId, status: 'ACTIVE', plano: null, plano_downgrade: null }
    await salvarDefault({ body, params: {}, adminUser: { tenant_id: tenantId, tenant } } as any, res)
    return out
  }

  const linhas = (tenantId: string) => prisma.aparenciaWidget.findMany({ where: { tenant_id: tenantId } })

  async function comTenants(quantos: number, fn: (ids: string[]) => Promise<void>) {
    const ids = Array.from({ length: quantos }, () => `arq01-${randomUUID()}`)
    try {
      for (const id of ids) await prisma.tenant.create({ data: { id, nome: 'ARQ-01 fictício', slug: id, status: 'ACTIVE' } })
      await fn(ids)
    } finally {
      await prisma.aparenciaWidget.deleteMany({ where: { tenant_id: { in: ids } } })
      await prisma.tenant.deleteMany({ where: { id: { in: ids } } })
    }
  }

  // Segura só as N primeiras leituras, até todas terem lido o estado anterior a qualquer gravação;
  // releituras posteriores (disputa perdida) passam direto. `leituras` conta todas.
  async function comBarreira<T>(n: number, fn: () => Promise<T>) {
    const real = prisma.aparenciaWidget
    const errosDeGravacao: string[] = []
    let chegadas = 0
    let liberar: () => void = () => undefined
    let abortar: (e: Error) => void = () => undefined
    const todas = new Promise<void>((ok, falha) => { liberar = ok; abortar = falha })
    todas.catch(() => undefined)
    const timer = setTimeout(() => abortar(new Error('barreira não completou')), 10_000)
    const registrar = (e: any): never => { errosDeGravacao.push(`${e?.code} ${JSON.stringify(e?.meta?.target)}`); throw e }
    const trocar = (value: unknown) => Object.defineProperty(prisma, 'aparenciaWidget', { value, configurable: true, writable: true })
    trocar({
      findFirst: async (args: any) => {
        const lido = await real.findFirst(args)
        if (++chegadas <= n) {
          if (chegadas === n) liberar()
          await todas
        }
        return lido
      },
      create: (args: any) => real.create(args).catch(registrar),
      update: (args: any) => real.update(args).catch(registrar),
    })
    try {
      const resultado = await fn()
      assert.ok(chegadas >= n, 'todas as requisições precisam passar pela barreira')
      return { resultado, errosDeGravacao, leituras: chegadas }
    } finally {
      clearTimeout(timer)
      trocar(real)
    }
  }

  // Aceite: as duas respondem 200, sobra uma única linha e ela contém um dos pares enviados (sem misturar campos).
  async function conferirTenant(tenantId: string, rs: Array<{ code: number; body: any }>, enviados: Corpo[], erros: string[]) {
    const salvas = await linhas(tenantId)
    assert.equal(salvas.length, 1, 'exatamente uma linha por tenant')
    assert.equal(salvas[0].sistema_id, null)
    assert.ok(enviados.some(c => c.cor_principal === salvas[0].cor_principal && c.logo_url === salvas[0].logo_url), 'linha com valores de outra origem')
    assert.deepEqual(rs.map(r => r.code), rs.map(() => 200), `erros de gravação: ${erros.join('; ') || 'nenhum'}`)
    rs.forEach((r, i) => {
      assert.equal(r.body.tenant_id, tenantId)
      assert.equal(r.body.id, salvas[0].id)
      assert.deepEqual(par(r.body), par(enviados[i]))
    })
  }

  test('controle sem concorrência: segunda gravação atualiza a mesma linha', () => comTenants(1, async ([a]) => {
    const r1 = await salvar(a, AZUL)
    const r2 = await salvar(a, VERDE)
    assert.deepEqual([r1.code, r2.code, r2.body.id], [200, 200, r1.body.id])
    assert.deepEqual((await linhas(a)).map(par), [par(VERDE)])
  }))

  for (const [nome, corpos] of [['valores iguais', [AZUL, AZUL]], ['valores distintos', [AZUL, VERDE]]] as const) {
    test(`duas primeiras gravações, ${nome}`, () => comTenants(2, async ([a, outro]) => {
      const { resultado, errosDeGravacao, leituras } = await comBarreira(2, () => Promise.all(corpos.map(c => salvar(a, c))))
      assert.deepEqual(errosDeGravacao, ['P2002 ["tenant_id"]'], 'a disputa precisa ter ocorrido no índice parcial')
      assert.equal(leituras, 3, 'uma releitura pela requisição que perdeu')
      assert.deepEqual(await linhas(outro), [], 'segundo tenant não pode ser afetado')
      await conferirTenant(a, resultado, [...corpos], errosDeGravacao)
    }))
  }

  test('dois tenants disputando ao mesmo tempo: uma linha cada, sem cruzar valores', () => comTenants(2, async ([a, b]) => {
    const { resultado, errosDeGravacao, leituras } = await comBarreira(4, () => Promise.all([
      salvar(a, AZUL), salvar(a, AZUL), salvar(b, VERDE), salvar(b, VERDE),
    ]))
    assert.deepEqual(errosDeGravacao, ['P2002 ["tenant_id"]', 'P2002 ["tenant_id"]'])
    assert.equal(leituras, 6)
    await conferirTenant(a, resultado.slice(0, 2), [AZUL, AZUL], errosDeGravacao)
    await conferirTenant(b, resultado.slice(2), [VERDE, VERDE], errosDeGravacao)
  }))

  test('erro não relacionado (FK de tenant inexistente): 500, sem releitura nem repetição', async () => {
    const inexistente = `arq01-${randomUUID()}`
    const { resultado, errosDeGravacao, leituras } = await comBarreira(1, () => salvar(inexistente, AZUL))
    assert.equal(resultado.code, 500)
    assert.equal(errosDeGravacao.length, 1)
    assert.match(errosDeGravacao[0], /^P2003 /)
    assert.equal(leituras, 1)
    assert.deepEqual(await linhas(inexistente), [])
  })

  test('payload vazio concorrente sem configuração: 200 e nenhuma linha', () => comTenants(1, async ([a]) => {
    const { resultado } = await comBarreira(2, () => Promise.all([salvar(a, VAZIO), salvar(a, {})]))
    assert.deepEqual(resultado, [{ code: 200, body: SEM_CONFIG }, { code: 200, body: SEM_CONFIG }])
    assert.deepEqual(await linhas(a), [])
  }))

  test('vazio concorrendo com preenchido: só o preenchido grava', () => comTenants(1, async ([a]) => {
    const { resultado } = await comBarreira(2, () => Promise.all([salvar(a, VAZIO), salvar(a, AZUL)]))
    assert.deepEqual(resultado[0], { code: 200, body: SEM_CONFIG })
    assert.equal(resultado[1].code, 200)
    assert.deepEqual((await linhas(a)).map(par), [par(AZUL)])
  }))
})
