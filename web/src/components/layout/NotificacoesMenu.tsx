import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { get, post, put } from '../../services/api'
import type { NotificacaoItem, NotificacoesPagina, PreferenciasNotificacao, TipoNotificacao } from '../../types'
import { ErrorState, EmptyState, LoadingSpinner } from '../ui/EmptyState'
import { ToggleSwitch } from '../ui/ToggleSwitch'
import { Button } from '../ui/Button'
import { Tooltip } from '../ui/Tooltip'

// Sino de notificações (NOT-04). Isolado do Topbar. Sem polling: contagem na montagem e ao voltar o foco/visibilidade
// (dedup 2s); lista e preferências só sob demanda. Sem flag/RBAC (user.notificacoes_habilitadas) → inerte, ZERO chamadas.
// Respostas de outra conta/tenant (ou após logout) são ignoradas por "geração" + AbortController. Nada em localStorage.
const PAINEL_ID = 'painel-notificacoes'
const DEDUP_MS = 2000
const PAGINA = 20

const TIPOS: { tipo: TipoNotificacao; label: string; descricao: string; icon: string }[] = [
  { tipo: 'CAMPANHA_A_VENCER', label: 'Campanha prestes a vencer', descricao: 'Aviso quando uma campanha ativa termina em até 72 horas.', icon: 'event_busy' },
  { tipo: 'FEEDBACK_DETRATOR_RESUMO', label: 'Feedback de detratores', descricao: 'Resumo diário das avaliações de NPS de 0 a 6.', icon: 'sentiment_dissatisfied' },
]
const ICONE: Record<string, string> = Object.fromEntries(TIPOS.map(t => [t.tipo, t.icon]))

const textoBadge = (n: number) => (n > 99 ? '99+' : String(n))
// Só rota interna (começa com uma única "/"); o destino já vem tipado do backend.
const rotaInterna = (r: unknown): string | null => (typeof r === 'string' && /^\/(?!\/)/.test(r) && !r.includes('\\') ? r : null)
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

// Compacta só o estado reutilizado (EmptyState/ErrorState/LoadingSpinner têm padding vertical grande por padrão).
const Compacto = ({ children }: { children: ReactNode }) => <div className="[&>div]:py-8">{children}</div>

type Lista = { estado: 'carregando' | 'ok' | 'erro'; itens: NotificacaoItem[]; maisCarregando: boolean; erroMais: boolean }
const LISTA_VAZIA: Lista = { estado: 'carregando', itens: [], maisCarregando: false, erroMais: false }

