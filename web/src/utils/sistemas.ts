import type { Sistema } from '../types'
import { motivoRecusa } from './erroApi'

// Regras de escrita da tela Sistemas. Módulo puro (testável com node:test).

export type PayloadSistema = Pick<
  Sistema,
  'nome' | 'slug' | 'identificador' | 'descricao' | 'url_base' | 'ativo' | 'padrao' | 'dominios'
>

export interface Resultado {
  tipo: 'sucesso' | 'aviso'
  texto: string
}

export const ERRO_INCERTO =
  'Não foi possível confirmar o resultado. Nada será reenviado automaticamente; confira antes de tentar de novo.'

export const CONFERENCIA_FALHOU = 'Não foi possível conferir o resultado. Nada foi reenviado; confira novamente.'

export const REGISTRO_MUDOU =
  'O registro mudou ou não existe mais desde a abertura do editor. Nada foi enviado agora. Seu rascunho fica aqui até fechar; copie o que precisar e reabra para revisar o registro atual.'

const RECUSA: Record<number, string> = {
  400: 'Não foi possível salvar. Revise os dados informados.',
  403: 'Você não tem permissão para esta ação, ou o plano não permite.',
  404: 'Sistema não encontrado. Atualize a lista.',
  409: 'Já existe um sistema com estes dados.',
}

// `null` = resultado incerto (rede, 5xx ou status inesperado).
export function recusaSistema(erro: unknown): string | null {
  return motivoRecusa(erro, RECUSA)
}

export function mensagemLeitura(erro: unknown): string {
  return motivoRecusa(erro, RECUSA) ?? 'Não foi possível carregar os sistemas. Verifique a conexão e tente novamente.'
}

export function textoImpacto(ativar: boolean): string {
  return ativar
    ? 'Jornadas vinculadas a este sistema e a Central de Ajuda dele (se habilitada) voltam a poder ser exibidas. Campanhas, tours avulsos e jornadas globais não mudam.'
    : 'Jornadas vinculadas a este sistema e a Central de Ajuda dele deixam de ser exibidas. Campanhas, tours avulsos e jornadas globais continuam.'
}

const statusTexto = (ativo: boolean) => (ativo ? 'ativo' : 'inativo')

// Releitura antes de ativar/desativar: se o registro sumiu ou mudou de status/padrão desde a
// confirmação, nada é enviado. O payload (dados atuais, sem metadados) é usado só na reativação.
export function prepararStatus(
  alvo: Sistema,
  atual: Sistema | undefined,
): { payload: PayloadSistema } | { motivo: string } {
  if (!atual) return { motivo: 'O sistema não foi encontrado. Nada foi enviado.' }
  if (atual.ativo !== alvo.ativo) {
    return { motivo: `O sistema já está ${statusTexto(atual.ativo)}. Nada foi enviado.` }
  }
  if (atual.padrao !== alvo.padrao) {
    return { motivo: 'A definição de sistema padrão mudou. Nada foi enviado; confira a lista.' }
  }
  if (atual.atualizado_em !== alvo.atualizado_em) {
    return { motivo: 'O sistema foi alterado depois da confirmação. Nada foi enviado; confira a lista e confirme novamente.' }
  }
  const { nome, slug, identificador, descricao, url_base, padrao, dominios } = atual
  return { payload: { nome, slug, identificador, descricao, url_base, padrao, dominios: dominios ?? [], ativo: !alvo.ativo } }
}

export function conferirStatus(atual: Sistema | undefined, ativoDesejado: boolean): Resultado {
  if (!atual) return { tipo: 'aviso', texto: 'Resultado conferido: o sistema não foi encontrado.' }
  return {
    tipo: atual.ativo === ativoDesejado ? 'sucesso' : 'aviso',
    texto: `Status conferido: o sistema está ${statusTexto(atual.ativo)}.`,
  }
}

function assinatura(s: PayloadSistema): string {
  return JSON.stringify([
    s.nome.trim(),
    s.slug.trim().toLowerCase(),
    s.identificador.trim(),
    s.descricao?.trim() || null,
    s.url_base?.trim() || null,
    s.ativo,
    s.padrao,
    (s.dominios ?? []).map(d => d.trim().toLowerCase()),
  ])
}

// Compara o registro atual (pelo id) com o enviado (confirma a edição) ou com o aberto no editor
// (detecta alteração alheia antes do PUT).
export function mesmoConteudo(atual: Sistema | undefined, referencia: PayloadSistema): boolean {
  return !!atual && assinatura(atual) === assinatura(referencia)
}

// CONS-02E — `base` é o registro visto ao abrir o editor; o token enviado é sempre o dele, nunca o de uma releitura.
export function mesmaVersao(atual: Sistema | undefined, base: Sistema): boolean {
  return mesmoConteudo(atual, base) && atual!.atualizado_em === base.atualizado_em
}

// Conferência de edição incerta. Conteúdo igual ao anterior com outra versão NÃO libera novo envio.
export function conferirEdicao(atual: Sistema | undefined, enviado: PayloadSistema, base: Sistema): 'aplicado' | 'intacto' | 'mudou' {
  if (mesmoConteudo(atual, enviado)) return 'aplicado'
  return mesmaVersao(atual, base) ? 'intacto' : 'mudou'
}

export const SISTEMA_MUDOU = 'Este sistema foi alterado ou não foi encontrado desde a abertura do editor. Nada foi enviado agora.'

// Criação incerta não tem id: coincidir slug ou identificador não prova que o registro é o enviado.
export function criacaoPodeExistir(lista: Sistema[], enviado: PayloadSistema): boolean {
  const slug = enviado.slug.trim().toLowerCase()
  const identificador = enviado.identificador.trim()
  return lista.some(s => s.slug === slug || s.identificador === identificador)
}
