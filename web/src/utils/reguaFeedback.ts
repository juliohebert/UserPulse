import type { DesignStatusBadgeVariant } from '../components/ui/DesignStatusBadge'
import type { Campanha } from '../types'
import { HttpError } from '../services/api'
import { ehEdicaoConcorrente } from './edicaoConcorrente'
import { motivoRecusa } from './erroApi'

// Regras de escrita da Régua pós-feedback. Módulo puro (testável com node:test).

export type StatusRegra = 'RASCUNHO' | 'ATIVA' | 'PAUSADA'
export type CanalRegua = 'IN_APP' | 'EMAIL' | 'WHATSAPP'
export interface Regra {
  id: string; campanha_id: string; status: StatusRegra; canal: CanalRegua; nota_min: number; nota_max: number
  publico: 'SEM_OBSERVACAO' | 'TODOS_DA_FAIXA'; mensagem: string; atraso_minutos: number; validade_horas: number
  max_tentativas: number; prioridade: number; versao: number
}
export type CamposRegra = Omit<Regra, 'id' | 'versao'>

export const ROTULO_STATUS: Record<StatusRegra, string> = { RASCUNHO: 'Rascunho', ATIVA: 'Ativa', PAUSADA: 'Pausada' }

export const VARIANTE_STATUS: Record<StatusRegra, DesignStatusBadgeVariant> = { RASCUNHO: 'promo', ATIVA: 'success', PAUSADA: 'neutral' }
export const ROTULO_CANAL: Record<CanalRegua, string> = { IN_APP: 'In-app (no sistema)', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' }
export const ROTULO_PUBLICO = { SEM_OBSERVACAO: 'Só quem não deixou comentário', TODOS_DA_FAIXA: 'Todos da faixa' }
// Item de GET /regua-feedback/campanhas; título/sistema só vêm com leitura de Campanhas.
export type CampanhaRegua = Pick<Campanha, 'id' | 'nome_interno' | 'tipo_avaliacao_feedback' | 'feedback_habilitado'> & { email_integrado?: boolean; titulo?: string; sistema?: string }
export const detalheDaRegra = (r: Regra) => `Notas ${r.nota_min}–${r.nota_max} · ${ROTULO_PUBLICO[r.publico]} · ${ROTULO_CANAL[r.canal]}`

// A API responde também `capacidades` e datas: nada disso entra no editor nem no envio.
export function camposDaRegra(r: CamposRegra): CamposRegra {
  const { campanha_id, status, canal, nota_min, nota_max, publico, mensagem, atraso_minutos, validade_horas, max_tentativas, prioridade } = r
  return { campanha_id, status, canal, nota_min, nota_max, publico, mensagem, atraso_minutos, validade_horas, max_tentativas, prioridade }
}

export const regraDe = (r: Regra): Regra => ({ id: r.id, versao: r.versao, ...camposDaRegra(r) })

// Edição: a campanha é imutável e não vai no corpo.
export function payloadEdicao(form: CamposRegra, versao: number) {
  const { campanha_id: _campanha, ...campos } = camposDaRegra(form)
  return Object.freeze({ ...campos, versao })
}

// Criação: a situação é sempre rascunho, decidida no servidor.
export function payloadCriacao(form: CamposRegra) {
  const { status: _status, ...campos } = camposDaRegra(form)
  return Object.freeze(campos)
}

// Mesma normalização do servidor: só a mensagem é aparada.
function assinatura(r: CamposRegra): string {
  return JSON.stringify(Object.values(camposDaRegra({ ...r, mensagem: r.mensagem.trim() })))
}

// Conferência de edição sem resposta. Conteúdo original em outra versão NÃO libera novo envio.
export function conferirEdicaoRegra(
  atual: Regra,
  enviado: ReturnType<typeof payloadEdicao>,
  base: Regra,
): 'coincide' | 'intacta' | 'mudou' {
  if (atual.id !== base.id || atual.campanha_id !== base.campanha_id) return 'mudou'
  const { versao: _versao, ...desejado } = enviado
  if (assinatura(atual) === assinatura({ ...desejado, campanha_id: base.campanha_id })) return 'coincide'
  return atual.versao === base.versao && assinatura(atual) === assinatura(base) ? 'intacta' : 'mudou'
}

// Servidor anterior ao `codigo` (janela de deploy): só o texto exato, vindo da API.
const CONFLITO_LEGADO = 'A regra foi alterada por outra pessoa. Recarregue e tente novamente.'

export function ehConflitoRegra(erro: unknown): boolean {
  return ehEdicaoConcorrente(erro) || (erro instanceof HttpError && erro.status === 409 && erro.daApi && erro.message === CONFLITO_LEGADO)
}

// `null` = resultado incerto (rede, 5xx ou status inesperado).
export function recusaRegra(erro: unknown): string | null {
  return motivoRecusa(erro, {
    400: 'Não foi possível salvar. Revise os dados informados.',
    403: 'Você não tem permissão para esta ação, ou o plano não permite.',
    404: 'Regra ou campanha não encontrada. Atualize a lista.',
  })
}

export function mensagemLeituraRegua(erro: unknown, recurso: string): string {
  return motivoRecusa(erro, {
    400: `Não foi possível carregar ${recurso}. Atualize e tente novamente.`,
    403: 'Você não tem permissão para esta consulta.',
    404: 'Regra não encontrada. Atualize a lista.',
  }) ?? `Não foi possível carregar ${recurso}. Verifique a conexão e tente novamente.`
}

// Relato após pausa sem resposta: descreve o estado, sem atribuir autoria.
export function relatoPausa(atual: Regra): string {
  return atual.status === 'PAUSADA'
    ? 'Estado conferido: a regra está pausada.'
    : `Estado conferido: a regra está como ${ROTULO_STATUS[atual.status].toLowerCase()}. Nada foi reenviado; se ainda quiser pausar, confirme novamente na lista atualizada.`
}

export const CRIACAO_INCERTA =
  'Não foi possível confirmar a criação: pode existir um rascunho novo. Este formulário não envia de novo. Confira a lista (as mais novas vêm primeiro) e feche antes de um novo cadastro.'
export const REGRA_MUDOU = 'Esta regra foi alterada desde a abertura do editor. Nada foi reenviado.'
export const PAUSA_NAO_CONFIRMADA =
  'A pausa não foi confirmada: a regra foi alterada por outra pessoa. Confira a lista atualizada e, se ainda quiser, pause novamente.'
