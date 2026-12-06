// Comparação de listas de segmentação compartilhada por controllers (widget público e
// simulador de elegibilidade de campanhas). Extraída de controllers/widget.ts na REF-001
// para eliminar a dependência controller → controller; o corpo é idêntico ao original.
// Comparação de perfil/tipo/estado: trim + caixa-insensível nos dois lados.
// O valor salvo pode ter vindo de colagem ("a, b" com espaços) e o host pode
// mandar "Profissional_Saude"/"profissional_saude" — o conjunto é comparado
// item a item (nunca a lista inteira como um único valor). Underscore é
// preservado. Cliente/unidade (IDs) seguem exatos.
export function listaContemInsensitive(lista: string[], valor?: string | null): boolean {
  if (!valor) return false
  const alvo = valor.trim().toLowerCase()
  if (!alvo) return false
  return lista.some(item => item.trim().toLowerCase() === alvo)
}
