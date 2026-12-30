import type { Campanha } from '../../types'

// CONS-02C: versão (`atualizado_em`) nas telas da campanha. Módulo puro (testável com node:test).

// De onde veio o estado novo: resposta da própria escrita ou GET de conferência.
export type OrigemStatus =
  | { tipo: 'resposta'; enviado?: string; retornado?: string }
  | { tipo: 'conferencia'; registro: Campanha }

export type DadosReordenacao = {
  // ids e versões enviados pela própria ação (versões ausentes = sem token).
  ids: string[]
  enviadas: Record<string, string>
  // Versões gravadas, devolvidas pela mesma resposta.
  gravadas: Array<{ id: string; atualizado_em: string; prioridade: number }>
}

export const VERSAO_MUDOU = 'A campanha foi alterada depois que você a abriu. Recarregue antes de continuar.'

// Editor: o token do rascunho só avança por resposta CAS feita sobre ele. Conferência nunca avança.
export function versaoDoRascunho(rascunho: string | undefined, origem: OrigemStatus): { versao: string | undefined; conflito: boolean } {
  const manter = (conflito: boolean) => ({ versao: rascunho, conflito })
  if (origem.tipo === 'conferencia') {
    const atual = origem.registro.atualizado_em
    return manter(Boolean(atual && rascunho && atual !== rascunho))
  }
  const { enviado, retornado } = origem
  // Backend sem token na resposta: não avança.
  if (!retornado) return manter(false)
  if (enviado && enviado === rascunho) return { versao: retornado, conflito: false }
  return manter(retornado !== rascunho)
}

// Listagem, Dashboard e Prévia: nunca juntar conteúdo antigo com carimbo novo.
export function mesclarStatus<T extends Pick<Campanha, 'atualizado_em'>>(registro: T, dados: Partial<Campanha>, origem: OrigemStatus): T {
  // Conferência traz o registro completo: conteúdo e carimbo da mesma leitura.
  if (origem.tipo === 'conferencia') return { ...registro, ...origem.registro }
  const { enviado, retornado } = origem
  if (!enviado || !retornado) return { ...registro, ...dados }
  if (registro.atualizado_em === enviado) return { ...registro, ...dados, atualizado_em: retornado }
  // O registro já é de outra leitura: não sobrepor com a resposta antiga.
  return registro
}

// `versoes` do POST /reordenar: o grupo inteiro ou nada (o backend recusa mapa parcial).
export function mapaVersoes(grupo: Array<Pick<Campanha, 'id' | 'atualizado_em'>>): Record<string, string> | undefined {
  if (!grupo.every(c => c.atualizado_em)) return undefined
  return Object.fromEntries(grupo.map(c => [c.id, c.atualizado_em]))
}

// Editor após reordenar: prioridade e token só se a versão enviada era a do rascunho.
export function reordenacaoNoRascunho(
  rascunho: string | undefined,
  id: string,
  { ids, enviadas, gravadas }: DadosReordenacao,
): { tipo: 'fora' } | { tipo: 'conflito' } | { tipo: 'atualizar'; versao: string | undefined; prioridade: number } {
  if (!ids.includes(id)) return { tipo: 'fora' }
  const gravada = gravadas.find(v => v.id === id)
  if (!gravada || enviadas[id] !== rascunho) return { tipo: 'conflito' }
  return { tipo: 'atualizar', versao: gravada.atualizado_em, prioridade: gravada.prioridade }
}
