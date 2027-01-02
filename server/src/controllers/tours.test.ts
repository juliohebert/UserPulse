import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validarSegmentacaoRegras, validarPassos, montarFunilPorPasso, montarFunilPorExecucoes, montarResumoFeedback, montarResumoPorOrigem, montarWhereListaTours, normalizarPaginacaoTours } from './tours'
import { gatilhosLegados, validarContextoExecucaoTour, validarDistribuicaoTour, validarGatilhosTour } from '../lib/tourContracts'

describe('contrato de distribuição de Tour', () => {
  test('converte identificação legada', () => {
    assert.deepEqual(gatilhosLegados('data_cy', null, 'botao', null), [{ tipo: 'elemento', seletor_tipo: 'data_cy', seletor: 'botao' }])
  })
  test('migration tipa com segurança o gatilho de elemento legado', () => {
    const migration = readFileSync(new URL('../../prisma/migrations/20260914120000_add_tour_distribution_context/migration.sql', import.meta.url), 'utf8')
    assert.match(migration, /'tipo', 'elemento', 'seletor_tipo', 'data_cy', 'seletor'/)
  })
  test('rejeita gatilhos inválidos ou incompletos', () => {
    assert.match(validarGatilhosTour([{ tipo: 'futuro' }]).erro ?? '', /tipo inválido/)
    assert.match(validarGatilhosTour([{ tipo: 'evento' }]).erro ?? '', /evento é obrigatório/)
  })
  test('valida intervalo e origens', () => {
    assert.match(validarDistribuicaoTour({ permite_autonomo: false, permite_jornada: false }).erro ?? '', /pelo menos uma origem/)
    assert.match(validarDistribuicaoTour({ permite_autonomo: true, permite_jornada: false, ativo: true, gatilhos: [{ tipo: 'manual' }], frequencia: 'intervalo_dias', frequencia_intervalo_dias: 0 }).erro ?? '', /inteiro positivo/)
  })
  test('rejeita strings em campos booleanos', () => {
    assert.match(validarDistribuicaoTour({ permite_autonomo: 'false' }).erro ?? '', /booleano real/)
  })
  test('valida disponibilidade e gatilho conforme a origem', () => {
    const base = { ativo: true, permite_autonomo: true, permite_jornada: true, gatilhos: [{ tipo: 'manual' }] }
    assert.equal(validarContextoExecucaoTour({ ...base, origem: 'autonomo', gatilho: 'manual' }), null)
    assert.match(validarContextoExecucaoTour({ ...base, origem: 'autonomo', gatilho: 'evento' }) ?? '', /não configurado/)
    assert.match(validarContextoExecucaoTour({ ...base, origem: 'jornada', gatilho: 'manual' }) ?? '', /etapa_jornada/)
    assert.equal(validarContextoExecucaoTour({ ...base, origem: 'jornada', gatilho: 'etapa_jornada' }), null)
  })
})

test('métricas agrupam uma execução uma única vez e preservam legado como desconhecido', () => {
  const resumo = montarResumoPorOrigem([
    { id: '1', tipo_evento: 'inicio', execucao_id: 'exec-1', origem: 'jornada' },
    { id: '2', tipo_evento: 'passo_visualizado', execucao_id: 'exec-1', origem: 'jornada' },
    { id: '3', tipo_evento: 'concluido', execucao_id: 'exec-1', origem: 'jornada' },
    { id: '4', tipo_evento: 'inicio', execucao_id: null, origem: null },
  ])
  assert.deepEqual(resumo.find(item => item.origem === 'jornada'), { origem: 'jornada', execucoes: 1, iniciados: 1, concluidos: 1, pulados: 0, taxa_conclusao: 100 })
  assert.equal(resumo.find(item => item.origem === 'desconhecida')?.execucoes, 1)
})

