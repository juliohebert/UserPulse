import type { PrimeiraExibicao, PrimeiroInicioTour } from '../types'

// Ativação do primeiro cliente (ONB-01 / SAAS-11): guia derivado só de dados já existentes, até o primeiro uso
// registrado pelo widget: exibição de campanha (`visualizacao`) OU início de tour (`inicio`). A instalação do script NÃO tem evidência no painel e nunca é
// marcada como feita. Função pura: as permissões já vêm calculadas por utils/permissions.ts.

export type AcaoAtivacao =
  | 'configurar_sistema'
  | 'ver_sistemas'
  | 'ver_integracao'
  | 'criar_campanha'
  | 'criar_tour'
  | 'ver_campanhas'
  | 'ver_tours'

export type SituacaoPasso = 'feito' | 'pendente' | 'nao_verificado'

export interface PassoAtivacao {
  id: 'sistema' | 'widget' | 'conteudo' | 'exibicao' | 'resultados'
  titulo: string
  situacao: SituacaoPasso
  detalhe: string
  acoes: AcaoAtivacao[]
}

export type MarcoAtivacao =
  | ({ tipo: 'campanha' } & PrimeiraExibicao)
  | ({ tipo: 'tour' } & PrimeiroInicioTour)

// `undefined` = sem acesso, carregando ou falha; `null` = a consulta respondeu que não há registro.
// Qualquer evidência conclui; ausência só é confirmada quando as duas responderam.
export function evidenciaAtivacao(
  campanha: PrimeiraExibicao | null | undefined,
  tour: PrimeiroInicioTour | null | undefined,
): { marco: MarcoAtivacao | null; ausenciaConfirmada: boolean } {
  const marcos: MarcoAtivacao[] = []
  if (campanha) marcos.push({ tipo: 'campanha', ...campanha })
  if (tour) marcos.push({ tipo: 'tour', ...tour })
  marcos.sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em))
  return { marco: marcos[0] ?? null, ausenciaConfirmada: campanha === null && tour === null }
}

// `null` = sem acesso ou consulta com falha: nada se afirma sobre o dado.
export function passosAtivacao(p: {
  sistemasAtivos: number | null
  campanhas: { total: number; ativas: number } | null
  tours: { total: number; ativos: number } | null
  // Ver evidenciaAtivacao.
  ausenciaConfirmada: boolean
  podeVerConfiguracoes: boolean
  podeGerenciarConfiguracoes: boolean
  podeGerenciarCampanhas: boolean
  podeGerenciarTours: boolean
}): PassoAtivacao[] {
  const temSistema = (p.sistemasAtivos ?? 0) > 0
  const sistema: PassoAtivacao = {
    id: 'sistema',
    titulo: 'Configurar o sistema',
    situacao: p.sistemasAtivos === null ? 'nao_verificado' : temSistema ? 'feito' : 'pendente',
    detalhe: !p.podeVerConfiguracoes
      ? 'Seu acesso não inclui as configurações. Confirme com quem administra a conta.'
      : p.sistemasAtivos === null
        ? 'Não foi possível consultar os sistemas agora.'
        : temSistema
          ? 'Há sistema ativo cadastrado.'
          : p.podeGerenciarConfiguracoes
            ? 'Cadastre o sistema em que as mensagens vão aparecer.'
            : 'Nenhum sistema ativo. Peça o cadastro a quem administra a conta.',
    acoes: !p.podeVerConfiguracoes
      ? []
      : !temSistema && p.podeGerenciarConfiguracoes
        ? ['configurar_sistema']
        : ['ver_sistemas'],
  }

  const widget: PassoAtivacao = {
    id: 'widget',
    titulo: 'Instalar o widget',
    situacao: 'nao_verificado',
    detalhe: p.podeVerConfiguracoes
      ? 'Envie o script e o init da tela de Integração a quem desenvolve o seu sistema. O painel não verifica a instalação.'
      : 'A instalação é feita no seu sistema, com os dados da tela de Integração. O painel não a verifica.',
    acoes: p.podeVerConfiguracoes ? ['ver_integracao'] : [],
  }

  const temAtivo = (p.campanhas?.ativas ?? 0) + (p.tours?.ativos ?? 0) > 0
  const temCriado = (p.campanhas?.total ?? 0) + (p.tours?.total ?? 0) > 0
  const acoesConteudo: AcaoAtivacao[] = []
  if (p.campanhas?.total) acoesConteudo.push('ver_campanhas')
  else if (p.podeGerenciarCampanhas) acoesConteudo.push('criar_campanha')
  if (p.tours?.total) acoesConteudo.push('ver_tours')
  else if (p.podeGerenciarTours) acoesConteudo.push('criar_tour')
  const conteudo: PassoAtivacao = {
    id: 'conteudo',
    titulo: 'Publicar a primeira campanha ou tour',
    situacao: temAtivo ? 'feito' : p.campanhas && p.tours ? 'pendente' : 'nao_verificado',
    detalhe: temAtivo
      ? 'Há campanha ou tour ativo.'
      : !p.campanhas && !p.tours
        ? 'Não foi possível consultar campanhas e tours.'
        : (!p.campanhas || !p.tours) && !temCriado
          ? 'Nada ativo no que foi possível consultar.'
          : !p.podeGerenciarCampanhas && !p.podeGerenciarTours
          ? 'Nada ativo. Peça a publicação a quem gerencia o conteúdo.'
          : temCriado
            ? 'Há conteúdo criado, mas nada ativo. Publique a campanha ou ative o tour.'
            : 'Campanha nova começa como rascunho: publique para ela poder aparecer.',
    acoes: acoesConteudo,
  }

  const exibicao: PassoAtivacao = {
    id: 'exibicao',
    titulo: 'Confirmar o primeiro uso no seu sistema',
    situacao: p.ausenciaConfirmada ? 'pendente' : 'nao_verificado',
    detalhe: p.ausenciaConfirmada
      ? 'Abra o seu sistema com um usuário que atenda às regras da campanha ou do tour. Ainda não há exibição de campanha nem início de tour registrados; prévia não conta.'
      : 'Não dá para verificar por completo os registros de campanhas e tours com este acesso ou consulta. Confira no seu sistema.',
    acoes: [],
  }

  const resultados: PassoAtivacao = {
    id: 'resultados',
    titulo: 'Acompanhar os resultados',
    situacao: 'pendente',
    detalhe: 'Depois do primeiro uso, o resultado fica no dashboard de cada campanha ou tour.',
    acoes: [],
  }

  return [sistema, widget, conteudo, exibicao, resultados]
}
