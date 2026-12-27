import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import type { AutorizacaoPreviaResposta } from '../types'
import {
  criarAbridorAutorizado, ERRO_POPUP, mensagemErroAutorizacao, montarPedidoTour, montarUrlAutorizada, prepararAberturaTour,
  validarDestino, type AbaDestino, type PassoRascunho,
} from './autorizacaoPrevia'

const P = 'userpulse_autorizacao_tour'
const sistema = { id: 's1', url_base: 'https://app.cliente.test/base', dominios: ['outro.cliente.test'] }
const passo: PassoRascunho = {
  titulo: 'Passo', descricao: null, seletor_tipo: 'css', seletor: '#a', tooltip_posicao: 'auto',
  acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual', seletor_confirmacao: null, secao: null,
}
const dados = { modo: 'previa' as const, titulo: ' T ', descricao: '', prioridade: 0, passos: [passo] }
const resposta = (extra: Partial<AutorizacaoPreviaResposta> = {}): AutorizacaoPreviaResposta => ({
  token: 'tk.sintetico', expira_em: new Date(Date.now() + 600_000).toISOString(), origin: 'https://app.cliente.test', sistema: 'erp', ...extra,
})

function aba() {
  const estado = { fechamentos: 0, urls: [] as string[] }
  const janela: AbaDestino = {
    opener: {}, closed: false,
    close: () => { estado.fechamentos++ },
    location: { replace: url => { estado.urls.push(url) } },
  }
  return { janela, estado }
}

const destino = { url: 'https://app.cliente.test/app#/rota', origin: 'https://app.cliente.test' }

describe('montarUrlAutorizada: token só no fragmento', () => {
  const casos: [string, string, string][] = [
    ['sem hash', 'https://a.test/tela?x=1', `https://a.test/tela?x=1#${P}=T`],
    ['rota hash', 'https://a.test/#/clientes/42', `https://a.test/#/clientes/42?${P}=T`],
    ['rota hash com query', 'https://a.test/?q=1#/c?aba=dados', `https://a.test/?q=1#/c?aba=dados&${P}=T`],
    ['hashbang', 'https://a.test/#!/c', `https://a.test/#!/c?${P}=T`],
    ['âncora', 'https://a.test/p#secao', `https://a.test/p#secao&${P}=T`],
    ['parâmetros próprios antigos ou na query saem', `https://a.test/p?userpulse_preview=1&up_rec_titulo=a&k=2#/r?${P}=velho&z=1`, `https://a.test/p?k=2#/r?z=1&${P}=T`],
  ]
  for (const [nome, entrada, saida] of casos) {
    test(nome, () => assert.equal(montarUrlAutorizada(entrada, P, 'T'), saida))
  }
  test('recusa token fora do alfabeto de JWT', () => {
    assert.throws(() => montarUrlAutorizada('https://a.test', P, 'a&b=1'))
  })
})

describe('validarDestino', () => {
  test('aceita a origem da URL base e HTTPS em domínio cadastrado', () => {
    for (const url of ['https://app.cliente.test/x#/y', 'https://outro.cliente.test/']) assert.ok('url' in validarDestino(url, sistema))
    assert.ok('url' in validarDestino('http://localhost:3000/x', { url_base: 'http://localhost:3000', dominios: [] }))
  })
  test('recusa outro host, subdomínio, porta, HTTP público, credenciais e outros protocolos', () => {
    for (const url of [
      'https://cliente.test', 'https://x.outro.cliente.test', 'https://outro.cliente.test:8443', 'http://app.cliente.test',
      'https://u:s@app.cliente.test', 'javascript:alert(1)', 'texto', '',
    ]) assert.ok('erro' in validarDestino(url, sistema), url)
  })
})