test('funil agrupa visualizações por execução e conta abandono explícito no último passo visto', () => {
  const funil = montarFunilPorExecucoes([
    { ordem: 0, titulo: 'Primeiro' }, { ordem: 1, titulo: 'Segundo' },
  ], [
    { id: '1', tipo_evento: 'passo_visualizado', passo_ordem: 0, execucao_id: 'a' },
    { id: '2', tipo_evento: 'passo_visualizado', passo_ordem: 0, execucao_id: 'a' },
    { id: '3', tipo_evento: 'passo_visualizado', passo_ordem: 1, execucao_id: 'a' },
    { id: '4', tipo_evento: 'concluido', passo_ordem: null, execucao_id: 'a' },
    { id: '5', tipo_evento: 'passo_visualizado', passo_ordem: 0, execucao_id: 'b' },
    { id: '6', tipo_evento: 'pulado', passo_ordem: null, execucao_id: 'b' },
  ])
  assert.equal(funil[0].visualizacoes, 2)
  assert.equal(funil[0].avancos_estimados, 1)
  assert.equal(funil[0].abandonos_estimados, 1)
  assert.equal(funil[1].visualizacoes, 1)
})

test('funil por execução: ordem não contígua, duplicatas, fim do tour e soma com legado', () => {
  const eventos = ([
    // a: eventos fora de ordem, pula no passo 5; "não encontrado" no 9 não foi visualizado
    ['passo_visualizado', 5, 'a'], ['passo_visualizado', 0, 'a'],
    ['elemento_nao_encontrado', 0, 'a'], ['elemento_nao_encontrado', 0, 'a'],
    ['elemento_nao_encontrado', 9, 'a'], ['pulado', null, 'a'],
    // b: conclusão prevalece sobre pulo; c: concluiu sem ver o próximo passo
    ['passo_visualizado', 9, 'b'], ['concluido', null, 'b'], ['pulado', null, 'b'],
    ['passo_visualizado', 5, 'c'], ['concluido', null, 'c'],
    // legado conta cada evento, inclusive duplicado
    ['passo_visualizado', 0, null], ['passo_visualizado', 0, null],
    ['passo_visualizado', 9, ''], ['elemento_nao_encontrado', 9, null], ['concluido', null, null],
  ] as Array<[string, number | null, string | null]>)
    .map(([tipo_evento, passo_ordem, execucao_id], i) => ({ id: String(i), tipo_evento, passo_ordem, execucao_id }))

  const funil = montarFunilPorExecucoes([
    { ordem: 0, titulo: 'Primeiro' }, { ordem: 5, titulo: 'Segundo' }, { ordem: 9, titulo: 'Terceiro' },
  ], eventos)

  assert.deepEqual(funil.map(p => [
    p.visualizacoes, p.elemento_nao_encontrado, p.proximo_passo_visualizacoes,
    p.avancos_estimados, p.abandonos_estimados, p.taxa_continuidade, p.taxa_queda,
  ]), [
    [3, 1, 1, 1, 2, 33.3, 66.7],
    [2, 0, 0, 0, 1, 0, 100],
    [2, 2, null, 2, 0, 100, 0],
  ])
})

test('funil por execução conta falha sem visualização, uma vez por execução e passo', () => {
  const montar = (lista: Array<[string, number, string]>) => montarFunilPorExecucoes(
    [{ ordem: 0, titulo: 'Primeiro' }, { ordem: 5, titulo: 'Segundo' }],
    lista.map(([tipo_evento, passo_ordem, execucao_id], i) => ({ id: String(i), tipo_evento, passo_ordem, execucao_id })),
  ).map(p => [p.visualizacoes, p.elemento_nao_encontrado, p.avancos_estimados, p.abandonos_estimados, p.taxa_continuidade, p.taxa_queda])

  assert.deepEqual(montar([['inicio', 0, 'a'], ['elemento_nao_encontrado', 0, 'a']]), [
    [0, 1, 0, 0, null, null],
    [0, 0, 0, 0, null, null],
  ])
  // a: falha duplicada e recuperada; b: só falha, também no último passo
  assert.deepEqual(montar([
    ['elemento_nao_encontrado', 0, 'a'], ['elemento_nao_encontrado', 0, 'a'], ['passo_visualizado', 0, 'a'],
    ['elemento_nao_encontrado', 0, 'b'], ['elemento_nao_encontrado', 5, 'b'], ['pulado', 0, 'b'], ['concluido', 0, 'b'],
  ]), [
    [1, 2, 0, 0, 0, 100],
    [0, 1, 0, 0, null, null],
  ])
})

