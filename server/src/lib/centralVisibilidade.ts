/**
 * UX-HELP-02 — regras puras da visibilidade por sistema na Central de Ajuda. Visibilidade não é publicação, execução nem
 * controle de acesso: ocultar só tira o item da Central daquele sistema. Sem registro = visível.
 */
export const TIPOS_VISIBILIDADE = ['JORNADA', 'DOCUMENTACAO', 'NOVIDADE'] as const
export type TipoVisibilidade = (typeof TIPOS_VISIBILIDADE)[number]

export const ehTipoVisibilidade = (v: unknown): v is TipoVisibilidade =>
  typeof v === 'string' && (TIPOS_VISIBILIDADE as readonly string[]).includes(v)

/** Jornada entra na lista do sistema se está ativa e é global ou do próprio sistema. */
export const jornadaElegivel = (j: { ativo: boolean; sistema_id: string | null }, sistemaId: string): boolean =>
  j.ativo === true && (j.sistema_id === null || j.sistema_id === sistemaId)

/** Conteúdo entra se está publicado e é do próprio sistema e tipo. */
export const conteudoElegivel = (c: { status: string; sistema_id: string; tipo: string }, sistemaId: string, tipo: TipoVisibilidade): boolean =>
  c.status === 'PUBLICADO' && c.sistema_id === sistemaId && c.tipo === tipo

/** `exibir` é o estado desejado; `anterior` (opcional) é o estado que a tela mostrava. Só booleanos estritos. */
export function validarEscritaVisibilidade(corpo: unknown): { erro: string } | { exibir: boolean; anterior?: boolean } {
  const c = typeof corpo === 'object' && corpo !== null && !Array.isArray(corpo) ? corpo as Record<string, unknown> : {}
  if (typeof c.exibir !== 'boolean') return { erro: 'exibir deve ser booleano (true/false).' }
  if (c.anterior !== undefined && typeof c.anterior !== 'boolean') return { erro: 'anterior deve ser booleano (true/false).' }
  return { exibir: c.exibir, ...(typeof c.anterior === 'boolean' ? { anterior: c.anterior } : {}) }
}

/** Já no estado desejado = sucesso sem escrita (repetição idempotente). Senão, `anterior` divergente = conflito. */
export function decidirEscrita(atual: boolean, desejado: boolean, anterior?: boolean): 'igual' | 'gravar' | 'conflito' {
  if (atual === desejado) return 'igual'
  return anterior !== undefined && anterior !== atual ? 'conflito' : 'gravar'
}
