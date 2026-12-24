import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  criarServicoMcpVinculo, McpVinculoError,
  type EstadoVinculo, type EstadoVinculoStore, type McpVinculoRepository, type VerificadorProvaIdentidade,
} from './mcpVinculoService'

// MCP-P04 — testes do serviço com fixtures sintéticas. O estado em memória abaixo existe SÓ neste harness
// (single-process); produção multi-réplica exigiria store persistente (fora do P04).
const ISS = 'https://idp.sintetico.test/'
const P1 = { adminUserId: 'adm-1', sessaoId: 'sessao-1' }

function montar(over: { verificar?: VerificadorProvaIdentidade['verificar']; agora?: () => Date; repo?: Partial<McpVinculoRepository> } = {}) {
  const mapa = new Map<string, EstadoVinculo>()
  const estados: EstadoVinculoStore = {
    async salvar(h, e) { mapa.set(h, e) },
    async consumir(h) { const e = mapa.get(h) ?? null; mapa.delete(h); return e }, // síncrono entre await → atômico em 1 processo
  }
  const criados: Array<Record<string, unknown>> = []
  const repo: McpVinculoRepository = {
    async criarVinculoProprio(a) { criados.push(a); return 'criado' },
    async revogarVinculo() { return 'revogado' },
    ...over.repo,
  }
  const nonces: string[] = []
  const verificador: VerificadorProvaIdentidade = {
    verificar: over.verificar ?? (async (prova, nonce) => { nonces.push(nonce); return prova === 'prova-ok' ? { issuer: ISS, subject: 'sub-1' } : null }),
  }
  const servico = criarServicoMcpVinculo({ repo, estados, verificador, issuerEsperado: ISS, agora: over.agora })
  return { servico, criados, nonces, mapa }
}
const erro = (codigo: string) => (e: unknown) => e instanceof McpVinculoError && e.codigo === codigo

