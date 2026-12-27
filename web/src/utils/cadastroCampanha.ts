import { HttpError } from '../services/api'
import { motivoRecusa } from './erroApi'

// CONS-04A — criar/duplicar campanha com `chave_criacao`: uma tentativa guarda a chave e o corpo exato enviado, só em
// memória. Nada aqui reenvia; quem chama decide, sempre por clique. Módulo puro (testável com node:test).

export interface TentativaCadastro {
  chave: string
  corpo: Record<string, unknown>
  // Algum envio desta chave ficou sem resultado: ela só é largada com sucesso ou descarte explícito.
  incerta: boolean
}

export type FalhaCadastro = {
  tipo: 'recusa' | 'incerto' | 'conflito'
  mensagem: string
  // `null` = nada ficou pendente; o próximo envio pode usar chave nova.
  tentativa: TentativaCadastro | null
}

// `randomUUID` só existe em contexto seguro (HTTPS/localhost); fora dele, UUID v4 de `getRandomValues`.
export function novaChaveCriacao(cripto: { randomUUID?: () => string; getRandomValues: (b: Uint8Array) => Uint8Array } = globalThis.crypto): string {
  if (typeof cripto.randomUUID === 'function') return cripto.randomUUID()
  const b = cripto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// Envio novo. `anterior` pendente mantém a chave mesmo com corpo editado: se o primeiro envio gravou, o backend
// responde 409 em vez de criar outra. O corpo é copiado, para o reenvio não acompanhar o formulário.
export function montarTentativa(corpo: Record<string, unknown>, anterior?: TentativaCadastro | null): TentativaCadastro {
  const chave = anterior?.chave ?? novaChaveCriacao()
  return { chave, corpo: JSON.parse(JSON.stringify({ ...corpo, chave_criacao: chave })), incerta: anterior?.incerta ?? false }
}

const RECUSA: Record<number, string> = {
  400: 'O pedido foi recusado. Revise os dados e tente novamente.',
  401: 'Sua sessão expirou. Entre novamente.',
  403: 'Você não tem permissão para esta ação, ou o plano não permite.',
  404: 'Campanha não encontrada. Atualize a página.',
}

// Recusa é só 400/401/403/404 com o campo `erro` da API; HTML, rede, 5xx, 429 e o resto são resultado incerto.
export function avaliarFalhaCadastro(tentativa: TentativaCadastro, erro: unknown): FalhaCadastro {
  if (erro instanceof HttpError && erro.status === 409 && erro.codigo === 'CHAVE_CRIACAO_REUTILIZADA') {
    return {
      tipo: 'conflito',
      mensagem: 'Um envio anterior já foi gravado e este não foi salvo.',
      tentativa,
    }
  }
  const recusa = erro instanceof HttpError && erro.daApi ? motivoRecusa(erro, RECUSA) : null
  // Recusa de um reenvio não prova nada sobre o primeiro: permissão e validação são conferidas antes da chave.
  if (recusa) return { tipo: 'recusa', mensagem: recusa, tentativa: tentativa.incerta ? tentativa : null }
  return { tipo: 'incerto', mensagem: 'Não foi possível confirmar o resultado.', tentativa: { ...tentativa, incerta: true } }
}

// ─── Duplicação na listagem ─────────────────────────────────────────────────
// Uma entrada por conta+origem, na memória da aba: sobrevive a sair da listagem e voltar, não a recarregar.

export interface Duplicacao {
  conta: string
  origemId: string
  nome: string
  estado: 'enviando' | 'incerta' | 'conflito'
  tentativa: TentativaCadastro
  mensagem?: string
}

export function criarRegistroDuplicacoes() {
  let itens: readonly Duplicacao[] = []
  const ouvintes = new Set<() => void>()
  const outra = (conta: string, origemId: string) => (d: Duplicacao) => d.conta !== conta || d.origemId !== origemId
  const publicar = (novos: readonly Duplicacao[]) => {
    itens = novos
    ouvintes.forEach(avisar => avisar())
  }
  return {
    ler: () => itens,
    assinar(avisar: () => void) {
      ouvintes.add(avisar)
      return () => { ouvintes.delete(avisar) }
    },
    buscar: (conta: string, origemId: string) => itens.find(d => d.conta === conta && d.origemId === origemId),
    // Trava síncrona: um envio de duplicação por vez em cada conta.
    enviando: (conta: string) => itens.some(d => d.conta === conta && d.estado === 'enviando'),
    gravar: (item: Duplicacao) => publicar([...itens.filter(outra(item.conta, item.origemId)), item]),
    remover: (conta: string, origemId: string) => publicar(itens.filter(outra(conta, origemId))),
  }
}

export const registroDuplicacoes = criarRegistroDuplicacoes()
