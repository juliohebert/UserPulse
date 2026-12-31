import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseListaSegmentacao } from '../campanhas/campanhaForm.utils'
import {
  descreverUsoIndependente, destinoHerdado, errosGatilhos, inicioPorIntegracao, intervaloInvalido, pendenciaAposDestino,
  pendenciaAposTrocaDeSistema, payloadTour, sincronizarTextoLista, sugerirGatilho, tipoSeletorGatilho, tipoSeletorInvalido,
  temPassosPreenchidos, sistemaInicialDoNovoTour, pendenciaPasso, descreverAvancoPasso, proximoPassoTour,
  caminhoEdicaoTour, envelopePassos, passosDoEnvelope, passoForaDaCadeia,
} from './tourForm.utils'
import { validarGatilhosTour } from '../../../../server/src/lib/tourContracts'
import { edicaoDeclaraNavegacao } from '../../../../server/src/lib/tourNavegacao'
import { edicaoDeclaraAlvo } from '../../../../server/src/lib/tourAlvo'

describe('alvo único no editor (MOTOR-01C2)', () => {
  test('o PUT declara a capacidade e envia a política em todo passo', () => {
    const passo = {
      titulo: 'A', descricao: '', seletor_tipo: 'data_cy', seletor: 'btn', tooltip_posicao: 'auto',
      acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual', seletor_confirmacao: '', secao: '',
    }
    const form = {
      descricao: '', modo_identificacao: 'sistema_tela', tela: 'home', data_cy: '', url_contem: '',
      prioridade: '0', frequencia: 'sempre', frequencia_intervalo_dias: '',
    }
    const { passos } = payloadTour(form, [{ ...passo, politica_alvo: 1 as const }, passo], [])
    assert.deepEqual(passos.map(p => p.politica_alvo), [1, null])
    assert.equal(edicaoDeclaraAlvo(passos, new URL(caminhoEdicaoTour('t1'), 'http://x').searchParams.get('alvo')), true)
  })

  test('copiar e colar: com política vai em passos_v3, que um leitor de `passos` não aceita', () => {
    const v3 = envelopePassos([{ politica_alvo: 1 }, {}])
    assert.equal(v3.formato, 'userpulse.tour.v3')
    assert.equal((v3.tour as { passos?: unknown }).passos, undefined)
    assert.equal((passosDoEnvelope(v3.tour) as unknown[]).length, 2)
    assert.equal(envelopePassos([{}]).formato, 'userpulse.tour.v1')
    assert.equal(envelopePassos([{ navegacao: {} }]).formato, 'userpulse.tour.v2')
  })
})

