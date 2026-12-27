import type { Sistema, StatusConteudoAjuda } from '../types'
import { motivoRecusa } from './erroApi'

// Regras de edição e arquivamento da Central de Ajuda. Módulo puro (testável com node:test).

export interface CamposConteudo {
  titulo: string
  resumo: string
  categoria: string
  url: string
}

// Compara com o que foi carregado na abertura: desfazer a digitação volta a não haver alteração.
export function temAlteracoes(atual: CamposConteudo, base: CamposConteudo): boolean {
  return atual.titulo !== base.titulo || atual.resumo !== base.resumo
    || atual.categoria !== base.categoria || atual.url !== base.url
}

// `divergiu`: conteúdo e status intactos, mas a versão no servidor é outra (CONS-02D).
export type Conferencia = 'aplicado' | 'publicado' | 'intacto' | 'divergiu' | 'arquivado' | 'mudou' | 'invalido'

interface RegistroConferido {
  id: string
  sistema_id: string
  tipo: string
  status: StatusConteudoAjuda
  titulo: string
  resumo: string
  categoria: string | null
  url: string | null
  atualizado_em?: string
}

// A resposta é deste item (id, sistema e tipo) e tem status conhecido.
export function registroDoItem(registro: RegistroConferido, esperado: { id: string | null; sistema_id: string; tipo: string }): boolean {
  return registro.id === esperado.id && registro.sistema_id === esperado.sistema_id && registro.tipo === esperado.tipo
    && ['RASCUNHO', 'PUBLICADO', 'ARQUIVADO'].includes(registro.status)
}

// O servidor apara os quatro campos e grava vazio como null.
function mesmoConteudo(registro: RegistroConferido, campos: CamposConteudo): boolean {
  return (['titulo', 'resumo', 'categoria', 'url'] as const).every(k => (registro[k] ?? '').trim() === campos[k].trim())
}

// Compara o registro relido após um envio sem resposta conclusiva. `enviado` só existe para salvamento;
// `publicacao` indica que a ação incerta era publicar.
export function conferirConteudo(
  registro: RegistroConferido,
  esperado: {
    id: string | null
    sistema_id: string
    tipo: string
    publicado: boolean
    base: CamposConteudo
    enviado: CamposConteudo | null
    publicacao: boolean
    token?: string | null // versão carregada; ausente = legado, sem comparação
  },
): Conferencia {
  if (!registroDoItem(registro, esperado)) return 'invalido'
  if (registro.status === 'ARQUIVADO') return 'arquivado'
  const publicado = registro.status === 'PUBLICADO'
  // Salvar não muda o status: campos iguais com outro status não confirmam o envio.
  if (esperado.enviado && mesmoConteudo(registro, esperado.enviado)) return publicado === esperado.publicado ? 'aplicado' : 'mudou'
  if (!mesmoConteudo(registro, esperado.base)) return 'mudou'
  if (publicado === esperado.publicado) return esperado.token && registro.atualizado_em !== esperado.token ? 'divergiu' : 'intacto'
  return publicado && esperado.publicacao ? 'publicado' : 'mudou'
}

export function textoImpactoArquivar(
  status: Exclude<StatusConteudoAjuda, 'ARQUIVADO'>,
  sistemaAtivo: boolean,
  descartaAlteracoes: boolean,
): string {
  const impacto = status === 'PUBLICADO'
    ? 'O conteúdo sai do catálogo público e fica Arquivado, sem ser apagado. Para editar ou voltar, é preciso Reativar, que publica imediatamente.'
    : 'O rascunho fica Arquivado, sem ser apagado, e não volta a ser rascunho. Para editar de novo, é preciso Reativar, que publica imediatamente.'
  return [
    impacto,
    sistemaAtivo ? '' : 'O sistema está inativo: não é possível reativar enquanto continuar assim.',
    descartaAlteracoes ? 'As alterações não salvas deste conteúdo serão descartadas.' : '',
  ].filter(Boolean).join(' ')
}

