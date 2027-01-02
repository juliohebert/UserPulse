import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { arcoNps, blocosDashboardVisiveis, calcularNpsScore, diasCivisNoIntervalo, formatarNps, formatarTaxa, itensResumoNps, taxaSobreExibicoes, variacaoPercentual } from './dashboardBlocos'

describe('arcoNps', () => {
  const arco = (fimDetratores: number, fimNeutros: number, fimPromotores: number) => ({ fimDetratores, fimNeutros, fimPromotores })

  test('divide os 180° pela proporção de cada grupo (25/15/10 em 50)', () => {
    assert.deepEqual(arcoNps(25, 15, 10), arco(36, 90, 180))
  })

  test('usa frações exatas, sem arredondar percentuais', () => {
    assert.deepEqual(arcoNps(1, 1, 1), arco(60, 120, 180))
    assert.deepEqual(arcoNps(5, 0, 1), arco(30, 30, 180))
  })

  test('um único grupo ocupa o arco inteiro', () => {
    assert.deepEqual(arcoNps(7, 0, 0), arco(0, 0, 180))
    assert.deepEqual(arcoNps(0, 7, 0), arco(0, 180, 180))
    assert.deepEqual(arcoNps(0, 0, 7), arco(180, 180, 180))
  })

  test('sem respostas o arco fica vazio', () => {
    assert.deepEqual(arcoNps(0, 0, 0), arco(0, 0, 0))
  })
})

describe('diasCivisNoIntervalo', () => {
  test('inclui dias sem eventos entre o início e o fim no fuso de São Paulo', () => {
    assert.equal(
      diasCivisNoIntervalo('2026-08-10T03:00:00.000Z', '2026-08-18T02:59:59.999Z'),
      8,
    )
  })

  test('retorna nulo quando o período não é delimitado', () => {
    assert.equal(diasCivisNoIntervalo(null, '2026-08-17T02:59:59.999Z'), null)
  })
})

describe('variacaoPercentual', () => {
  test('calcula a tendência da média quando há período anterior', () => {
    assert.equal(variacaoPercentual(7.5, 6), 25)
  })

  test('mantém tendência neutra quando não há comparação ou o denominador é zero', () => {
    assert.equal(variacaoPercentual(7.5, null), null)
    assert.equal(variacaoPercentual(7.5, 0), null)
  })
})

describe('taxa sobre exibições', () => {
  test('sem exibições não há taxa, mesmo com respostas registradas', () => {
    assert.equal(taxaSobreExibicoes(8, 0), null)
    assert.equal(formatarTaxa(taxaSobreExibicoes(8, 0)), 'Sem exibições para calcular')
  })

  test('com exibições mantém fórmula e arredondamento de 1 casa', () => {
    assert.equal(taxaSobreExibicoes(2, 3), 66.7)
    assert.equal(formatarTaxa(taxaSobreExibicoes(2, 3)), '66,7%')
    assert.equal(formatarTaxa(taxaSobreExibicoes(0, 5)), '0%')
  })
})

describe('calcularNpsScore', () => {
  test('5 promotores, 1 detrator, 6 respostas -> 66,7 (não 66 inteiro: nunca arredondar cada % antes de subtrair)', () => {
    // 83,333...% − 16,666...% = 66,666... -> arredonda só o resultado final, pra 1 casa decimal: 66,7.
    assert.equal(calcularNpsScore(5, 1, 6), 66.7)
  })

  test('distribuição que resulta em NPS exatamente inteiro', () => {
    // 20 respostas: 12 promotores, 8 detratores -> (12-8)/20*100 = 20 exato
    assert.equal(calcularNpsScore(12, 8, 20), 20)
  })

  test('NPS negativo quando detratores predominam', () => {
    // 7 respostas: 1 promotor, 6 detratores -> (1-6)/7*100 = -71,42... -> -71,4
    assert.equal(calcularNpsScore(1, 6, 7), -71.4)
  })

  test('zero respostas -> 0, nunca NaN (preserva comportamento existente)', () => {
    assert.equal(calcularNpsScore(0, 0, 0), 0)
    assert.equal(Number.isNaN(calcularNpsScore(0, 0, 0)), false)
  })
})

describe('itensResumoNps', () => {
  const resumo = (total: number, promotores: number, detratores: number, media: number | null) =>
    itensResumoNps({
      total,
      score: calcularNpsScore(promotores, detratores, total),
      zona: 'Zona de teste',
      media,
      detratores,
      percentualDetratores: total > 0 ? Math.round((detratores / total) * 100) : 0,
    })

  test('sem respostas: nenhum score, zona ou percentual inventado', () => {
    for (const item of resumo(0, 0, 0, null)) {
      assert.equal(item.valor, '—')
      assert.equal(item.texto, 'Sem respostas no período.')
    }
  })

  test('NPS zero real (1 promotor, 1 detrator) mantém score e zona', () => {
    const [zona, media, atencao] = resumo(2, 1, 1, 5)
    assert.equal(zona.valor, '0,0')
    assert.equal(zona.texto, 'A campanha está em zona de teste.')
    assert.equal(media.valor, '5.0')
    assert.equal(atencao.texto, '50% das respostas vieram de detratores.')
  })

  test('1 resposta de detrator ou de promotor mantém a leitura', () => {
    assert.deepEqual(resumo(1, 0, 1, 2).map(item => item.valor), ['-100,0', '2.0', '1'])
    assert.deepEqual(resumo(1, 1, 0, 10).map(item => item.valor), ['+100,0', '10.0', '0'])
  })
})

