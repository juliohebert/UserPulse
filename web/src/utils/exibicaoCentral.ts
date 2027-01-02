import type { ItemVisibilidadeCentral } from '../types'

// UX-HELP-02 — regra de tela da exibição na Central. Módulo puro (testável com node:test).

/** Key dos blocos irmãos remontados por sistema: repetida entre irmãos, o React pode duplicar blocos na tela. */
export const chaveBloco = (bloco: 'botao' | 'exibicao' | 'ordem', sistemaId: string) => `${bloco}:${sistemaId}`

/** Último estado confirmado pelo servidor nesta tela; `ordem` cresce a cada confirmação. */
export type Confirmados = Map<string, { exibir: boolean; ordem: number }>

/**
 * Uma lista pedida antes de uma confirmação pode trazer o valor antigo: o que foi confirmado DEPOIS do pedido
 * (`ordem` maior que `desde`) prevalece. Confirmação anterior ao pedido não sobrepõe o que o servidor devolveu.
 */
export function aplicarConfirmados(itens: ItemVisibilidadeCentral[], confirmados: Confirmados, desde: number): ItemVisibilidadeCentral[] {
  return itens.map(item => {
    const c = confirmados.get(item.id)
    return c && c.ordem > desde ? { ...item, exibir: c.exibir } : item
  })
}
