import { HttpError } from '../services/api'
import type { CategoriaChamado, ChamadoFila, PrioridadeChamado, StatusChamado } from '../types'
import { novaChaveCriacao } from './cadastroCampanha'
import { motivoRecusa } from './erroApi'

// UX-SUP-01B — regras de tela do suporte, puras. Nada aqui grava em storage nem reenvia sozinho.
export const ASSUNTO_MAX = 120
export const TEXTO_MAX = 5_000

export const CATEGORIA_LABEL: Record<CategoriaChamado, string> = { ERRO: 'Erro', DUVIDA: 'Dúvida', SUGESTAO: 'Sugestão' }
export const STATUS_CHAMADO_LABEL: Record<StatusChamado, string> = {
  ABERTO: 'Aberto', EM_ATENDIMENTO: 'Em atendimento', AGUARDANDO_CLIENTE: 'Aguardando cliente', RESOLVIDO: 'Resolvido',
}
export const PRIORIDADE_LABEL: Record<PrioridadeChamado, string> = { BAIXA: 'Baixa', NORMAL: 'Normal', ALTA: 'Alta' }

export type FalhaEnvio = { tipo: 'recusa' | 'incerto' | 'chave' | 'edicao'; mensagem: string }

const RECUSA: Record<number, string> = {
  400: 'O envio foi recusado. Revise os dados.',
  401: 'Sua sessão expirou. Entre novamente.',
  403: 'Você não tem permissão para esta ação.',
  404: 'Chamado não encontrado.',
  413: 'Conteúdo grande demais.',
  429: 'Muitos envios em pouco tempo. Aguarde um pouco e tente novamente.',
}

export function avaliarFalhaEnvio(erro: unknown): FalhaEnvio {
  if (erro instanceof HttpError && erro.status === 409 && erro.codigo === 'CHAVE_CRIACAO_REUTILIZADA') {
    return { tipo: 'chave', mensagem: 'Um envio anterior já foi registrado. O texto atual não foi enviado.' }
  }
  if (erro instanceof HttpError && erro.status === 409 && erro.codigo === 'EDICAO_CONCORRENTE') {
    return { tipo: 'edicao', mensagem: 'O chamado mudou desde a última leitura. Confira os dados atualizados antes de tentar de novo.' }
  }
  const recusa = motivoRecusa(erro, RECUSA)
  return recusa
    ? { tipo: 'recusa', mensagem: recusa }
    : { tipo: 'incerto', mensagem: 'Não foi possível confirmar o envio. Seu texto foi mantido; tentar novamente não duplica.' }
}

export type ResultadoEnvio<T> = { ok: true; valor: T } | { ok: false; falha: FalhaEnvio }

// Um por rascunho, só em memória: a chave só é largada com sucesso ou descarte explícito. `null` = já há envio em voo.
export function criarEnvio(gerar: () => string = novaChaveCriacao) {
  let chave: string | null = null
  let ocupado = false
  return {
    async enviar<T>(fazer: (chave: string) => Promise<T>): Promise<ResultadoEnvio<T> | null> {
      if (ocupado) return null
      ocupado = true
      try {
        chave ??= gerar()
        const valor = await fazer(chave)
        chave = null
        return { ok: true, valor }
      } catch (erro) {
        return { ok: false, falha: avaliarFalhaEnvio(erro) }
      } finally {
        ocupado = false
      }
    },
    descartarChave() { chave = null },
  }
}

// Só os campos que mudaram, com o carimbo lido (CAS). `null` = nada a salvar.
export function corpoAtualizacao(chamado: ChamadoFila, status: StatusChamado, prioridade: PrioridadeChamado) {
  if (status === chamado.status && prioridade === chamado.prioridade) return null
  return {
    atualizado_em: chamado.atualizado_em,
    ...(status !== chamado.status ? { status } : {}),
    ...(prioridade !== chamado.prioridade ? { prioridade } : {}),
  }
}

export function comConsulta(caminho: string, filtros: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams()
  for (const [nome, valor] of Object.entries(filtros)) if (valor) q.set(nome, valor)
  const consulta = q.toString()
  return consulta ? `${caminho}${caminho.includes('?') ? '&' : '?'}${consulta}` : caminho
}

export function anexarSemRepetir<T extends { id: string }>(atuais: T[], novos: T[]): T[] {
  const ids = new Set(atuais.map(i => i.id))
  return [...atuais, ...novos.filter(i => !ids.has(i.id))]
}

export function descreverMudanca(tipo: 'STATUS' | 'PRIORIDADE', de: string | null, para: string | null): string {
  const rotulos: Record<string, string> = tipo === 'STATUS' ? STATUS_CHAMADO_LABEL : PRIORIDADE_LABEL
  const nome = (v: string | null) => (v && rotulos[v]) || '—'
  return `${tipo === 'STATUS' ? 'Status' : 'Prioridade'}: ${nome(de)} → ${nome(para)}`
}
