import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { get } from '../../services/api'
import type { Chamado, DetalheChamado, PaginaChamados, StatusChamado } from '../../types'
import { DesignStatusBadge, type DesignStatusBadgeVariant } from '../../components/ui/DesignStatusBadge'
import { useAuth } from '../../hooks/useAuth'
import { mensagemLeituraApi } from '../../utils/erroApi'
import { anexarAnteriores, anexarSemRepetir, comConsulta, criarSincronia, STATUS_CHAMADO_LABEL } from '../../utils/suporte'

export const PAGINA_CLS = 'mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 min-w-0'
export const CARD_CLS = 'rounded-3xl border border-outline-variant bg-surface-container-lowest p-4 sm:p-6 min-w-0'
export const CAMPO_CLS = 'mt-1 block w-full min-w-0 rounded-2xl border border-[#ced0d4] bg-surface-bright px-4 py-2.5 text-body-md font-normal text-on-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30'

const VARIANTE: Record<StatusChamado, DesignStatusBadgeVariant> = {
  ABERTO: 'attention', EM_ATENDIMENTO: 'promo', AGUARDANDO_CLIENTE: 'critical', RESOLVIDO: 'success',
}

export function StatusChamadoBadge({ status }: { status: StatusChamado }) {
  return <DesignStatusBadge variant={VARIANTE[status]} className="whitespace-nowrap">{STATUS_CHAMADO_LABEL[status]}</DesignStatusBadge>
}

export const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

export function Aviso({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-2xl bg-error-container px-4 py-3 text-body-md text-on-error-container break-words">{children}</div>
}

// Troca de conta/tenant remonta a tela (via `key`): rascunho, chave e respostas em voo são descartados.
export function useIdentidade(): string {
  const { user } = useAuth()
  return `${user?.id}:${user?.tenant.id}`
}

// Resposta que chega depois de sair da tela não navega nem atualiza nada.
export function useVivo() {
  const vivo = useRef(true)
  useEffect(() => {
    vivo.current = true
    return () => { vivo.current = false }
  }, [])
  return vivo
}

// Só a leitura mais recente é aplicada; desmontar invalida todas.
function useSequencia() {
  const seq = useRef(0)
  useEffect(() => () => { seq.current++ }, [])
  return seq
}

export function useLista<T extends Chamado>(caminho: string) {
  const [estado, setEstado] = useState<{ caminho: string; itens: T[]; cursor: string | null } | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const seq = useSequencia()

  const carregar = useCallback(async (cursor: string | null) => {
    const vez = ++seq.current
    setCarregando(true)
    setErro(null)
    try {
      const pagina = await get<PaginaChamados<T>>(comConsulta(caminho, { cursor }))
      if (vez !== seq.current) return
      setEstado(atual => ({
        caminho,
        itens: cursor && atual?.caminho === caminho ? anexarSemRepetir(atual.itens, pagina.itens) : pagina.itens,
        cursor: pagina.proximo_cursor,
      }))
    } catch (e) {
      if (vez === seq.current) setErro(mensagemLeituraApi(e, 'os chamados'))
    } finally {
      if (vez === seq.current) setCarregando(false)
    }
  }, [caminho, seq])

  useEffect(() => { void carregar(null) }, [carregar])

  // Resultado de outro filtro nunca é exibido.
  const atual = estado?.caminho === caminho ? estado : null
  return {
    itens: atual?.itens ?? null,
    temMais: Boolean(atual?.cursor),
    carregando,
    erro,
    mais: () => carregar(atual?.cursor ?? null),
    recarregar: () => carregar(null),
  }
}

export function useDetalhe<T extends Chamado>(caminho: string) {
  const [dados, setDados] = useState<DetalheChamado<T> | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const seq = useSequencia()

  // `true` só quando o que está na tela reflete esta leitura.
  const carregar = useCallback(async (cursor: string | null): Promise<boolean> => {
    const vez = ++seq.current
    setCarregando(true)
    setErro(null)
    try {
      const pagina = await get<DetalheChamado<T>>(comConsulta(caminho, { cursor }))
      if (vez !== seq.current) return false
      setDados(atual => cursor && atual ? anexarAnteriores(atual, pagina) : pagina)
      return true
    } catch (e) {
      if (vez === seq.current) setErro(mensagemLeituraApi(e, 'o chamado'))
      return false
    } finally {
      if (vez === seq.current) setCarregando(false)
    }
  }, [caminho, seq])

  useEffect(() => { void carregar(null) }, [carregar])

  return {
    dados,
    carregando,
    erro,
    anteriores: () => carregar(dados?.proximo_cursor ?? null),
    recarregar: () => carregar(null),
  }
}

// Uma por chamado aberto (a tela é remontada por identidade e id). Relê sempre o topo.
export function useSincronia(reler: () => Promise<boolean>, travarAteReler = false) {
  const relerAtual = useRef(reler)
  relerAtual.current = reler
  const [, setVersao] = useState(0)
  const [sincronia] = useState(() =>
    criarSincronia(() => relerAtual.current(), { travarAteReler, aoMudar: () => setVersao(v => v + 1) }))
  return sincronia
}
