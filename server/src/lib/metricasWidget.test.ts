import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  ROTAS_CONHECIDAS, BUCKETS_LATENCIA_MS, BUCKETS_TAMANHO_B, resolverConfigMetricasWidget, rotuloRotaWidget, lerTamanhoDeclarado,
  criarColetorMetricasWidget, criarMiddlewareMetricasWidget, middlewareMetricasWidgetSeAtivo, type RegistroJanela,
} from './metricasWidget'

// OBS-001 — regra das métricas agregadas do /api/widget, sem rede, sem banco e sem timers (relógio injetado).

const avisoOriginal = console.warn

describe('configuração (opt-in)', () => {
  test('desligado por padrão e para qualquer valor que não seja 1/true; desligado não monta middleware', () => {
    for (const env of [{}, { WIDGET_METRICAS: '' }, { WIDGET_METRICAS: '0' }, { WIDGET_METRICAS: 'sim' }, { WIDGET_METRICAS_JANELA_S: '30' }]) {
      assert.equal(resolverConfigMetricasWidget(env).ativo, false)
      assert.equal(middlewareMetricasWidgetSeAtivo(env), null)
    }
  })
  test('ligado com 1/true, janela padrão de 60 s', () => {
    for (const v of ['1', 'true', ' TRUE ']) assert.deepEqual(resolverConfigMetricasWidget({ WIDGET_METRICAS: v }), { ativo: true, janelaMs: 60_000 })
    assert.equal(typeof middlewareMetricasWidgetSeAtivo({ WIDGET_METRICAS: '1' }), 'function')
  })
  test('janela configurável (10–3600 s); inválida volta ao padrão com aviso', () => {
    assert.equal(resolverConfigMetricasWidget({ WIDGET_METRICAS: '1', WIDGET_METRICAS_JANELA_S: '300' }).janelaMs, 300_000)
    console.warn = () => undefined
    try {
      for (const j of ['9', '3601', '0', '-5', '1.5', 'abc', '1e3']) assert.equal(resolverConfigMetricasWidget({ WIDGET_METRICAS: '1', WIDGET_METRICAS_JANELA_S: j }).janelaMs, 60_000, j)
    } finally { console.warn = avisoOriginal }
  })
})

describe('rótulo de rota e cardinalidade', () => {
  test('rotas conhecidas, barra final e o único caminho com parâmetro normalizados', () => {
    assert.equal(rotuloRotaWidget('GET', '/candidatas'), 'GET /candidatas')
    assert.equal(rotuloRotaWidget('post', '/evento/'), 'POST /evento')
    assert.equal(rotuloRotaWidget('PATCH', '/feedback/abc-123/telefone'), 'PATCH /feedback/:id/telefone')
    assert.equal(rotuloRotaWidget('OPTIONS', '/qualquer/coisa'), 'OPTIONS')
    for (const r of ROTAS_CONHECIDAS) { const [m, ...p] = r.split(' '); assert.equal(rotuloRotaWidget(m, p.join(' ').replace(':id', 'x')), r) }
  })
  test('método errado, caminho desconhecido ou arbitrário viram "outras"', () => {
    for (const [m, p] of [['GET', '/evento'], ['POST', '/campanha'], ['GET', '/nao-existe'], ['DELETE', '/campanha'], ['PATCH', '/feedback/a/b/telefone'], ['PATCH', '/feedback//telefone']]) assert.equal(rotuloRotaWidget(m, p), 'outras', `${m} ${p}`)
  })
  test('cardinalidade limitada: milhares de caminhos distintos geram no máximo rotas conhecidas + OPTIONS + outras', () => {
    const vistos = new Set<string>()
    for (let i = 0; i < 3000; i++) vistos.add(rotuloRotaWidget(['GET', 'POST', 'PATCH', 'OPTIONS', 'PUT'][i % 5], `/x${i}/${i * 7}/token-${i}`))
    for (const r of ROTAS_CONHECIDAS) vistos.add(r)
    assert.ok(vistos.size <= ROTAS_CONHECIDAS.length + 2, `${vistos.size}`)
  })
})

