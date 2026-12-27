import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth'
import { criarAbridorAutorizado, type PedidoAbertura, type ResultadoAbertura } from '../utils/autorizacaoPrevia'

// Liga o abridor ao ciclo de vida da tela: sair, deslogar ou trocar de conta descarta a resposta em voo.
export function useAutorizacaoPrevia() {
  const { user } = useAuth()
  const identidade = user ? `${user.id}:${user.tenant.id}` : ''
  const [abridor] = useState(criarAbridorAutorizado)
  const [abrindo, setAbrindo] = useState(false)

  useEffect(() => () => { abridor.cancelar(); setAbrindo(false) }, [abridor, identidade])

  const abrir = useCallback(async (pedido: Omit<PedidoAbertura, 'abrirAba'>): Promise<ResultadoAbertura> => {
    // window.open acontece de forma síncrona dentro de abridor.abrir, ainda no gesto do clique.
    const promessa = abridor.abrir({ ...pedido, abrirAba: () => window.open('about:blank', '_blank') })
    setAbrindo(true)
    const resultado = await promessa
    if (resultado.status !== 'ocupado') setAbrindo(false)
    return resultado
  }, [abridor])

  return { abrir, abrindo }
}
