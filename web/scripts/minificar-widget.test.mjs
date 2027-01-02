import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import test from 'node:test'
import { minificarWidget } from './minificar-widget.mjs'

const fonte = new URL('../public/widget.js', import.meta.url)

test('artefato mantém API pública, é determinístico e reduz bytes', async () => {
  const original = await readFile(fonte, 'utf8')
  const primeiro = await minificarWidget(original, 'widget.js')
  const segundo = await minificarWidget(original, 'widget.js')

  assert.equal(primeiro, segundo)
  assert.ok(Buffer.byteLength(primeiro) < Buffer.byteLength(original) * 0.8)
  assert.ok(gzipSync(primeiro).byteLength < gzipSync(original).byteLength * 0.8)
  assert.equal(
    createHash('sha256').update(primeiro).digest('hex').slice(0, 12),
    createHash('sha256').update(segundo).digest('hex').slice(0, 12),
  )

  for (const metodo of [
    'init', 'track', 'updateContext', 'iniciarTour', 'abrirJornadas',
    'abrirCentralInterno', 'abrirCentral', 'debug', 'debugState', '_internal', '_up_ready',
  ]) {
    assert.match(primeiro, new RegExp(`window\\.UserPulse\\.${metodo}\\s*=`))
  }
})

test('comentários legais permanecem no artefato', async () => {
  const resultado = await minificarWidget('/*! licença */\nconst valor = 1;\n', 'widget.js')
  assert.match(resultado, /\/\*! licença \*\//)
})
