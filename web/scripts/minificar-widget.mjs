// Minifica somente a cópia publicada pelo Vite. A fonte pública permanece legível.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformWithEsbuild } from 'vite'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const destino = path.resolve(aqui, '../dist/widget.js')

export async function minificarWidget(codigo, filename = destino) {
  const resultado = await transformWithEsbuild(codigo, filename, {
    loader: 'js',
    target: 'es2015',
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'inline',
  })
  if (!resultado.code) throw new Error('esbuild não retornou código para o widget')
  return resultado.code
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const codigo = await readFile(destino, 'utf8')
  const minificado = await minificarWidget(codigo)
  await writeFile(destino, minificado)
  console.log(`[widget-build] ${Buffer.byteLength(codigo)} -> ${Buffer.byteLength(minificado)} bytes`)
}
