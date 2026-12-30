import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { montarEmailRedefinicaoSenha } from './redefinirSenha'
import { montarEmailConviteUsuario } from './conviteUsuario'
import { montarEmailBoasVindas } from './boasVindas'
import { montarEmailAlertaTrial } from './alertaTrial'
import { montarEmailSeguimentoRegua } from './seguimentoRegua'

const NOME = `Ana <a href="https://mal.example">&'`
const ESCAPADO = 'Ana &lt;a href=&quot;https://mal.example&quot;&gt;&amp;&#39;'
const URL_COM_QUERY = 'https://app.userpulse.com.br/x?token=abc123&origem=e%20mail'

function montarTodos(url: string, nome = NOME) {
  return [
    montarEmailRedefinicaoSenha('a@x.com', { nomeResponsavel: nome, urlRedefinicao: url, validadeMinutos: 30 }),
    montarEmailConviteUsuario('a@x.com', { tenantNome: nome, convidadoPorNome: nome, urlConvite: url, validadeDias: 7 }),
    montarEmailBoasVindas('a@x.com', { nomeResponsavel: nome, diasTrial: 14, limiteCampanhas: 10, limiteTours: 1, limiteJornadas: null, urlProduto: url }),
    montarEmailAlertaTrial('a@x.com', 'D3', { nomeResponsavel: nome, urlAssinatura: url }),
  ]
}

describe('layout dos e-mails transacionais', () => {
  test('nome e tenant são escapados no HTML e ficam literais no texto', () => {
    for (const msg of montarTodos(URL_COM_QUERY)) {
      assert.ok(msg.html.includes(ESCAPADO), msg.subject)
      assert.ok(!msg.html.includes('<a href="https://mal.example"'), msg.subject)
      assert.ok(msg.text.includes(NOME), msg.subject)
    }
  })

  test('um único link, com a query preservada e o token só dentro do href', () => {
    for (const msg of montarTodos(URL_COM_QUERY, 'Ana')) {
      const hrefs = [...msg.html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!.replace(/&amp;/g, '&'))
      assert.deepEqual(hrefs, [URL_COM_QUERY], msg.subject)
      assert.equal(msg.html.split('abc123').length - 1, 1, msg.subject)
      assert.equal(msg.text.split(URL_COM_QUERY).length - 1, 1, msg.subject)
    }
  })

  test('URL que não é http/https nunca vira link no HTML', () => {
    for (const msg of montarTodos('javascript:alert(1)', 'Ana')) {
      assert.doesNotMatch(msg.html, /href=|javascript:/, msg.subject)
    }
  })

  test('aspas na URL não escapam do atributo href', () => {
    for (const msg of montarTodos('https://app.userpulse.com.br/"onmouseover="x', 'Ana')) {
      assert.doesNotMatch(msg.html, /"onmouseover="/, msg.subject)
    }
  })

  test('sem recursos externos, sem promessa de resposta e sem travessão', () => {
    for (const msg of montarTodos(URL_COM_QUERY, 'Ana')) {
      assert.doesNotMatch(msg.html, /<img|<script|<link|src=|url\(|@import/i, msg.subject)
      assert.doesNotMatch(msg.html + msg.text, /responder este e-mail|—/, msg.subject)
    }
  })

  test('follow-up da régua: só a logo estática, sem query, com ou sem nome do sistema', () => {
    const logo = '<img src="https://userpulse.com.br/favicon.png" alt="" width="20" height="20" '
    const dados = { mensagem: 'Pode contar mais?', urlResposta: URL_COM_QUERY, urlSair: 'https://exemplo.test/sair' }
    const comNome = montarEmailSeguimentoRegua('a@x.com', { ...dados, sistemaNome: 'Sistema Exemplo' })
    const semNome = montarEmailSeguimentoRegua('a@x.com', dados)

    for (const msg of [comNome, semNome]) {
      assert.equal(msg.html.split('<img').length - 1, 1, msg.subject)
      assert.ok(msg.html.includes(logo), msg.subject)
      assert.doesNotMatch(msg.html, /<script|<link|url\(|@import/i, msg.subject)
      assert.doesNotMatch(msg.text, /favicon/, msg.subject)
      assert.match(msg.html, /Enviado pela plataforma UserPulse<br>/, msg.subject)
    }
    assert.match(comNome.html, />Sistema Exemplo<\/span>\n<div [^>]*><img [^>]*><span [^>]*>via UserPulse<\/span><\/div>/)
    assert.match(semNome.html, /<img [^>]*><span class="up-marca" [^>]*>UserPulse<\/span>/)
    assert.doesNotMatch(semNome.html, /via UserPulse|Seu feedback</)
  })

  test('recuperação e convite usam a validade recebida', () => {
    const [redefinicao, convite] = montarTodos(URL_COM_QUERY)
    assert.match(redefinicao!.html, /válido por 30 minutos/)
    assert.match(redefinicao!.text, /válido por 30 minutos/)
    assert.match(convite!.html, /válido por 7 dias/)
    assert.match(convite!.text, /válido por 7 dias/)
  })
})