// validarSegmentacaoRegras é a única peça de lógica de Segmentação de Tours
// que vive no backend — decide o que criar()/atualizar()/importar() persistem
// e quando cada um deles responde 400. Testada como função pura, sem HTTP nem
// banco (mesmo padrão de widget.test.ts). O restante do fluxo de
// criar/atualizar/duplicar/exportar/importar em torno dela é só "passar o
// resultado adiante pro Prisma" (sem lógica própria de segmentação) — ver
// nota no final do arquivo sobre por que esses fluxos não ganharam teste de
// integração aqui.
//
// montarFunilPorPasso/montarResumoFeedback (Funil por passo do Dashboard de
// Tours) seguem o mesmo padrão: são as únicas peças de lógica de agregação —
// buscarDashboard só busca os dados (contagens/groupBy já filtrados por
// whereComum) e repassa pra elas. Testadas aqui como função pura, com dados
// de entrada já "no formato que o Prisma devolveria" (Record<passo_ordem,
// contagem> e lista de { contexto }) — ver nota no final do arquivo sobre por
// que a consulta em si (groupBy + respeito aos filtros de período/cliente/
// usuário/unidade) não tem teste automatizado.

describe('validarSegmentacaoRegras — compatibilidade (sem segmentação)', () => {
  test('undefined (campo não enviado) => sem erro, lista null — criar Tour sem segmentacao_regras', () => {
    const r = validarSegmentacaoRegras(undefined)
    assert.equal(r.erro, null)
    assert.equal(r.lista, null)
  })

  test('null (enviado explicitamente) => sem erro, lista null — PUT limpando segmentação existente', () => {
    const r = validarSegmentacaoRegras(null)
    assert.equal(r.erro, null)
    assert.equal(r.lista, null)
  })

  test('lista vazia => sem erro, lista null (nunca [])', () => {
    const r = validarSegmentacaoRegras([])
    assert.equal(r.erro, null)
    assert.equal(r.lista, null)
  })
})

describe('validarSegmentacaoRegras — regras válidas', () => {
  test('uma regra válida é aceita e devolvida trimada', () => {
    const r = validarSegmentacaoRegras([{ campo: ' estado ', operador: ' igual ', valor: ' RN ' }])
    assert.equal(r.erro, null)
    assert.deepEqual(r.lista, [{ campo: 'estado', operador: 'igual', valor: 'RN' }])
  })

  test('múltiplas regras válidas são todas aceitas, na ordem enviada', () => {
    const r = validarSegmentacaoRegras([
      { campo: 'estado', operador: 'igual', valor: 'RN' },
      { campo: 'cliente_id', operador: 'em_lista', valor: '111,222' },
    ])
    assert.equal(r.erro, null)
    assert.equal(r.lista?.length, 2)
    assert.equal(r.lista?.[1].campo, 'cliente_id')
  })

  const camposSugeridos = [
    'cliente_id', 'unidade_id', 'organizacao_id', 'clinica_id',
    'usuario_tipo', 'perfil', 'estado', 'usuario_id', 'usuario_email',
    'tela', 'sistema', 'dominio',
  ]
  for (const campo of camposSugeridos) {
    test(`campo sugerido "${campo}" é aceito`, () => {
      const r = validarSegmentacaoRegras([{ campo, operador: 'igual', valor: 'x' }])
      assert.equal(r.erro, null)
    })
  }

  for (const operador of ['igual', 'diferente', 'contem', 'em_lista']) {
    test(`operador "${operador}" é aceito`, () => {
      const r = validarSegmentacaoRegras([{ campo: 'estado', operador, valor: 'x' }])
      assert.equal(r.erro, null)
    })
  }
})

