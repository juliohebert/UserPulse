export function validarBooleanoEstrito(valor: unknown, campo: string): { erro: string | null; valor: boolean | undefined } {
  if (valor === undefined) return { erro: null, valor: undefined }
  if (typeof valor !== 'boolean') {
    return { erro: `${campo} deve ser um booleano real (true ou false).`, valor: undefined }
  }
  return { erro: null, valor }
}

// ─── SEC-CTA-01 — URLs de campanha (botão de ação e vídeo) ─────────────────
// Lista de esquemas permitidos; caminhos relativos e `//host` resolvem como https contra a base fictícia.
// Só decide se pode gravar/entregar/abrir: nunca reescreve o valor e não impõe limite de tamanho.
// Espelhada em widget.js e campanhaForm.utils.ts (urlCampanhaSegura): mantenha as três iguais.
export type TipoUrlCampanha = 'cta' | 'video'

export function urlCampanhaSegura(valor: unknown, tipo: TipoUrlCampanha): boolean {
  // Controles e barra invertida são checados no ORIGINAL: trim/URL os removeriam ou reinterpretariam.
  if (typeof valor !== 'string' || /[\u0000-\u001f\u007f-\u009f\\]/.test(valor)) return false
  const v = valor.trim()
  if (!v) return false
  try {
    const u = new URL(v, 'https://base.invalid')
    if (u.protocol === 'http:' || u.protocol === 'https:') return !u.username && !u.password
    return tipo === 'cta' && (u.protocol === 'mailto:' || u.protocol === 'tel:')
  } catch { return false }
}

/** Erro de gravação de um campo opcional (ausente, null ou só espaços = vazio). A mensagem nunca ecoa o valor. */
export function erroUrlCampanha(valor: unknown, tipo: TipoUrlCampanha): string | null {
  if (valor === undefined || valor === null) return null
  if (typeof valor === 'string' && !valor.trim() && !/[\u0000-\u001f\u007f-\u009f]/.test(valor)) return null
  if (urlCampanhaSegura(valor, tipo)) return null
  return tipo === 'cta'
    ? 'Link do botão inválido. Use http(s)://, mailto:, tel: ou um caminho relativo, sem usuário e senha.'
    : 'Link de vídeo inválido. Use http(s):// ou um caminho relativo, sem usuário e senha.'
}

/** Resposta pública: anula só as URLs inválidas (registros legados), sem alterar o banco nem o objeto recebido. */
export function neutralizarUrlsCampanha<T extends object>(campanha: T): T {
  const limpar = (alvo: object): Record<string, unknown> => {
    const copia: Record<string, unknown> = { ...alvo }
    if (erroUrlCampanha(copia.url_botao, 'cta')) copia.url_botao = null
    if (erroUrlCampanha(copia.video_url, 'video')) copia.video_url = null
    return copia
  }
  const copia = limpar(campanha)
  for (const chave of ['conteudos', 'destaques']) {
    const itens = copia[chave]
    if (Array.isArray(itens)) copia[chave] = itens.map(limpar)
  }
  return copia as T
}

/**
 * CTA que pode concluir uma etapa de Jornada. A Jornada abre a campanha como modal: com `conteudos`, só eles são
 * desenhados (o legado não aparece); sem eles, vale o legado. `destaques` segue contando nesse segundo caso
 * (regra já existente).
 */
export function temCtaDeJornada(campanha: {
  url_botao: string | null
  conteudos: Array<{ url_botao: string | null }>
  destaques: Array<{ url_botao: string | null }>
}): boolean {
  const fonte = campanha.conteudos.length > 0 ? campanha.conteudos : [campanha, ...campanha.destaques]
  return fonte.some(item => urlCampanhaSegura(item.url_botao, 'cta'))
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
