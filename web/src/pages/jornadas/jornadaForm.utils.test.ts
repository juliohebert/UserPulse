import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { assinaturaRascunho, erroLinkEtapa, impedeSalvar, itemDaMensagem, pendenciasJornada, podeVincularTourCriado, resumoQualidadeTour, rotuloPassosTour, rotuloSalvar, sistemaDoTourExclusivo, tituloDaEtapa, urlPermitidaNosDominios,type BlocoParaPendencias } from './jornadaForm.utils'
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

})

describe('gravação do Tour vinculado à etapa', () => {
  const noClique = { id: 'e1', tour_id: '' }
  const etapa = { id: 'e1', tipo: 'tour' as const, tour_id: '' }

  test('vincula o Tour criado somente ao mesmo alvo', () => {
    assert.equal(podeVincularTourCriado(etapa, noClique), true)
    assert.equal(podeVincularTourCriado({ tipo: 'tour', tour_id: '' }, { tour_id: '' }), true)
  })

  test('não vincula quando a etapa sumiu, é outra ou mudou durante a criação', () => {
    assert.equal(podeVincularTourCriado(undefined, noClique), false)
    assert.equal(podeVincularTourCriado({ ...etapa, id: 'e2' }, noClique), false)
    assert.equal(podeVincularTourCriado({ ...etapa, id: undefined }, noClique), false)
    assert.equal(podeVincularTourCriado({ ...etapa, tipo: 'link' }, noClique), false)
    assert.equal(podeVincularTourCriado({ ...etapa, tour_id: 'escolhido-depois' }, noClique), false)
  })

  test('chama de gravar ou editar conforme os passos conhecidos', () => {
    assert.equal(rotuloPassosTour(tour({ _count: { passos: 0 } })), 'Gravar passos')
    assert.equal(rotuloPassosTour(tour({ passos: [] })), 'Gravar passos')
    assert.equal(rotuloPassosTour(tour({ _count: { passos: 2 } })), 'Editar passos')
    assert.equal(rotuloPassosTour(tour({})), 'Gravar ou editar passos')
    assert.equal(rotuloPassosTour(undefined), 'Gravar ou editar passos')
  })
})