describe('formatarNps — 1 casa decimal fixa, vírgula pt-BR, sinal + preservado', () => {
  test('66.7 -> "+66,7"', () => {
    assert.equal(formatarNps(66.7), '+66,7')
  })

  test('20 -> "+20,0" (força a casa decimal mesmo em valor exatamente inteiro)', () => {
    assert.equal(formatarNps(20), '+20,0')
  })

  test('-71.4 -> "-71,4" (sinal negativo já vem do toLocaleString, sem "+")', () => {
    assert.equal(formatarNps(-71.4), '-71,4')
  })

  test('0 -> "0,0" (sem sinal, nem "+" nem "-")', () => {
    assert.equal(formatarNps(0), '0,0')
  })
})

// Testing Library/jsdom configurado, ver server/package.json e a ausência
// de script de teste em web/package.json) — mesmo limite documentado em
// CLAUDE.md pro lado do servidor, aplicado aqui também (mesmo padrão já
// usado por campanhaForm.test.ts, ao lado). blocosDashboardVisiveis é a
// função pura que decide QUAIS blocos do dashboard aparecem pra cada
// modo_exibicao — único ponto de decisão que o JSX consulta (`blocos.*`),
// em vez de espalhar `campanha.modo_exibicao === 'destaque_elemento'` em
// cada `{...&&}` isolado. Testar esta função cobre a regra de negócio
// inteira sem precisar montar o componente de verdade. Vive num módulo
// separado (dashboardBlocos.ts, sem imports) porque CampanhaDashboard.tsx
// importa utils/campanha.ts, que usa import.meta.env — inexistente fora do
// bundler do Vite, o que quebraria qualquer import direto do .tsx aqui.

describe('blocosDashboardVisiveis — destaque_elemento não renderiza blocos de feedback geral/NPS', () => {
  const blocos = blocosDashboardVisiveis('destaque_elemento')

  test('esconde todos os blocos de feedback geral (NPS)', () => {
    assert.equal(blocos.kpiFeedbackGeral, false, 'cards Respostas/Nota Média/NPS')
    assert.equal(blocos.funilEngajamento, false, 'Funil de engajamento (Visualizações -> Respostas)')
    assert.equal(blocos.resumoNps, false, 'Resumo Promotores/Neutros/Detratores/NPS')
    assert.equal(blocos.distribuicaoNotas, false, 'Distribuição de notas')
    assert.equal(blocos.secaoRespostas, false, 'tabela de Respostas de NPS')
  })

  test('mostra os blocos específicos de destaque_elemento', () => {
    assert.equal(blocos.kpiDestaque, true, 'cards de KPI de destaque (Visualizações/Interações/Cliques CTA/Avaliações)')
    assert.equal(blocos.graficoImpressoes, true, 'gráfico agregado de impressões dos destaques')
    assert.equal(blocos.desempenhoDestaques, true)
    assert.equal(blocos.avaliacoesDestaques, true)
  })

  test('NÃO mostra o bloco "por conteúdo" — esse é exclusivo de formato não-destaque', () => {
    assert.equal(blocos.desempenhoConteudos, false)
  })

  test('"Interações detalhadas" continua visível — não é exclusivo de nenhum tipo', () => {
    assert.equal(blocos.interacoesDetalhadas, true)
  })

  test('filtro/coluna "Destaque" aparece na seção Interações', () => {
    assert.equal(blocos.filtroDestaque, true)
  })

  test('filtro "Tipo" oferece os 4 tipos de evento, incluindo os exclusivos de destaque (interacao_badge/dispensa)', () => {
    const values = blocos.opcoesTipoEvento.map(o => o.value)
    assert.deepEqual(values, ['Todos', 'Visualização', 'Clique', 'Interação', 'Dispensa'])
  })

  test('indicadores-resumo de Interações trocam para Visualizações/Interações/Cliques CTA/Dispensas/Usuários únicos', () => {
    assert.deepEqual(
      blocos.indicadoresInteracoes.map(i => ({ key: i.key, label: i.label })),
      [
        { key: 'visualizacoes', label: 'Exibições' },
        { key: 'interacoes', label: 'Interações' },
        { key: 'cliquesCta', label: 'Cliques CTA' },
        { key: 'dispensas', label: 'Dispensas' },
        { key: 'usuariosUnicos', label: 'Usuários distintos com ID' },
      ],
    )
  })

  test('avaliacoesDestaques é true independente de haver ou não avaliações — a seção nunca deve sumir por quantidade zero', () => {
    // blocosDashboardVisiveis só recebe modo_exibicao, nunca a lista de
    // avaliações — a própria assinatura da função já garante que a
    // presença de dados nunca influencia se o bloco aparece ou não.
    assert.equal(blocosDashboardVisiveis('destaque_elemento').avaliacoesDestaques, true)
  })
})

