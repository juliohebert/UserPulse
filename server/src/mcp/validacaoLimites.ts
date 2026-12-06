/**
 * Limites numéricos precisam ser inteiros seguros e positivos. `NaN`, `Infinity`,
 * zero, negativos e frações são recusados na criação: um limite que silenciosamente
 * não limita (comparações com NaN/Infinity são sempre falsas) violaria a falha fechada.
 */
export function exigirInteiroPositivo(valor: unknown, nome: string): number {
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor <= 0) {
    throw new Error(`${nome} deve ser um inteiro positivo e finito.`)
  }
  return valor
}
