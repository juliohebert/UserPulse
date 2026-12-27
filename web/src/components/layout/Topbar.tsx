import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { useSaidaProtegida } from '../../hooks/useProtecaoSaida'
import type { Campanha, Jornada, ModuloPainel, TourGuiadoListaPaginada } from '../../types'
import { chaveAcessoBusca, destinoBusca, tiposBusca, type TipoBusca } from '../../utils/buscaGlobal'
import { podeGerenciarModulo } from '../../utils/permissions'
import { get } from '../../services/api'
import { abrirAjudaInterna } from '../../services/onboardingRuntime'
import { NotificacoesMenu } from './NotificacoesMenu'
import { Tooltip } from '../ui/Tooltip'

interface Props {
  collapsed: boolean
  onOpenMobileSidebar: () => void
}

// Cada atalho de criação pertence a um módulo diferente (Fase 4) — não dá
// mais pra esconder os 3 atrás de um único booleano "pode escrever
// conteúdo", já que GERENCIAR pode divergir entre CAMPANHAS/JORNADAS/TOURS
// com personalização ativa (ver opcoesNovoDisponiveis abaixo).
const opcoesNovo: { label: string; description: string; icon: string; to: string; modulo: ModuloPainel }[] = [
  { label: 'Campanha', description: 'Criar comunicado, melhoria ou pesquisa.', icon: 'campaign', to: '/campanhas/nova', modulo: 'CAMPANHAS' },
  { label: 'Jornada', description: 'Criar uma trilha de etapas guiadas.', icon: 'route', to: '/jornadas/novo', modulo: 'JORNADAS' },
  { label: 'Tour', description: 'Criar um passo a passo dentro do produto.', icon: 'map', to: '/tours/novo', modulo: 'TOURS' },
  // Atalhos de uso único (?novo=...): a página de destino valida permissão/estado e limpa o parâmetro.
  { label: 'Régua pós-feedback', description: 'Criar uma regra de acompanhamento (rascunho).', icon: 'tune', to: '/regua-feedback?novo=1', modulo: 'REGUA_FEEDBACK' },
  { label: 'Documentação', description: 'Criar documentação na Central de Ajuda.', icon: 'menu_book', to: '/jornadas/central-ajuda?novo=DOCUMENTACAO', modulo: 'JORNADAS' },
  { label: 'Novidade', description: 'Criar novidade na Central de Ajuda.', icon: 'new_releases', to: '/jornadas/central-ajuda?novo=NOVIDADE', modulo: 'JORNADAS' },
]

type ResultadoBusca = {
  id: string
  titulo: string
  subtitulo: string
  icon: string
  to: string
}

type RespostaBusca = { chave: string; resultados: ResultadoBusca[]; falhas: string[] }

const NOME_BUSCA: Record<TipoBusca, string> = { campanha: 'Campanhas', tour: 'Tours', jornada: 'Jornadas' }

const BUSCA_DEBOUNCE_MS = 250

// Iniciais pro avatar (fallback "UP" se, por algum motivo, o nome vier vazio
// — nunca deveria acontecer, mas evita um avatar em branco).
function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return 'UP'
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase()
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase()
}

