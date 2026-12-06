import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  emitirTokenTelefone, verificarTokenTelefone, obterSegredoTokenTelefone, VALIDADE_MAXIMA_SEGUNDOS, FINALIDADE_TELEFONE,
} from './feedbackTelefoneToken'

const SEG = Buffer.from('s'.repeat(40))
const OUTRO = Buffer.from('o'.repeat(40))
const T0 = new Date('2026-01-01T12:00:00Z')
const depois = (s: number) => new Date(T0.getTime() + s * 1000)
const emitir = (extra: Record<string, unknown> = {}) => emitirTokenTelefone({ feedbackId: 'fb-1', tenantId: 'ten-A', agora: T0, ...extra }, SEG)!

// Forja um token ASSINADO com o segredo certo mas payload arbitrário — prova que
// finalidade/validade/vínculo são checados além da assinatura.
function forjar(payload: Record<string, unknown>, segredo = SEG) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', segredo).update('userpulse-widget-feedback-telefone-v1\n').update(b64).digest('base64url')
  return `${b64}.${sig}`
}
const base = { v: 1, p: FINALIDADE_TELEFONE, fid: 'fb-1', tid: 'ten-A', exp: Math.floor(T0.getTime() / 1000) + 600 }

describe('segredo dedicado', () => {
  test('exige WIDGET_FEEDBACK_TOKEN_SECRET com ≥32 caracteres', () => {
    assert.equal(obterSegredoTokenTelefone({}), null)
    assert.equal(obterSegredoTokenTelefone({ WIDGET_FEEDBACK_TOKEN_SECRET: 'curto' } as never), null)
    assert.ok(obterSegredoTokenTelefone({ WIDGET_FEEDBACK_TOKEN_SECRET: 'x'.repeat(32) } as never))
  })
  test('nunca aceita o mesmo valor de ADMIN_JWT_SECRET (sem derivar dele)', () => {
    const v = 'k'.repeat(40)
    assert.equal(obterSegredoTokenTelefone({ WIDGET_FEEDBACK_TOKEN_SECRET: v, ADMIN_JWT_SECRET: v } as never), null)
    assert.ok(obterSegredoTokenTelefone({ WIDGET_FEEDBACK_TOKEN_SECRET: v, ADMIN_JWT_SECRET: 'z'.repeat(40) } as never))
  })
  test('sem segredo nenhum token é emitido nem validado (falha fechada)', () => {
    assert.equal(emitirTokenTelefone({ feedbackId: 'fb-1', tenantId: 'ten-A' }, null), null)
    assert.equal(verificarTokenTelefone(emitir().token, 'fb-1', { segredo: null }).ok, false)
  })
})

describe('emissão e verificação', () => {
  test('token válido: ok e devolve o tenant', () => {
    const r = verificarTokenTelefone(emitir().token, 'fb-1', { agora: depois(10), segredo: SEG })
    assert.deepEqual(r, { ok: true, tenantId: 'ten-A' })
  })
  test('validade máxima de 15 min: emitir com validade maior é limitada; expira no limite', () => {
    const t = emitir({ validadeSegundos: 99999 })
    assert.equal(new Date(t.expira_em).getTime() - T0.getTime(), VALIDADE_MAXIMA_SEGUNDOS * 1000)
    assert.equal(verificarTokenTelefone(t.token, 'fb-1', { agora: depois(VALIDADE_MAXIMA_SEGUNDOS), segredo: SEG }).ok, true)
    assert.equal(verificarTokenTelefone(t.token, 'fb-1', { agora: depois(VALIDADE_MAXIMA_SEGUNDOS + 1), segredo: SEG }).ok, false)
  })
  test('token assinado com validade ACIMA do máximo é recusado', () => {
    const t = forjar({ ...base, exp: Math.floor(T0.getTime() / 1000) + 3600 })
    assert.equal(verificarTokenTelefone(t, 'fb-1', { agora: T0, segredo: SEG }).ok, false)
  })
  test('ausente / vazio / não-string / lixo / gigante → recusado', () => {
    for (const t of [undefined, null, '', 123, {}, [], 'abc', 'a.b', 'a.b.c', '.', 'x'.repeat(5000)]) {
      assert.equal(verificarTokenTelefone(t, 'fb-1', { agora: T0, segredo: SEG }).ok, false, String(t).slice(0, 20))
    }
  })
  test('adulterado: payload alterado, assinatura alterada, truncado', () => {
    const [p, s] = emitir().token.split('.')
    const outroPayload = Buffer.from(JSON.stringify({ ...base, fid: 'fb-2' })).toString('base64url')
    for (const t of [`${outroPayload}.${s}`, `${p}.${s.slice(0, -2)}AA`, `${p}.`, p, `${p}.${s}x`, `${p.slice(0, -1)}A.${s}`]) {
      assert.equal(verificarTokenTelefone(t, 'fb-1', { agora: T0, segredo: SEG }).ok, false)
    }
  })
  test('vinculado a UM feedback: id diferente recusa', () => {
    const t = emitir().token
    assert.equal(verificarTokenTelefone(t, 'fb-2', { agora: T0, segredo: SEG }).ok, false)
    assert.equal(verificarTokenTelefone(t, '', { agora: T0, segredo: SEG }).ok, false)
  })
  test('finalidade exclusiva: token assinado com outra finalidade ou versão é recusado', () => {
    for (const x of [{ p: 'login' }, { p: undefined }, { v: 2 }, { v: undefined }]) {
      assert.equal(verificarTokenTelefone(forjar({ ...base, ...x }), 'fb-1', { agora: T0, segredo: SEG }).ok, false, JSON.stringify(x))
    }
  })
  test('campos obrigatórios com tipo errado são recusados (tid, exp, fid)', () => {
    for (const x of [{ tid: '' }, { tid: 5 }, { exp: '9999999999' }, { exp: null }, { fid: 1 }]) {
      assert.equal(verificarTokenTelefone(forjar({ ...base, ...x }), 'fb-1', { agora: T0, segredo: SEG }).ok, false, JSON.stringify(x))
    }
  })
  test('segredo diferente não valida', () => {
    assert.equal(verificarTokenTelefone(emitir().token, 'fb-1', { agora: T0, segredo: OUTRO }).ok, false)
    assert.equal(verificarTokenTelefone(forjar(base, OUTRO), 'fb-1', { agora: T0, segredo: SEG }).ok, false)
  })
  test('o token não expõe o segredo e só carrega ids opacos e expiração', () => {
    const t = emitir().token
    assert.ok(!t.includes(SEG.toString()))
    const payload = JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString())
    assert.deepEqual(Object.keys(payload).sort(), ['exp', 'fid', 'p', 'tid', 'v'])
  })
})
