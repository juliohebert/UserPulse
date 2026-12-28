import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  contextoDocumentoConfere, contextoDocumentoOnboarding, aplicarContextoOnboarding, criarCapacidadeInterna, derivarUsuarioOnboarding, escolherContextoOnboarding,
  escopoExecucao, onboardingInternoHabilitado, origemPermitida, sanitizarContextoEvento, sistemaOnboardingConfigurado, tenantIdDaCapacidade,
} from './onboardingInterno'
import { decidirAcessoPublico } from './tenantGuards'

// SELF-03A — regras de isolamento do onboarding interno (puras, sem banco). A prova com PG real (rota direta, tenants distintos)
// é de integração dirigida, rodada pelo mentor em PG descartável.

const linha = (over = {}) => ({ id: 'ti', status: 'ACTIVE', onboarding_interno: true, sistemas: [{ identificador: 'painel', ativo: true }], ...over })

test('flag: só "true" exato liga; sistema configurado é aparado e limitado', () => {
  assert.equal(onboardingInternoHabilitado({}), false)
  for (const v of ['1', 'TRUE', ' true', 'yes', '']) assert.equal(onboardingInternoHabilitado({ ONBOARDING_INTERNO_HABILITADO: v }), false)
  assert.equal(onboardingInternoHabilitado({ ONBOARDING_INTERNO_HABILITADO: 'true' }), true)
  assert.equal(sistemaOnboardingConfigurado({ ONBOARDING_INTERNO_SISTEMA: '  painel ' }), 'painel')
  assert.equal(sistemaOnboardingConfigurado({}), null)
  assert.equal(sistemaOnboardingConfigurado({ ONBOARDING_INTERNO_SISTEMA: 'x'.repeat(101) }), null)
})

test('capacidade interna: não é forjável por string/JSON/objeto comum', () => {
  const cap = criarCapacidadeInterna('t1')
  assert.equal(tenantIdDaCapacidade(cap), 't1')
  for (const v of ['t1', { tenantId: 't1' }, JSON.parse('{"public_key":"x"}'), null, undefined, 5, {}]) assert.equal(tenantIdDaCapacidade(v), null)
  assert.equal(tenantIdDaCapacidade(JSON.parse(JSON.stringify(cap))), null) // serializar perde o símbolo
})

test('acesso por caminho: tenant marcado nunca atende o externo; interno só atende marcado; suspenso/cancelado/nulo nunca', () => {
  assert.equal(decidirAcessoPublico({ status: 'ACTIVE', onboarding_interno: true }, false), false)
  assert.equal(decidirAcessoPublico({ status: 'ACTIVE', onboarding_interno: false }, false), true)
  assert.equal(decidirAcessoPublico({ status: 'ACTIVE', onboarding_interno: true }, true), true)
  assert.equal(decidirAcessoPublico({ status: 'ACTIVE', onboarding_interno: false }, true), false) // cliente comum nunca via caminho interno
  assert.equal(decidirAcessoPublico({ status: 'TRIAL', onboarding_interno: false }, false), true)
  assert.equal(decidirAcessoPublico({ status: 'SUSPENDED', onboarding_interno: true }, true), false)
  assert.equal(decidirAcessoPublico({ status: 'CANCELED', onboarding_interno: false }, false), false)
  assert.equal(decidirAcessoPublico(null, true), false)
})

test('contexto: exige exatamente 1 tenant marcado, não suspenso, com sistema configurado existente e ativo', () => {
  assert.deepEqual(escolherContextoOnboarding([linha()], 'painel'), { tenantId: 'ti', sistema: 'painel' })
  assert.equal(escolherContextoOnboarding([], 'painel'), null)
  assert.equal(escolherContextoOnboarding([linha(), linha({ id: 'tj' })], 'painel'), null) // ambíguo → falha fechada
  assert.equal(escolherContextoOnboarding([linha({ onboarding_interno: false })], 'painel'), null)
  assert.equal(escolherContextoOnboarding([linha({ status: 'SUSPENDED' })], 'painel'), null)
  assert.equal(escolherContextoOnboarding([linha({ sistemas: [{ identificador: 'painel', ativo: false }] })], 'painel'), null)
  assert.equal(escolherContextoOnboarding([linha({ sistemas: [] })], 'painel'), null)
  assert.equal(escolherContextoOnboarding([linha()], null), null)
})

