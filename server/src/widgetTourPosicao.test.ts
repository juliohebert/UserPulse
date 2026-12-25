import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// Regra pura de posicionamento do tooltip de tour (widget.js): largura limitada
// ao viewport, clamp X/Y e escolha de posição que não cubra o alvo. Sem DOM.
type Rect = { top: number; left: number; right: number; bottom: number; width: number; height: number }
type Pos = { top: number; left: number; width: number; maxHeight: number }
type Calcular = (rect: Rect, desejada: string, w: number, h: number, vw: number, vh: number) => Pos

let calcular: Calcular

before(() => {
  const codigo = fs.readFileSync(path.resolve(__dirname, '../../web/public/widget.js'), 'utf8')
  const sandbox: Record<string, unknown> = {
    console,
    URL,
    URLSearchParams,
    document: {
      currentScript: { src: 'http://localhost/widget.js' },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener() {},
      removeEventListener() {},
    },
  }
  sandbox.window = {
    location: { search: '', href: 'http://localhost/', pathname: '/', hash: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
    history: { pushState() {}, replaceState() {} },
  }
  vm.createContext(sandbox)
  vm.runInContext(codigo, sandbox, { filename: 'widget.js' })
  const fn = (sandbox.window as { UserPulse?: { _internal?: { tourPosicaoTooltipCalcular?: Calcular } } }).UserPulse?._internal?.tourPosicaoTooltipCalcular
  assert.equal(typeof fn, 'function')
  calcular = fn as Calcular
})

function rect(left: number, top: number, width: number, height: number): Rect {
  return { left, top, width, height, right: left + width, bottom: top + height }
}

describe('tourPosicaoTooltipCalcular', () => {
  test('mobile 390: largura limitada ao viewport e dentro das margens', () => {
    const p = calcular(rect(150, 120, 90, 36), 'auto', 300, 200, 390, 844)
    assert.equal(p.width, 300)
    assert.ok(p.left >= 12 && p.left + p.width <= 390 - 12)
    const p2 = calcular(rect(150, 120, 90, 36), 'auto', 400, 200, 390, 844)
    assert.equal(p2.width, 366)
    assert.equal(p2.left, 12)
  })

  test('mobile: não cobre o alvo quando há espaço (desloca só em X)', () => {
    const alvo = rect(300, 300, 80, 40)
    const p = calcular(alvo, 'right', 300, 200, 390, 844)
    const cobre = p.left < alvo.right && p.left + p.width > alvo.left && p.top < alvo.bottom && p.top + 200 > alvo.top
    assert.equal(cobre, false)
  })

  test('desktop: posição preferida preservada quando cabe', () => {
    const p = calcular(rect(500, 300, 100, 40), 'bottom', 300, 200, 1440, 900)
    assert.equal(p.top, 340 + 16)
    assert.equal(p.left, 550 - 150)
  })

  test('conteúdo maior que o viewport: altura limitada para rolagem interna', () => {
    const p = calcular(rect(10, 10, 50, 20), 'auto', 300, 2000, 390, 600)
    assert.equal(p.maxHeight, 576)
    assert.ok(p.top >= 12)
  })
})
