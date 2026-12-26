import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// PERF-02B — usuários únicos contados no banco, comparados com o groupBy anterior em PostgreSQL real.
// NÃO entra no `npm test`. Exige banco descartável e já migrado (dados sintéticos com IDs aleatórios):
//   REF009_PG_URL=postgresql://...@127.0.0.1:PORTA/userpulse_perf_02b_descartavel npx tsx --test <este arquivo>
// Sem query nem hash na URL. Acrescente PERF02B_BENCH=1 para medir com 10 mil e 100 mil eventos.

const url = process.env.REF009_PG_URL
if (url) {
  // ?host= e similares redirecionariam a conexão para fora do hostname validado.
  // A mensagem nunca repete a URL, que carrega a senha.
  const u = URL.canParse(url) ? new URL(url) : null
  if (
    !u || url.includes('?') || url.includes('#') ||
    !['postgres:', 'postgresql:'].includes(u.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ||
    !/^\/userpulse_perf_[a-z0-9_]*descartavel$/.test(u.pathname)
  ) throw new Error('REF009_PG_URL precisa ser postgres local, banco userpulse_perf_*descartavel, sem query/hash.')
  process.env.DATABASE_URL = url
}

describe('PERF-02B: contagem no banco equivale ao groupBy anterior', { skip: !url && 'REF009_PG_URL não definido' }, () => {
  let prisma: any
  let Prisma: any
  let dash: typeof import('./dashboard')
  const SUFIXO = randomUUID()
  const [A, B, C, BENCH] = ['a', 'b', 'c', 'bench'].map(n => `uq-${n}-${SUFIXO}`)
  const [T1, T2] = ['t1', 't2'].map(n => `uq-${n}-${SUFIXO}`)
  // Só o que este teste criou entra aqui; a limpeza nunca vai além disso.
  const campanhasCriadas: string[] = []
  const tenantsCriados: string[] = []
  const GTE = new Date('2026-03-01T03:00:00.000Z')
  const LTE = new Date('2026-04-01T02:59:59.999Z')
  const DENTRO = new Date('2026-03-15T12:00:00.000Z')

  async function limpar() {
    for (const m of ['feedback', 'eventoCampanha']) await prisma[m].deleteMany({ where: { campanha_id: { in: campanhasCriadas } } })
    await prisma.campanha.deleteMany({ where: { id: { in: campanhasCriadas } } })
    await prisma.tenant.deleteMany({ where: { id: { in: tenantsCriados } } })
  }

  // Exatamente os três groupBy que o dashboard fazia antes.
  async function original(campanhaId: string, range: { gte?: Date; lte?: Date }, incluir: boolean) {
    const eventos = dash.semSuperUsuario({ campanha_id: campanhaId, criado_em: range }, incluir)
    const feedbacks = dash.semSuperUsuario({ ...dash.whereFeedbackNps(campanhaId), criado_em: range }, incluir)
    const [v, c, r] = await Promise.all([
      prisma.eventoCampanha.groupBy({ by: ['usuario_id'], where: { ...eventos, tipo_evento: 'visualizacao', usuario_id: { not: null } } }),
      prisma.eventoCampanha.groupBy({ by: ['usuario_id'], where: { ...eventos, tipo_evento: 'clique_cta', usuario_id: { not: null } } }),
      prisma.feedback.groupBy({ by: ['usuario_id'], where: { ...feedbacks, usuario_id: { not: null } } }),
    ])
    return {
      contagens: { visualizacoes_unicas: v.length, cliques_unicos: c.length, respondentes_unicos: r.length },
      linhas: [v, c, r],
    }
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    Prisma = (await import('@prisma/client')).Prisma
    dash = await import('./dashboard')
    for (const id of [T1, T2]) {
      await prisma.tenant.create({ data: { id, nome: id, slug: id, status: 'ACTIVE', public_key: `pk-${id}` } })
      tenantsCriados.push(id)
    }
    for (const [id, tenant_id] of [[A, T1], [B, T1], [C, T2], [BENCH, T1]]) {
      await prisma.campanha.create({ data: { id, tenant_id, slug: id, nome_interno: id, titulo: 'T', descricao: 'D', tipo: 'novidade', sistema: 'erp', tela: 'home', status: 'ATIVA' } })
      campanhasCriadas.push(id)
    }

    const contextos: unknown[] = [
      undefined, Prisma.JsonNull, {}, [], 'texto', ['SUPER_USUARIO'],
      { usuario_tipo: null }, { usuario_tipo: '' }, { usuario_tipo: 'GESTOR' }, { usuario_tipo: 'super_usuario' },
      { usuario_tipo: 'SUPER_USUARIO' }, { usuario_tipo: 7 }, { usuario_tipo: ['SUPER_USUARIO'] }, { usuario_tipo: { a: 1 } },
    ]
    type Linha = { campanha_id?: string; usuario_id: string | null; criado_em?: Date; contexto?: unknown }
    const linhas: Linha[] = [
      ...contextos.map((contexto, i) => ({ usuario_id: `ctx${i}`, contexto })),
      { usuario_id: 'dup' }, { usuario_id: 'dup' },
      { usuario_id: 'misto', contexto: { usuario_tipo: 'SUPER_USUARIO' } }, { usuario_id: 'misto' },
      { usuario_id: null }, { usuario_id: '' },
      { usuario_id: 'no-gte', criado_em: GTE }, { usuario_id: 'no-lte', criado_em: LTE },
      { usuario_id: 'antes', criado_em: new Date(GTE.getTime() - 1) }, { usuario_id: 'depois', criado_em: new Date(LTE.getTime() + 1) },
      { usuario_id: 'outra-campanha', campanha_id: B }, { usuario_id: 'outro-tenant', campanha_id: C },
    ]
    for (const { campanha_id = A,criado_em = DENTRO, contexto, usuario_id } of linhas) {
      const base = { campanha_id, usuario_id, criado_em, ...(contexto === undefined ? {} : { contexto }) }
      for (const tipo_evento of ['visualizacao', 'clique_cta']) await prisma.eventoCampanha.create({ data: { ...base, tipo_evento } })
      await prisma.feedback.create({ data: { ...base, tipo_avaliacao: 'nps', nota: 9 } })
    }
    // Não podem contar: outros tipos de evento e de avaliação.
    await prisma.eventoCampanha.create({ data: { campanha_id: A, usuario_id: 'so-dispensa', tipo_evento: 'dispensa', criado_em: DENTRO } })
    for (const tipo_avaliacao of ['csat', 'utilidade_destaque']) {
      await prisma.feedback.create({ data: { campanha_id: A,usuario_id: `so-${tipo_avaliacao}`, tipo_avaliacao, criado_em: DENTRO } })
    }
  })
  after(async () => { if (prisma) { await limpar(); await prisma.$disconnect() } })

  test('mesmas contagens com e sem período e superusuário', async () => {
    for (const range of [{}, { gte: GTE }, { lte: LTE }, { gte: GTE, lte: LTE }]) {
      for (const incluir of [false, true]) {
        for (const campanha of [A, B, C]) {
          assert.deepEqual(
            await dash.contarUsuariosUnicos(campanha, range, incluir),
            (await original(campanha, range, incluir)).contagens,
            JSON.stringify({ campanha, range, incluir }),
          )
        }
      }
    }
    // Âncora absoluta: 14 contextos + dup, misto, vazio, no-gte, no-lte; o superusuário é o único excluído.
    const periodo = { gte: GTE, lte: LTE }
    assert.equal((await dash.contarUsuariosUnicos(A, periodo, true)).respondentes_unicos, 19)
    assert.equal((await dash.contarUsuariosUnicos(A, periodo, false)).respondentes_unicos, 18)
  })

  test('volume sintético', { skip: !process.env.PERF02B_BENCH && 'PERF02B_BENCH não definido' }, async () => {
    const p50 = async (fn: () => Promise<unknown>) => {
      const ms: number[] = []
      for (let i = -3; i < 30; i++) {
        const inicio = performance.now()
        await fn()
        if (i >= 0) ms.push(performance.now() - inicio)
      }
      return Number(ms.sort((a, b) => a - b)[15].toFixed(1))
    }
    for (const total of [10_000, 100_000]) {
      // BENCH foi criada por este teste: as linhas apagadas são só as da rodada anterior.
      for (const tabela of ['eventoCampanha', 'feedback']) await prisma[tabela].deleteMany({ where: { campanha_id: BENCH } })
      await prisma.$executeRaw`
        INSERT INTO eventos_campanha (id, campanha_id, tipo_evento, usuario_id, contexto, criado_em)
        SELECT ${SUFIXO}::text || '-e' || g, ${BENCH}::text,CASE WHEN g % 2 = 0 THEN 'visualizacao' ELSE 'clique_cta' END,
               'u' || (g % ${total / 4}::int), CASE WHEN g % 10 = 0 THEN '{"usuario_tipo":"SUPER_USUARIO"}'::jsonb ELSE '{}'::jsonb END,
               now() - (g % 90) * interval '1 day'
        FROM generate_series(1, ${total}::int) g`
      await prisma.$executeRaw`
        INSERT INTO feedbacks (id, campanha_id, tipo_avaliacao, nota, usuario_id, criado_em)
        SELECT ${SUFIXO}::text || '-f' || g, ${BENCH}::text,'nps', g % 11, 'u' || g, now() - (g % 90) * interval '1 day'
        FROM generate_series(1, ${total / 10}::int) g`
      await prisma.$executeRawUnsafe('ANALYZE eventos_campanha, feedbacks')

      const antes = await original(BENCH, {}, false)
      const depois = await dash.contarUsuariosUnicos(BENCH, {}, false)
      assert.deepEqual(depois, antes.contagens)
      console.log({
        total,
        linhas_antes: antes.linhas.reduce((s, l) => s + l.length, 0),
        linhas_depois: 3,
        bytes_json_antes: JSON.stringify(antes.linhas).length,
        bytes_json_depois: JSON.stringify(depois).length,
        p50_antes_ms: await p50(() => original(BENCH, {}, false)),
        p50_depois_ms: await p50(() => dash.contarUsuariosUnicos(BENCH, {}, false)),
      })
    }
  })
})
