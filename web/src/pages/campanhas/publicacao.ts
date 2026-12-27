import { HttpError } from '../../services/api'
import type { Campanha } from '../../types'
import { getStatus } from './campanhaForm.utils'
import { STATUS_LABEL, formatarInicioSP } from './campanhaStatusCopy'

// Textos e regras da publicação/reativação (listagem, editor e Prévia). Módulo puro (testável com node:test).

// Início futuro já formatado (America/Sao_Paulo), ou null se a campanha não ficará agendada.
export function inicioAgendado(campanha: Campanha): string | null {
  if (getStatus({ ...campanha, status: 'ATIVA' }) !== 'agendada') return null
  return formatarInicioSP(campanha.data_inicio)
}

export function descricaoPublicacao(campanha: Campanha): string {
  const inicio = inicioAgendado(campanha)
  const quando = inicio ? `a partir de ${inicio} (horário de Brasília)` : 'após a confirmação'
  return `Sistema: ${campanha.sistema}. Ela poderá aparecer ${quando} para usuários elegíveis, conforme a segmentação e as regras de exibição.`
}

export const ERRO_INCERTO =
  'Não foi possível confirmar o resultado. Atualize a lista e confira o status antes de tentar de novo.'

export const AVISO_ACESSO_ALTERADO =
  'Seu acesso mudou e a confirmação foi fechada. Confira o status na lista.'

// Editor e Prévia: mesma situação, sem mandar o usuário para a lista.
export const ERRO_INCERTO_CAMPANHA =
  'Não foi possível confirmar o resultado. Confira o status antes de tentar de novo.'

export const AVISO_ACESSO_ALTERADO_CAMPANHA =
  'Seu acesso mudou e a confirmação foi fechada. Confira o status da campanha.'

export const CONFERENCIA_FALHOU =
  'Não foi possível conferir o status. Nada foi reenviado; confira novamente.'

// Leitura após resultado incerto: só `ATIVA` confirma que a campanha está no ar.
export function resultadoConferencia(persistida: Campanha): { tipo: 'sucesso' | 'aviso'; texto: string } {
  if (persistida.status !== 'ATIVA') {
    return {
      tipo: 'aviso',
      texto: `Status conferido: ${STATUS_LABEL[getStatus(persistida)]}. A publicação não foi confirmada; se quiser, tente novamente.`,
    }
  }
  const inicio = inicioAgendado(persistida)
  return {
    tipo: 'sucesso',
    texto: `Status conferido: a campanha está ativa.${inicio ? ` Início programado para ${inicio} (horário de Brasília).` : ''}`,
  }
}

// Só confirma com permissão, no mesmo contexto em que o diálogo abriu e sem resultado
// incerto pendente. É defesa de UX: a autoridade continua sendo o backend.
export function podeConfirmarPublicacao(estado: {
  podeEscrever: boolean
  contextoDialogo: string
  contextoAtual: string
  incerto: boolean
}): boolean {
  return estado.podeEscrever && !estado.incerto && estado.contextoDialogo === estado.contextoAtual
}

const RECUSA: Record<number, string> = {
  400: 'Não foi possível publicar. Revise a configuração e o período da campanha.',
  403: 'Você não tem permissão para publicar, ou o plano não permite esta ação.',
  404: 'Campanha não encontrada. Atualize a página.',
}

// Marcas de HTML, JSON, stack (inclusive em uma linha) ou erro interno.
const TECNICO = /[<>{}[\]\r\n]|(Error|Exception)\b|\bat \S+ \(|:\d+:\d+|prisma/i

// 400/403/404 são recusas: mostra o motivo só se veio do campo `erro` da API e é uma frase
// curta; senão, texto fixo. Qualquer outra falha deixa o resultado incerto.
export function mensagemErroPublicacao(erro: unknown): string {
  if (!(erro instanceof HttpError) || !RECUSA[erro.status]) return ERRO_INCERTO
  const texto = erro.message.trim()
  return erro.daApi && texto && texto.length <= 300 && !TECNICO.test(texto) ? texto : RECUSA[erro.status]
}