// campo "dominio" normaliza pra hostname puro na gravação — trim + lowercase
// + strip de protocolo/porta/path (ver normalizarDominioRegra em tours.ts e
// normalizarDominio em campanhas.ts, mesma regra nos dois arquivos).
describe('validarSegmentacaoRegras — normalização do campo "dominio"', () => {
  test('URL completa com protocolo/porta/path é reduzida a hostname puro em lowercase', () => {
    const r = validarSegmentacaoRegras([
      { campo: 'dominio', operador: 'igual', valor: ' HTTPS://NG.QuarkClinic.com.br:8443/caminho/x ' },
    ])
    assert.equal(r.erro, null)
    assert.equal(r.lista?.[0].valor, 'ng.quarkclinic.com.br')
  })

  test('hostname já puro só é trimado/lowercased', () => {
    const r = validarSegmentacaoRegras([{ campo: 'dominio', operador: 'igual', valor: ' Profissional.QuarkClinic.com.br ' }])
    assert.equal(r.lista?.[0].valor, 'profissional.quarkclinic.com.br')
  })

  test('operador em_lista normaliza cada domínio da lista separadamente', () => {
    const r = validarSegmentacaoRegras([
      { campo: 'dominio', operador: 'em_lista', valor: 'https://NG.quarkclinic.com.br, GNG.quarkclinic.com.br/app' },
    ])
    assert.equal(r.lista?.[0].valor, 'ng.quarkclinic.com.br,gng.quarkclinic.com.br')
  })
})

describe('validarSegmentacaoRegras — regras inválidas (400 no controller)', () => {
  test('campo inválido retorna erro', () => {
    const r = validarSegmentacaoRegras([{ campo: 'campo_que_nao_existe', operador: 'igual', valor: 'x' }])
    assert.match(r.erro ?? '', /campo inválido/)
    assert.equal(r.lista, null)
  })

  test('campo ausente retorna erro', () => {
    const r = validarSegmentacaoRegras([{ operador: 'igual', valor: 'x' }])
    assert.match(r.erro ?? '', /campo inválido/)
  })

  test('operador inválido retorna erro', () => {
    const r = validarSegmentacaoRegras([{ campo: 'estado', operador: 'maior_que', valor: 'x' }])
    assert.match(r.erro ?? '', /operador inválido/)
    assert.equal(r.lista, null)
  })

  test('operador ausente retorna erro', () => {
    const r = validarSegmentacaoRegras([{ campo: 'estado', valor: 'x' }])
    assert.match(r.erro ?? '', /operador inválido/)
  })

  test('valor vazio retorna erro', () => {
    const r = validarSegmentacaoRegras([{ campo: 'estado', operador: 'igual', valor: '   ' }])
    assert.match(r.erro ?? '', /valor é obrigatório/)
  })

  test('não é uma lista (objeto solto) retorna erro', () => {
    const r = validarSegmentacaoRegras({ campo: 'estado', operador: 'igual', valor: 'x' })
    assert.match(r.erro ?? '', /lista de regras/)
  })

  test('primeira regra inválida numa lista de 2 já bloqueia tudo (nenhuma é salva pela metade)', () => {
    const r = validarSegmentacaoRegras([
      { campo: 'estado', operador: 'igual', valor: 'RN' },
      { campo: 'campo_invalido', operador: 'igual', valor: 'x' },
    ])
    assert.notEqual(r.erro, null)
    assert.equal(r.lista, null)
  })
})

