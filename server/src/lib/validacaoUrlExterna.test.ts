import { test } from 'node:test'
import assert from 'node:assert/strict'
import { erroUrlCampanha, neutralizarUrlsCampanha, URL_EXTERNA_MAX, urlCampanhaSegura, validarUrlExternaHttps } from './validacao'
import { validarConteudos, validarDestaques } from './campanhaItens'
import { campanhaExecutavelEmJornada } from '../controllers/jornadas'

// SEC-CTA-01 — valores inválidos são marcadores inofensivos, só para exercitar a regra.
const RUINS_CTA = ['javascript:marcador', 'JaVaScRiPt:marcador', '  javascript:marcador', 'java\tscript:marcador', 'https://exemplo.com/\n', 'data:text/plain,marcador', 'vbscript:marcador', 'file:///marcador', 'ftp://exemplo.com', 'https://usuario:senha@exemplo.com', '//usuario@exemplo.com', 'https://exemplo.com\\x', 'https://exemplo.com/\u0085', 'localhost:3000/x', 'http://']

test('SEC-CTA-01: esquemas e formatos permitidos por tipo', () => {
  const comuns = ['https://exemplo.com/a?b=1#c', 'HTTP://exemplo.com', '  https://exemplo.com  ', '//exemplo.com/a', '/agenda', 'continuar', '?aba=1', '#topo', 'www.exemplo.com', 'https://exemplo.com/' + 'a'.repeat(5000)]
  for (const ok of comuns) for (const tipo of ['cta', 'video'] as const) assert.equal(urlCampanhaSegura(ok, tipo), true, ok)
  for (const ok of ['mailto:ajuda@exemplo.com', 'tel:+5583999999999']) {
    assert.equal(urlCampanhaSegura(ok, 'cta'), true, ok)
    assert.equal(urlCampanhaSegura(ok, 'video'), false, ok)
  }
  for (const ruim of RUINS_CTA) for (const tipo of ['cta', 'video'] as const) assert.equal(urlCampanhaSegura(ruim, tipo), false, JSON.stringify(ruim))
})

test('SEC-CTA-01: vazio opcional passa; inválido não vira vazio e a mensagem não ecoa o valor', () => {
  for (const vazio of [undefined, null, '', '   ']) assert.equal(erroUrlCampanha(vazio, 'cta'), null)
  for (const ruim of ['\n', '\t', 5, {}, ['https://exemplo.com'], 'javascript:marcador']) assert.notEqual(erroUrlCampanha(ruim, 'cta'), null, JSON.stringify(ruim))
  assert.doesNotMatch(erroUrlCampanha('javascript:marcador', 'cta')!, /marcador/)
})

test('SEC-CTA-01: itens e destaques recusam URL inválida', () => {
  const conteudo = (extra: Record<string, unknown>) => validarConteudos([{ titulo: 'T', descricao: 'D', ...extra }]).erro
  assert.match(conteudo({ texto_botao: 'Ir', url_botao: 'javascript:marcador' })!, /^Conteúdo 1: Link do botão inválido/)
  assert.match(conteudo({ video_url: 'mailto:a@exemplo.com' })!, /^Conteúdo 1: Link de vídeo inválido/)
  assert.equal(conteudo({ texto_botao: 'Ir', url_botao: 'tel:123', video_url: '/video' }), null)
  assert.match(validarDestaques([{ data_cy: 'a', titulo: 'T', url_botao: 'javascript:marcador' }]).erro!, /^Destaque 1:/)
})

test('SEC-CTA-01: resposta pública anula só o inválido, sem alterar o registro', () => {
  const registro = {
    url_botao: 'javascript:marcador', video_url: '/video', imagem_url: 'img',
    conteudos: [{ id: 'a', url_botao: 'https://exemplo.com', video_url: 'javascript:marcador' }],
    destaques: [{ id: 'b', url_botao: 'data:text/plain,marcador' }],
  }
  const antes = JSON.stringify(registro)
  assert.deepEqual(neutralizarUrlsCampanha(registro), {
    url_botao: null, video_url: '/video', imagem_url: 'img',
    conteudos: [{ id: 'a', url_botao: 'https://exemplo.com', video_url: null }],
    destaques: [{ id: 'b', url_botao: null }],
  })
  assert.equal(JSON.stringify(registro), antes)
})

test('SEC-CTA-01: CTA inválido não é ação de conclusão em Jornada', () => {
  const base = { feedback_habilitado: false, exige_confirmacao_leitura: false, url_botao: 'javascript:marcador', conteudos: [], destaques: [] }
  assert.equal(campanhaExecutavelEmJornada(base), false)
  assert.equal(campanhaExecutavelEmJornada({ ...base, exige_confirmacao_leitura: true }), true)
  assert.equal(campanhaExecutavelEmJornada({ ...base, conteudos: [{ url_botao: 'mailto:a@exemplo.com' }] }), true)
  // Com conteúdos, só eles são desenhados: legado válido não torna a etapa executável.
  assert.equal(campanhaExecutavelEmJornada({ ...base, url_botao: 'https://exemplo.com', conteudos: [{ url_botao: 'javascript:marcador' }] }), false)
})

// HELP-02 — regra de URL externa de etapa link (só sintaxe; nunca consulta rede).

test('aceita https absoluto (com porta, caminho, query e âncora)', () => {
  for (const ok of ['https://exemplo.com', 'https://ajuda.exemplo.com.br:8443/a/b?x=1#topo', '  HTTPS://Exemplo.com/p  ']) assert.equal(validarUrlExternaHttps(ok), null, ok)
})

test('bloqueia esquemas não https, relativas e malformadas', () => {
  for (const ruim of ['http://exemplo.com', 'javascript:alert(1)', 'data:text/html,x', 'ftp://exemplo.com', '//exemplo.com', '/ajuda', 'exemplo.com', 'https:exemplo.com', 'https://', '', '   ', 'https://exa mple.com', 'https:///exemplo.com', 'https:////exemplo.com', 'https://?x=1', 'https://#a']) {
    assert.notEqual(validarUrlExternaHttps(ruim), null, ruim)
  }
  for (const naoTexto of [undefined, null, 5, {}, ['https://a.com']]) assert.notEqual(validarUrlExternaHttps(naoTexto), null)
})

test('bloqueia credenciais, controles, barra invertida e tamanho excessivo', () => {
  for (const ruim of ['https://user:pw@exemplo.com', 'https://user@exemplo.com', 'https://exemplo.com/\u0000', 'https://exemplo.com/\n', 'https://exemplo.com\\@x.com', 'https://exemplo.com/\u007f']) {
    assert.notEqual(validarUrlExternaHttps(ruim), null, JSON.stringify(ruim))
  }
  for (const ruim of ['https://exemplo.com/\n', '\thttps://exemplo.com', 'https://exemplo.com/\r\n', 'https://exemplo.com/a b']) assert.notEqual(validarUrlExternaHttps(ruim), null, JSON.stringify(ruim))
  assert.equal(validarUrlExternaHttps('   https://exemplo.com/p   '), null, 'espaços externos ordinários são tolerados')
  assert.equal(validarUrlExternaHttps('https://e.com/' + 'a'.repeat(URL_EXTERNA_MAX - 14)), null)
  assert.notEqual(validarUrlExternaHttps('https://e.com/' + 'a'.repeat(URL_EXTERNA_MAX)), null)
})
