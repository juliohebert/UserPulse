import { test } from 'node:test'
import assert from 'node:assert/strict'
import { URL_EXTERNA_MAX, validarUrlExternaHttps } from './validacao'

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