export function Topbar({ collapsed, onOpenMobileSidebar }: Props) {
  const [search, setSearch] = useState('')
  const [novoAberto, setNovoAberto] = useState(false)
  const [buscaAberta, setBuscaAberta] = useState(false)
  const [resposta, setResposta] = useState<RespostaBusca | null>(null)
  const [contaAberta, setContaAberta] = useState(false)
  const [ajuda, setAjuda] = useState<'idle' | 'carregando' | 'indisponivel' | 'erro'>('idle')
  const novoRef = useRef<HTMLDivElement>(null)
  const buscaRef = useRef<HTMLFormElement>(null)
  const contaRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const pedirSaida = useSaidaProtegida()
  const { user, logout } = useAuth()
  const opcoesNovoDisponiveis = opcoesNovo.filter(o => podeGerenciarModulo(user, o.modulo))
  const tipos = tiposBusca(user)
  const acessoBusca = chaveAcessoBusca(user)
  const [acessoAnterior, setAcessoAnterior] = useState(acessoBusca)
  const termo = search.trim()
  const chave = `${acessoBusca}|${termo}`
  // Só a resposta da chave atual é exibida ou ativável; sem ela, há termo em carregamento.
  const respostaAtual = termo && resposta?.chave === chave ? resposta : null
  const nomes = tipos.map(tipo => NOME_BUSCA[tipo].toLowerCase())
  const placeholderBusca = `Buscar ${nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1]}` : nomes[0]}...`

  useEffect(() => {
    if (!novoAberto) return
    const onMouseDown = (e: MouseEvent) => {
      if (novoRef.current && !novoRef.current.contains(e.target as Node)) setNovoAberto(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNovoAberto(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [novoAberto])

  useEffect(() => {
    if (!contaAberta) return
    const onMouseDown = (e: MouseEvent) => {
      if (contaRef.current && !contaRef.current.contains(e.target as Node)) setContaAberta(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContaAberta(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [contaAberta])

  useEffect(() => {
    if (!buscaAberta) return
    const onMouseDown = (e: MouseEvent) => {
      if (buscaRef.current && !buscaRef.current.contains(e.target as Node)) setBuscaAberta(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBuscaAberta(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [buscaAberta])

  // Troca de identidade ou permissão: descarta termo e resposta já neste render.
  if (acessoAnterior !== acessoBusca) {
    setAcessoAnterior(acessoBusca)
    setSearch('')
    setBuscaAberta(false)
    setResposta(null)
  }

  useEffect(() => {
    if (!termo || tipos.length === 0) return

    const controller = new AbortController()
    const { signal } = controller
    const t = window.setTimeout(async () => {
      const q = termo.toLowerCase()
      const consultas: Record<TipoBusca, () => Promise<ResultadoBusca[]>> = {
        campanha: async () => (await get<Campanha[]>('/campanhas', { signal }))
          .filter(c => [c.nome_interno, c.titulo, c.subtitulo ?? '', c.slug, c.sistema, c.tela, c.tipo]
            .some(v => v.toLowerCase().includes(q)))
          .slice(0, 5)
          .map<ResultadoBusca>(c => ({
            id: `campanha-${c.id}`,
            titulo: c.nome_interno,
            subtitulo: `Campanha · ${c.sistema} · ${c.tela}`,
            icon: 'campaign',
            to: destinoBusca(user, 'campanha', c.id),
          })),
        tour: async () => (await get<TourGuiadoListaPaginada>(`/tours?busca=${encodeURIComponent(termo)}&page=1&pageSize=5`, { signal }))
          .items
          .slice(0, 5)
          .map<ResultadoBusca>(t => ({
            id: `tour-${t.id}`,
            titulo: t.titulo,
            subtitulo: `Tour · ${t.sistema} · ${t._count?.passos ?? 0} passo${(t._count?.passos ?? 0) === 1 ? '' : 's'}`,
            icon: 'map',
            to: destinoBusca(user, 'tour', t.id),
          })),
        jornada: async () => (await get<Jornada[]>('/jornadas', { signal }))
          .filter(j => `${j.titulo} ${j.slug}`.toLowerCase().includes(q))
          .slice(0, 5)
          .map<ResultadoBusca>(j => ({
            id: `jornada-${j.id}`,
            titulo: j.titulo,
            subtitulo: `Jornada · ${j.slug}`,
            icon: 'route',
            to: destinoBusca(user, 'jornada', j.id),
          })),
      }

      // Falha isolada por módulo: null não vira "sem resultado".
      const porTipo = await Promise.all(tipos.map(tipo => consultas[tipo]().catch(() => null)))
      if (signal.aborted) return
      setResposta({
        chave,
        resultados: porTipo.flatMap(r => r ?? []).slice(0, 12),
        falhas: tipos.filter((_, i) => porTipo[i] === null).map(tipo => NOME_BUSCA[tipo]),
      })
    }, BUSCA_DEBOUNCE_MS)

    return () => {
      controller.abort()
      window.clearTimeout(t)
    }
    // `chave` já resume usuário, tenant, permissões e termo; um /auth/me sem mudança não refaz a busca.
  }, [chave])

  // Editores de Tour/Jornada com rascunho confirmam antes. Mesma rota (exceto "novo") não substitui o editor.
  const navegarProtegido = (to: string, aoSair?: () => void) => {
    const ir = () => { aoSair?.(); navigate(to) }
    if (to === pathname && !to.endsWith('/novo')) ir()
    else pedirSaida(ir)
  }

  const navegarBusca = (to: string) => {
    setBuscaAberta(false)
    navegarProtegido(to, () => {
      setSearch('')
      setResposta(null)
    })
  }

  const alterarBusca = (valor: string) => {
    setSearch(valor)
    setBuscaAberta(Boolean(valor.trim()))
    if (valor.trim() !== termo) setResposta(null)
  }

  // Enter só abre resultado da chave atual; carregando ou vazio não navega.
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (!termo) return
    const primeiroResultado = respostaAtual?.resultados[0]
    if (primeiroResultado) navegarBusca(primeiroResultado.to)
    else setBuscaAberta(true)
  }

  const navegarParaCriacao = (to: string) => {
    setNovoAberto(false)
    navegarProtegido(to)
  }

  // Ajuda interna: nada é carregado/consultado antes do clique. Sem flag no /auth/me: se o servidor/flag estiver
  // desligado, o widget responde 'indisponivel' e mostramos o aviso (nunca prometemos abertura).
  const abrirAjuda = async () => {
    if (ajuda === 'carregando' || !user) return
    setAjuda('carregando')
    const resultado = await abrirAjudaInterna(user.tenant.id, user.id)
    setAjuda(resultado === 'aberto' ? 'idle' : resultado)
  }

  useEffect(() => {
    if (ajuda !== 'indisponivel' && ajuda !== 'erro') return
    const t = window.setTimeout(() => setAjuda('idle'), 6000) // aviso pontual, sem polling
    return () => window.clearTimeout(t)
  }, [ajuda])

  const sair = async () => {
    setContaAberta(false)
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <header
      className={`fixed inset-x-0 top-0 h-16 bg-white border-b border-outline-variant flex justify-between items-center px-3 sm:px-4 lg:pr-8 ${collapsed ? 'lg:pl-32' : 'lg:pl-[324px]'} z-40 transition-[padding-left] duration-200`}
    >
      <Tooltip label="Abrir menu" className="flex shrink-0 lg:hidden">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Abrir menu"
          className="mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant active:bg-surface-container sm:mr-3 lg:hidden"
        >
          <span className="material-symbols-outlined text-[24px] leading-none">menu</span>
        </button>
      </Tooltip>
      {tipos.length === 0 ? <div className="flex-1 max-w-lg" /> : (
      <form ref={buscaRef} onSubmit={handleSearch} className="relative flex min-w-0 items-center flex-1 max-w-lg">
        <div className="relative w-full">
          <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[20px]">
            search
          </span>
          <input
            value={search}
            onChange={e => alterarBusca(e.target.value)}
            onFocus={() => setBuscaAberta(Boolean(termo))}
            className="h-10 w-full rounded-full border-0 bg-surface-container-low pl-10 pr-4 text-body-sm text-on-surface outline-none transition-colors placeholder:text-outline focus:ring-2 focus:ring-primary"
            placeholder={placeholderBusca}
            type="text"
          />
        </div>
        {buscaAberta && termo && (
          <div className="fixed inset-x-3 top-[68px] z-50 max-h-[calc(100dvh-80px)] overflow-y-auto overscroll-contain sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-full sm:max-h-[calc(100dvh-96px)] rounded-3xl border border-outline-variant bg-surface p-2 shadow-panel">
            {!respostaAtual && (
              <div className="flex items-center gap-2 px-3 py-4 text-body-md text-on-surface-variant">
                <span>Buscando</span>
                <span className="flex items-center gap-1" aria-hidden="true">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-[search-dot_900ms_ease-in-out_infinite]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-[search-dot_900ms_ease-in-out_150ms_infinite]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-[search-dot_900ms_ease-in-out_300ms_infinite]" />
                </span>
              </div>
            )}
            {respostaAtual && respostaAtual.falhas.length > 0 && (
              <div role="alert" className="px-3 py-4 text-body-md text-error">
                Não foi possível buscar em {respostaAtual.falhas.join(', ')}.
              </div>
            )}
            {respostaAtual && respostaAtual.falhas.length === 0 && respostaAtual.resultados.length === 0 && (
              <div className="px-3 py-4 text-body-md text-on-surface-variant">Nenhum resultado encontrado.</div>
            )}
            {respostaAtual?.resultados.map(resultado => (
                <button
                  key={resultado.id}
                  type="button"
                  onClick={() => navegarBusca(resultado.to)}
                  className="flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-surface-container-low"
                >
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <span className="material-symbols-outlined text-[19px]">{resultado.icon}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-body-md font-bold text-on-surface">{resultado.titulo}</span>
                    <span className="mt-0.5 block truncate text-label-md text-on-surface-variant">{resultado.subtitulo}</span>
                  </span>
                </button>
              ))}
          </div>
        )}
      </form>
      )}

      <div className="flex shrink-0 items-center gap-1 sm:gap-2 ml-2 sm:ml-5">
        {opcoesNovoDisponiveis.length > 0 && (
          <div className="relative" ref={novoRef}>
            <button
              type="button"
              onClick={() => setNovoAberto(v => !v)}
              data-onb="topbar-novo"
              aria-label="Novo"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-3 text-label-md font-bold tracking-[-0.14px] text-on-primary transition-colors active:bg-[#0457cb] active:scale-[0.98] sm:px-[30px]"
              aria-haspopup="menu"
              aria-expanded={novoAberto}
            >
              <span className={`material-symbols-outlined text-[18px] transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${novoAberto ? 'rotate-45 scale-110' : 'rotate-0 scale-100'}`}>add</span>
              <span className="hidden min-[390px]:inline">Novo</span>
            </button>
            {novoAberto && (
              <div className="fixed inset-x-3 top-[68px] z-50 max-h-[calc(100dvh-80px)] overflow-y-auto overscroll-contain sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-72 sm:max-h-[calc(100dvh-96px)] origin-top-right rounded-3xl border border-outline-variant bg-surface p-2 shadow-panel animate-[novo-menu-in_240ms_cubic-bezier(0.16,1,0.3,1)]" role="menu">
                {opcoesNovoDisponiveis.map((opcao, index) => (
                  <button
                    key={opcao.to}
                    type="button"
                    role="menuitem"
                    data-onb={`novo-${opcao.to.split('?')[0].slice(1).replace(/\//g, '-')}`}
                    onClick={() => navegarParaCriacao(opcao.to)}
                    className="flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left opacity-0 transition-colors hover:bg-surface-container-low animate-[novo-item-in_260ms_cubic-bezier(0.16,1,0.3,1)_forwards]"
                    style={{ animationDelay: `${index * 45 + 60}ms` }}
                  >
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <span className="material-symbols-outlined text-[19px]">{opcao.icon}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-body-md font-bold text-on-surface">{opcao.label}</span>
                      <span className="mt-0.5 block text-label-md text-on-surface-variant">{opcao.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {/* key: troca de conta/tenant ou da flag desmonta já, descartando dados antigos */}
        <NotificacoesMenu key={`${user?.id ?? ''}:${user?.tenant.id ?? ''}:${user?.notificacoes_habilitadas === true}`} />
        <div className="relative">
          <Tooltip label="Ajuda" className="flex">
            <button
              type="button"
              aria-label="Ajuda"
              data-onb="topbar-ajuda"
              onClick={abrirAjuda}
              disabled={ajuda === 'carregando'}
              aria-busy={ajuda === 'carregando'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container hover:text-on-surface disabled:opacity-70"
            >
              <span className={`material-symbols-outlined ${ajuda === 'carregando' ? 'animate-spin' : ''}`}>{ajuda === 'carregando' ? 'progress_activity' : 'help_outline'}</span>
            </button>
          </Tooltip>
          {ajuda !== 'idle' && (
            <div role="status" aria-live="polite" className="fixed inset-x-3 top-[68px] z-50 rounded-3xl border border-outline-variant bg-surface p-4 text-body-md text-on-surface shadow-panel sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-72">
              {ajuda === 'carregando'
                ? 'Carregando a Ajuda…'
                : ajuda === 'indisponivel'
                  ? 'A Ajuda não está disponível no momento.'
                  : 'Não foi possível carregar a Ajuda. Tente novamente.'}
            </div>
          )}
        </div>

        <div className="hidden sm:block h-8 w-px bg-outline-variant mx-1" />

        <div className="relative" ref={contaRef}>
          <button
            type="button"
            onClick={() => setContaAberta(v => !v)}
            aria-haspopup="menu"
            aria-expanded={contaAberta}
              className="flex items-center gap-2.5 rounded-full px-0.5 py-1.5 transition-colors hover:bg-surface-container-low sm:px-2"
          >
            <div className="hidden md:block text-right">
              <p className="text-label-md font-bold text-on-surface">{user?.nome ?? 'Admin'}</p>
              <p className="text-[10px] text-outline uppercase tracking-wider truncate max-w-[160px]">{user?.email ?? 'UserPulse'}</p>
            </div>
            <div
              className="w-9 h-9 rounded-full bg-primary flex items-center justify-center text-white font-bold text-sm"
              title={user?.email}
            >
              {iniciais(user?.nome ?? 'UserPulse')}
            </div>
          </button>
          {contaAberta && (
            <div className="absolute right-0 z-50 mt-2 w-64 origin-top-right overflow-hidden rounded-3xl border border-outline-variant bg-surface p-3 shadow-panel" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => { setContaAberta(false); navigate('/minha-conta') }}
                className="flex w-full items-center gap-3.5 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[19px] text-on-surface-variant">account_circle</span>
                <span className="text-body-md font-medium text-on-surface">Minha conta</span>
              </button>
              <div className="my-2 h-px bg-outline-variant/50" />
              <button
                type="button"
                role="menuitem"
                onClick={sair}
                className="flex w-full items-center gap-3.5 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-error/10"
              >
                <span className="material-symbols-outlined text-[19px] text-error">logout</span>
                <span className="text-body-md font-medium text-error">Sair</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
