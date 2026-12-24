export function validarBooleanoEstrito(valor: unknown, campo: string): { erro: string | null; valor: boolean | undefined } {
  if (valor === undefined) return { erro: null, valor: undefined }
  if (typeof valor !== 'boolean') {
    return { erro: `${campo} deve ser um booleano real (true ou false).`, valor: undefined }
  }
  return { erro: null, valor }
}

export const URL_EXTERNA_MAX = 2048

/**
 * HELP-02 — link externo de conteúdo de ajuda: https absoluto, sem credenciais, sem espaços/controles/barra invertida,
 * ≤ URL_EXTERNA_MAX. Só sintaxe: nunca busca a URL nem consulta rede. Retorna a mensagem de erro ou null.
 * Espelhada em widget.js (urlExternaHttpsSegura): mantenha as duas regras iguais.
 */
export function validarUrlExternaHttps(valor: unknown): string | null {
  if (typeof valor !== 'string') return 'URL inválida.'
  // Controles e barra invertida são checados no ORIGINAL (trim removeria \n/\t nas pontas); só espaços externos são tolerados.
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(valor)) return 'URL não pode conter caracteres de controle ou barra invertida.'
  const v = valor.trim()
  if (!v) return 'URL é obrigatória.'
  if (v.length > URL_EXTERNA_MAX) return `URL muito longa (máximo ${URL_EXTERNA_MAX} caracteres).`
  if (/\s/.test(v)) return 'URL não pode conter espaços.'
  if (!/^https:\/\/[^/?#]/i.test(v)) return 'A URL deve começar com https:// seguido do domínio.'
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:' || !u.hostname) return 'URL inválida.'
    if (u.username || u.password) return 'A URL não pode conter usuário ou senha.'
  } catch { return 'URL inválida.' }
  return null
}

export function validarBooleanosEstritos(payload: Record<string, unknown>, campos: string[]): string | null {
  for (const campo of campos) {
    const resultado = validarBooleanoEstrito(payload[campo], campo)
    if (resultado.erro) return resultado.erro
  }
  return null
}
