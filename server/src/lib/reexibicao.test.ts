import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as politica from './reexibicao'
import * as historico from './reexibicaoHistorico'
import * as segmentacao from './segmentacao'
import * as widget from '../controllers/widget'

// REF-001 — fronteiras dos módulos extraídos de controllers/widget.ts (ARQ-002/M2).
// O comportamento em si é fixado por controllers/reexibicaoCaracterizacao.test.ts.

const fonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const importsRelativos = (src: string) => [...src.matchAll(/(?:from|import)\s+['"](\.{1,2}\/[^'"]+)['"]/g)].map(m => m[1])

describe('dependências', () => {
  test('controllers/campanhas.ts não depende mais de controllers/widget.ts', () => {
    const imports = importsRelativos(fonte('../controllers/campanhas.ts'))
    assert.ok(!imports.some(i => /(^|\/)widget$/.test(i)), imports.join(', '))
  })
  test('controllers/dashboard.ts não importa mais a constante de reexibição de widget.ts', () => {
    assert.ok(!importsRelativos(fonte('../controllers/dashboard.ts')).some(i => /(^|\/)widget$/.test(i)))
  })
  test('módulos extraídos não dependem de controllers nem de HTTP (express)', () => {
    for (const f of ['./reexibicao.ts', './reexibicaoHistorico.ts', './segmentacao.ts']) {
      const src = fonte(f)
      assert.ok(!importsRelativos(src).some(i => i.includes('controllers')), f)
      assert.doesNotMatch(src, /from 'express'/, f)
    }
  })
  test('política pura: reexibicao.ts e segmentacao.ts não importam Prisma; só reexibicaoHistorico.ts consulta o banco', () => {
    const importaPrisma = (src: string) => /from\s+['"](?:\.\/prisma|@prisma\/client)['"]/.test(src)
    assert.equal(importaPrisma(fonte('./reexibicao.ts')), false)
    assert.equal(importaPrisma(fonte('./segmentacao.ts')), false)
    assert.match(fonte('./reexibicaoHistorico.ts'), /import prisma from '\.\/prisma'/)
  })
  test('sem ciclos: reexibicao ← reexibicaoHistorico ← controllers (reexibicao só importa regrasExibicao)', () => {
    assert.deepEqual(importsRelativos(fonte('./reexibicao.ts')), ['./regrasExibicao'])
    assert.deepEqual(importsRelativos(fonte('./reexibicaoHistorico.ts')).sort(), ['./prisma', './reexibicao', './regrasExibicao'])
    assert.deepEqual(importsRelativos(fonte('./segmentacao.ts')), [])
    assert.deepEqual(importsRelativos(fonte('./regrasExibicao.ts')).filter(i => /reexibicao|segmentacao/.test(i)), [])
  })
})

describe('compatibilidade da API de controllers/widget.ts (re-exports)', () => {
  const pares: Array<[string, unknown, unknown]> = [
    ['avaliarPoliticaReexibicao', widget.avaliarPoliticaReexibicao, politica.avaliarPoliticaReexibicao],
    ['avaliarReexibicaoA24h', widget.avaliarReexibicaoA24h, politica.avaliarReexibicaoA24h],
    ['avaliarReexibicaoPorDias', widget.avaliarReexibicaoPorDias, politica.avaliarReexibicaoPorDias],
    ['fonteReferenciaReexibicao', widget.fonteReferenciaReexibicao, politica.fonteReferenciaReexibicao],
    ['dataMaisRecentePorRegra', widget.dataMaisRecentePorRegra, politica.dataMaisRecentePorRegra],
    ['chaveRegraDoContexto', widget.chaveRegraDoContexto, politica.chaveRegraDoContexto],
    ['filtroFeedbackGeralReexibicao', widget.filtroFeedbackGeralReexibicao, politica.filtroFeedbackGeralReexibicao],
    ['buscarHistoricoReexibicao24h', widget.buscarHistoricoReexibicao24h, historico.buscarHistoricoReexibicao24h],
    ['listaContemInsensitive', widget.listaContemInsensitive, segmentacao.listaContemInsensitive],
    ['POLITICA_REEXIBIR_A_CADA_24H', widget.POLITICA_REEXIBIR_A_CADA_24H, politica.POLITICA_REEXIBIR_A_CADA_24H],
    ['INTERVALO_REEXIBICAO_24H_MS', widget.INTERVALO_REEXIBICAO_24H_MS, politica.INTERVALO_REEXIBICAO_24H_MS],
    ['TIPO_EVENTO_FECHAMENTO_MANUAL', widget.TIPO_EVENTO_FECHAMENTO_MANUAL, politica.TIPO_EVENTO_FECHAMENTO_MANUAL],
  ]
  for (const [nome, viaWidget, viaLib] of pares) {
    test(`widget.${nome} é exatamente o do módulo extraído (mesma referência)`, () => {
      assert.ok(viaWidget !== undefined)
      assert.equal(viaWidget, viaLib)
    })
  }
  test('constantes mantêm os valores públicos', () => {
    assert.equal(politica.POLITICA_REEXIBIR_A_CADA_24H, 'reexibir_a_cada_24h')
    assert.equal(politica.INTERVALO_REEXIBICAO_24H_MS, 86_400_000)
    assert.equal(politica.TIPO_EVENTO_FECHAMENTO_MANUAL, 'fechamento_manual')
    assert.ok(widget.TIPOS_EVENTO_CAMPANHA.includes('fechamento_manual'))
  })
})