test('contexto do documento: SHA-256(tenant\\0user) em hex; ausente/divergente/malformado rejeitados', () => {
  const ok = contextoDocumentoOnboarding('t1', 'u1')
  assert.match(ok, /^[0-9a-f]{64}$/)
  assert.equal(contextoDocumentoConfere(ok, 't1', 'u1'), true)
  assert.equal(contextoDocumentoConfere(undefined, 't1', 'u1'), false)
  assert.equal(contextoDocumentoConfere('', 't1', 'u1'), false)
  assert.equal(contextoDocumentoConfere(ok.toUpperCase(), 't1', 'u1'), false)
  assert.equal(contextoDocumentoConfere(ok, 't1', 'u2'), false)
  assert.equal(contextoDocumentoConfere(ok, 't2', 'u1'), false)
  assert.equal(contextoDocumentoConfere(['x'], 't1', 'u1'), false)
  // separador evita colisão ("a"+"bc" ≠ "ab"+"c")
  assert.notEqual(contextoDocumentoOnboarding('a', 'bc'), contextoDocumentoOnboarding('ab', 'c'))
})

test('identidade: determinística, por tenant+admin, opaca e dependente do segredo', () => {
  const a = derivarUsuarioOnboarding('segredo-1', 'tenantA', 'admin1')
  assert.equal(a, derivarUsuarioOnboarding('segredo-1', 'tenantA', 'admin1'))
  assert.notEqual(a, derivarUsuarioOnboarding('segredo-1', 'tenantB', 'admin1'))
  assert.notEqual(a, derivarUsuarioOnboarding('segredo-1', 'tenantA', 'admin2'))
  assert.notEqual(a, derivarUsuarioOnboarding('segredo-2', 'tenantA', 'admin1'))
  assert.match(a, /^ob_[0-9a-f]{32}$/)
  assert.ok(!a.includes('admin1') && !a.includes('tenantA'))
  assert.notEqual(derivarUsuarioOnboarding('s', 'ab', 'c'), derivarUsuarioOnboarding('s', 'a', 'bc')) // sem ambiguidade de concatenação
})

test('reescrita: identidade/segmentação do cliente descartadas; só campos técnicos; perfil = papel real', () => {
  const ctx = { tenantId: 'ti', sistema: 'painel' }
  const r = aplicarContextoOnboarding({
    public_key: 'pk-cliente', publicKey: 'x', sistema: 'outro', usuario_id: 'forjado', usuario_nome: 'N', usuario_email: 'a@b',
    perfil: 'ADMIN', usuario_tipo: 'cliente', cliente_id: 'c1', unidade_id: 'u1', estado: 'SP', dominio: 'x.com', modo_teste: true,
    slug: 'tour-1', tela: 'campanhas', tour_id: 't1', passo_ordem: 2,
  }, ctx, 'ob_x', 'VIEWER')
  assert.equal(tenantIdDaCapacidade(r.public_key), 'ti')
  assert.equal(r.sistema, 'painel'); assert.equal(r.usuario_id, 'ob_x')
  assert.equal(r.perfil, 'VIEWER'); assert.equal(r.usuario_tipo, 'admin_painel')
  assert.equal(r.slug, 'tour-1'); assert.equal(r.tela, 'campanhas'); assert.equal(r.tour_id, 't1'); assert.equal(r.passo_ordem, 2)
  for (const k of ['publicKey', 'usuario_nome', 'usuario_email', 'cliente_id', 'unidade_id', 'estado', 'dominio', 'modo_teste']) assert.ok(!(k in r), k)
  assert.equal(tenantIdDaCapacidade(aplicarContextoOnboarding(undefined, ctx, 'ob_x', 'ADMIN').public_key), 'ti')
})

test('catálogo interno: tipo, cursor e busca passam; escopo continua vindo do servidor', () => {
  const r = aplicarContextoOnboarding({ tipo: 'NOVIDADE', cursor: 'c', busca: 'guia', sistema: 'outro' }, { tenantId: 'ti', sistema: 'painel' }, 'ob_x', 'VIEWER')
  assert.deepEqual([r.tipo, r.cursor, r.busca, r.sistema], ['NOVIDADE', 'c', 'guia', 'painel'])
})