const RECUSA: Record<number, string> = {
  400: 'Não foi possível concluir. Revise os dados informados.',
  401: 'Sua sessão expirou. Entre novamente.',
  403: 'Você não tem permissão para esta ação, ou o plano não permite.',
  404: 'Registro não encontrado. Recarregue a lista.',
  409: 'O registro mudou de estado. Recarregue a lista.',
  413: 'Os dados enviados são grandes demais.',
  429: 'Muitas tentativas. Aguarde e tente novamente.',
}

// `null` = resultado incerto (rede, 5xx ou status inesperado).
export type RetornoOptIn = Pick<Sistema, 'id' | 'central_ajuda'> & { atualizado_em?: string }

// CONS-02E — guarda o retorno do próprio opt-in com o carimbo novo. API antiga (rollout) não devolve carimbo:
// mantém o anterior, e a próxima ação sobre ele é recusada pelo servidor em vez de sobrescrever.
export function aplicarOptIn(sistemas: Sistema[], retorno: RetornoOptIn): Sistema[] {
  return sistemas.map(s => (s.id === retorno.id
    ? { ...s, central_ajuda: retorno.central_ajuda, atualizado_em: retorno.atualizado_em ?? s.atualizado_em }
    : s))
}

// UX-AJUDA-04 — espelho dos limites e padrões do servidor (lib/centralAjuda.ts), que é a autoridade.
export const BOTAO_CENTRAL = {
  inferior: { min: 16, max: 240, padrao: 88 },
  lateral: { min: 16, max: 160, padrao: 24 },
} as const

export interface FormConfigCentral {
  posicao: 'direita' | 'esquerda'
  inferior: string // texto do input; vazio/inválido não é salvo
  lateral: string
  abasComConteudo: boolean
}

export type ConfigCentral = Required<Pick<Sistema, 'central_botao_posicao' | 'central_botao_inferior' | 'central_botao_lateral' | 'central_abas_com_conteudo'>>
export type RetornoConfigCentral = ConfigCentral & { id: string; atualizado_em: string }

export function formConfigCentral(s: Partial<ConfigCentral>): FormConfigCentral {
  return {
    posicao: s.central_botao_posicao === 'esquerda' ? 'esquerda' : 'direita',
    inferior: String(s.central_botao_inferior ?? BOTAO_CENTRAL.inferior.padrao),
    lateral: String(s.central_botao_lateral ?? BOTAO_CENTRAL.lateral.padrao),
    abasComConteudo: s.central_abas_com_conteudo === true,
  }
}

export function mesmaConfigCentral(a: FormConfigCentral, b: FormConfigCentral): boolean {
  return a.posicao === b.posicao && a.inferior === b.inferior && a.lateral === b.lateral && a.abasComConteudo === b.abasComConteudo
}

export function medidaBotao(campo: keyof typeof BOTAO_CENTRAL, texto: string): number | null {
  const v = Number(texto)
  const { min, max } = BOTAO_CENTRAL[campo]
  return /^\d+$/.test(texto.trim()) && v >= min && v <= max ? v : null
}

export function corpoConfigCentral(f: FormConfigCentral): { erro: string } | { valor: ConfigCentral } {
  const inferior = medidaBotao('inferior', f.inferior)
  const lateral = medidaBotao('lateral', f.lateral)
  if (inferior === null) return { erro: `Distância da base: informe um número inteiro entre ${BOTAO_CENTRAL.inferior.min} e ${BOTAO_CENTRAL.inferior.max}.` }
  if (lateral === null) return { erro: `Distância da lateral: informe um número inteiro entre ${BOTAO_CENTRAL.lateral.min} e ${BOTAO_CENTRAL.lateral.max}.` }
  return { valor: { central_botao_posicao: f.posicao, central_botao_inferior: inferior, central_botao_lateral: lateral, central_abas_com_conteudo: f.abasComConteudo } }
}

/** Atualiza só os campos desta configuração e o carimbo; o opt-in em tela não é tocado. */
export function aplicarConfigCentral(sistemas: Sistema[], retorno: RetornoConfigCentral): Sistema[] {
  return sistemas.map(s => (s.id === retorno.id ? { ...s, ...retorno } : s))
}

export function recusaAjuda(erro: unknown): string | null {
  return motivoRecusa(erro, RECUSA)
}
