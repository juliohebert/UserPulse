/**
 * Central de Ajuda opt-in. Rollout global desligado por padrão (CENTRAL_AJUDA_ENABLED=true liga) E opt-in persistente por
 * SISTEMA (Sistema.central_ajuda, padrão false; HELP-06). Qualquer outra coisa = modo legado do widget.
 * Sem conteúdo privado: só um booleano público no GET /api/widget/aparencia.
 */
export const centralAjudaHabilitada = (): boolean => process.env.CENTRAL_AJUDA_ENABLED === 'true'

/**
 * `contextoInterno` (SELF-03A) = true SÓ quando o tenant foi resolvido pela capacidade interna (criada apenas pelo middleware
 * autenticado de /api/onboarding/widget, com a flag do onboarding ligada): dispensa o rollout GLOBAL, mas segue exigindo opt-in.
 * Nunca é derivado de entrada do cliente; o caminho público (public_key) sempre chama com false.
 */
export const centralAjudaExposta = (optIn: boolean | null | undefined, contextoInterno = false): boolean =>
  (contextoInterno || centralAjudaHabilitada()) && optIn === true

/** A Central só existe para sistema CADASTRADO, ATIVO (soft delete = ativo:false) e com opt-in próprio. Nunca herda aparência. */
export const centralAjudaDoSistema = (sistema: { ativo: boolean; central_ajuda: boolean } | null | undefined, contextoInterno = false): boolean =>
  sistema?.ativo === true && centralAjudaExposta(sistema.central_ajuda, contextoInterno)

/** Regra do endpoint de configuração: só booleano estrito; ligar exige sistema ativo (desligar é sempre permitido). */
export function validarOptInCentral(corpo: unknown, sistemaAtivo: boolean): { erro: string } | { valor: boolean } {
  const v = typeof corpo === 'object' && corpo !== null && !Array.isArray(corpo) ? (corpo as Record<string, unknown>).central_ajuda : undefined
  if (typeof v !== 'boolean') return { erro: 'central_ajuda deve ser booleano (true/false).' }
  if (v && !sistemaAtivo) return { erro: 'Não é possível ativar a Central em um sistema inativo.' }
  return { valor: v }
}
