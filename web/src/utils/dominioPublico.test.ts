import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { raizVaiParaApresentacao, urlLoaderExemplo } from './dominioPublico'

const PADRAO = 'https://userpulse-prod.onrender.com/widget-loader.js'
const OUTROS_HOSTS = [
  'userpulse-866c.onrender.com',
  'userpulse-prod.onrender.com',
  'localhost',
  'www.userpulse.com.br',
  'app.userpulse.com.br',
  'userpulse.com.br.exemplo.com',
  'exemplouserpulse.com.br',
  'userpulse.com',
  'userpulse.com.br.',
  '',
]

describe('raizVaiParaApresentacao', () => {
  test('anônimo na raiz do domínio próprio vai para a apresentação', () => {
    assert.equal(raizVaiParaApresentacao('userpulse.com.br', '/', false), true)
  })

  test('com sessão a raiz continua no painel', () => {
    assert.equal(raizVaiParaApresentacao('userpulse.com.br', '/', true), false)
  })

  test('outros caminhos seguem o fluxo de login', () => {
    for (const caminho of ['/campanhas', '/trocar-senha', '/minha-assinatura', '//', '']) {
      assert.equal(raizVaiParaApresentacao('userpulse.com.br', caminho, false), false)
    }
  })

  test('endereço antigo e hosts parecidos não mudam', () => {
    for (const host of OUTROS_HOSTS) assert.equal(raizVaiParaApresentacao(host, '/', false), false, host)
  })
})

describe('urlLoaderExemplo', () => {
  test('hosts da lista usam o próprio endereço em https', () => {
    for (const host of ['userpulse.com.br', 'userpulse-866c.onrender.com']) {
      assert.equal(urlLoaderExemplo(host), `https://${host}/widget-loader.js`)
    }
  })

  test('qualquer outro host recebe o endereço anterior', () => {
    for (const host of OUTROS_HOSTS.filter(h => h !== 'userpulse-866c.onrender.com')) {
      assert.equal(urlLoaderExemplo(host), PADRAO, host)
    }
    for (const host of ['__proto__', 'constructor', 'evil.com/userpulse.com.br']) {
      assert.equal(urlLoaderExemplo(host), PADRAO, host)
    }
  })
})
