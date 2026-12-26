import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { memoriaListas, type ModuloLista } from '../utils/memoriaListas'

// Estado de uma listagem, preso à entrada atual do histórico. `padrao` vale para entrada nova.
// `origem` são as opções de navigate para os links que saem da listagem rumo ao cadastro.
export function useMemoriaLista<T extends object>(modulo: ModuloLista, padrao: T) {
  const location = useLocation()
  const memoria = memoriaListas[modulo]
  const escopo = memoria.escopo()
  const chave = `${escopo} ${location.key}`
  const inicial = () => ({
    chave,
    escopo,
    entrada: location.key,
    valor: memoria.restaurar<T>(location.key, location.state?.retornoLista) ?? padrao,
  })
  const [atual, setAtual] = useState(inicial)
  // Mesma tela montada em outra entrada (menu clicado na própria lista) ou outro escopo: recalcula sem remontar.
  if (atual.chave !== chave) setAtual(inicial())

  useEffect(() => { memoria.salvar(atual.escopo, atual.entrada, atual.valor) }, [memoria, atual])

  const atualizar = (parcial: Partial<T>) => setAtual(a => ({ ...a, valor: { ...a.valor, ...parcial } }))
  const origem = { state: { retornoLista: location.key } }
  return [atual.valor, atualizar, origem] as const
}

// Dentro do fluxo de cadastro: repassa a referência recebida. Entradas novas (menu, topo, busca) não a têm.
export function useRetornoLista() {
  const { state } = useLocation()
  const retornoLista: string | undefined = state?.retornoLista
  return retornoLista ? { state: { retornoLista } } : undefined
}