describe('montarFunilPorPasso — funil por passo do Dashboard de Tours', () => {
  const passos = [
    { ordem: 0, titulo: 'Abrir filtros' },
    { ordem: 1, titulo: 'Selecionar período' },
    { ordem: 2, titulo: 'Confirmar' },
  ]

  test('visualizacoes e elemento_nao_encontrado vêm do Record por passo_ordem, sem mistura entre passos', () => {
    const funil = montarFunilPorPasso(
      passos,
      { 0: 100, 1: 80, 2: 60 },
      { 0: 0, 1: 5, 2: 1 },
      50,
    )
    assert.equal(funil[0].visualizacoes, 100)
    assert.equal(funil[1].visualizacoes, 80)
    assert.equal(funil[0].elemento_nao_encontrado, 0)
    assert.equal(funil[1].elemento_nao_encontrado, 5)
    assert.equal(funil[2].elemento_nao_encontrado, 1)
  })

  test('drop-off estimado num passo intermediário = visualizacoes atuais − visualizacoes do próximo passo', () => {
    const funil = montarFunilPorPasso(passos, { 0: 100, 1: 70, 2: 70 }, {}, 0)
    assert.equal(funil[0].proximo_passo_visualizacoes, 70)
    assert.equal(funil[0].avancos_estimados, 70)
    assert.equal(funil[0].abandonos_estimados, 30)
    assert.equal(funil[0].taxa_continuidade, 70)
    assert.equal(funil[0].taxa_queda, 30)
    assert.equal(funil[0].ultimo_passo, false)
  })

  test('último passo não tem "próximo passo" — usa concluidos como avanço (fim do tour)', () => {
    const funil = montarFunilPorPasso(passos, { 0: 100, 1: 80, 2: 60 }, {}, 45)
    const ultimo = funil[2]
    assert.equal(ultimo.ultimo_passo, true)
    assert.equal(ultimo.proximo_passo_visualizacoes, null)
    assert.equal(ultimo.avancos_estimados, 45)
    assert.equal(ultimo.abandonos_estimados, 15)
  })

  test('avancos_estimados nunca ultrapassa as visualizacoes do próprio passo (clamp defensivo)', () => {
    // Cenário improvável (mais visualização do próximo passo que do atual —
    // ex.: tour editado no meio da coleta de dados), mas nunca deveria sugerir
    // >100% de continuidade.
    const funil = montarFunilPorPasso(passos.slice(0, 2), { 0: 10, 1: 15 }, {}, 0)
    assert.equal(funil[0].avancos_estimados, 10)
    assert.equal(funil[0].abandonos_estimados, 0)
    assert.equal(funil[0].taxa_continuidade, 100)
  })

  test('passo sem nenhuma visualizacao => taxa_continuidade/taxa_queda null (evita divisão por zero)', () => {
    const funil = montarFunilPorPasso([passos[0]], {}, {}, 0)
    assert.equal(funil[0].visualizacoes, 0)
    assert.equal(funil[0].avancos_estimados, 0)
    assert.equal(funil[0].taxa_continuidade, null)
    assert.equal(funil[0].taxa_queda, null)
  })

  test('sem passos => funil vazio', () => {
    assert.deepEqual(montarFunilPorPasso([], {}, {}, 0), [])
  })
})

describe('montarResumoFeedback — agregação de feedback_tour por valor', () => {
  test('conta por valor e categoriza em positivos/neutros/negativos', () => {
    const resumo = montarResumoFeedback([
      { contexto: { feedback_valor: 'muito_util' } },
      { contexto: { feedback_valor: 'muito_util' } },
      { contexto: { feedback_valor: 'ajudou' } },
      { contexto: { feedback_valor: 'nao_ajudou' } },
    ])
    assert.equal(resumo.total, 4)
    assert.equal(resumo.positivos, 2)
    assert.equal(resumo.neutros, 1)
    assert.equal(resumo.negativos, 1)
    const muitoUtil = resumo.por_valor.find(v => v.valor === 'muito_util')
    assert.equal(muitoUtil?.total, 2)
    assert.equal(muitoUtil?.label, 'Muito útil')
    assert.equal(muitoUtil?.emoji, '🤩')
    assert.equal(muitoUtil?.categoria, 'positivo')
  })

  test('ignora eventos sem contexto, contexto malformado (array/string) ou feedback_valor desconhecido', () => {
    const resumo = montarResumoFeedback([
      { contexto: null },
      { contexto: 'string solta' },
      { contexto: [1, 2, 3] },
      { contexto: { feedback_valor: 'valor_que_nao_existe' } },
      { contexto: {} },
    ])
    assert.equal(resumo.total, 0)
    assert.deepEqual(resumo.por_valor, [])
  })

  test('nunca expõe outros campos do contexto — só valor/label/emoji/categoria/total agregados', () => {
    const resumo = montarResumoFeedback([
      { contexto: { feedback_valor: 'ajudou', usuario_email: 'pessoa@teste.com', cliente_nome: 'Cliente X' } },
    ])
    assert.equal(resumo.total, 1)
    assert.deepEqual(Object.keys(resumo.por_valor[0]).sort(), ['categoria', 'emoji', 'label', 'total', 'valor'])
  })

  test('sem eventos => tudo zero, por_valor vazio', () => {
    const resumo = montarResumoFeedback([])
    assert.equal(resumo.total, 0)
    assert.equal(resumo.positivos, 0)
    assert.equal(resumo.neutros, 0)
    assert.equal(resumo.negativos, 0)
    assert.deepEqual(resumo.por_valor, [])
  })
})