export function NotificacoesMenu() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const habilitado = user?.notificacoes_habilitadas === true
  const identidade = habilitado && user ? `${user.id}:${user.tenant.id}` : null

  const [aberto, setAberto] = useState(false)
  const [aba, setAba] = useState<'caixa' | 'prefs'>('caixa')
  const [naoLidas, setNaoLidas] = useState(0)
  const [lista, setLista] = useState<Lista>(LISTA_VAZIA)
  const [temMais, setTemMais] = useState(false)
  const [prefs, setPrefs] = useState<PreferenciasNotificacao | null>(null)
  const [prefsEstado, setPrefsEstado] = useState<'carregando' | 'ok' | 'erro'>('carregando')
  const [prefsErroSalvar, setPrefsErroSalvar] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [acaoEmCurso, setAcaoEmCurso] = useState(false)
  const [erroAcao, setErroAcao] = useState<string | null>(null)

  const raizRef = useRef<HTMLDivElement>(null)
  const botaoRef = useRef<HTMLButtonElement>(null)
  const painelRef = useRef<HTMLDivElement>(null)
  const geracao = useRef(0)
  const controllers = useRef(new Set<AbortController>())
  const cursorRef = useRef<string | null>(null)
  const contagemEmVoo = useRef(false)
  const recontar = useRef(false)
  const ultimaContagem = useRef(0)
  const listaEmVoo = useRef(false)
  const prefsEmVoo = useRef(false)
  const marcando = useRef(new Set<string>())

  const buscar = useCallback(async <T,>(path: string): Promise<T> => {
    const ctrl = new AbortController()
    controllers.current.add(ctrl)
    try { return await get<T>(path, { signal: ctrl.signal }) } finally { controllers.current.delete(ctrl) }
  }, [])

  // Contagem: sem concorrência (uma em voo; pedido forçado durante o voo agenda UMA recontagem) e dedup foco+visibilidade.
  const atualizarContagem = useCallback(async (forcar: boolean) => {
    if (contagemEmVoo.current) { if (forcar) recontar.current = true; return }
    if (!forcar && Date.now() - ultimaContagem.current < DEDUP_MS) return
    const g = geracao.current
    contagemEmVoo.current = true
    ultimaContagem.current = Date.now()
    try {
      const r = await buscar<{ nao_lidas: number }>('/notificacoes/contagem')
      if (g === geracao.current && typeof r?.nao_lidas === 'number') setNaoLidas(r.nao_lidas)
    } catch { /* mantém a contagem anterior; 401/403 já tratados pelo api.ts */ }
    finally {
      if (g === geracao.current) {
        contagemEmVoo.current = false
        if (recontar.current) { recontar.current = false; void atualizarContagem(true) }
      }
    }
  }, [buscar])

  // Troca de conta/tenant, flag/RBAC desligados ou logout: invalida tudo que estava em voo e zera o estado.
  useEffect(() => {
    geracao.current++
    controllers.current.forEach(c => c.abort())
    controllers.current.clear()
    contagemEmVoo.current = false; recontar.current = false; listaEmVoo.current = false; prefsEmVoo.current = false
    ultimaContagem.current = 0; cursorRef.current = null; marcando.current.clear()
    setErroAcao(null)
    setAberto(false); setAba('caixa'); setNaoLidas(0); setLista(LISTA_VAZIA); setTemMais(false)
    setPrefs(null); setPrefsEstado('carregando'); setPrefsErroSalvar(false); setSalvando(false); setAcaoEmCurso(false)
    if (!identidade) return undefined
    void atualizarContagem(true)
    const aoVoltar = () => { if (document.visibilityState === 'visible') void atualizarContagem(false) }
    window.addEventListener('focus', aoVoltar)
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      window.removeEventListener('focus', aoVoltar)
      document.removeEventListener('visibilitychange', aoVoltar)
      geracao.current++
      controllers.current.forEach(c => c.abort())
    }
  }, [identidade, atualizarContagem])

  const carregarLista = useCallback(async (reiniciar: boolean) => {
    if (listaEmVoo.current) return
    const g = geracao.current
    listaEmVoo.current = true
    if (reiniciar) { cursorRef.current = null; setLista(LISTA_VAZIA) }
    else setLista(p => ({ ...p, maisCarregando: true, erroMais: false }))
    try {
      const cursor = cursorRef.current
      const r = await buscar<NotificacoesPagina>(`/notificacoes?limite=${PAGINA}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      if (g !== geracao.current) return
      cursorRef.current = r.proximo_cursor
      setTemMais(Boolean(r.proximo_cursor))
      setLista(p => ({ estado: 'ok', itens: reiniciar ? r.itens : [...p.itens, ...r.itens], maisCarregando: false, erroMais: false }))
    } catch {
      if (g === geracao.current) setLista(p => (reiniciar ? { ...LISTA_VAZIA, estado: 'erro' } : { ...p, maisCarregando: false, erroMais: true }))
    } finally {
      if (g === geracao.current) listaEmVoo.current = false
    }
  }, [buscar])

  const carregarPrefs = useCallback(async () => {
    if (prefsEmVoo.current) return
    const g = geracao.current
    prefsEmVoo.current = true
    setPrefsEstado('carregando') // sempre: nenhum toggle antes do GET atual responder
    try {
      const r = await buscar<{ preferencias: PreferenciasNotificacao }>('/notificacoes/preferencias')
      if (g !== geracao.current) return
      setPrefs(r.preferencias); setPrefsEstado('ok')
    } catch {
      if (g === geracao.current) setPrefsEstado('erro')
    } finally {
      if (g === geracao.current) prefsEmVoo.current = false
    }
  }, [buscar, prefs])

  const alternar = () => {
    if (!habilitado) return
    if (aberto) { setAberto(false); return }
    setAberto(true); setErroAcao(null); void atualizarContagem(false)
    if (salvando) return // PUT em voo: reabre na aba de preferências, sem listar com preferências antigas
    setAba('caixa'); void carregarLista(true)
  }

  // Não volta à caixa com PUT em voo (evita listar com preferências antigas).
  const irParaCaixa = () => { if (aba !== 'caixa' && !salvando) { setAba('caixa'); setErroAcao(null); void carregarLista(true) } }
  const irParaPrefs = () => { setAba('prefs'); setPrefsErroSalvar(false); setErroAcao(null); void carregarPrefs() }

  // Foco no painel ao abrir; Escape fecha e devolve o foco ao sino; clique fora fecha.
  useEffect(() => {
    if (!aberto) return
    painelRef.current?.focus()
    const aoTeclar = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAberto(false); botaoRef.current?.focus() } }
    const aoClicarFora = (e: MouseEvent) => { if (raizRef.current && !raizRef.current.contains(e.target as Node)) setAberto(false) }
    document.addEventListener('keydown', aoTeclar)
    document.addEventListener('mousedown', aoClicarFora)
    return () => { document.removeEventListener('keydown', aoTeclar); document.removeEventListener('mousedown', aoClicarFora) }
  }, [aberto])

  const marcarLocal = (id: string) => setLista(p => ({ ...p, itens: p.itens.map(i => (i.id === id ? { ...i, nao_lida: false } : i)) }))

  // Dedup por id: cliques simultâneos no mesmo item compartilham a chamada em voo (retorna true = já tratada).
  const marcarUma = async (id: string): Promise<boolean> => {
    if (marcando.current.has(id)) return true
    const g = geracao.current
    marcando.current.add(id)
    setErroAcao(null)
    try {
      await post(`/notificacoes/${id}/lida`, {})
      if (g !== geracao.current) return false
      marcarLocal(id); void atualizarContagem(true)
      return true
    } catch {
      if (g === geracao.current) { setErroAcao('Não foi possível marcar como lida. Tente novamente.'); void atualizarContagem(true) }
      return false
    } finally { if (g === geracao.current) marcando.current.delete(id) }
  }

  const abrirItem = async (n: NotificacaoItem) => {
    const g = geracao.current
    if (n.nao_lida && !(await marcarUma(n.id))) return // falha: fica no painel com o erro visível
    if (g !== geracao.current) return
    const rota = rotaInterna(n.destino?.rota)
    if (rota) { setAberto(false); navigate(rota) }
  }

  const marcarTodas = async () => {
    if (acaoEmCurso) return
    const g = geracao.current
    setAcaoEmCurso(true); setErroAcao(null)
    try {
      await post('/notificacoes/marcar-todas', {})
      if (g !== geracao.current) return
      setLista(p => ({ ...p, itens: p.itens.map(i => ({ ...i, nao_lida: false })) }))
      void atualizarContagem(true) // contagem real vem do servidor (posteriores ao corte continuam não lidas)
    } catch {
      if (g === geracao.current) { setErroAcao('Não foi possível marcar todas como lidas. Tente novamente.'); void atualizarContagem(true) }
    }
    finally { if (g === geracao.current) setAcaoEmCurso(false) }
  }

  // PUT completo (os dois tipos); serializado (um por vez) — sem mescla de snapshot concorrente.
  const salvarPref = async (tipo: TipoNotificacao, valor: boolean) => {
    if (!prefs || salvando) return
    const g = geracao.current
    const anterior = prefs
    setPrefs({ ...prefs, [tipo]: valor }); setSalvando(true); setPrefsErroSalvar(false)
    try {
      const r = await put<{ preferencias: PreferenciasNotificacao }>('/notificacoes/preferencias', { ...prefs, [tipo]: valor })
      if (g !== geracao.current) return
      setPrefs(r.preferencias); void atualizarContagem(true)
    } catch {
      if (g === geracao.current) { setPrefs(anterior); setPrefsErroSalvar(true) }
    } finally { if (g === geracao.current) setSalvando(false) }
  }

  const temNaoLidaNaLista = lista.itens.some(i => i.nao_lida)

  return (
    <div className="relative" ref={raizRef}>
      {/* Desabilitado: o botão não recebe ponteiro (pointer-events-none), então o hover cai no wrapper do Tooltip. */}
      <Tooltip label={habilitado ? 'Notificações' : 'Notificações indisponíveis'} className="flex">
        <button
          ref={botaoRef}
          type="button"
          data-onb="topbar-notificacoes"
          aria-label={naoLidas > 0 ? `Notificações, ${naoLidas > 99 ? 'mais de 99' : naoLidas} não lidas` : 'Notificações'}
          aria-haspopup="dialog"
          aria-expanded={aberto}
          aria-controls={PAINEL_ID}
          disabled={!habilitado}
          onClick={alternar}
          className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container hover:text-on-surface disabled:pointer-events-none disabled:opacity-50"
        >
          <span className="material-symbols-outlined">notifications</span>
          {naoLidas > 0 && (
            <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-error px-1 text-[10px] font-bold leading-none text-on-error">
              {textoBadge(naoLidas)}
            </span>
          )}
        </button>
      </Tooltip>

      {aberto && habilitado && (
        <div
          id={PAINEL_ID}
          ref={painelRef}
          role="dialog"
          aria-label="Notificações"
          tabIndex={-1}
          className="fixed inset-x-3 top-[68px] z-50 flex max-h-[calc(100dvh-80px)] flex-col overflow-hidden rounded-3xl border border-outline-variant bg-surface shadow-panel outline-none sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 sm:max-h-[calc(100dvh-96px)]"
        >
          <div className="flex shrink-0 items-center gap-1 border-b border-outline-variant p-2" role="tablist" aria-label="Notificações">
            {([['caixa', 'Caixa de entrada', irParaCaixa], ['prefs', 'Preferências', irParaPrefs]] as const).map(([chave, rotulo, acao]) => (
              <button
                key={chave}
                type="button"
                role="tab"
                aria-selected={aba === chave}
                disabled={chave === 'caixa' && salvando}
                onClick={acao}
                className={`rounded-full px-4 py-2 text-label-md font-bold transition-colors ${aba === chave ? 'bg-primary/10 text-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}`}
              >
                {rotulo}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="tabpanel">
            {erroAcao && <p role="alert" className="px-4 pt-3 text-label-md text-error">{erroAcao}</p>}
            {aba === 'caixa' && (
              <>
                {lista.estado === 'carregando' && <Compacto><LoadingSpinner /></Compacto>}
                {lista.estado === 'erro' && <Compacto><ErrorState message="Não foi possível carregar as notificações." onRetry={() => void carregarLista(true)} /></Compacto>}
                {lista.estado === 'ok' && lista.itens.length === 0 && (
                  <Compacto><EmptyState icon="notifications_none" title="Nada por aqui" description="Quando houver avisos importantes, eles aparecem nesta caixa." /></Compacto>
                )}
                {lista.estado === 'ok' && lista.itens.length > 0 && (
                  <>
                    <div className="flex items-center justify-between px-4 pt-3">
                      <span className="text-label-md text-on-surface-variant">{naoLidas > 0 ? `${textoBadge(naoLidas)} não lida${naoLidas === 1 ? '' : 's'}` : 'Tudo lido'}</span>
                      <button type="button" onClick={() => void marcarTodas()} disabled={acaoEmCurso || (naoLidas === 0 && !temNaoLidaNaLista)} className="rounded-full px-3 py-1.5 text-label-md font-bold text-primary transition-colors hover:bg-primary/10 disabled:opacity-50">
                        Marcar todas como lidas
                      </button>
                    </div>
                    <ul className="p-2">
                      {lista.itens.map(n => (
                        <li key={n.id} className="flex items-start gap-1">
                          <button type="button" onClick={() => void abrirItem(n)} className="flex min-w-0 flex-1 items-start gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-surface-container-low">
                            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                              <span className="material-symbols-outlined text-[19px]">{ICONE[n.tipo] ?? 'notifications'}</span>
                            </span>
                            <span className="min-w-0">
                              <span className={`block text-body-md text-on-surface ${n.nao_lida ? 'font-bold' : 'font-medium'}`}>{n.assunto}</span>
                              <span className="mt-0.5 block text-label-md text-on-surface-variant">{n.resumo}</span>
                              <span className="mt-1 block text-[11px] text-outline">{quando(n.criado_em)}</span>
                            </span>
                          </button>
                          {n.nao_lida && (
                            <Tooltip label="Marcar como lida">
                              <button type="button" onClick={() => void marcarUma(n.id)} aria-label={`Marcar como lida: ${n.assunto}`} className="mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/10">
                                <span className="material-symbols-outlined text-[20px]">mark_email_read</span>
                              </button>
                            </Tooltip>
                          )}
                        </li>
                      ))}
                    </ul>
                    {(temMais || lista.erroMais) && (
                      <div className="flex flex-col items-center gap-2 px-4 pb-4">
                        {lista.erroMais && <p role="alert" className="text-label-md text-error">Não foi possível carregar mais.</p>}
                        <Button variant="ghost" onClick={() => void carregarLista(false)} disabled={lista.maisCarregando}>
                          {lista.maisCarregando ? 'Carregando…' : 'Carregar mais'}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {aba === 'prefs' && (
              <>
                {prefsEstado === 'carregando' && <Compacto><LoadingSpinner /></Compacto>}
                {prefsEstado === 'erro' && <Compacto><ErrorState message="Não foi possível carregar as preferências." onRetry={() => void carregarPrefs()} /></Compacto>}
                {prefsEstado === 'ok' && prefs && (
                  <ul className="p-2">
                    {TIPOS.map(t => (
                      <li key={t.tipo} className="flex items-center gap-3 rounded-2xl px-3 py-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                          <span className="material-symbols-outlined text-[19px]">{t.icon}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-body-md font-bold text-on-surface">{t.label}</span>
                          <span className="mt-0.5 block text-label-md text-on-surface-variant">{t.descricao}</span>
                        </span>
                        <ToggleSwitch checked={prefs[t.tipo]} disabled={salvando} ariaLabel={`Receber: ${t.label}`} onChange={v => void salvarPref(t.tipo, v)} />
                      </li>
                    ))}
                    {prefsErroSalvar && <li role="alert" className="px-3 pb-2 text-label-md text-error">Não foi possível salvar. Tente novamente.</li>}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