describe('edição declara o passo de navegação (MOTOR-01D2)', () => {
  test('o PUT do editor é aceito pela regra do servidor, inclusive em passo sem navegação', () => {
    const passo = {
      titulo: 'A', descricao: '', seletor_tipo: 'data_cy', seletor: 'btn', tooltip_posicao: 'auto',
      acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual', seletor_confirmacao: '', secao: '',
    }
    const form = {
      descricao: '', modo_identificacao: 'sistema_tela', tela: 'home', data_cy: '', url_contem: '',
      prioridade: '0', frequencia: 'sempre', frequencia_intervalo_dias: '',
    }
    const nav = { v: 1 as const, rota: '/app/agenda' }
    const { passos } = payloadTour(form, [{ ...passo, navegacao: nav }, passo], [])
    assert.deepEqual(passos.map(p => p.navegacao), [nav, null])
    const cap = new URL(caminhoEdicaoTour('t1'), 'http://x').searchParams.get('cap')
    assert.equal(edicaoDeclaraNavegacao(passos, cap), true)
  })

  test('MOTOR-01D3: o editor declara nav=2 e trata v2 sem origem como pendência', () => {
    const params = new URL(caminhoEdicaoTour('t1'), 'http://x').searchParams
    const ida = { v: 2 as const, origem: '/app/home', rota: '/app/agenda' }
    assert.equal(edicaoDeclaraNavegacao([{ navegacao: ida }], params.get('cap'), params.get('nav'), [{ navegacao: ida }]), true)
    const passo = { titulo: 'A', seletor: '', seletor_confirmacao: '', acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual' }
    assert.equal(pendenciaPasso({ ...passo, navegacao: ida }), null)
    assert.equal(pendenciaPasso({ ...passo, navegacao: { ...ida, origem: null } }), 'navegacao')
    const volta = { v: 2 as const, origem: '/app/agenda', rota: '/app/home' }
    assert.equal(passoForaDaCadeia([{ navegacao: ida }, { navegacao: volta }]), -1)
    assert.equal(passoForaDaCadeia([{ navegacao: ida }, { navegacao: ida }]), 1)
  })
})

describe('substituição por passos gravados', () => {
  const vazio = { titulo: '', descricao: '', seletor: '', seletor_confirmacao: '', secao: '' }

  test('só o passo vazio inicial é trocado sem confirmação', () => {
    assert.equal(temPassosPreenchidos([vazio]), false)
    assert.equal(temPassosPreenchidos([{ ...vazio, titulo: '  ' }]), false)
    assert.equal(temPassosPreenchidos([vazio, vazio]), true)
    for (const campo of ['titulo', 'descricao', 'seletor', 'seletor_confirmacao', 'secao'] as const) {
      assert.equal(temPassosPreenchidos([{ ...vazio, [campo]: 'x' }]), true, campo)
    }
  })
})

describe('sistema inicial do tour novo', () => {
  const a = { ativo: true, padrao: false }
  const b = { ativo: true, padrao: true }

  test('atalho de gravação com vários ativos não pré-seleciona, nem o padrão', () => {
    assert.equal(sistemaInicialDoNovoTour([a, b], true), undefined)
  })

  test('um único ativo e o editor normal mantêm a pré-seleção', () => {
    assert.equal(sistemaInicialDoNovoTour([a], true), a)
    assert.equal(sistemaInicialDoNovoTour([a, b], false), b)
    assert.equal(sistemaInicialDoNovoTour([], true), undefined)
  })
})

// Reproduz o ciclo do campo: cada tecla sobe a lista, que volta unida pela regra salva.
function digitar(entrada: string) {
  let texto = ''
  let valor = ''
  for (const tecla of entrada) {
    texto += tecla
    valor = parseListaSegmentacao(texto).join(',')
    texto = sincronizarTextoLista(texto, valor ? valor.split(',') : [])
  }
  return { texto, valor }
}

describe('lista de segmentação digitada', () => {
  test('mantém vírgula, espaço e palavras compostas enquanto a pessoa digita', () => {
    assert.deepEqual(digitar('Gestor de Unidade, '), { texto: 'Gestor de Unidade, ', valor: 'Gestor de Unidade' })
    assert.deepEqual(digitar(' Gestor de Unidade ,, Enfermeiro,'), {
      texto: ' Gestor de Unidade ,, Enfermeiro,', valor: 'Gestor de Unidade,Enfermeiro',
    })
  })

  test('mudança externa (recarregar, trocar versão) reescreve o texto', () => {
    assert.equal(sincronizarTextoLista('A, B', ['C']), 'C')
    assert.equal(sincronizarTextoLista('A,', []), '')
  })

  test('salvar com o campo ainda focado envia a lista completa', () => {
    const { valor } = digitar('Gestor de Unidade, Enfermeiro')
    const form = {
      descricao: '', modo_identificacao: 'sistema_tela', tela: 'home', data_cy: '', url_contem: '',
      prioridade: '0', frequencia: 'sempre', frequencia_intervalo_dias: '',
    }
    const payload = payloadTour(form, [], [{ campo: 'perfil', operador: 'em_lista', valor }])
    assert.equal(payload.segmentacao_regras?.[0].valor, 'Gestor de Unidade,Enfermeiro')
  })
})

describe('tipo do seletor no gatilho elemento', () => {
  test('preserva o tipo salvo, inclusive com o valor apagado', () => {
    for (const seletor_tipo of ['data_cy', 'id', 'css'] as const) {
      assert.equal(tipoSeletorGatilho({ tipo: 'elemento', seletor_tipo, seletor: '' }), seletor_tipo)
    }
  })

  test('sem tipo: valor existente segue como data-cy (leitura do widget); gatilho novo é CSS', () => {
    assert.equal(tipoSeletorGatilho({ tipo: 'elemento', seletor: 'agenda' }), 'data_cy')
    assert.equal(tipoSeletorGatilho({ tipo: 'elemento' }), 'css')
  })
})

describe('gatilhos incompletos', () => {
  test('bloqueia exatamente o que o backend recusa', () => {
    const casos = [
      { tipo: 'manual' }, { tipo: 'botao_ajuda' },
      { tipo: 'entrada_tela' }, { tipo: 'entrada_tela', tela: '  ' }, { tipo: 'entrada_tela', tela: 'agenda' },
      { tipo: 'url' }, { tipo: 'url', url_contem: '/app' },
      { tipo: 'evento' }, { tipo: 'evento', evento: 'salvou' },
      { tipo: 'elemento' }, { tipo: 'elemento', seletor: 'x' }, { tipo: 'elemento', seletor_tipo: 'css' },
      { tipo: 'elemento', seletor_tipo: 'css', seletor: '#x' },
    ] as const
    for (const gatilho of casos) {
      assert.equal(errosGatilhos([gatilho]).length > 0, validarGatilhosTour([gatilho]).erro !== null, JSON.stringify(gatilho))
    }
  })

  test('aponta a posição do gatilho com problema', () => {
    assert.deepEqual(errosGatilhos([{ tipo: 'manual' }, { tipo: 'url' }]).map(e => e.indice), [1])
  })

  test('intervalo precisa ser inteiro positivo só na frequência por dias', () => {
    for (const valor of ['', '0', '-1', '1.5']) assert.equal(intervaloInvalido('intervalo_dias', valor), true, valor)
    assert.equal(intervaloInvalido('intervalo_dias', '7'), false)
    assert.equal(intervaloInvalido('sempre', ''), false)
  })
})

describe('sugestão de gatilho a partir do destino', () => {
  const base = { modo_identificacao: 'sistema_tela', tela: ' agenda ', data_cy: 'painel', url_contem: '/app', gatilhos: [] }

  test('segue o modo de identificação escolhido', () => {
    assert.deepEqual(sugerirGatilho(base), { tipo: 'entrada_tela', tela: 'agenda' })
    assert.deepEqual(sugerirGatilho({ ...base, modo_identificacao: 'url_contem' }), { tipo: 'url', url_contem: '/app' })
    assert.deepEqual(sugerirGatilho({ ...base, modo_identificacao: 'data_cy' }), { tipo: 'elemento', seletor_tipo: 'data_cy', seletor: 'painel' })
  })

  test('não duplica nem sugere sem destino; outro gatilho não impede', () => {
    assert.equal(sugerirGatilho({ ...base, tela: '' }), null)
    assert.equal(sugerirGatilho({ ...base, gatilhos: [{ tipo: 'entrada_tela', tela: 'agenda' }] }), null)
    assert.equal(sugerirGatilho({ ...base, modo_identificacao: 'data_cy', gatilhos: [{ tipo: 'elemento', seletor: 'painel' }] }), null)
    assert.notEqual(sugerirGatilho({ ...base, gatilhos: [{ tipo: 'manual' }] }), null)
  })
})

describe('tipo de seletor recusado pelo backend', () => {
  const comTipo = (seletor_tipo: string | undefined, seletor: string) =>
    ({ tipo: 'elemento' as const, seletor_tipo: seletor_tipo as 'css' | undefined, seletor })

  test('pede escolha explícita só quando o backend recusaria o tipo', () => {
    for (const gatilho of [comTipo('area', '.x'), comTipo('area', ''), comTipo(undefined, 'x')]) {
      assert.equal(tipoSeletorInvalido(gatilho), true)
      assert.notEqual(validarGatilhosTour([gatilho]).erro, null)
      assert.match(errosGatilhos([gatilho])[0].mensagem, /Escolha o tipo/)
    }
    for (const gatilho of [comTipo('css', '.x'), comTipo(' id ', 'x'), comTipo(undefined, '')]) {
      assert.equal(tipoSeletorInvalido(gatilho), false, JSON.stringify(gatilho))
    }
  })

  test('tipo de gatilho desconhecido também é apontado', () => {
    assert.match(errosGatilhos([{ tipo: 'outro' as 'manual' }])[0].mensagem, /tipo do gatilho/)
  })
})

describe('troca de sistema', () => {
  const destino = { modo_identificacao: 'url_contem', tela: '', data_cy: '', url_contem: '/antigo' }
  const semGatilho = { ...destino, gatilhos: [] }
  const vazio = { ...semGatilho, url_contem: '' }
  const comEvento = { ...vazio, gatilhos: [{ tipo: 'evento' as const, evento: 'salvou' }] }
  const trocar = (form: typeof comEvento | typeof semGatilho, dominios: string[] = []) =>
    pendenciaAposTrocaDeSistema(null, 'a', 'b', form, dominios)

  test('destino, evento ou somente domínios pedem conferência', () => {
    assert.equal(trocar(semGatilho)?.origem, 'a')
    assert.equal(trocar(comEvento)?.origem, 'a')
    assert.equal(trocar(vazio, ['a.com'])?.origem, 'a')
    assert.equal(trocar({ ...vazio, gatilhos: [{ tipo: 'manual' as const }] }), null)
    assert.equal(pendenciaAposTrocaDeSistema(null, '', 'b', semGatilho, []), null)
  })

  test('editar ou limpar o destino não encerra com gatilho ou domínio antigo', () => {
    for (const url_contem of ['/novo', '']) {
      assert.notEqual(pendenciaAposDestino(trocar(comEvento), { ...comEvento, url_contem }, []), null)
      assert.notEqual(pendenciaAposDestino(trocar(semGatilho), { ...semGatilho, url_contem }, ['a.com']), null)
      assert.equal(pendenciaAposDestino(trocar(semGatilho), { ...semGatilho, url_contem }, []), null)
    }
  })

  test('destino herdado deixa de ser herdado quando é atualizado', () => {
    const pendencia = trocar(semGatilho)
    assert.equal(destinoHerdado(pendencia, semGatilho), true)
    assert.equal(destinoHerdado(pendencia, { ...semGatilho, url_contem: '/novo' }), false)
    assert.equal(destinoHerdado(null, semGatilho), false)
  })

  test('mantém a origem ao trocar de novo e termina ao voltar', () => {
    const pendencia = trocar(comEvento)
    assert.equal(pendenciaAposTrocaDeSistema(pendencia, 'b', 'b', comEvento, []), pendencia)
    assert.equal(pendenciaAposTrocaDeSistema(pendencia, 'b', 'c', comEvento, [])?.origem, 'a')
    assert.equal(pendenciaAposTrocaDeSistema(pendencia, 'b', 'a', comEvento, []), null)
  })

  test('voltar com destino preenchido no outro sistema pede conferência dele', () => {
    const atualizado = { ...comEvento, url_contem: '/de-b' }
    assert.equal(pendenciaAposTrocaDeSistema(trocar({ ...semGatilho }), 'b', 'a', atualizado, [])?.origem, 'b')
  })
})

describe('uso independente e comando de integração', () => {
  const ativo = { ativo: true, permite_autonomo: true, permite_jornada: true }

  test('comando só com tour ativado, independente e gatilho Manual', () => {
    assert.equal(inicioPorIntegracao({ ...ativo, gatilhos: [{ tipo: 'manual' }] }), 'disponivel')
    assert.equal(inicioPorIntegracao({ ...ativo, gatilhos: [{ tipo: 'url', url_contem: '/a' }] }), 'sem_manual')
    assert.equal(inicioPorIntegracao({ ...ativo, gatilhos: [] }), 'sem_manual')
    assert.equal(inicioPorIntegracao({ ...ativo, ativo: false, gatilhos: [{ tipo: 'manual' }] }), 'indisponivel')
    assert.equal(inicioPorIntegracao({ ...ativo, permite_autonomo: false, gatilhos: [{ tipo: 'manual' }] }), 'indisponivel')
  })

  test('só Manual não promete abertura automática', () => {
    assert.match(descreverUsoIndependente({ ...ativo, gatilhos: [{ tipo: 'manual' }] }), /nunca sozinho/)
    assert.match(descreverUsoIndependente({ ...ativo, gatilhos: [{ tipo: 'manual' }, { tipo: 'entrada_tela' }] }), /pode abrir sozinho/)
    assert.match(descreverUsoIndependente({ ...ativo, ativo: false, gatilhos: [] }), /^Inativa/)
  })
})

describe('orientação leiga do passo e do editor', () => {
  const passo = {
    titulo: 'Clique no botão', descricao: '', seletor: 'salvar', seletor_confirmacao: '', secao: '',
    acao_ao_avancar: 'apenas_avancar', modo_avanco_interacao: 'manual',
  }

  test('pendência: item da tela antes da confirmação, que só vale nos modos que a usam', () => {
    assert.equal(pendenciaPasso(passo), null)
    assert.equal(pendenciaPasso({ ...passo, seletor: ' ', modo_avanco_interacao: 'ao_sumir_elemento' }), 'elemento')
    for (const modo of ['ao_aparecer_elemento', 'ao_sumir_elemento']) {
      assert.equal(pendenciaPasso({ ...passo, modo_avanco_interacao: modo }), 'confirmacao')
      assert.equal(pendenciaPasso({ ...passo, modo_avanco_interacao: modo, seletor_confirmacao: 'x' }), null)
    }
  })

  test('navegação dispensa o item, mas sem rota verificável fica pendente', () => {
    const semItem = { ...passo, seletor: '' }
    assert.equal(pendenciaPasso({ ...semItem, navegacao: { v: 1, rota: '/app/agenda' } }), null)
    assert.equal(pendenciaPasso({ ...semItem, navegacao: { v: 1, rota: null } }), 'navegacao')
  })

  test('avanço descreve a ação da pessoa', () => {
    assert.match(descreverAvancoPasso(passo), /clica em Próximo/)
    assert.match(descreverAvancoPasso({ ...passo, acao_ao_avancar: 'clicar_elemento' }), /pessoa clica no item/)
    assert.match(descreverAvancoPasso({ ...passo, modo_avanco_interacao: 'ao_clicar' }), /pessoa clica no item/)
    assert.match(descreverAvancoPasso({ ...passo, modo_avanco_interacao: 'ao_clicar', acao_ao_avancar: 'abrir_com_proximo' }), /Próximo abre/)
    assert.match(descreverAvancoPasso({ ...passo, modo_avanco_interacao: 'ao_alterar_valor' }), /preencher/)
    assert.match(descreverAvancoPasso({ ...passo, modo_avanco_interacao: 'ao_aparecer_elemento' }), /aparecer/)
    assert.match(descreverAvancoPasso({ ...passo, modo_avanco_interacao: 'ao_sumir_elemento' }), /sumir/)
  })

  test('próximo passo segue a ordem: gravar, títulos, nome, criar ou salvar, testar', () => {
    const vazio = { ...passo, titulo: '', seletor: '' }
    const base = { titulo: 'Agenda', passos: [passo], isEdit: true, sujo: false }
    assert.match(proximoPassoTour({ ...base, titulo: '', passos: [vazio] }), /Grave/)
    assert.match(proximoPassoTour({ ...base, titulo: '', passos: [passo, vazio] }), /título a cada passo/)
    assert.match(proximoPassoTour({ ...base, titulo: ' ' }), /nome ao tour/)
    assert.match(proximoPassoTour({ ...base, isEdit: false, sujo: true }), /Revisar e criar/)
    assert.match(proximoPassoTour({ ...base, sujo: true }), /Revisar e salvar/)
    assert.match(proximoPassoTour(base), /Testar tour/)
  })
})
