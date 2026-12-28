import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import type { ChamadoFila } from '../types'
import {
  anexarAnteriores, anexarSemRepetir, avaliarFalhaEnvio, comConsulta, corpoAtualizacao, criarEnvio, criarSincronia,
  decidirCliqueLink, descreverMudanca, rotaComRascunho,
} from './suporte'

const contador = () => { let n = 0; return () => `chave-${++n}` }
const falhaCom = (erro: unknown) => async () => { throw erro }

describe('envio idempotente', () => {
  test('resultado incerto mantém a chave; só o sucesso a libera', async () => {
    const envio = criarEnvio(contador())
    const usadas: string[] = []
    for (const erro of [new TypeError('rede'), new HttpError('x', 500, true), new HttpError('<html>', 502)]) {
      const r = await envio.enviar(async chave => { usadas.push(chave); throw erro })
      assert.equal(r && !r.ok && r.falha.tipo, 'incerto')
    }
    await envio.enviar(async chave => { usadas.push(chave) })
    await envio.enviar(async chave => { usadas.push(chave) })
    assert.deepEqual(usadas, ['chave-1', 'chave-1', 'chave-1', 'chave-1', 'chave-2'])
  })

  test('recusa e conflito não trocam a chave; descarte explícito troca', async () => {
    const envio = criarEnvio(contador())
    await envio.enviar(falhaCom(new HttpError('Muitos envios', 429, true)))
    await envio.enviar(falhaCom(new HttpError('x', 409, true, 'CHAVE_CRIACAO_REUTILIZADA')))
    await envio.enviar(async chave => assert.equal(chave, 'chave-1'))
    await envio.enviar(falhaCom(new TypeError('rede')))
    envio.descartarChave()
    const r = await envio.enviar(async chave => chave)
    assert.deepEqual(r, { ok: true, valor: 'chave-3' })
  })

  test('segundo clique durante o envio não dispara outra requisição', async () => {
    const envio = criarEnvio(contador())
    let liberar = () => {}
    let chamadas = 0
    const fazer = () => new Promise<void>(ok => { chamadas++; liberar = ok })
    const primeiro = envio.enviar(fazer)
    assert.equal(await envio.enviar(fazer), null)
    liberar()
    assert.equal((await primeiro)?.ok, true)
    assert.equal(chamadas, 1)
  })

  test('classifica os dois conflitos e não expõe corpo técnico', () => {
    assert.equal(avaliarFalhaEnvio(new HttpError('x', 409, true, 'EDICAO_CONCORRENTE')).tipo, 'edicao')
    assert.equal(avaliarFalhaEnvio(new HttpError('x', 409, true, 'CHAVE_CRIACAO_REUTILIZADA')).tipo, 'chave')
    assert.deepEqual(avaliarFalhaEnvio(new HttpError('<html>proxy</html>', 413)), { tipo: 'recusa', mensagem: 'Conteúdo grande demais.' })
  })
})

describe('fila', () => {
  const chamado = { status: 'ABERTO', prioridade: 'NORMAL', atualizado_em: '2026-12-28T10:00:00.000Z' } as ChamadoFila

  test('PATCH leva o carimbo lido e só o que mudou', () => {
    assert.equal(corpoAtualizacao(chamado, 'ABERTO', 'NORMAL'), null)
    assert.deepEqual(corpoAtualizacao(chamado, 'RESOLVIDO', 'NORMAL'), { atualizado_em: chamado.atualizado_em, status: 'RESOLVIDO' })
    assert.deepEqual(corpoAtualizacao(chamado, 'ABERTO', 'ALTA'), { atualizado_em: chamado.atualizado_em, prioridade: 'ALTA' })
  })

  test('consulta omite filtros vazios; páginas não repetem itens', () => {
    assert.equal(comConsulta('/admin/suporte', { status: '', prioridade: null }), '/admin/suporte')
    assert.equal(comConsulta('/admin/suporte?status=ABERTO', { cursor: 'a b' }), '/admin/suporte?status=ABERTO&cursor=a+b')
    assert.deepEqual(anexarSemRepetir([{ id: '1' }], [{ id: '1' }, { id: '2' }]), [{ id: '1' }, { id: '2' }])
    assert.equal(descreverMudanca('STATUS', 'ABERTO', 'RESOLVIDO'), 'Status: Aberto → Resolvido')
  })
})

const adiada = () => {
  let liberar = () => {}
  const promessa = new Promise<void>(ok => { liberar = ok })
  return { promessa, liberar }
}