describe('MCP-P04 serviço de vínculo próprio', () => {
  test('fluxo feliz: state aleatório só em hash, nonce = state, identidade vem do verificador, admin = principal', async () => {
    const { servico, criados, nonces, mapa } = montar()
    const { state } = await servico.iniciar(P1)
    assert.ok(state.length >= 40)
    assert.ok(![...mapa.keys()].includes(state), 'state bruto não é armazenado')
    await servico.concluir(P1, { state, prova: 'prova-ok', consentimento: true, issuer: 'x', subject: 'y', adminUserId: 'adm-2', tenantId: 't' } as never)
    assert.deepEqual(nonces, [state])
    assert.equal(criados.length, 1)
    assert.equal(criados[0].adminUserId, 'adm-1')
    assert.equal(criados[0].issuer, ISS)
    assert.equal(criados[0].subject, 'sub-1', 'campos extras do corpo não têm autoridade')
  })

  test('sem consentimento explícito (false, "true", ausente) → negado e o state NÃO é queimado', async () => {
    const { servico, criados } = montar()
    const { state } = await servico.iniciar(P1)
    for (const c of [false, 'true', 1, undefined]) await assert.rejects(servico.concluir(P1, { state, prova: 'prova-ok', consentimento: c }), erro('consentimento_requerido'))
    await servico.concluir(P1, { state, prova: 'prova-ok', consentimento: true })
    assert.equal(criados.length, 1)
  })

  test('replay, state desconhecido, outro admin e outra sessão → estado_invalido (e queimam o state)', async () => {
    const { servico, criados } = montar()
    const s1 = (await servico.iniciar(P1)).state
    await servico.concluir(P1, { state: s1, prova: 'prova-ok', consentimento: true })
    await assert.rejects(servico.concluir(P1, { state: s1, prova: 'prova-ok', consentimento: true }), erro('estado_invalido'))
    await assert.rejects(servico.concluir(P1, { state: 'desconhecido', prova: 'prova-ok', consentimento: true }), erro('estado_invalido'))
    const s2 = (await servico.iniciar(P1)).state
    await assert.rejects(servico.concluir({ adminUserId: 'adm-2', sessaoId: 'sessao-1' }, { state: s2, prova: 'prova-ok', consentimento: true }), erro('estado_invalido'))
    const s3 = (await servico.iniciar(P1)).state
    await assert.rejects(servico.concluir({ adminUserId: 'adm-1', sessaoId: 'sessao-2' }, { state: s3, prova: 'prova-ok', consentimento: true }), erro('estado_invalido'))
    await assert.rejects(servico.concluir(P1, { state: s3, prova: 'prova-ok', consentimento: true }), erro('estado_invalido'), 'dono legítimo também não reutiliza após tentativa alheia')
    assert.equal(criados.length, 1)
  })

  test('state expirado → negado', async () => {
    let t = 1_000_000
    const { servico, criados } = montar({ agora: () => new Date(t) })
    const { state } = await servico.iniciar(P1)
    t += 5 * 60_000
    await assert.rejects(servico.concluir(P1, { state, prova: 'prova-ok', consentimento: true }), erro('estado_invalido'))
    assert.equal(criados.length, 0)
  })

  test('sem prova, prova inválida e issuer diferente → negado; verificador indisponível propaga (falha fechada)', async () => {
    const { servico, criados } = montar()
    let s = (await servico.iniciar(P1)).state
    await assert.rejects(servico.concluir(P1, { state: s, prova: undefined, consentimento: true }), erro('entrada_invalida'))
    await assert.rejects(servico.concluir(P1, { state: s, prova: '', consentimento: true }), erro('entrada_invalida'))
    await assert.rejects(servico.concluir(P1, { state: s, prova: 'forjada', consentimento: true }), erro('prova_invalida'))
    const outro = montar({ verificar: async () => ({ issuer: 'https://outro.test/', subject: 'sub-1' }) })
    s = (await outro.servico.iniciar(P1)).state
    await assert.rejects(outro.servico.concluir(P1, { state: s, prova: 'qualquer', consentimento: true }), erro('prova_invalida'))
    const quebra = montar({ verificar: async () => { throw new Error('jwks fora') } })
    s = (await quebra.servico.iniciar(P1)).state
    await assert.rejects(quebra.servico.concluir(P1, { state: s, prova: 'x', consentimento: true }), /jwks fora/)
    assert.equal(criados.length + outro.criados.length + quebra.criados.length, 0)
  })

  test('conflito/revogado/admin inválido no repositório → erros sem reativar', async () => {
    for (const [r, codigo] of [['conflito', 'vinculo_indisponivel'], ['revogado', 'vinculo_indisponivel'], ['admin_invalido', 'admin_invalido']] as const) {
      const { servico } = montar({ repo: { async criarVinculoProprio() { return r } } })
      const { state } = await servico.iniciar(P1)
      await assert.rejects(servico.concluir(P1, { state, prova: 'prova-ok', consentimento: true }), erro(codigo))
    }
  })

  test('concorrência: 8 conclusões simultâneas do mesmo state → exatamente 1 vínculo', async () => {
    const { servico, criados } = montar()
    const { state } = await servico.iniciar(P1)
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => servico.concluir(P1, { state, prova: 'prova-ok', consentimento: true })))
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(criados.length, 1)
  })

  test('P05: a sessão chega ao store só como hash sha256 (nunca o id bruto) e o TTL override é validado', async () => {
    const { servico, mapa } = montar()
    const { state } = await servico.iniciar(P1)
    const [guardado] = [...mapa.values()]
    assert.match(guardado.sessaoId, /^[0-9a-f]{64}$/)
    assert.notEqual(guardado.sessaoId, P1.sessaoId)
    assert.ok(![...mapa.keys()].includes(state))
    const base = { repo: {} as never, estados: {} as never, verificador: {} as never, issuerEsperado: ISS }
    for (const ttlMs of [0, -1, 1.5, Number.NaN, 15 * 60_000 + 1, Number.POSITIVE_INFINITY]) {
      assert.throws(() => criarServicoMcpVinculo({ ...base, ttlMs }), /ttlMs/)
    }
    assert.doesNotThrow(() => criarServicoMcpVinculo({ ...base, ttlMs: 60_000 }))
  })

  test('principal malformado e revogação: seletor inválido, mapeamento de resultados', async () => {
    const { servico } = montar()
    await assert.rejects(servico.iniciar({ adminUserId: '', sessaoId: 's' }), erro('entrada_invalida'))
    await assert.rejects(servico.revogar(P1, { vinculoId: undefined }), erro('entrada_invalida'))
    assert.equal(await servico.revogar(P1, { vinculoId: 'v1' }), 'revogado')
    for (const [r, codigo] of [['nao_encontrado', 'nao_encontrado'], ['proibido', 'proibido']] as const) {
      const m = montar({ repo: { async revogarVinculo() { return r } } })
      await assert.rejects(m.servico.revogar(P1, { vinculoId: 'v1' }), erro(codigo))
    }
    const idem = montar({ repo: { async revogarVinculo() { return 'ja_revogado' } } })
    assert.equal(await idem.servico.revogar(P1, { vinculoId: 'v1' }), 'ja_revogado')
  })
})
