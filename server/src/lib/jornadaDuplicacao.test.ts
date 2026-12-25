import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { blocosParaValidacao, dadosJornadaCopia, tituloCopiaJornada, type JornadaOriginal } from './jornadaDuplicacao'

// JORNADA-E02 — regras de negócio da cópia (sem banco). Tenant, limite, slug e atomicidade são validados no PG descartável.
const ORIGINAL: JornadaOriginal = {
  titulo: ' Onboarding ', descricao: 'Desc', permitir_refazer: true, permitir_pacotes_fora_ordem: false, feedback_habilitado: true,
  segmentar_cliente_ids: ['c1'], segmentar_unidade_ids: ['u1'], segmentar_perfis: ['p'], segmentar_usuario_tipos: ['t'], segmentar_estados: ['SP'],
  segmentar_dominios: ['a.com'], sistema_id: 'sis-1',
  blocos: [
    { titulo: 'P1', descricao: null, obrigatorio: false, ativo: true, etapas: [
      { titulo: 'E1', descricao: null, tipo: 'tour', tour_id: 't1', campanha_id: null, url: null, texto_cta: null, abrir_nova_aba: true, obrigatoria: true, ativo: true },
      { titulo: 'E2', descricao: 'd', tipo: 'link', tour_id: null, campanha_id: null, url: 'https://x.com', texto_cta: 'Ir', abrir_nova_aba: false, obrigatoria: false, ativo: false },
    ] },
    { titulo: 'P2', descricao: 'dd', obrigatorio: true, ativo: false, etapas: [
      { titulo: 'E3', descricao: null, tipo: 'campanha', tour_id: null, campanha_id: 'c9', url: null, texto_cta: null, abrir_nova_aba: true, obrigatoria: true, ativo: true },
    ] },
  ],
}

describe('duplicação de jornada', () => {
  test('título "Cópia de …" e cópia SEMPRE inativa, com a configuração, segmentação e sistema preservados', () => {
    assert.equal(tituloCopiaJornada(' Onboarding '), 'Cópia de Onboarding')
    const d = dadosJornadaCopia(ORIGINAL, 'tenantA', 'copia-de-onboarding')
    assert.equal(d.ativo, false)
    assert.equal(d.tenant_id, 'tenantA'); assert.equal(d.slug, 'copia-de-onboarding'); assert.equal(d.titulo, 'Cópia de Onboarding')
    assert.equal(d.sistema_id, 'sis-1'); assert.equal(d.permitir_refazer, true); assert.equal(d.permitir_pacotes_fora_ordem, false); assert.equal(d.feedback_habilitado, true)
    assert.deepEqual(d.segmentar_dominios, ['a.com']); assert.deepEqual(d.segmentar_estados, ['SP'])
  })

  test('pacotes/etapas: ordem, requisitos e ativo preservados, referências existentes mantidas e nenhum id copiado', () => {
    const b = blocosParaValidacao(ORIGINAL)
    assert.deepEqual(b.map(x => x.titulo), ['P1', 'P2'])
    assert.deepEqual(b.map(x => [x.obrigatorio, x.ativo]), [[false, true], [true, false]])
    assert.deepEqual(b[0].etapas.map(e => [e.tipo, e.tour_id, e.campanha_id, e.url, e.obrigatoria, e.ativo, e.abrir_nova_aba]), [
      ['tour', 't1', undefined, undefined, true, true, true],
      ['link', undefined, undefined, 'https://x.com', false, false, false],
    ])
    assert.equal(b[1].etapas[0].campanha_id, 'c9')
    assert.ok(!JSON.stringify(b).includes('"id"')) // ids novos são gerados pelo banco
  })

  test('"todos os sistemas" segue global e as listas da cópia são independentes das da original', () => {
    const d = dadosJornadaCopia({ ...ORIGINAL, sistema_id: null }, 'tenantA', 's')
    assert.equal(d.sistema_id, null)
    d.segmentar_estados.push('RJ')
    assert.deepEqual(ORIGINAL.segmentar_estados, ['SP'])
  })
})