describe('pedido de Tour', () => {
  test('envia só os campos aceitos e apenas a origem da URL', () => {
    const pedido = montarPedidoTour({ ...dados, sistemaId: 's1', passos: [{ ...passo, id: 'p1', ordem: 3 } as PassoRascunho] })
    assert.ok('corpo' in pedido)
    const corpo = pedido.corpo(destino.origin) as { passos: object[] }
    assert.deepEqual(Object.keys(corpo).sort(), ['descricao', 'modo', 'passos', 'prioridade', 'sistema_id', 'titulo', 'tour_existente', 'url'])
    assert.deepEqual(Object.keys(corpo.passos[0]).sort(), Object.keys(passo).sort())
  })
  test('barra antes do envio: sem passos na prévia, excesso de passos ou de texto, sistema ou URL inválidos', () => {
    assert.ok('erro' in montarPedidoTour({ ...dados, sistemaId: 's1', passos: [] }))
    assert.ok('corpo' in montarPedidoTour({ ...dados, sistemaId: 's1', modo: 'gravador', passos: [] }))
    assert.ok('erro' in montarPedidoTour({ ...dados, sistemaId: 's1', passos: Array(101).fill(passo) }))
    assert.ok('erro' in montarPedidoTour({ ...dados, sistemaId: 's1', titulo: 'x'.repeat(201) }))
    const enviar = async () => resposta()
    assert.ok('erro' in prepararAberturaTour(dados, destino.url, undefined, enviar))
    assert.ok('erro' in prepararAberturaTour(dados, 'https://fora.test', sistema, enviar))
    assert.ok('emitir' in prepararAberturaTour(dados, destino.url, sistema, enviar))
  })
})

describe('abridor autorizado', () => {
  test('abre a aba no clique, solta o opener e só navega depois da autorização', async () => {
    const { janela, estado } = aba()
    const ordem: string[] = []
    const r = await criarAbridorAutorizado().abrir({
      destino, parametro: P,
      abrirAba: () => { ordem.push('aba'); return janela },
      emitir: async () => { ordem.push('emitir'); assert.equal(estado.urls.length, 0); return resposta() },
    })
    assert.equal(r.status, 'aberto')
    assert.deepEqual(ordem, ['aba', 'emitir'])
    assert.equal(janela.opener, null)
    assert.deepEqual(estado.urls, [`https://app.cliente.test/app#/rota?${P}=tk.sintetico`])
    assert.equal(estado.fechamentos, 0)
  })

  test('popup bloqueado não emite nada', async () => {
    let emissoes = 0
    const r = await criarAbridorAutorizado().abrir({ destino, parametro: P, abrirAba: () => null, emitir: async () => { emissoes++; return resposta() } })
    assert.deepEqual(r, { status: 'erro', mensagem: ERRO_POPUP })
    assert.equal(emissoes, 0)
  })

  test('erro, expiração ou origem divergente fecham a aba sem navegar; o próximo clique funciona', async () => {
    const abridor = criarAbridorAutorizado()
    const falhas = [
      async () => { throw new HttpError('Sistema não encontrado ou inativo.', 404, true) },
      async () => resposta({ expira_em: new Date(Date.now() - 1000).toISOString() }),
      async () => resposta({ origin: 'https://fora.test' }),
    ]
    for (const emitir of falhas) {
      const { janela, estado } = aba()
      const r = await abridor.abrir({ destino, parametro: P, abrirAba: () => janela, emitir })
      assert.equal(r.status, 'erro')
      assert.equal(estado.fechamentos, 1)
      assert.equal(estado.urls.length, 0)
    }
    const { janela } = aba()
    assert.equal((await abridor.abrir({ destino, parametro: P, abrirAba: () => janela, emitir: async () => resposta() })).status, 'aberto')
  })

  test('clique duplo não abre segunda aba; cancelamento descarta a resposta atrasada', async () => {
    const abridor = criarAbridorAutorizado()
    const { janela, estado } = aba()
    let abas = 0
    let responder!: (r: AutorizacaoPreviaResposta) => void
    const pedido = {
      destino, parametro: P as typeof P,
      abrirAba: () => { abas++; return janela },
      emitir: () => new Promise<AutorizacaoPreviaResposta>(resolve => { responder = resolve }),
    }
    const primeiro = abridor.abrir(pedido)
    assert.equal((await abridor.abrir(pedido)).status, 'ocupado')
    assert.equal(abas, 1)
    abridor.cancelar() // saída da tela, logout ou troca de conta
    assert.equal(estado.fechamentos, 1)
    responder(resposta())
    assert.equal((await primeiro).status, 'descartado')
    assert.equal(estado.urls.length, 0)
  })

  test('mensagens: motivo da API nas recusas; texto próprio sem corpo técnico; rede genérica', () => {
    for (const status of [400, 403, 404, 413]) assert.equal(mensagemErroAutorizacao(new HttpError('Motivo.', status, true)), 'Motivo.')
    assert.doesNotMatch(mensagemErroAutorizacao(new HttpError('<html>413</html>', 413)), /html/)
    assert.match(mensagemErroAutorizacao(new TypeError('Failed to fetch')), /Nada foi aberto/)
  })
})