describe('pendências da Jornada', () => {
  type Etapa = BlocoParaPendencias['etapas'][number]
  const etapa = (patch: Partial<Etapa> = {}): Etapa => ({ titulo: 'E', tipo: 'link', tour_id: '', campanha_id: '', url: 'https://exemplo.com', ativo: true, ...patch })
  const bloco = (etapas: Etapa[], patch: Partial<BlocoParaPendencias> = {}): BlocoParaPendencias => ({ titulo: 'P', ativo: true, etapas, ...patch })
  const campanha = (patch: Partial<Campanha>) => ({ id: 'c1', sistema: 'app', status: 'ATIVA', feedback_habilitado: false, exige_confirmacao_leitura: false, url_botao: null, conteudos: [], ...patch }) as Campanha
  const calcular = (blocos: BlocoParaPendencias[], extra: Partial<Parameters<typeof pendenciasJornada>[0]> = {}) =>
    pendenciasJornada({ titulo: 'J', blocos, tours: null, campanhas: null, identificadorSistema: null, ...extra })
  const resumo = (p: ReturnType<typeof calcular>) => p.map(i => [i.nivel, i.campo, i.blocoIndex, i.etapaIndex])
  const comTour = [bloco([etapa({ tipo: 'tour', tour_id: 't1' })])]
  const comCampanha = [bloco([etapa({ tipo: 'campanha', campanha_id: 'c1' })])]

  test('estrutura mínima: título, pacote e etapa, apontando o item', () => {
    assert.deepEqual(calcular([bloco([etapa()])]), [])
    assert.deepEqual(resumo(calcular([], { titulo: ' ' })), [['salvar', 'titulo', undefined, undefined], ['salvar', 'add-pacote', undefined, undefined]])
    assert.deepEqual(resumo(calcular([bloco([], { titulo: '' })])), [['salvar', 'bloco-titulo', 0, undefined], ['salvar', 'add-etapa', 0, undefined]])
    assert.deepEqual(resumo(calcular([bloco([etapa({ titulo: '', tipo: 'tour', url: '' })])])), [['salvar', 'etapa-titulo', 0, 0], ['salvar', 'etapa-ref', 0, 0]])
  })

  test('link segue a regra HTTPS do servidor', () => {
    for (const ok of ['https://exemplo.com', '  HTTPS://Exemplo.com:8443/a?x=1#t  ']) assert.equal(erroLinkEtapa(ok), null, ok)
    for (const ruim of ['', 'http://exemplo.com', 'exemplo.com', '/ajuda', 'https://', 'https:///x.com', 'https://a b.com', 'https://u:s@exemplo.com', 'https://exemplo.com\\x', `https://e.com/${'a'.repeat(2048)}`]) assert.notEqual(erroLinkEtapa(ruim), null, ruim)
  })

  test('catálogo desconhecido não gera pendência de referência', () => {
    assert.deepEqual(calcular(comTour, { identificadorSistema: 'app' }), [])
    assert.deepEqual(calcular(comCampanha, { identificadorSistema: 'app' }), [])
  })

  test('tour: ausência e outro sistema impedem salvar; sem passos ou seletor só impede publicar', () => {
    assert.deepEqual(resumo(calcular(comTour, { tours: [] })), [['salvar', 'etapa-ref', 0, 0]])
    const outro = calcular(comTour, { tours: [tour({ sistema: 'x', _count: { passos: 1 } })], identificadorSistema: 'app' })
    assert.deepEqual(outro.map(p => p.nivel), ['salvar'])
    const semPassos = calcular(comTour, { tours: [tour({ _count: { passos: 0 } })] })
    assert.deepEqual([impedeSalvar(semPassos[0], false), impedeSalvar(semPassos[0], true)], [false, true])
    const semSeletor = calcular(comTour, { tours: [tour({ passos: [{ seletor: ' ' }] as TourGuiado['passos'] })] })
    assert.deepEqual(semSeletor.map(p => p.nivel), ['publicar'])
    // a lista de tours só traz a contagem: nada se afirma sobre seletores
    assert.deepEqual(calcular(comTour, { tours: [tour({ _count: { passos: 2 } })] }), [])
  })

  test('campanha: precisa estar ativa e ter ação de conclusão para publicar', () => {
    const niveis = (patch: Partial<Campanha>) => calcular(comCampanha, { campanhas: [campanha(patch)] }).map(p => p.nivel)
    assert.deepEqual(niveis({ feedback_habilitado: true }), [])
    assert.deepEqual(niveis({ exige_confirmacao_leitura: true, status: 'INATIVA' }), ['publicar'])
    assert.deepEqual(niveis({ url_botao: 'https://exemplo.com' }), [])
    // com conteúdos, só eles valem (mesma regra do servidor)
    assert.deepEqual(niveis({ url_botao: 'https://exemplo.com', conteudos: [{ url_botao: null }] as Campanha['conteudos'] }), ['publicar'])
    // sem destaques no catálogo não há certeza: só alerta, mesmo publicando
    const incerta = calcular(comCampanha, { campanhas: [campanha({})] })
    assert.deepEqual([incerta[0].nivel, impedeSalvar(incerta[0], true)], ['atencao', false])
    assert.deepEqual(niveis({ destaques: [] }), ['publicar'])
    assert.deepEqual(resumo(calcular(comCampanha, { campanhas: [] })), [['salvar', 'etapa-ref', 0, 0]])
  })

  test('publicar exige pacote ativo com etapa ativa e leva ao interruptor certo', () => {
    assert.deepEqual(resumo(calcular([bloco([etapa()], { ativo: false }), bloco([etapa({ ativo: false })])])), [['publicar', 'bloco-ativo', 0, undefined]])
    assert.deepEqual(resumo(calcular([bloco([etapa({ ativo: false })])])), [['publicar', 'etapa-ativo', 0, 0]])
    assert.deepEqual(calcular([bloco([etapa()], { ativo: false }), bloco([etapa()])]), [])
  })
})

describe('título derivado da etapa', () => {
  test('preenche em branco ou derivado, sem sobrescrever o que foi digitado', () => {
    assert.equal(tituloDaEtapa(' ', [undefined], 'Tour A'), 'Tour A')
    assert.equal(tituloDaEtapa('Tour A', ['Tour A'], 'Tour B'), 'Tour B')
    assert.equal(tituloDaEtapa('Meu título', ['Tour A'], 'Tour B'), 'Meu título')
    assert.equal(tituloDaEtapa('Tour A', ['Tour A'], undefined), 'Tour A')
  })
})

describe('salvamento da Jornada', () => {
  test('rótulo principal acompanha o status salvo e o escolhido', () => {
    assert.equal(rotuloSalvar(false, false), 'Salvar rascunho')
    assert.equal(rotuloSalvar(false, true), 'Salvar e publicar')
    assert.equal(rotuloSalvar(true, true), 'Salvar na jornada ativa')
    assert.equal(rotuloSalvar(true, false), 'Salvar e desativar')
  })

  test('localiza o item citado na recusa do servidor', () => {
    assert.deepEqual(itemDaMensagem('Pacote 2, etapa 3: Tour não disponível ou sem seletores válidos.'), { blocoIndex: 1, etapaIndex: 2 })
    assert.deepEqual(itemDaMensagem('Pacote 1 - Etapa 2: título é obrigatório.'), { blocoIndex: 0, etapaIndex: 1 })
    assert.deepEqual(itemDaMensagem('Pacote 1: título é obrigatório.'), { blocoIndex: 0 })
    assert.equal(itemDaMensagem('A jornada precisa ter pelo menos um pacote.'), null)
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
