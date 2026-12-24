import type { PrimeiraExibicao } from '../types'

// Marco de ativação (ONB-01): a primeira EXIBIÇÃO REGISTRADA pelo widget (`visualizacao` persistida). Clique/feedback são
// indicadores separados e nunca entram aqui. Função pura: as permissões já vêm calculadas por `podeGerenciarModulo` /
// `podeVisualizarModulo` (utils/permissions.ts) — a regra de permissão não é reimplementada.

export type AcaoAtivacao = 'ver_integracao' | 'ver_campanhas' | 'ativar_campanha' | 'criar_campanha'

export interface EstadoAtivacao {
  estado: 'sem_campanha' | 'sem_exibicao' | 'com_exibicao'
  acoes: AcaoAtivacao[]
}

export function estadoAtivacao(p: {
  totalCampanhas: number
  totalTours: number
  campanhasAtivas: number
  primeira: PrimeiraExibicao | null
  podeGerenciarCampanhas: boolean
  podeVerIntegracao: boolean
}): EstadoAtivacao | null {
  if (p.totalCampanhas === 0) {
    // Sem campanhas nem tours o dashboard já mostra o "Vamos começar" (não duplicar). Só há orientação extra quando já
    // existem tours e falta a primeira campanha — e só para quem pode criá-la.
    if (p.totalTours > 0 && p.podeGerenciarCampanhas) return { estado: 'sem_campanha', acoes: ['criar_campanha'] }
    return null
  }
  if (p.primeira) {
    return { estado: 'com_exibicao', acoes: p.podeGerenciarCampanhas ? ['ver_campanhas', 'criar_campanha'] : ['ver_campanhas'] }
  }
  const acoes: AcaoAtivacao[] = p.podeVerIntegracao ? ['ver_integracao', 'ver_campanhas'] : ['ver_campanhas']
  if (p.podeGerenciarCampanhas && p.campanhasAtivas === 0) acoes.push('ativar_campanha')
  return { estado: 'sem_exibicao', acoes }
}
