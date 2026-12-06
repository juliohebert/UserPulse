// Usuários de validação (QA) que sempre veem campanhas/tours, definidos em
// USERPULSE_ALWAYS_SHOW_USER_IDS. Extraída de controllers/widget.ts na REF-002; corpo idêntico.
export function isAlwaysShowUser(usuarioId?: string): boolean {
  if (!usuarioId) return false
  const raw = process.env.USERPULSE_ALWAYS_SHOW_USER_IDS || ''
  if (!raw.trim()) return false
  return raw.split(',').map(s => s.trim()).filter(Boolean).includes(usuarioId)
}
