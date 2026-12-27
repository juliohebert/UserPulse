// CONS-02 — edição concorrente por carimbo (`atualizado_em`), sem coluna nova. O cliente devolve o carimbo que leu;
// quem grava confere por update condicional e avança o carimbo de forma estritamente crescente.

export const CODIGO_EDICAO_CONCORRENTE = 'EDICAO_CONCORRENTE'

export class ErroEdicaoConcorrente extends Error {
  readonly codigo = CODIGO_EDICAO_CONCORRENTE
}

// Token opcional: omitido = cliente legado (null). Quando vem, só a forma ISO UTC canônica que a própria API devolve
// (`Date.toISOString()`); null, outros formatos e datas impossíveis são inválidos.
export function lerTokenEdicao(valor: unknown): { invalido: boolean; token: Date | null } {
  if (valor === undefined) return { invalido: false, token: null }
  if (typeof valor === 'string') {
    const data = new Date(valor)
    if (!Number.isNaN(data.getTime()) && data.toISOString() === valor) return { invalido: false, token: data }
  }
  return { invalido: true, token: null }
}

export function tokenDivergente(token: Date | null, atual: Date): boolean {
  return token !== null && token.getTime() !== atual.getTime()
}

// Sempre maior que o anterior, mesmo no mesmo milissegundo ou com o relógio atrasado (a coluna é TIMESTAMP(3)).
export function proximoCarimbo(anterior: Date, agora: number = Date.now()): Date {
  return new Date(Math.max(agora, anterior.getTime() + 1))
}