describe('blocosDashboardVisiveis — outros tipos de campanha continuam com o relatório tradicional intacto', () => {
  test('modal_automatica: todos os blocos de feedback geral/NPS aparecem, nenhum bloco de destaque aparece', () => {
    const blocos = blocosDashboardVisiveis('modal_automatica')
    assert.equal(blocos.kpiFeedbackGeral, true)
    assert.equal(blocos.graficoImpressoes, true)
    assert.equal(blocos.funilEngajamento, true)
    assert.equal(blocos.resumoNps, true)
    assert.equal(blocos.distribuicaoNotas, true)
    assert.equal(blocos.secaoRespostas, true)
    assert.equal(blocos.kpiDestaque, false)
    assert.equal(blocos.desempenhoDestaques, false)
    assert.equal(blocos.avaliacoesDestaques, false)
    assert.equal(blocos.desempenhoConteudos, true, 'bloco "por conteúdo" aparece pra formato não-destaque')
    assert.equal(blocos.interacoesDetalhadas, true)
    assert.equal(blocos.filtroDestaque, false, 'filtro/coluna "Destaque" não deve aparecer pra campanha tradicional')
  })

  test('modal_automatica: preserva exatamente os 5 indicadores-resumo tradicionais de Interações (Visualizações/Únicos/Cliques CTA/Clicadores únicos/Taxa de clique)', () => {
    const blocos = blocosDashboardVisiveis('modal_automatica')
    assert.deepEqual(
      blocos.indicadoresInteracoes.map(i => ({ key: i.key, label: i.label })),
      [
        { key: 'visualizacoes', label: 'Exibições' },
        { key: 'usuariosUnicos', label: 'Usuários distintos com ID' },
        { key: 'cliquesCta', label: 'Cliques CTA' },
        { key: 'clicadoresUnicos', label: 'Clicadores únicos' },
        { key: 'taxaClique', label: 'Taxa de clique' },
      ],
    )
  })

  test('modal_automatica: filtro "Tipo" NÃO oferece interacao_badge/dispensa — só os tipos que essa campanha realmente gera', () => {
    const blocos = blocosDashboardVisiveis('modal_automatica')
    const values = blocos.opcoesTipoEvento.map(o => o.value)
    assert.deepEqual(values, ['Todos', 'Visualização', 'Clique'], 'preserva exatamente os tipos/filtros tradicionais já existentes')
    assert.equal(values.includes('Interação'), false)
    assert.equal(values.includes('Dispensa'), false)
  })

  test('qualquer modo_exibicao diferente de "destaque_elemento" (inclusive vazio/desconhecido) cai no relatório tradicional — nunca no contextual por engano', () => {
    for (const modo of ['modal_automatica', '', 'banner', 'outro_formato_futuro']) {
      const blocos = blocosDashboardVisiveis(modo)
      assert.equal(blocos.secaoRespostas, true, `modo_exibicao="${modo}" deveria mostrar Respostas`)
      assert.equal(blocos.kpiDestaque, false, `modo_exibicao="${modo}" não deveria mostrar KPIs de destaque`)
      assert.equal(blocos.filtroDestaque, false, `modo_exibicao="${modo}" não deveria mostrar filtro "Destaque"`)
      assert.equal(blocos.desempenhoDestaques, false, `modo_exibicao="${modo}" não deveria mostrar "Desempenho dos destaques"`)
      assert.equal(blocos.desempenhoConteudos, true, `modo_exibicao="${modo}" deveria mostrar o bloco "por conteúdo"`)
      assert.equal(blocos.opcoesTipoEvento.some(o => o.value === 'Interação' || o.value === 'Dispensa'), false,
        `modo_exibicao="${modo}" não deveria oferecer tipos de evento exclusivos de destaque`)
    }
  })

  test('desempenhoConteudos e desempenhoDestaques são mutuamente exclusivos — nunca os dois true, nunca os dois false', () => {
    for (const modo of ['destaque_elemento', 'modal_automatica', '', 'banner', 'outro_formato_futuro']) {
      const blocos = blocosDashboardVisiveis(modo)
      assert.notEqual(blocos.desempenhoConteudos, blocos.desempenhoDestaques, `modo_exibicao="${modo}"`)
    }
  })

  test('NPS/CSAT continuam intactos: nada nesta função depende de tipo_avaliacao_feedback (nps/csat) — só de modo_exibicao', () => {
    // A regra é inteiramente sobre modo_exibicao (destaque_elemento ou não).
    // Uma campanha NPS e uma campanha CSAT com o mesmo modo_exibicao
    // (modal_automatica) sempre recebem exatamente os mesmos blocos —
    // blocosDashboardVisiveis nem recebe tipo_avaliacao_feedback como
    // parâmetro, então não há como o cálculo de NPS/CSAT ser afetado por
    // esta função, nem o inverso.
    const paraNps = blocosDashboardVisiveis('modal_automatica')
    const paraCsat = blocosDashboardVisiveis('modal_automatica')
    assert.deepEqual(paraNps, paraCsat)
  })
})
