import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { assinaturaRascunho, avisosQualidadeReferencias, resumoQualidadeTour, sistemaDoTourExclusivo, urlPermitidaNosDominios } from './jornadaForm.utils'
import type { Campanha, TourGuiado } from '../../types'

const tour = (patch: Partial<TourGuiado>): TourGuiado => ({
  id: 't1', slug: 'tour', titulo: 'Tour', descricao: null, sistema: 'app', modo_identificacao: 'sistema_tela',
  tela: null, data_cy: null, url_contem: null, prioridade: 0, ativo: false, permite_autonomo: false,
  permite_jornada: true, publico_geral: true, gatilhos: [], frequencia: 'uma_vez_por_usuario',
  frequencia_intervalo_dias: null, segmentacao_regras: null, criado_em: '', atualizado_em: '', ...patch,
})

describe('utilitários do formulário de Jornada', () => {
  test('detecta alterações no rascunho de forma determinística', () => {
    assert.equal(assinaturaRascunho({ titulo: 'A' }, []), assinaturaRascunho({ titulo: 'A' }, []))
    assert.notEqual(assinaturaRascunho({ titulo: 'A' }, []), assinaturaRascunho({ titulo: 'B' }, []))
  })

  test('restringe preview aos domínios configurados', () => {
    assert.equal(urlPermitidaNosDominios(new URL('https://app.exemplo.com/tela'), ['app.exemplo.com']), true)
    assert.equal(urlPermitidaNosDominios(new URL('https://outro.exemplo.com'), ['app.exemplo.com']), false)
    assert.equal(urlPermitidaNosDominios(new URL('https://qualquer.test'), []), true)
  })

  test('não inventa qualidade sem dados de seletores', () => {
    assert.equal(resumoQualidadeTour(tour({ _count: { passos: 0 } })), 'sem passos')
    assert.equal(resumoQualidadeTour(tour({ _count: { passos: 3, etapasJornada: 2 } })), '3 passo(s) · 2 uso(s)')
  })

  test('não bloqueia referências quando o catálogo é desconhecido', () => {
    const blocos = [{ etapas: [{ tipo: 'tour' as const, tour_id: 'tour-oculto', campanha_id: '' }] }]
    assert.deepEqual(avisosQualidadeReferencias(blocos, null, null), [])
    assert.equal(avisosQualidadeReferencias(blocos, [], null)[0], 'Pacote 1, etapa 1: o Tour selecionado não está disponível para Jornada.')
  })

  test('mantém validação de campanha quando o catálogo foi carregado', () => {
    const campanha = { id: 'c1', status: 'INATIVA' } as Campanha
    const blocos = [{ etapas: [{ tipo: 'campanha' as const, tour_id: '', campanha_id: 'c1' }] }]
    assert.equal(avisosQualidadeReferencias(blocos, null, [campanha])[0], 'Pacote 1, etapa 1: a Campanha selecionada não está ativa.')
  })
})

describe('sistema do Tour exclusivo da Jornada', () => {
  const A = { id: 'id-a', nome: 'Sistema A', identificador: 'sistema-a' }
  const B = { id: 'id-b', nome: 'Sistema B', identificador: 'sistema-b' }
  const resolver = (sistemaIdJornada: string, ativos: typeof A[] | null, escolhidoId = '') =>
    sistemaDoTourExclusivo({ sistemaIdJornada, ativos, escolhidoId })
  const emB = { tipo: 'pronto', identificador: 'sistema-b', nome: 'Sistema B' }

  test('Jornada de um sistema cria o Tour nele, não no primeiro da lista', () => {
    assert.deepEqual(resolver(B.id, [A, B]), emB)
    // uma escolha antiga, feita com a Jornada em "Todos", não se sobrepõe ao sistema dela
    assert.deepEqual(resolver(B.id, [A, B], A.id), emB)
  })

  test('sistema da Jornada inativo ou fora do catálogo não cai em outro', () => {
    assert.equal(resolver(B.id, [A]).tipo, 'indisponivel')
    assert.equal(resolver(B.id, []).tipo, 'indisponivel')
  })

  test('Todos os sistemas com mais de um exige escolha explícita e válida', () => {
    assert.deepEqual(resolver('', [A, B]), { tipo: 'escolher' })
    assert.deepEqual(resolver('', [A, B], B.id), emB)
    assert.deepEqual(resolver('', [A, B], 'id-removido'), { tipo: 'escolher' })
  })

  test('Todos os sistemas com um único ativo usa esse; sem nenhum, mantém o identificador anterior', () => {
    assert.deepEqual(resolver('', [B]), emB)
    assert.deepEqual(resolver('', []), { tipo: 'pronto', identificador: 'aplicacao', nome: null })
  })

  test('catálogo não lido (carregando ou com erro) não permite criar', () => {
    assert.equal(resolver('', null).tipo, 'indisponivel')
    assert.equal(resolver(B.id, null).tipo, 'indisponivel')
  })
})