describe('sincronia do chamado', () => {
  test('uma operação por vez: escrita segura o refresh e a página antiga até terminar a releitura', async () => {
    const releitura = adiada()
    let releituras = 0
    const s = criarSincronia(async () => { releituras++; await releitura.promessa; return true }, { travarAteReler: true })
    const escrita = s.escrever(async () => 'ok', () => true)
    assert.equal(await s.escrever(async () => 'outra', () => true), null)
    assert.equal(await s.atualizar(), null)
    assert.equal(await s.ler(async () => 'antigas'), null)
    releitura.liberar()
    assert.equal(await escrita, 'ok')
    assert.deepEqual([releituras, s.ocupado, s.desatualizado], [1, false, false])
  })

  test('refresh em andamento não deixa escrever', async () => {
    const releitura = adiada()
    const s = criarSincronia(async () => { await releitura.promessa; return true })
    const refresh = s.atualizar()
    let chamadas = 0
    assert.equal(await s.escrever(async () => ++chamadas, () => true), null)
    releitura.liberar()
    await refresh
    assert.equal(chamadas, 0)
  })

  test('releitura que falha ou rejeita mantém o atendente travado até dar certo', async () => {
    const respostas = [() => Promise.resolve(false), () => Promise.reject(new TypeError('rede')), () => Promise.resolve(true)]
    const s = criarSincronia(() => respostas.shift()!(), { travarAteReler: true })
    await s.escrever(async () => 'ok', () => true)
    assert.equal(s.desatualizado, true)
    assert.equal(await s.escrever(async () => 'nova', () => true), null)
    assert.equal(await s.atualizar(), false)
    assert.equal(s.desatualizado, true)
    assert.equal(await s.atualizar(), true)
    assert.equal(s.desatualizado, false)
  })

  test('cliente não fica travado por releitura que falhou', async () => {
    const s = criarSincronia(async () => false)
    await s.escrever(async () => 1, () => true)
    assert.equal(await s.escrever(async () => 2, () => false), 2)
  })

  test('envio incerto não relê nem trava, e a nova tentativa usa a mesma chave', async () => {
    let releituras = 0
    const s = criarSincronia(async () => { releituras++; return true }, { travarAteReler: true })
    const envio = criarEnvio(contador())
    const usadas: string[] = []
    let falhar = true
    const tentar = () => s.escrever(
      () => envio.enviar(async chave => { usadas.push(chave); if (falhar) throw new TypeError('rede') }),
      r => Boolean(r?.ok),
    )
    await tentar()
    assert.deepEqual([releituras, s.desatualizado], [0, false])
    falhar = false
    await tentar()
    assert.deepEqual(usadas, ['chave-1', 'chave-1'])
    assert.equal(releituras, 1)
  })

  test('página antiga preserva o chamado lido no topo', () => {
    const atual = { chamado: { atualizado_em: 'a' }, eventos: [{ id: '2' }], proximo_cursor: 'c' }
    const pagina = { chamado: { atualizado_em: 'b' }, eventos: [{ id: '2' }, { id: '1' }], proximo_cursor: null }
    assert.deepEqual(anexarAnteriores(atual, pagina), { chamado: atual.chamado, eventos: [{ id: '2' }, { id: '1' }], proximo_cursor: null })
  })
})

describe('saída pelo menu', () => {
  const atual = 'https://painel.test/suporte/novo'
  const clique = { botao: 0, modificado: false, prevenido: false, alvo: '', download: false, destino: '/campanhas?a=1' }

  test('só protege navegação interna na mesma aba', () => {
    assert.deepEqual(decidirCliqueLink(clique, atual), { caminho: '/campanhas?a=1' })
    for (const extra of [{ botao: 1 }, { modificado: true }, { prevenido: true }, { download: true }, { alvo: '_blank' }, { destino: 'https://outro.test/x' }]) {
      assert.equal(decidirCliqueLink({ ...clique, ...extra }, atual), 'navegador')
    }
    assert.equal(decidirCliqueLink({ ...clique, destino: '/suporte/novo' }, atual), 'ficar')
  })

  test('vale apenas nas rotas de suporte', () => {
    assert.equal(['/suporte', '/suporte/novo', '/admin/chamados/1'].every(rotaComRascunho), true)
    assert.equal(['/', '/suportes', '/admin/tenants', '/campanhas'].some(rotaComRascunho), false)
  })
})