describe('montarWhereListaTours — filtros da listagem de Tours (GET /tours)', () => {
  test('sem filtro nenhum => where vazio (mesma consulta de sempre)', () => {
    assert.deepEqual(montarWhereListaTours({}), {})
  })

  test('status=ativos => where.ativo=true', () => {
    assert.deepEqual(montarWhereListaTours({ status: 'ativos' }), { ativo: true, permite_autonomo: true })
  })

  test('status=inativos => só execução autônoma configurada e desligada', () => {
    assert.deepEqual(montarWhereListaTours({ status: 'inativos' }), { ativo: false, permite_autonomo: true })
  })

  test('status=somente_jornada => sem execução autônoma', () => {
    assert.deepEqual(montarWhereListaTours({ status: 'somente_jornada' }), { permite_autonomo: false })
  })

  test('status=todos (ou qualquer outro valor) => sem where.ativo, igual a "sem filtro"', () => {
    assert.deepEqual(montarWhereListaTours({ status: 'todos' }), {})
    assert.deepEqual(montarWhereListaTours({ status: 'qualquer-coisa' }), {})
  })

  test('sistema preenchido => match exato, trimado', () => {
    assert.deepEqual(montarWhereListaTours({ sistema: '  crm  ' }), { sistema: 'crm' })
  })

  test('sistema só com espaços => tratado como ausente', () => {
    assert.deepEqual(montarWhereListaTours({ sistema: '   ' }), {})
  })

  test('busca preenchida => OR contains/insensitive em titulo, sistema, slug e tela', () => {
    const where = montarWhereListaTours({ busca: 'agenda' })
    assert.deepEqual(where, {
      OR: [
        { titulo: { contains: 'agenda', mode: 'insensitive' } },
        { sistema: { contains: 'agenda', mode: 'insensitive' } },
        { slug: { contains: 'agenda', mode: 'insensitive' } },
        { tela: { contains: 'agenda', mode: 'insensitive' } },
      ],
    })
  })

  test('busca é trimada antes de virar o termo de busca', () => {
    const where = montarWhereListaTours({ busca: '  agenda  ' })
    assert.equal((where.OR as Array<{ titulo: { contains: string } }>)[0].titulo.contains, 'agenda')
  })

  test('busca só com espaços => tratada como ausente (sem where.OR)', () => {
    assert.deepEqual(montarWhereListaTours({ busca: '   ' }), {})
  })

  test('busca + sistema combinados => filtros presentes juntos (AND implícito)', () => {
    const where = montarWhereListaTours({ busca: 'agenda', sistema: 'crm' })
    assert.equal(where.sistema, 'crm')
    assert.ok(Array.isArray(where.OR))
  })

  test('busca + sistema + status combinados => todos os filtros presentes juntos (AND implícito)', () => {
    const where = montarWhereListaTours({ busca: 'agenda', sistema: 'crm', status: 'ativos' })
    assert.equal(where.ativo, true)
    assert.equal(where.sistema, 'crm')
    assert.ok(Array.isArray(where.OR))
  })
})

