import { useCallback, useEffect, useRef, useState } from 'react'
import { get } from '../services/api'
import { criarRetornoGravacao, INTERVALO_RETORNO_MS, pendenciaGravacao, type EntregaRecebida } from '../utils/retornoGravacao'

/** Consulta só com a aba visível e `ativo`; sair da tela ou trocar de sistema/rascunho descarta a resposta em voo. */
export function useRetornoGravacao(opcoes: {
  rascunho: string
  sistemaId: string | undefined
  ativo: boolean
  aoReceber: (entrega: EntregaRecebida) => void
}) {
  const { rascunho, sistemaId, ativo } = opcoes
  const [retorno] = useState(() => criarRetornoGravacao())
  const [registros, setRegistros] = useState(0)
  const aoReceber = useRef(opcoes.aoReceber)
  aoReceber.current = opcoes.aoReceber

  useEffect(() => {
    if (!retorno.manter(rascunho, sistemaId) || !ativo) return
    let parar: () => void = () => {}
    const consultar = async (todas = false) => {
      if (document.visibilityState !== 'visible') return
      const entrega = await retorno.verificar(get<{ passos: unknown[] }>, todas)
      if (entrega) aoReceber.current(entrega)
      if (!retorno.manter(rascunho, sistemaId)) parar()
    }
    const aoMudarVisibilidade = () => void consultar(true)
    const intervalo = window.setInterval(() => void consultar(), INTERVALO_RETORNO_MS)
    document.addEventListener('visibilitychange', aoMudarVisibilidade)
    parar = () => {
      window.clearInterval(intervalo)
      document.removeEventListener('visibilitychange', aoMudarVisibilidade)
    }
    void consultar()
    return () => { parar(); retorno.cancelar() }
  }, [retorno, rascunho, sistemaId, ativo, registros])

  return useCallback((id: string, sistema: string, linkExpiraEm: string) => {
    retorno.registrar(pendenciaGravacao(id, sistema, rascunho, linkExpiraEm))
    setRegistros(n => n + 1)
  }, [retorno, rascunho])
}
