import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { montarPainelWeb } from './painelMontagem'

// SEO-01/02 — servidor efêmero sobre um dist temporário, com o robots.txt real de web/public.
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'seo01-'))
fs.copyFileSync(path.resolve(__dirname, '../../web/public/robots.txt'), path.join(dist, 'robots.txt'))
fs.writeFileSync(path.join(dist, 'sitemap.xml'), '<urlset/>')
fs.writeFileSync(path.join(dist, 'index.html'), 'spa')
fs.writeFileSync(path.join(dist, 'apresentacao.html'), 'apresentacao')
fs.mkdirSync(path.join(dist, 'produto'))
fs.writeFileSync(path.join(dist, 'produto', 'jornadas.html'), 'jornadas')
fs.mkdirSync(path.join(dist, 'recursos'))
fs.writeFileSync(path.join(dist, 'recursos', 'onboarding-saas.html'), 'artigo')

const app = express()
montarPainelWeb(app, dist)

let servidor: http.Server
let base = ''
before(async () => {
  servidor = app.listen(0, '127.0.0.1')
  await new Promise(r => servidor.once('listening', r))
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
})
after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(dist, { recursive: true, force: true }) })

async function pedir(caminho: string) {
  const r = await fetch(base + caminho)
  return { status: r.status, tipo: r.headers.get('content-type') ?? '', robots: r.headers.get('x-robots-tag'), corpo: await r.text() }
}

describe('entrega pública do painel', () => {
  test('robots.txt é texto e não bloqueia o crawler', async () => {
    const r = await pedir('/robots.txt')
    assert.match(r.tipo, /^text\/plain/)
    assert.doesNotMatch(r.corpo, /^Disallow:/m)
  })

  test('sitemap.xml é servido como XML', async () => {
    assert.match((await pedir('/sitemap.xml')).tipo, /xml/)
  })

  for (const [caminho, corpo] of [['/apresentacao', 'apresentacao'], ['/produto/jornadas', 'jornadas'], ['/recursos/onboarding-saas', 'artigo']]) {
    test(`${caminho} entrega o HTML próprio, indexável`, async () => {
      const r = await pedir(caminho)
      assert.deepEqual([r.corpo, r.robots], [corpo, null])
    })
  }

  for (const caminho of ['/apresentacao', '/produto/jornadas', '/recursos/onboarding-saas']) {
    test(`${caminho}.html redireciona ao canônico`, async () => {
      const r = await fetch(`${base}${caminho}.html`, { redirect: 'manual' })
      assert.deepEqual([r.status, r.headers.get('location')], [301, caminho])
    })
  }

  test('raiz segue na SPA sem noindex', async () => {
    const r = await pedir('/')
    assert.equal(r.corpo, 'spa')
    assert.equal(r.robots, null)
  })

  for (const caminho of ['/index.html', '/login', '/cadastro', '/campanhas', '/admin/tenants', '/convite/abc', '/nao-existe', '/produto', '/produto/nao-existe', '/recursos/nao-existe']) {
    test(`${caminho} segue na SPA com noindex`, async () => {
      const r = await pedir(caminho)
      assert.deepEqual([r.status, r.corpo, r.robots], [200, 'spa', 'noindex'])
    })
  }
})