describe('validarPassos — regra "seletor obrigatório só pra ativar" (Tour.ativo controla o uso autônomo)', () => {
  const PASSO_OK = { titulo: 'Passo 1', seletor: '[data-cy="botao"]' }
  const PASSO_SEM_SELETOR = { titulo: 'Passo 1' }
  const PASSO_SEM_TITULO = { seletor: '[data-cy="botao"]' }

  test('rascunho pode ficar vazio, mas publicação autônoma exige ao menos um passo', () => {
    assert.equal(validarPassos([], false).erro, null)
    assert.equal(validarPassos(undefined, false).erro, null)
    assert.equal(validarPassos([], true).erro, 'O tour precisa ter ao menos um passo.')
  })

  test('título é sempre obrigatório, independente de exigirSeletor', () => {
    assert.match(validarPassos([PASSO_SEM_TITULO], false).erro!, /título é obrigatório/)
    assert.match(validarPassos([PASSO_SEM_TITULO], true).erro!, /título é obrigatório/)
  })

  test('exigirSeletor=false (tour ainda rascunho) => passo sem seletor é aceito', () => {
    const r = validarPassos([PASSO_SEM_SELETOR], false)
    assert.equal(r.erro, null)
    assert.equal(r.lista.length, 1)
  })

  test('exigirSeletor=true (ativando o tour) => passo sem seletor bloqueia', () => {
    const r = validarPassos([PASSO_SEM_SELETOR], true)
    assert.match(r.erro!, /seletor\/data-cy informado/)
    assert.deepEqual(r.lista, [])
  })

  test('exigirSeletor=true com todos os passos preenchidos => sem erro', () => {
    const r = validarPassos([PASSO_OK, { titulo: 'Passo 2', seletor: '#outro' }], true)
    assert.equal(r.erro, null)
    assert.equal(r.lista.length, 2)
  })

  test('modo de avanço com confirmação exige seletor_confirmacao só quando exigirSeletor=true', () => {
    const passoSemConfirmacao = { ...PASSO_OK, modo_avanco_interacao: 'ao_aparecer_elemento' }
    assert.equal(validarPassos([passoSemConfirmacao], false).erro, null)
    assert.match(validarPassos([passoSemConfirmacao], true).erro!, /seletor de confirmação/)
  })

  test('abrir pelo Próximo só vale junto de ao_clicar, inclusive em rascunho', () => {
    const abrir = { ...PASSO_OK, acao_ao_avancar: 'abrir_com_proximo' }
    assert.equal(validarPassos([{ ...abrir, modo_avanco_interacao: 'ao_clicar' }], true).erro, null)
    for (const modo of [undefined, 'manual', 'ao_alterar_valor']) {
      assert.match(validarPassos([{ ...abrir, modo_avanco_interacao: modo }], false).erro!, /ao clicar/)
    }
  })
})

describe('normalizarPaginacaoTours — clamp de page/pageSize da listagem de Tours', () => {
  test('sem page nem pageSize => padrão (page=1, perPage=10)', () => {
    assert.deepEqual(normalizarPaginacaoTours(undefined, undefined), { page: 1, perPage: 10 })
  })

  test('page e pageSize numéricos válidos são usados como vieram', () => {
    assert.deepEqual(normalizarPaginacaoTours('3', '25'), { page: 3, perPage: 25 })
  })

  test('pageSize acima de 100 é limitado a 100 (evita payload gigante)', () => {
    assert.deepEqual(normalizarPaginacaoTours('1', '9999'), { page: 1, perPage: 100 })
  })

  test('page <= 0 ou não numérica cai pra 1', () => {
    assert.equal(normalizarPaginacaoTours('0', '10').page, 1)
    assert.equal(normalizarPaginacaoTours('-5', '10').page, 1)
    assert.equal(normalizarPaginacaoTours('abc', '10').page, 1)
    assert.equal(normalizarPaginacaoTours(undefined, '10').page, 1)
  })

  test('pageSize 0/não-numérico cai pro padrão (10); negativo só é limitado ao mínimo (1)', () => {
    // 0 e NaN são falsy em JS => o "|| PADRAO" pega os dois. Negativo é
    // truthy (não entra no "||"), então só desce até o mínimo de 1 — mesmo
    // comportamento (não é bug) já usado em per_page de buscarDashboard.
    assert.equal(normalizarPaginacaoTours('1', '0').perPage, 10)
    assert.equal(normalizarPaginacaoTours('1', 'abc').perPage, 10)
    assert.equal(normalizarPaginacaoTours('1', '-5').perPage, 1)
  })

  test('valores fracionários são truncados', () => {
    assert.deepEqual(normalizarPaginacaoTours('2.9', '15.9'), { page: 2, perPage: 15 })
  })
})

