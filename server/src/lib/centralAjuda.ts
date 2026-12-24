/**
 * HELP-03 — Central de Ajuda opt-in. Rollout global desligado por padrão (CENTRAL_AJUDA_ENABLED=true liga) E opt-in
 * persistente em AparenciaWidget.central_ajuda (padrão false). Qualquer outra coisa = modo legado do widget.
 * Sem conteúdo privado: só um booleano público no GET /api/widget/aparencia.
 */
export const centralAjudaHabilitada = (): boolean => process.env.CENTRAL_AJUDA_ENABLED === 'true'

export const centralAjudaExposta = (optIn: boolean | null | undefined): boolean => centralAjudaHabilitada() && optIn === true

/** HELP-04: a Central só existe para sistema CADASTRADO e ATIVO (soft delete = ativo:false) — cor/logo seguem a regra legada. */
export const centralAjudaDoSistema = (sistema: { ativo: boolean } | null | undefined, optIn: boolean | null | undefined): boolean =>
  sistema?.ativo === true && centralAjudaExposta(optIn)
