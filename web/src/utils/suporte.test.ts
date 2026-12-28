import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import type { ChamadoFila } from '../types'
import { anexarSemRepetir, avaliarFalhaEnvio, comConsulta, corpoAtualizacao, criarEnvio, descreverMudanca } from './suporte'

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