test('contexto de evento: contrato real por tipo (feedback jornada exato, feedback tour, refazer/rever); resto descartado', () => {
  const lixo = { email: 'a@b', cliente_id: 'c', n: { a: 1 }, valor: 'x' }
  assert.deepEqual(sanitizarContextoEvento({ feedback_valor: 'ajudou', ...lixo, refazer: true }, 'feedback_jornada'), { feedback_valor: 'ajudou' }) // exatamente 1 chave
  assert.deepEqual(sanitizarContextoEvento({ feedback_valor: 'bom', feedback_label: 'L'.repeat(300), feedback_emoji: '😀', ...lixo }, 'feedback_tour'), { feedback_valor: 'bom', feedback_label: 'L'.repeat(100), feedback_emoji: '😀' })
  assert.deepEqual(sanitizarContextoEvento({ feedback_valor: 'bom', feedback_emoji: null }, 'feedback_tour'), { feedback_valor: 'bom', feedback_emoji: null })
  assert.deepEqual(sanitizarContextoEvento({ refazer: true, rever: false, feedback_valor: 'x', ...lixo }, 'etapa_aberta'), { refazer: true, rever: false })
  assert.equal(sanitizarContextoEvento({ refazer: 'sim' }, 'etapa_aberta'), undefined)
  assert.equal(sanitizarContextoEvento(lixo, 'etapa_aberta'), undefined)
  for (const v of [null, 'x', 3, [1], undefined]) assert.equal(sanitizarContextoEvento(v, 'feedback_jornada'), undefined)
})

test('escopo de execução: idempotente, por usuário, sem forja de prefixo alheio', () => {
  assert.equal(escopoExecucao('ob_a', 'ex1'), 'ob_a:ex1')
  assert.equal(escopoExecucao('ob_a', 'ob_a:ex1'), 'ob_a:ex1') // não prefixa duas vezes (widget reaproveita o id devolvido)
  assert.equal(escopoExecucao('ob_a', escopoExecucao('ob_a', 'ex1')), 'ob_a:ex1')
  assert.notEqual(escopoExecucao('ob_a', 'ex1'), escopoExecucao('ob_b', 'ex1'))
  assert.equal(escopoExecucao('ob_a', 'ob_b:ex1'), 'ob_a:ob_b:ex1') // prefixo de outro usuário NÃO é reconhecido
  for (const v of [undefined, null, 5, '', '   ', 'x'.repeat(201), 'ob_a:', 'ob_a:' + 'x'.repeat(201)]) assert.equal(escopoExecucao('ob_a', v), undefined)
  const max = 'x'.repeat(200) // limite vale para o SUFIXO: 200 original → prefixado (>200) volta aceito no retry
  assert.equal(escopoExecucao('ob_a', max), 'ob_a:' + max); assert.equal(escopoExecucao('ob_a', 'ob_a:' + max), 'ob_a:' + max)
})

