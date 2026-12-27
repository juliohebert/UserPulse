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

/** UX-AJUDA-04 — botão flutuante da Central externa. `padrao` é o CSS do widget e é sempre persistido como NULL. */
export const LIMITES_BOTAO_CENTRAL = {
  central_botao_inferior: { min: 16, max: 240, padrao: 88 },
  central_botao_lateral: { min: 16, max: 160, padrao: 24 },
} as const

export interface ConfigCentral {
  central_botao_posicao: 'esquerda' | null
  central_botao_inferior: number | null
  central_botao_lateral: number | null
  central_abas_com_conteudo: boolean
}

type CampoMedida = keyof typeof LIMITES_BOTAO_CENTRAL

/** `undefined` = inválido; o valor padrão vira `null`. */
function lerMedida(campo: CampoMedida, v: unknown): number | null | undefined {
  if (v === null) return null
  const { min, max, padrao } = LIMITES_BOTAO_CENTRAL[campo]
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return undefined
  return v === padrao ? null : v
}

/** Os quatro campos são obrigatórios (gravação explícita, sem parcial ambíguo); o resto do corpo é ignorado. */
export function validarConfigCentral(corpo: unknown): { erro: string } | { valor: ConfigCentral } {
  const c = typeof corpo === 'object' && corpo !== null && !Array.isArray(corpo) ? corpo as Record<string, unknown> : {}
  const posicao = c.central_botao_posicao
  if (posicao !== null && posicao !== 'direita' && posicao !== 'esquerda') return { erro: 'central_botao_posicao deve ser "direita", "esquerda" ou null.' }
  const medidas = {} as Record<CampoMedida, number | null>
  for (const campo of Object.keys(LIMITES_BOTAO_CENTRAL) as CampoMedida[]) {
    const v = lerMedida(campo, c[campo])
    if (v === undefined) return { erro: `${campo} deve ser um inteiro entre ${LIMITES_BOTAO_CENTRAL[campo].min} e ${LIMITES_BOTAO_CENTRAL[campo].max}, ou null.` }
    medidas[campo] = v
  }
  const abas = c.central_abas_com_conteudo
  if (typeof abas !== 'boolean') return { erro: 'central_abas_com_conteudo deve ser booleano (true/false).' }
  return { valor: { central_botao_posicao: posicao === 'esquerda' ? 'esquerda' : null, ...medidas, central_abas_com_conteudo: abas } }
}

/** Projeção pública: só o que difere do padrão (valor fora da regra no banco é omitido). */
export function configCentralPublica(sistema: {
  central_botao_posicao?: string | null
  central_botao_inferior?: number | null
  central_botao_lateral?: number | null
  central_abas_com_conteudo?: boolean | null
}): Partial<ConfigCentral> {
  const inferior = lerMedida('central_botao_inferior', sistema.central_botao_inferior ?? null)
  const lateral = lerMedida('central_botao_lateral', sistema.central_botao_lateral ?? null)
  return {
    ...(sistema.central_botao_posicao === 'esquerda' ? { central_botao_posicao: 'esquerda' as const } : {}),
    ...(typeof inferior === 'number' ? { central_botao_inferior: inferior } : {}),
    ...(typeof lateral === 'number' ? { central_botao_lateral: lateral } : {}),
    ...(sistema.central_abas_com_conteudo === true ? { central_abas_com_conteudo: true } : {}),
  }
}

/** Regra do endpoint de configuração: só booleano estrito; ligar exige sistema ativo (desligar é sempre permitido). */
export function validarOptInCentral(corpo: unknown, sistemaAtivo: boolean): { erro: string } | { valor: boolean } {
  const v = typeof corpo === 'object' && corpo !== null && !Array.isArray(corpo) ? (corpo as Record<string, unknown>).central_ajuda : undefined
  if (typeof v !== 'boolean') return { erro: 'central_ajuda deve ser booleano (true/false).' }
  if (v && !sistemaAtivo) return { erro: 'Não é possível ativar a Central em um sistema inativo.' }
  return { valor: v }
}
