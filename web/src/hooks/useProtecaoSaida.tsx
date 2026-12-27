import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import type { ModuloPainel } from '../types'
import { avisarAntesDeSair, decidirSaida, proximaSessaoEditor, type GuardaSaida, type SessaoEditor } from '../utils/protecaoSaida'
import { useAuth } from './useAuth'

interface ProtecaoSaida {
  registrar: (guarda: { current: GuardaSaida }) => () => void
  pedirSaida: (acao: () => void) => void
}

const ProtecaoSaidaContext = createContext<ProtecaoSaida | null>(null)

function useContextoSaida(): ProtecaoSaida {
  const contexto = useContext(ProtecaoSaidaContext)
  if (!contexto) throw new Error('Proteção de saída precisa do <ProtecaoSaidaProvider>.')
  return contexto
}

export function ProtecaoSaidaProvider({ children }: { children: ReactNode }) {
  const guardaRef = useRef<{ current: GuardaSaida } | null>(null)
  const [pendente, setPendente] = useState<(() => void) | null>(null)

  const contexto = useMemo<ProtecaoSaida>(() => ({
    registrar(guarda) {
      guardaRef.current = guarda
      // Editor desmontado (inclusive por troca de identidade): a saída pendente dele é descartada.
      return () => {
        if (guardaRef.current !== guarda) return
        guardaRef.current = null
        setPendente(null)
      }
    },
    pedirSaida(acao) {
      const decisao = decidirSaida(guardaRef.current?.current)
      if (decisao === 'sair') acao()
      else if (decisao === 'confirmar') setPendente(() => acao)
    },
  }), [])

  return (
    <ProtecaoSaidaContext.Provider value={contexto}>
      {children}
      {pendente && (
        <ConfirmDialog
          title="Descartar alterações?"
          description="Há alterações não salvas. Se sair agora, elas serão perdidas."
          confirmLabel="Descartar e sair"
          cancelLabel="Continuar editando"
          variant="warning"
          onCancel={() => setPendente(null)}
          onConfirm={() => {
            setPendente(null)
            if (!guardaRef.current?.current.ocupado) pendente()
          }}
        />
      )}
    </ProtecaoSaidaContext.Provider>
  )
}

// Fechar/recarregar a aba — o texto do aviso é o do navegador.
export function useAvisoAoSair(ativo: boolean) {
  useEffect(() => {
    if (!ativo) return
    window.addEventListener('beforeunload', avisarAntesDeSair)
    return () => window.removeEventListener('beforeunload', avisarAntesDeSair)
  }, [ativo])
}

// Para quem navega de fora do editor (Topbar).
export function useSaidaProtegida() {
  return useContextoSaida().pedirSaida
}

// Para o editor: registra o rascunho e devolve a mesma saída protegida para os botões locais.
export function useProtecaoSaida(sujo: boolean, ocupado: boolean) {
  const { registrar, pedirSaida } = useContextoSaida()
  const guarda = useRef<GuardaSaida>({ sujo, ocupado })
  guarda.current = { sujo, ocupado }
  useEffect(() => registrar(guarda), [registrar])
  useAvisoAoSair(sujo)
  return pedirSaida
}

// `key` do formulário por registro/novo, usuário, tenant, papel e nível no módulo.
export function useSessaoEditor(id: string | undefined, modulo: ModuloPainel): number {
  const { user } = useAuth()
  const location = useLocation()
  const escopo = [user?.id, user?.tenant.id, user?.role, user?.permissoes_efetivas[modulo]].join(':')
  const destino = id ?? `novo:${location.key}`
  const [sessao, setSessao] = useState<SessaoEditor>(() => ({ escopo, destino, versao: 0 }))
  const proxima = proximaSessaoEditor(sessao, escopo, destino, Boolean(location.state?.justSaved))
  if (proxima !== sessao) setSessao(proxima)
  return proxima.versao
}