test('execução inválida nunca repassa o valor bruto (omitida → handler recusa); id do outro usuário é isolado', () => {
  const ctx = { tenantId: 't', sistema: 's' }
  const chave = (ex: string) => `${ex}:j1:b1:e1:etapa_aberta`
  const ev = (ex: unknown, ch: unknown) => ({ jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', tipo_evento: 'etapa_aberta', execucao_jornada_id: ex, chave_idempotencia: ch })
  const longo = 'y'.repeat(201)
  for (const r of [aplicarContextoOnboarding(ev(longo, chave(longo)), ctx, 'ob_a', 'ADMIN'), aplicarContextoOnboarding(ev(7, 'k'), ctx, 'ob_a', 'ADMIN'),
    aplicarContextoOnboarding(ev('ex1', 'forjada'), ctx, 'ob_a', 'ADMIN'), aplicarContextoOnboarding(ev('ob_a:' + longo, chave('ob_a:' + longo)), ctx, 'ob_a', 'ADMIN')]) {
    assert.ok(!('execucao_jornada_id' in r) && !('chave_idempotencia' in r))
  }
  const tourRuim = aplicarContextoOnboarding({ tour_id: 't', tipo_evento: 'concluido', execucao_id: longo, execucao_jornada_id: 9 }, ctx, 'ob_a', 'ADMIN')
  assert.ok(!('execucao_id' in tourRuim) && !('execucao_jornada_id' in tourRuim))
  const max = 'z'.repeat(200) // 200 original + retry com o id devolvido: aceito nos dois
  const a = aplicarContextoOnboarding(ev(max, chave(max)), ctx, 'ob_a', 'ADMIN'); const b = aplicarContextoOnboarding(ev('ob_a:' + max, chave('ob_a:' + max)), ctx, 'ob_a', 'ADMIN')
  assert.equal(a.execucao_jornada_id, 'ob_a:' + max); assert.deepEqual([a.execucao_jornada_id, a.chave_idempotencia], [b.execucao_jornada_id, b.chave_idempotencia])
  const alheio = aplicarContextoOnboarding(ev('ob_b:ex1', chave('ob_b:ex1')), ctx, 'ob_a', 'ADMIN') // mesmo id do outro usuário: namespace próprio
  assert.equal(alheio.execucao_jornada_id, 'ob_a:ob_b:ex1')
  assert.notEqual(alheio.execucao_jornada_id, aplicarContextoOnboarding(ev('ex1', chave('ex1')), ctx, 'ob_b', 'ADMIN').execucao_jornada_id)
})

test('execução em eventos: chave do cliente validada no formato original e recalculada com o id escopado; retry/relação preservados', () => {
  const ctx = { tenantId: 't', sistema: 's' }
  const chave = (ex: string, tipo = 'etapa_aberta') => `${ex}:j1:b1:e1:${tipo}`
  const ev = (ex: string, ch: string, tipo = 'etapa_aberta') => ({ jornada_id: 'j1', bloco_id: 'b1', etapa_id: 'e1', tipo_evento: tipo, execucao_jornada_id: ex, chave_idempotencia: ch })
  const a = aplicarContextoOnboarding(ev('ex1', chave('ex1')), ctx, 'ob_a', 'ADMIN')
  assert.equal(a.execucao_jornada_id, 'ob_a:ex1'); assert.equal(a.chave_idempotencia, chave('ob_a:ex1'))
  const b = aplicarContextoOnboarding(ev('ex1', chave('ex1')), ctx, 'ob_b', 'ADMIN') // mesmo id, outro usuário → chaves distintas
  assert.notEqual(b.chave_idempotencia, a.chave_idempotencia)
  const retry = aplicarContextoOnboarding(ev('ex1', chave('ex1')), ctx, 'ob_a', 'ADMIN') // retry idêntico → mesma chave (idempotência)
  assert.deepEqual([retry.execucao_jornada_id, retry.chave_idempotencia], [a.execucao_jornada_id, a.chave_idempotencia])
  const devolvido = aplicarContextoOnboarding(ev('ob_a:ex1', chave('ob_a:ex1')), ctx, 'ob_a', 'ADMIN') // widget reenvia o id devolvido
  assert.deepEqual([devolvido.execucao_jornada_id, devolvido.chave_idempotencia], [a.execucao_jornada_id, a.chave_idempotencia])
  const invalida = aplicarContextoOnboarding(ev('ex1', 'chave-forjada'), ctx, 'ob_a', 'ADMIN') // omitida → handler recusa 400
  assert.deepEqual([invalida.execucao_jornada_id, invalida.chave_idempotencia], [undefined, undefined])
  const tour = aplicarContextoOnboarding({ tour_id: 't1', tipo_evento: 'concluido', execucao_id: 'tx1', origem: 'jornada', jornada_id: 'j1', execucao_jornada_id: 'ex1' }, ctx, 'ob_a', 'ADMIN')
  assert.equal(tour.execucao_id, 'ob_a:tx1'); assert.equal(tour.execucao_jornada_id, a.execucao_jornada_id) // relação tour↔jornada preservada
  const fb = aplicarContextoOnboarding({ jornada_id: 'j1', tipo_evento: 'feedback_jornada', execucao_jornada_id: 'x', chave_idempotencia: 'y', contexto: { feedback_valor: 'ajudou', z: 1 } }, ctx, 'ob_a', 'ADMIN')
  assert.deepEqual(fb.contexto, { feedback_valor: 'ajudou' }); assert.ok(!('execucao_jornada_id' in fb) && !('chave_idempotencia' in fb))
})

test('origin: escrita exige Origin exato (host + protocolo); GET livre', () => {
  assert.equal(origemPermitida('GET', 'https://evil.example', 'app.exemplo', true), true)
  assert.equal(origemPermitida('POST', 'https://app.exemplo', 'app.exemplo', true), true)
  assert.equal(origemPermitida('POST', undefined, 'app.exemplo', true), false) // ausente não passa
  assert.equal(origemPermitida('POST', 'null', 'app.exemplo', true), false)
  assert.equal(origemPermitida('POST', 'https://evil.example', 'app.exemplo', true), false)
  assert.equal(origemPermitida('POST', 'https://app.exemplo:8443', 'app.exemplo', true), false) // porta diferente
  assert.equal(origemPermitida('POST', 'http://app.exemplo', 'app.exemplo', true), false) // http em produção
  assert.equal(origemPermitida('POST', 'http://app.exemplo', 'app.exemplo', false), false) // http fora de loopback
  assert.equal(origemPermitida('POST', 'http://localhost:5173', 'localhost:5173', false), true) // dev loopback
  assert.equal(origemPermitida('POST', 'http://localhost:5173', 'localhost:5173', true), false) // nunca em produção
  assert.equal(origemPermitida('POST', 'https://app.exemplo', undefined, true), false)
})