// ─── O que ficou fora deste arquivo, e por quê ─────────────────────────────
// criar()/atualizar()/duplicar()/exportar()/importar() em si (efeito de
// verdade no banco: "salva null", "PUT sem campo preserva", "PUT null limpa",
// "duplicar copia segmentacao_regras", ativo real gravado/lido, rascunho por
// padrão em criar/duplicar/importar) não têm teste automatizado aqui — o
// projeto não tem infraestrutura de teste de integração HTTP+banco (sem
// supertest, sem banco de teste isolado, sem mock de Prisma; o único padrão
// de teste existente, mesmo antes desta feature, é função pura via
// node:test). Montar essa infraestrutura do zero só para estes fluxos seria
// a "improvisação grande" que a tarefa pediu para evitar. Esses fluxos foram
// validados manualmente contra o servidor local real (curl) antes deste
// commit: criar sem/com segmentação, PUT preservando/limpando, regra
// inválida → 400, criar/duplicar/importar nascendo inativos, PUT ativando com
// passo sem seletor bloqueando (400) e liberando quando todos têm seletor,
// bloqueio de plano/limite ao ativar — e cada um deles depende SOMENTE de
// validarSegmentacaoRegras/validarPassos (ambas testadas acima) + guards de
// tenantGuards.ts (motivoBloqueioAtivacao delega pra motivoBloqueioEscrita,
// já testada em tenantGuards.test.ts; motivoRecursoNaoPermitido/
// checarLimiteToursAtivos são triviais/dependem de Prisma) + um repasse
// direto pro Prisma sem lógica própria adicional — ver criar()/atualizar()
// em tours.ts.
//
// buscarDashboard (a rota em si — groupBy por passo_ordem, o findMany de
// feedback_tour, e principalmente se os filtros de período/tour/cliente/
// usuário/unidade/busca são de fato respeitados pelo funil e pelo resumo de
// feedback) também não tem teste automatizado, pela mesma razão: exigiria
// banco real (Prisma.groupBy não é mockável sem infraestrutura própria pra
// isso). montarFunilPorPasso/montarResumoFeedback (testadas acima) são TODA a
// lógica de agregação da rota — o resto é busca (já filtrada por whereComum,
// os mesmos filtros já usados pelos 4 cards existentes) + repasse dos
// resultados pras duas funções. Validado manualmente contra o servidor local
// real (ver passo a passo da entrega desta tarefa): Tour de 3 passos,
// eventos de passo_visualizado/elemento_nao_encontrado/concluido/
// feedback_tour gerados via curl, funil e resumo de feedback conferidos no
// Dashboard, e os mesmos filtros de período/cliente/usuário/unidade já
// existentes aplicados sobre o funil.
//
// listar (GET /tours com paginação server-side) segue o mesmo padrão:
// montarWhereListaTours/normalizarPaginacaoTours (testadas acima) são toda a
// lógica própria da rota — o resto é skip/take/count/distinct direto no
// Prisma, sem nenhum branching adicional que valha a pena testar sem banco
// real. O ramo de compatibilidade (sem page/pageSize, devolve array puro) e o
// ramo paginado (com resumo/sistemas) foram validados manualmente contra o
// servidor local real (curl): contagem/total/total_pages batendo com o
// esperado, busca por título/sistema/slug/tela funcionando, status
// ativos/inativos filtrando corretamente, resumo (KPIs) sempre refletindo a
// base inteira independente dos filtros aplicados, e — o mais importante —
// GET /tours sem parâmetro nenhum continuando a devolver o array de sempre
// (conferido especificamente porque web/src/pages/Dashboard.tsx e
// web/src/pages/jornadas/Form.tsx dependem desse formato e não foram
// tocados nesta tarefa).
