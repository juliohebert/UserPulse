// MOTOR-01C2 — política de alvo do passo. Contrato: docs/integracoes/contratos-widget.md.
// NULL = legado (o widget escolhe o primeiro candidato visível, como sempre). 1 = alvo ÚNICO visível: com zero ou mais
// de um candidato o widget não destaca nem avança.

export const POLITICA_ALVO_UNICO = 1
export const CAPACIDADE_ALVO = '1' // query `alvo`, separada de `cap` (MOTOR-01D2)

type PassoAlvo = { seletor_tipo?: string | null; seletor?: string | null; politica_alvo?: unknown; navegacao?: unknown }

/** null = legado; undefined = formato inválido (versão desconhecida). */
export function lerPoliticaAlvo(valor: unknown): 1 | null | undefined {
  if (valor === undefined || valor === null) return null
  return valor === POLITICA_ALVO_UNICO ? POLITICA_ALVO_UNICO : undefined
}

/** Forma persistida: ausente fica NULL no banco (e fora do rascunho assinado e do JSON exportado). */
export function politicaAlvoPersistida(valor: unknown): { politica_alvo?: 1 } {
  const politica = lerPoliticaAlvo(valor)
  return politica ? { politica_alvo: politica } : {}
}

export const temAlvoUnico = (passos: readonly PassoAlvo[]) => passos.some(p => p.politica_alvo != null)

/** Widget sem a capacidade ignoraria o campo e escolheria o primeiro: não recebe o tour. */
export function alvoEntregavel(passos: readonly PassoAlvo[], alvo: unknown): boolean {
  if (!temAlvoUnico(passos)) return true
  return alvo === CAPACIDADE_ALVO && passos.every(p => lerPoliticaAlvo(p.politica_alvo) !== undefined)
}

// O PUT substitui os passos: sobre passo estrito salvo, só vale o editor que declara a capacidade E envia
// `politica_alvo` em todo passo (1 ou null). Painel antigo (omite, reordena ou troca o seletor) não escreve nada.
export function edicaoDeclaraAlvo(passos: unknown, alvo: unknown): boolean {
  return alvo === CAPACIDADE_ALVO && Array.isArray(passos) &&
    passos.every(p => p !== null && typeof p === 'object' && (p as PassoAlvo).politica_alvo !== undefined)
}

const chave = (p: PassoAlvo) => `${p.seletor_tipo?.trim() || 'data_cy'}\n${p.seletor?.trim() || ''}`
const estritos = (passos: readonly PassoAlvo[]) => passos.filter(p => p.politica_alvo != null)
const legados = (passos: readonly PassoAlvo[]) => passos.filter(p => p.politica_alvo == null && p.navegacao == null)

/**
 * Rebaixamento não é permitido (o caminho é apontar de novo ou remover o passo): o mesmo alvo estrito voltar sem a
 * regra, ou estritos diminuírem ao mesmo tempo em que legados aumentam. Remover ou acrescentar, separadamente, pode.
 */
export function rebaixaAlvo(novos: readonly PassoAlvo[], salvos: readonly PassoAlvo[]): boolean {
  if (!temAlvoUnico(salvos)) return false
  if (estritos(novos).length < estritos(salvos).length && legados(novos).length > legados(salvos).length) return true
  const eraEstrito = new Set(estritos(salvos).map(chave))
  const eraLegado = new Set(legados(salvos).map(chave))
  return legados(novos).some(p => eraEstrito.has(chave(p)) && !eraLegado.has(chave(p)))
}

// ─── Gate do recurso ────────────────────────────────────────────────────────
// Desligado por padrão: nada NOVO nasce estrito; o que já foi gravado é preservado, editável e entregue como estrito.
export const alvoUnicoHabilitado = (env: NodeJS.ProcessEnv = process.env): boolean => env.TOUR_ALVO_UNICO_ENABLED === 'true'

/** Há mais passos estritos do que antes? Manter, remover ou trocar o seletor de um estrito não conta. */
export const introduzAlvoUnico = (novos: readonly PassoAlvo[], salvos: readonly PassoAlvo[]) =>
  estritos(novos).length > estritos(salvos).length

export const MENSAGEM_ALVO_DESABILITADO =
  'A identificação única do item ainda não está habilitada neste ambiente. Nada foi salvo.'
export const MENSAGEM_ALVO_EDITOR_DESATUALIZADO =
  'Este tour exige identificar um único item e o pedido não veio do editor atualizado. Nada foi salvo. Recarregue a página e faça a alteração novamente.'
export const MENSAGEM_ALVO_REBAIXADO =
  'Um passo que identifica um único item não pode voltar ao modo anterior. Aponte o item novamente, ou remova o passo e salve antes de acrescentar outro.'
