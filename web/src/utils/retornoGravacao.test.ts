import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '../services/api'
import { criarRetornoGravacao, pendenciaGravacao, INTERVALO_ANTERIORES_MS, PENDENCIAS_MAX } from './retornoGravacao'

const link = () => new Date(Date.now() + 600_000).toISOString()
const pendencia = (id: string, sistema = 's1') => pendenciaGravacao(id, sistema, 'r1', link())
const recusa = (status: number) => async () => { throw new HttpError('x', status) }
const passos = [{ titulo: 'P' }]

test('entrega uma vez, só com o ID e o sistema no caminho', async () => {
  const retorno = criarRetornoGravacao()
  retorno.registrar(pendencia('a'))
  const caminhos: string[] = []
  const buscar = async (caminho: string) => { caminhos.push(caminho); return { passos } }
  assert.deepEqual(await retorno.verificar(buscar), { id: 'a', sistemaId: 's1', passos })
  assert.equal(await retorno.verificar(buscar), null)
  assert.deepEqual(caminhos, ['/tours/gravacoes/a?sistema_id=s1'])
})

test('404, 429, 5xx e rede mantêm; 410 e 400 descartam; 401 e 403 encerram todas', async () => {
  for (const [status, restantes] of [[404, 2], [429, 2], [500, 2], [0, 2], [410, 0], [400, 0], [401, 0], [403, 0]]) {
    const retorno = criarRetornoGravacao()
    retorno.registrar(pendencia('a'))
    retorno.registrar(pendencia('b'))
    await retorno.verificar(recusa(status))
    assert.equal(retorno.manter('r1', 's1'), restantes, String(status))
  }
})

test('troca de sistema ou rascunho e vencimento (link + 2 h) encerram a espera', () => {
  let agora = Date.now()
  const retorno = criarRetornoGravacao(() => agora)
  retorno.registrar(pendencia('a'))
  assert.equal(retorno.manter('r1', 's2'), 0)
  retorno.registrar(pendencia('a'))
  assert.equal(retorno.manter('r2', 's1'), 0)
  retorno.registrar(pendencia('a'))
  agora += 2 * 3_600_000
  assert.equal(retorno.manter('r1', 's1'), 1)
  agora += 660_000
  assert.equal(retorno.manter('r1', 's1'), 0)
})

test('sem consultas concorrentes; resposta após cancelar não é entregue e a pendência fica', async () => {
  const retorno = criarRetornoGravacao()
  retorno.registrar(pendencia('a'))
  let responder!: (valor: { passos: unknown[] }) => void
  const emVoo = retorno.verificar(() => new Promise(resolve => { responder = resolve }))
  assert.equal(await retorno.verificar(async () => assert.fail('consulta concorrente')), null)
  retorno.cancelar()
  responder({ passos })
  assert.equal(await emVoo, null)
  assert.equal(retorno.manter('r1', 's1'), 1)
})

test('mais recente em todo ciclo; anteriores a cada minuto ou a pedido, sem perder pendências', async () => {
  let agora = Date.now()
  const retorno = criarRetornoGravacao(() => agora)
  retorno.registrar(pendencia('a'))
  retorno.registrar(pendencia('b'))
  const consultadas = async (todas = false) => {
    const ids: string[] = []
    await retorno.verificar(async caminho => { ids.push(caminho.split('/')[3][0]); throw new HttpError('x', 404) }, todas)
    return ids.join('')
  }
  assert.equal(await consultadas(), 'ba')
  agora += INTERVALO_ANTERIORES_MS - 1
  assert.equal(await consultadas(), 'b')
  assert.equal(await consultadas(true), 'ba')
  agora += INTERVALO_ANTERIORES_MS
  assert.equal(await consultadas(), 'ba')
  assert.equal(retorno.manter('r1', 's1'), 2)
})

test('pedido de todas durante uma consulta vale no ciclo seguinte; vencidas não voltam', async () => {
  let agora = Date.now()
  const retorno = criarRetornoGravacao(() => agora)
  retorno.registrar(pendencia('a'))
  retorno.registrar(pendencia('b'))
  await retorno.verificar(recusa(404))
  let falhar!: (erro: unknown) => void
  const emVoo = retorno.verificar(() => new Promise((_, reject) => { falhar = reject }))
  assert.equal(await retorno.verificar(async () => assert.fail('consulta concorrente'), true), null)
  falhar(new HttpError('x', 404))
  await emVoo
  let consultas = 0
  const contar = async () => { consultas++; throw new HttpError('x', 404) }
  await retorno.verificar(contar)
  assert.equal(consultas, 2)
  agora += 3 * 3_600_000
  await retorno.verificar(contar, true)
  assert.equal(consultas, 2)
  assert.equal(retorno.manter('r1', 's1'), 0)
})

test('limita as sessões acompanhadas', () => {
  const retorno = criarRetornoGravacao()
  for (let i = 0; i <= PENDENCIAS_MAX; i++) retorno.registrar(pendencia(String(i)))
  assert.equal(retorno.manter('r1', 's1'), PENDENCIAS_MAX)
})