describe('tamanho declarado (Content-Length)', () => {
  test('ok, ausente e inválido', () => {
    assert.deepEqual(lerTamanhoDeclarado('1024'), { tipo: 'ok', bytes: 1024 })
    assert.deepEqual(lerTamanhoDeclarado('0'), { tipo: 'ok', bytes: 0 })
    assert.deepEqual(lerTamanhoDeclarado(undefined), { tipo: 'ausente' })
    for (const v of ['abc', '-1', '1.5', '', '99999999999999999999', ['1', '2']]) assert.deepEqual(lerTamanhoDeclarado(v), { tipo: 'invalido' }, String(v))
  })
})

describe('agregação e janelas', () => {
  function novo(janelaMs = 60_000) {
    let t = 1_000_000
    const emitidos: RegistroJanela[] = []
    const c = criarColetorMetricasWidget({ janelaMs, agora: () => t, emitir: r => emitidos.push(r) })
    return { c, emitidos, avancar: (ms: number) => { t += ms } }
  }

  test('contagem, classes de status, 413, latência (soma/max/buckets) e tamanhos declarados', () => {
    const { c, emitidos, avancar } = novo()
    c.registrar('POST /evento', 200, 5, { tipo: 'ok', bytes: 300 })
    c.registrar('POST /evento', 201, 30, { tipo: 'ok', bytes: 70_000 })
    c.registrar('POST /evento', 413, 2, { tipo: 'ok', bytes: 500_000 })
    c.registrar('POST /evento', 400, 1, { tipo: 'invalido' })
    c.registrar('POST /evento', 500, 6000, { tipo: 'ausente' })
    c.registrar('POST /evento', 0, 7)
    c.registrar('GET /candidatas', 200, 100)
    avancar(60_000); c.registrar('GET /campanha', 200, 1) // fecha a janela anterior
    assert.equal(emitidos.length, 1)
    const r = emitidos[0].rotas
    assert.deepEqual(Object.keys(r).sort(), ['GET /candidatas', 'POST /evento'])
    const e = r['POST /evento']
    assert.equal(e.total, 6)
    assert.deepEqual(e.status, { '2xx': 2, '3xx': 0, '4xx': 2, '5xx': 1, outro: 0, abortada: 1 })
    assert.equal(e.status_413, 1)
    assert.equal(e.latencia_ms.soma, 6045)
    assert.equal(e.latencia_ms.max, 6000)
    // buckets 10,25,50,100,250,500,1000,2500,5000,acima: 5,2,1,7 → ≤10 (4); 30 → ≤50; 6000 → acima
    assert.deepEqual(e.latencia_ms.buckets, [4, 0, 1, 0, 0, 0, 0, 0, 0, 1])
    assert.deepEqual(e.tamanho_declarado_bytes, { com_valor: 3, ausente: 1, invalido: 1, soma: 570_300, max: 500_000, buckets: [1, 0, 0, 0, 0, 1, 1] })
    assert.equal(r['GET /candidatas'].tamanho_declarado_bytes, undefined) // GET: sem estatística de tamanho
    assert.equal(r['GET /candidatas'].latencia_ms.buckets[3], 1)
    assert.equal(emitidos[0].buckets_latencia_ms, BUCKETS_LATENCIA_MS)
    assert.equal(emitidos[0].buckets_tamanho_bytes, BUCKETS_TAMANHO_B)
  })

  test('janela reseta: a seguinte começa do zero; janela sem tráfego não emite; nada emitido antes de fechar', () => {
    const { c, emitidos, avancar } = novo()
    c.registrar('GET /campanha', 200, 1)
    avancar(59_999); c.registrar('GET /campanha', 200, 1)
    assert.equal(emitidos.length, 0)
    avancar(1); c.registrar('GET /tour', 200, 1)
    assert.equal(emitidos.length, 1)
    assert.equal(emitidos[0].rotas['GET /campanha'].total, 2)
    assert.ok(emitidos[0].janela_inicio < emitidos[0].janela_fim)
    avancar(10 * 60_000); c.registrar('GET /tour', 200, 1) // várias janelas ociosas: um único registro, só da que teve tráfego
    assert.equal(emitidos.length, 2)
    assert.deepEqual(Object.keys(emitidos[1].rotas), ['GET /tour'])
    assert.equal(emitidos[1].rotas['GET /tour'].total, 1)
  })

  test('registro sem PII: só rótulos fixos e números, nunca path/query/token/e-mail', () => {
    const { c, emitidos, avancar } = novo()
    const alvo = '/api/widget/candidatas?email=maria@exemplo.com&token=abc123&usuario_id=u-9&public_key=pk_secreta'
    c.registrar(rotuloRotaWidget('GET', alvo), 200, 3)
    c.registrar(rotuloRotaWidget('PATCH', '/feedback/id-secreto-77/telefone'), 200, 3, lerTamanhoDeclarado('120'))
    avancar(60_000); c.registrar('GET /campanha', 200, 1)
    const texto = JSON.stringify(emitidos[0])
    for (const proibido of ['maria', 'exemplo.com', 'abc123', 'u-9', 'pk_secreta', 'id-secreto-77', 'email', 'token']) assert.ok(!texto.includes(proibido), proibido)
  })
})

