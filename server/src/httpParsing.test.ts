import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import zlib from 'node:zlib'
import type { AddressInfo } from 'node:net'
import express from 'express'

// SEC-003 — parsing de corpo HTTP com express.json() nas mesmas opções de index.ts (padrões). Servidor
// efêmero em 127.0.0.1, sem banco. Inclui a regressão do GHSA-27r3-jxmh-p828: com body-parser < 1.20.9,
// bytes inválidos que chegam DEPOIS de um 413 num corpo comprimido derrubam o processo (erro sem ouvinte).

const app = express()
app.use(express.json())
app.all('/eco', (req, res) => { res.json({ corpo: req.body ?? null }) })
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(err.status ?? 500).json({ tipo: err.type ?? null }) })

let servidor: http.Server
let porta = 0
before(async () => { servidor = app.listen(0, '127.0.0.1'); await new Promise(r => servidor.once('listening', r)); porta = (servidor.address() as AddressInfo).port })
after(() => { servidor.closeAllConnections(); servidor.close() })

const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
function pedir(corpo: Buffer | string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((ok, falha) => {
    const r = http.request({ host: '127.0.0.1', port: porta, path: '/eco', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(corpo)), ...headers } }, res => {
      let b = ''; res.on('data', d => (b += d)); res.on('end', () => ok({ status: res.statusCode!, body: JSON.parse(b) }))
    })
    r.on('error', falha); r.end(corpo)
  })
}

describe('parsing de corpo HTTP', { timeout: 20_000 }, () => {
  const GZ = { 'content-encoding': 'gzip' }
  const grande = JSON.stringify({ x: 'a'.repeat(200_000) })
  const casos: Array<[string, Buffer | string, Record<string, string>, number, unknown]> = [
    ['JSON válido', '{"a":1}', {}, 200, { corpo: { a: 1 } }],
    ['JSON inválido', '{', {}, 400, { tipo: 'entity.parse.failed' }],
    ['raiz que não é objeto/lista (modo estrito)', '"a"', {}, 400, { tipo: 'entity.parse.failed' }],
    ['acima de 100 kB', grande, {}, 413, { tipo: 'entity.too.large' }],
    ['charset não suportado', '{}', { 'content-type': 'application/json; charset=latin1' }, 415, { tipo: 'charset.unsupported' }],
    ['content-encoding desconhecido', '{}', { 'content-encoding': 'xyz' }, 415, { tipo: 'encoding.unsupported' }],
    ['gzip válido', zlib.gzipSync('{"a":1}'), GZ, 200, { corpo: { a: 1 } }],
    ['gzip corrompido', Buffer.from('não é gzip'), GZ, 400, { tipo: null }],
    ['gzip que expande além do limite', zlib.gzipSync(grande), GZ, 413, { tipo: 'entity.too.large' }],
    ['formulário não é interpretado (não há express.urlencoded)', 'a=1', { 'content-type': 'application/x-www-form-urlencoded' }, 200, { corpo: {} }],
  ]
  for (const [nome, corpo, headers, status, body] of casos) {
    test(nome, async () => assert.deepEqual(await pedir(corpo, headers), { status, body }))
  }

  // GHSA-27r3-jxmh-p828: o bloco gzip termina (seguido de bytes que não são gzip), a leitura conclui e
  // solta o descompressor; o que chega depois cai num stream encerrado, sem ouvinte de erro.
  test('bytes extras depois de um corpo comprimido completo não derrubam o processo', async () => {
    const status = await new Promise<number>((ok, falha) => {
      const r = http.request({ host: '127.0.0.1', port: porta, path: '/eco', method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'transfer-encoding': 'chunked' } })
      r.on('error', falha)
      r.on('response', res => { res.resume(); ok(res.statusCode!) })
      r.write(Buffer.concat([zlib.gzipSync('{}'), Buffer.alloc(16)]))
      setTimeout(() => r.end(Buffer.alloc(64 * 1024, 0x61)), 200)
    })
    assert.equal(status, 200)
    await espera(300)
    assert.equal((await pedir('{}')).status, 200)
  })
})
