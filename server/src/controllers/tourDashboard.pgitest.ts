/**
 * PERF-03 — diferencial contra PG descartável: agregação SQL do dashboard de tour x funções em memória. NÃO entra no `npm test`:
 *   PERF03_PG_URL=postgresql://...@127.0.0.1:PORTA/perf03_descartavel npx tsx --test src/controllers/tourDashboard.pgitest.ts
 * PERF03_BENCH=1 acrescenta a comparação de tempo/linhas sobre 175k eventos. Requer o banco já migrado.
 * Só dados sintéticos; apaga apenas fixtures dos tenants "perf03".
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

const url = process.env.PERF03_PG_URL
if (url) {
  const u = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(u.hostname) || !u.pathname.includes('descartavel')) throw new Error('PERF03_PG_URL precisa apontar para banco local "descartavel".')
  process.env.DATABASE_URL = url
}

const TENANTS = ['perf03t1', 'perf03t2']
const TIPOS = ['inicio', 'passo_visualizado', 'passo_visualizado', 'passo_visualizado', 'elemento_nao_encontrado', 'pulado', 'concluido', 'feedback_tour', 'tour_iniciado', 'desconhecido']
const ORDENS = [0, 5, 5, 9] // repetida e não contígua

describe('PERF-03: agregação do dashboard de tour', { skip: !url && 'PERF03_PG_URL não definido' }, () => {
  let prisma: any; let T: typeof import('./tours'); let A: typeof import('../lib/tourDashboardAgregacao')
  let original: any
  let wheres: any[] = []
  const tours: Record<string, any> = {}

  const limpar = async () => {
    const tour = { tenant_id: { in: TENANTS } }
    await original.deleteMany({ where: { tour } })
    await prisma.tourPasso.deleteMany({ where: { tour } })
    await prisma.tourGuiado.deleteMany({ where: tour })
    await prisma.tenant.deleteMany({ where: { id: { in: TENANTS } } })
  }

  // Massa determinística: mesma semente, mesmos eventos.
  const gerar = (tourId: string, prefixo: string, n: number) => {
    let s = 12345
    const um = <V>(lista: V[]): V => lista[(s = (s * 48271) % 2147483647) % lista.length]
    const contextos: any[] = [
      undefined, [], ['x'], 'texto', 7, {},
      { cliente_id: 'c1', cliente_nome: 'Acme Ltda', usuario_nome: 'Ana Souza', usuario_email: 'ana@ex.com', unidade_id: 'u9', unidade_nome: 'Centro' },
      { cliente_id: 5, cliente_nome: 'acme', usuario_nome: 'ANA', clinica_id: 'u9', clinica_nome: 'Clínica Sul' },
      { cliente_id: '5', cliente_nome: '100% _teste\\ fim', usuario_nome: 'a_b', unidade_nome: '50%' },
      { cliente_nome: ['Acme'], usuario_nome: 5, usuario_email: null, unidade_id: { v: 'u9' }, clinica_nome: 'centro' },
    ]
    const valores = ['muito_util', 'ajudou', 'nao_ajudou', 'toString', 'outro', '', 3, null, undefined]
    const datas = ['2026-12-09T23:59:59.999Z', '2026-12-10T00:00:00.000Z', '2026-12-10T12:00:00.000Z', '2026-12-11T02:59:59.999Z', '2026-12-11T23:59:59.999Z', '2026-12-12T15:00:00.000Z']
    return Array.from({ length: n }, (_, i) => {
      const tipo_evento = um(TIPOS)
      let contexto = um(contextos)
      if (tipo_evento === 'feedback_tour' && um([true, true, false])) contexto = { ...(contexto?.cliente_id ? contexto : {}), feedback_valor: um(valores) }
      return {
        id: `${prefixo}-${i}`, tour_id: tourId, tipo_evento, contexto,
        execucao_id: um([...Array(60).fill(null), ...Array(30).fill(''), ...Array.from({ length: 300 }, (_v, k) => `${prefixo}-e${k}`)]),
        passo_ordem: um([null, 0, 0, 5, 5, 7, 9, 9, 12]),
        origem: um([null, 'autonomo', 'jornada', 'outra', '']),
        usuario_id: um([null, 'u1', 'U1-maiusculo', 'user_%', 'a\\b']),
        criado_em: new Date(um(datas)),
      }
    })
  }

  const chamar = async (chave: string, query: Record<string, string> = {}, tenant = 'perf03t1') => {
    wheres = []
    const res = { statusCode: 200, body: undefined as any, status(c: number) { this.statusCode = c; return this }, json(b: unknown) { this.body = b; return this } }
    await T.buscarDashboard({ adminUser: { tenant_id: tenant }, params: { id: tours[chave].id }, query } as any, res as any)
    return res
  }

  // Oráculo: os eventos que o próprio whereComum (Prisma) seleciona, agregados em memória.
  const oraculo = async (where: any, passos: Array<{ ordem: number; titulo: string }>) => {
    const eventos = await original.findMany({ where, select: { id: true, tipo_evento: true, passo_ordem: true, execucao_id: true, origem: true } })
    const feedbacks = await original.findMany({ where: { ...where, tipo_evento: 'feedback_tour' }, select: { contexto: true } })
    const por_origem = T.montarResumoPorOrigem(eventos)
    const soma = (k: 'execucoes' | 'iniciados' | 'concluidos' | 'pulados') => por_origem.reduce((t, i) => t + i[k], 0)
    const iniciados = soma('iniciados')
    return {
      iniciados, concluidos: soma('concluidos'), pulados: soma('pulados'), execucoes: soma('execucoes'),
      taxa_conclusao: iniciados > 0 ? Math.round((soma('concluidos') / iniciados) * 1000) / 10 : 0,
      elementos_nao_encontrados: eventos.filter((e: any) => e.tipo_evento === 'elemento_nao_encontrado').length,
      funil_por_passo: T.montarFunilPorExecucoes(passos, eventos),
      feedback: T.montarResumoFeedback(feedbacks),
      por_origem,
    }
  }

  const conferir = async (chave: string, query: Record<string, string>) => {
    const r = await chamar(chave, query)
    const rotulo = `${chave} ${JSON.stringify(query)}`
    assert.equal(r.statusCode, 200, rotulo)
    assert.ok(wheres[0]?.tour_id, `whereComum não capturado: ${rotulo}`)
    // O 1º count é whereComum + tipo_evento; o oráculo precisa dos eventos de todos os tipos.
    const { tipo_evento, ...whereComum } = wheres[0]
    assert.equal(tipo_evento, 'elemento_nao_encontrado', rotulo)
    const esperado = await oraculo(whereComum, r.body.tour.passos)
    assert.deepEqual(Object.fromEntries(Object.keys(esperado).map(k => [k, r.body[k]])), esperado, rotulo)
    return r.body
  }

  before(async () => {
    prisma = (await import('../lib/prisma')).default
    T = await import('./tours'); A = await import('../lib/tourDashboardAgregacao')
    original = prisma.eventoTour
    // Captura o whereComum real (1º count) e proíbe leitura de eventos sem limite na rota.
    Object.defineProperty(prisma, 'eventoTour', { configurable: true, value: {
      count: (args: any) => { wheres.push(args.where); return original.count(args) },
      findMany: (args: any) => { assert.ok(args.take, 'findMany sem take no dashboard'); return original.findMany(args) },
    } })
    await limpar()
    for (const t of TENANTS) await prisma.tenant.create({ data: { id: t, nome: t, slug: t, status: 'TRIAL', trial_fim: new Date(Date.now() + 86_400_000), public_key: `pk-${t}` } })
    for (const [chave, tenant_id, ordens] of [['principal', 'perf03t1', ORDENS], ['vizinho', 'perf03t1', ORDENS], ['alheio', 'perf03t2', ORDENS], ['semPassos', 'perf03t1', []], ['semVista', 'perf03t1', [0, 5]],['bench', 'perf03t1', [0, 5, 9]]] as const) {
      tours[chave] = await prisma.tourGuiado.create({
        data: { tenant_id, slug: chave, titulo: chave, sistema: 'perf03', passos: { create: ordens.map((ordem, i) => ({ ordem, titulo: `Passo ${i}`, seletor: `s${i}` })) } },
        include: { passos: { orderBy: { ordem: 'asc' } } },
      })
    }
    const base = { tour_id: tours.principal.id, criado_em: new Date('2026-12-10T12:00:00Z') }
    await original.createMany({ data: [
      ...gerar(tours.principal.id, 'p3', 1500),
      ...gerar(tours.vizinho.id, 'p3v', 200),
      ...gerar(tours.alheio.id, 'p3a', 200),
      ...gerar(tours.semPassos.id, 'p3s', 100),
      // execução cujo id coincide com a chave sintética de um evento legado
      { ...base, id: 'p3-colisao', tipo_evento: 'inicio', execucao_id: null, origem: 'jornada' },
      { ...base, id: 'p3-colidente', tipo_evento: 'concluido', execucao_id: 'legado:p3-colisao', origem: 'jornada' },
    ] })
  })
  after(async () => {
    if (!prisma) return
    await limpar()
    delete prisma.eventoTour
    await prisma.$disconnect()
  })

  const filtros = (): Array<Record<string, string>> => {
    const por = (chave: string, valores: string[]) => valores.map(v => ({ [chave]: v }))
    return [
      ...por('origem', ['autonomo', 'jornada', 'desconhecida', 'todas']),
      ...por('data_inicio', ['2026-12-10', '2026-12-10T00:00:00.000Z', 'invalida']),
      ...por('data_fim', ['2026-12-10', '2026-12-11', 'invalida']),
      ...por('passo_ordem', ['0', '5', '7', 'abc']),
      ...por('passo_id', [tours.principal.passos[2].id, 'inexistente']),
      ...por('cliente', ['c1', '5', 'Acme', 'acme', '%', '_', '\\', '100% _teste\\', 'nada']),
      ...por('usuario', ['u1', 'ana', 'Ana', '@ex.com', '%', '_', '\\', 'a_b']),
      ...por('unidade', ['u9', 'Centro', 'centro', 'Clínica', 'Clinica', '50%']),
      ...por('tipo_evento', ['feedback_tour', 'elemento_nao_encontrado']),
      ...por('busca', ['ana', 'concluido']),
      ...por('page', ['3']),
    ]
  }

  test('sem filtro: massa exercita todos os agregados', async () => {
    const corpo = await conferir('principal', {})
    assert.ok(corpo.iniciados && corpo.concluidos && corpo.pulados && corpo.feedback.total)
    assert.equal(corpo.por_origem.length, 3)
    for (const p of corpo.funil_por_passo) assert.ok(p.visualizacoes && p.elemento_nao_encontrado && p.avancos_estimados && p.abandonos_estimados)
  })

  test('cada filtro e cada par de filtros diferentes', async () => {
    const lista = filtros()
    for (const filtro of lista) await conferir('principal', filtro)
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        if (Object.keys(lista[i])[0] !== Object.keys(lista[j])[0]) await conferir('principal', { ...lista[i], ...lista[j] })
      }
    }
  })

  test('execução moderna com falha sem visualização aparece no funil', async () => {
    const base = { tour_id: tours.semVista.id, execucao_id: 'sv-a', passo_ordem: 0 }
    await original.createMany({ data: [
      { ...base, id: 'p3-sv-inicio', tipo_evento: 'inicio' },
      { ...base, id: 'p3-sv-falha', tipo_evento: 'elemento_nao_encontrado' },
    ] })
    const funil = (await conferir('semVista', {})).funil_por_passo
    assert.deepEqual(funil.map((p: any) => [p.visualizacoes, p.elemento_nao_encontrado, p.taxa_continuidade, p.taxa_queda]), [[0, 1, null, null], [0, 0, null, null]])
  })

  test('todos combinados, tour sem passos e outro tour', async () => {
    const todos = { origem: 'desconhecida', data_inicio: '2026-12-09', data_fim: '2026-12-12', passo_ordem: '5', cliente: 'Acme', usuario: 'Ana', unidade: 'u9', busca: 'ana', tipo_evento: 'inicio' }
    await conferir('principal', todos)
    assert.deepEqual((await conferir('semPassos', {})).funil_por_passo, [])
    await conferir('vizinho', {})
  })

  test('tour de outro tenant responde 404 sem consultar eventos', async () => {
    assert.equal((await chamar('principal', {}, 'perf03t2')).statusCode, 404)
    assert.equal((await chamar('alheio')).statusCode, 404)
    assert.equal(wheres.length, 0)
  })

  test('175k: tempo e linhas, antes x depois', { skip: process.env.PERF03_BENCH !== '1' && 'PERF03_BENCH=1 não definido', timeout: 600_000 }, async t => {
    const { id, passos } = tours.bench
    // 25.000 execuções de 7 eventos; ~30% sem execucao_id (legado).
    await prisma.$executeRaw`
      INSERT INTO eventos_tour (id, tour_id, tipo_evento, passo_ordem, execucao_id, origem, contexto, criado_em)
      SELECT 'p3b-' || g, ${id},
        CASE g % 7 WHEN 0 THEN 'inicio' WHEN 4 THEN 'elemento_nao_encontrado' WHEN 5 THEN (CASE WHEN g % 3 = 0 THEN 'pulado' ELSE 'concluido' END) WHEN 6 THEN 'feedback_tour' ELSE 'passo_visualizado' END,
        CASE g % 7 WHEN 1 THEN 0 WHEN 2 THEN 5 WHEN 3 THEN 9 WHEN 4 THEN 5 END,
        CASE WHEN (g / 7) % 10 < 3 THEN NULL ELSE 'p3b-e' || (g / 7) END,
        (ARRAY['autonomo', 'jornada', NULL])[1 + (g / 7) % 3],
        jsonb_build_object('usuario_nome', 'Pessoa ' || (g / 7), 'feedback_valor', (ARRAY['muito_util', 'ajudou', 'nao_ajudou'])[1 + g % 3]),
        TIMESTAMP '2026-12-01' + (g % 30) * INTERVAL '1 day'
      FROM generate_series(0, 174999) AS g`
    await prisma.$executeRawUnsafe('ANALYZE eventos_tour')

    const medir = async (nome: string, fn: () => Promise<{ linhas: number; bytes: number }>) => {
      await fn() // aquecimento
      const tempos: number[] = []
      let volume = { linhas: 0, bytes: 0 }
      for (let i = 0; i < 5; i++) {
        const inicio = performance.now()
        volume = await fn()
        tempos.push(performance.now() - inicio)
      }
      tempos.sort((a, b) => a - b)
      t.diagnostic(`${nome}: mediana ${tempos[2].toFixed(0)}ms (${tempos[0].toFixed(0)}–${tempos[4].toFixed(0)}), ${volume.linhas} linhas, ~${volume.bytes} bytes de JSON`)
    }
    await medir('antes (eventos em Node)', async () => {
      const eventos = await original.findMany({ where: { tour_id: id }, select: { id: true, tipo_evento: true, passo_ordem: true, execucao_id: true, origem: true } })
      const feedbacks = await original.findMany({ where: { tour_id: id, tipo_evento: 'feedback_tour' }, select: { contexto: true } })
      T.montarFunilPorExecucoes(passos, eventos); T.montarResumoPorOrigem(eventos); T.montarResumoFeedback(feedbacks)
      return { linhas: eventos.length + feedbacks.length, bytes: JSON.stringify(eventos).length + JSON.stringify(feedbacks).length }
    })
    await medir('depois (agregado no PG)', async () => {
      const dados = await A.agregarDashboardTour(prisma, { tourId: id, passoOrdem: null }, passos.map((p: any) => p.ordem), ['muito_util', 'ajudou', 'nao_ajudou'])
      return { linhas: 1, bytes: JSON.stringify(dados).length }
    })
    await conferir('bench', {})
  })
})
