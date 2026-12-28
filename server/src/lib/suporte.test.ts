import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chamadoDoCliente, eventoDoCliente, gerarProtocolo, lerPedido, lerTexto, statusAposRespostaDoCliente,
} from './suporte'
import { exigirOrigem, exigirSenhaAtualizada } from '../middleware/suporteGuards'

const CHAVE = '11111111-1111-4111-8111-111111111111'
const agora = new Date()

test('texto: aparado, obrigatório, com limite, sem NUL; assunto de uma linha; HTML fica como texto', () => {
  assert.equal(lerTexto('  <script>x</script> ', 120), '<script>x</script>')
  assert.equal(lerTexto('a'.repeat(120), 120)?.length, 120)
  for (const ruim of ['', '   ', 'a'.repeat(121), 'a\u0000b', 1, null, undefined]) assert.equal(lerTexto(ruim, 120), null)
  assert.equal(lerTexto('a\nb', 120, true), null)
  assert.equal(lerTexto('a\nb', 5000), 'a\nb')
})

test('protocolo: opaco, 12 hex, sem sequência', () => {
  const lote = new Set(Array.from({ length: 200 }, gerarProtocolo))
  assert.equal(lote.size, 200)
  for (const p of lote) assert.match(p, /^SUP-[0-9A-F]{12}$/)
})

test('chave: obrigatória e amarrada a usuário, chamado e conteúdo', () => {
  const hash = (usuario: string, texto: string, chamado?: string) => lerPedido(CHAVE, usuario, { texto }, chamado)!.hash
  assert.equal(hash('u1', 'a', 'c1'), hash('u1', 'a', 'c1'))
  for (const outro of [hash('u2', 'a', 'c1'), hash('u1', 'b', 'c1'), hash('u1', 'a', 'c2'), hash('u1', 'a')]) {
    assert.notEqual(outro, hash('u1', 'a', 'c1'))
  }
  assert.equal(lerPedido(undefined, 'u1', { texto: 'a' }), null)
  assert.equal(lerPedido('123', 'u1', { texto: 'a' }), null)
})

test('resposta do cliente reabre só o que aguardava ou estava resolvido', () => {
  assert.equal(statusAposRespostaDoCliente('AGUARDANDO_CLIENTE'), 'EM_ATENDIMENTO')
  assert.equal(statusAposRespostaDoCliente('RESOLVIDO'), 'EM_ATENDIMENTO')
  assert.equal(statusAposRespostaDoCliente('ABERTO'), 'ABERTO')
  assert.equal(statusAposRespostaDoCliente('EM_ATENDIMENTO'), 'EM_ATENDIMENTO')
})

test('privacidade: cliente não recebe prioridade, atualizado_em nem identidade do atendente', () => {
  const chamado = {
    id: 'c', protocolo: 'SUP-0', assunto: 'a', categoria: 'ERRO' as const, status: 'ABERTO' as const,
    prioridade: 'ALTA' as const, criado_em: agora, atualizado_em: agora, hash_pedido: 'h', autor_id: 'u',
  }
  assert.deepEqual(Object.keys(chamadoDoCliente(chamado)).sort(), ['assunto', 'categoria', 'criado_em', 'id', 'protocolo', 'status'])
  const evento = {
    id: 'e', tipo: 'MENSAGEM' as const, lado: 'SAAS' as const, texto: 't', de: null, para: null, criado_em: agora,
    autor_id: 'x', autor: { id: 'x', nome: 'Fulano', email: 'f@x' },
  }
  const visto = JSON.stringify(eventoDoCliente(evento))
  assert.match(visto, /Equipe UserPulse/)
  assert.doesNotMatch(visto, /Fulano|f@x|autor_id/)
})

const passa = (guard: typeof exigirOrigem, req: unknown) => {
  let status = 200
  let seguiu = false
  const res = { status(s: number) { status = s; return res }, json() { return res } }
  guard(req as never, res as never, () => { seguiu = true })
  return seguiu ? 200 : status
}

test('senha temporária (ou ausente) é recusada', () => {
  assert.equal(passa(exigirSenhaAtualizada, { adminUser: { senha_temporaria: false } }), 200)
  assert.equal(passa(exigirSenhaAtualizada, { adminUser: { senha_temporaria: true } }), 403)
  assert.equal(passa(exigirSenhaAtualizada, {}), 403)
})

test('CSRF: escrita exige Origin do mesmo host; leitura passa', () => {
  const req = (method: string, origin?: string) => ({ method, get: (h: string) => (h === 'origin' ? origin : 'app.test') })
  assert.equal(passa(exigirOrigem, req('GET')), 200)
  assert.equal(passa(exigirOrigem, req('POST', 'https://app.test')), 200)
  for (const origin of [undefined, 'null', 'https://outro.test']) {
    assert.equal(passa(exigirOrigem, req('POST', origin)), 403)
    assert.equal(passa(exigirOrigem, req('PATCH', origin)), 403)
  }
})
