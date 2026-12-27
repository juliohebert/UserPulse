import type { TelaCatalogo } from '../types'
import { motivoRecusa } from './erroApi'
import type { Resultado } from './sistemas'

// Regras de escrita da tela Catálogo de Telas. Módulo puro (testável com node:test).

export type PayloadTela = Pick<
  TelaCatalogo,
  'nome' | 'sistema_id' | 'sistema' | 'categoria' | 'modo_identificacao' | 'tela' | 'url_contem' | 'data_cy' | 'ativo'
>

export const CRIACAO_INCERTA =
  'A lista foi atualizada, mas não é possível confirmar se este envio criou a tela ou se ainda será aplicado. Este formulário não envia de novo: feche e verifique a lista antes de um novo cadastro.'

export const AVISO_CRIACAO_INCERTA =
  'O último cadastro não foi confirmado. Verifique na lista se a tela existe antes de cadastrá-la novamente.'

const RECUSA: Record<number, string> = {
  400: 'Não foi possível salvar. Revise os dados informados.',
  403: 'Você não tem permissão para esta ação, ou o plano não permite.',
  404: 'Tela não encontrada. Atualize a lista.',
  409: 'A ação conflita com o estado atual. Atualize a lista.',
}

// `null` = resultado incerto (rede, 5xx ou status inesperado).
export function recusaTela(erro: unknown): string | null {
  return motivoRecusa(erro, RECUSA)
}

export function mensagemLeituraCatalogo(erro: unknown, recurso: 'as telas' | 'os sistemas'): string {
  return motivoRecusa(erro, { 403: 'Você não tem permissão para esta consulta.' })
    ?? `Não foi possível carregar ${recurso}. Verifique a conexão e tente novamente.`
}

export function textoImpactoTela(ativar: boolean): string {
  return ativar
    ? 'A tela volta à seleção de telas de campanhas e tours. O que já está configurado neles não é alterado por esta ação.'
    : 'A tela sai da seleção de telas de campanhas e tours. O que já está configurado neles não é alterado por esta ação.'
}

// Só os campos que a API grava, sem metadados.
export function payloadDaTela(t: TelaCatalogo): PayloadTela {
  const { nome, sistema_id, sistema, categoria, modo_identificacao, tela, url_contem, data_cy, ativo } = t
  return { nome, sistema_id, sistema, categoria, modo_identificacao, tela, url_contem, data_cy, ativo }
}

// `sistema` (texto) fica fora: é derivado de `sistema_id` no servidor.
function assinatura(t: PayloadTela): string {
  return JSON.stringify([
    t.nome.trim(),
    t.sistema_id,
    t.categoria.trim(),
    t.modo_identificacao.trim(),
    t.tela?.trim() || null,
    t.url_contem?.trim() || null,
    t.data_cy?.trim() || null,
    t.ativo,
  ])
}

export function mesmaTela(atual: TelaCatalogo | undefined, referencia: PayloadTela): boolean {
  return !!atual && assinatura(atual) === assinatura(referencia)
}

// Outra versão conta como mudança mesmo com conteúdo igual.
export function mesmaVersaoTela(atual: TelaCatalogo | undefined, base: TelaCatalogo): boolean {
  return mesmaTela(atual, base) && atual!.atualizado_em === base.atualizado_em
}

// Conferência de edição incerta. Conteúdo igual ao anterior com outra versão NÃO libera novo envio.
export function conferirEdicaoTela(
  atual: TelaCatalogo | undefined,
  enviado: PayloadTela,
  base: TelaCatalogo,
): 'aplicado' | 'intacto' | 'mudou' {
  if (mesmaTela(atual, enviado)) return 'aplicado'
  return mesmaVersaoTela(atual, base) ? 'intacto' : 'mudou'
}

export const TELA_MUDOU = 'Esta tela foi alterada ou não foi encontrada desde a abertura do editor. Nada foi enviado agora.'

const statusTexto =(ativo: boolean) => (ativo ? 'ativa' : 'inativa')

// Releitura antes de ativar/desativar: se a tela sumiu ou mudou desde a confirmação (status,
// sistema, conteúdo ou versão), nada é enviado. O payload é usado só na reativação.
export function prepararStatusTela(
  alvo: TelaCatalogo,
  atual: TelaCatalogo | undefined,
): { payload: PayloadTela } | { motivo: string } {
  if (!atual) return { motivo: 'A tela não foi encontrada. Nada foi enviado.' }
  if (atual.ativo !== alvo.ativo) return { motivo: `A tela já está ${statusTexto(atual.ativo)}. Nada foi enviado.` }
  if (!mesmaVersaoTela(atual, alvo)) return { motivo: 'A tela foi alterada. Nada foi enviado; confira a lista.' }
  return { payload: { ...payloadDaTela(atual), ativo: !alvo.ativo } }
}

export function conferirStatusTela(atual: TelaCatalogo | undefined, ativoDesejado: boolean): Resultado {
  if (!atual) return { tipo: 'aviso', texto: 'Resultado conferido: a tela não foi encontrada.' }
  return {
    tipo: atual.ativo === ativoDesejado ? 'sucesso' : 'aviso',
    texto: `Status conferido: a tela está ${statusTexto(atual.ativo)}.`,
  }
}