describe('middleware', () => {
  function req(method: string, path: string, headers: Record<string, string> = {}): any { return { method, path, headers } }
  function res(statusCode = 200, writableFinished = true): any {
    const r: any = new EventEmitter()
    Object.assign(r, { statusCode, writableFinished, mutacoes: [] as string[] })
    for (const m of ['setHeader', 'status', 'json', 'send', 'end', 'write', 'set', 'header']) r[m] = () => { r.mutacoes.push(m) }
    return r
  }
  function coletorFalso() {
    const chamadas: any[] = []
    return { chamadas, registrar: (...a: any[]) => { chamadas.push(a) } }
  }

  test('chama next, não toca na resposta e registra rota/status/tamanho ao fechar', () => {
    const col = coletorFalso()
    const mw = criarMiddlewareMetricasWidget(col)
    const rs = res(201)
    let proximo = 0
    mw(req('POST', '/evento', { 'content-length': '2048' }), rs, () => { proximo++ })
    assert.equal(proximo, 1)
    assert.equal(col.chamadas.length, 0) // nada antes da resposta terminar
    rs.emit('close')
    assert.equal(col.chamadas.length, 1)
    const [rota, status, ms, tam] = col.chamadas[0]
    assert.deepEqual([rota, status, tam], ['POST /evento', 201, { tipo: 'ok', bytes: 2048 }])
    assert.ok(typeof ms === 'number' && ms >= 0)
    assert.deepEqual(rs.mutacoes, [])
  })

  test('conexão abortada (resposta não concluída) vira status 0; GET não mede tamanho; path com query não vaza', () => {
    const col = coletorFalso()
    const mw = criarMiddlewareMetricasWidget(col)
    const rs = res(200, false)
    mw(req('GET', '/candidatas', { 'content-length': '10' }), rs, () => undefined)
    rs.emit('close')
    assert.deepEqual([col.chamadas[0][0], col.chamadas[0][1], col.chamadas[0][3]], ['GET /candidatas', 0, undefined])
  })

  test('falha da medição nunca interfere: erro no coletor é engolido e next sempre roda', () => {
    const mw = criarMiddlewareMetricasWidget({ registrar() { throw new Error('boom') } })
    const rs = res(200)
    let proximo = 0
    mw(req('GET', '/campanha'), rs, () => { proximo++ })
    assert.doesNotThrow(() => rs.emit('close'))
    assert.equal(proximo, 1)
    const mwQuebrado = criarMiddlewareMetricasWidget(coletorFalso())
    let p2 = 0
    mwQuebrado({ get method() { throw new Error('x') } } as any, res(), () => { p2++ })
    assert.equal(p2, 1)
  })
})
