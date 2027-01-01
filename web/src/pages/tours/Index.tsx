import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { del, get, post, put } from '../../services/api'
import type { TourDependenciaJornada, TourExportEnvelope, TourGuiado, TourGuiadoListaPaginada } from '../../types'
import { downloadJson } from '../../utils/tour'
import { Pagination } from '../../components/ui/Pagination'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { ListPageHeader } from '../../components/ui/PageHeader'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Button } from '../../components/ui/Button'
import { Tooltip } from '../../components/ui/Tooltip'
import { MenuAcoes } from '../../components/ui/MenuAcoes'
import { useAuth } from '../../hooks/useAuth'
import { useMemoriaLista } from '../../hooks/useMemoriaLista'
import { memoriaListas } from '../../utils/memoriaListas'
import { podeGerenciarModulo, podeExcluirOuImportarModulo } from '../../utils/permissions'
import { ICONE_CONTIDO } from '../../components/ui/iconeContido'
import { limiteTrial } from '../../utils/limiteTrial'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { ToggleSwitch } from '../../components/ui/ToggleSwitch'
import { mensagemLeituraApi } from '../../utils/erroApi'

const PAGE_SIZE = 10
// Só a digitação da busca espera; as demais mudanças (cliques) carregam na hora.
const BUSCA_DEBOUNCE_MS = 300

type SortKey = 'tour' | 'sistema' | 'status' | 'passos'
type SortDirection = 'asc' | 'desc'
type ColumnKey = SortKey | 'uso' | 'acoes'
type FiltroPassos = 'todos' | 'com' | 'sem'
// Tour.ativo controla só a exibição autônoma (autoabertura por regra de
// identificação/segmentação, ou window.UserPulse.iniciarTour(slug)) — não
// se o tour existe ou pode ser usado. Um tour com exibição autônoma
// inativa continua funcionando normalmente como etapa de uma Jornada. Por
// isso o filtro/coluna usam "Ativa/Inativa" (não "Rascunho") e o padrão é
// "Todas": esconder os inativos por padrão esconderia tours que só são
// usados via Jornada, mesmo estando em uso normal.
type StatusFiltro = 'todos' | 'ativos' | 'inativos' | 'somente_jornada'
const STATUS_FILTRO_PADRAO: StatusFiltro = 'todos'
const LISTA_PADRAO: {
  busca: string
  sistema: string
  status: StatusFiltro
  passos: FiltroPassos
  origem: string
  sort: { key: SortKey; direction: SortDirection } | null
  page: number
} = { busca: '', sistema: '', status: STATUS_FILTRO_PADRAO, passos: 'todos', origem: '', sort: null, page: 1 }

const TABLE_COLUMNS: Array<{ label: string; key: ColumnKey; sortKey: SortKey | null }> = [
  { label: 'Tour', key: 'tour', sortKey: 'tour' },
  { label: 'Sistema / destino', key: 'sistema', sortKey: 'sistema' },
  { label: 'Exibição autônoma', key: 'status', sortKey: 'status' },
  { label: 'Disponível em', key: 'uso', sortKey: null },
  { label: 'Passos', key: 'passos', sortKey: 'passos' },
  { label: 'Ações', key: 'acoes', sortKey: null },
]

const COLUNAS_INICIAIS: Record<ColumnKey, boolean> = {
  tour: true,
  sistema: true,
  status: true,
  uso: true,
  passos: true,
  acoes: true,
}

const STATUS_FILTRO: Array<{ value: StatusFiltro; label: string }> = [
  { value: 'todos', label: 'Todas' },
  { value: 'ativos', label: 'Ativas' },
  { value: 'inativos', label: 'Inativas' },
  { value: 'somente_jornada', label: 'Somente em jornadas' },
]

function MetricCard({ label, value, icon }: { label: string; value: string | number; icon: string }) {
  return (
    <div className="min-w-0 break-words rounded-3xl border border-outline-variant bg-surface px-3 py-4 sm:px-6 sm:py-5">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <span className="material-symbols-outlined text-[16px]">{icon}</span>
        </span>
        <p className="text-label-md font-bold text-on-surface-variant">{label}</p>
      </div>
      <p className="mt-3 text-headline-md font-semibold leading-none text-on-surface">{value}</p>
    </div>
  )
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#ced0d4] bg-white px-2.5 py-1 text-label-md font-bold text-on-surface">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remover filtro ${label}`} className="-my-2 -mr-2 flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:text-error">
        <span className="material-symbols-outlined text-[14px] leading-none">close</span>
      </button>
    </span>
  )
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (value: string) => void
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="h-10 w-full rounded-full border border-[#ced0d4] bg-surface-bright px-3 text-body-md text-on-surface focus:border-2 focus:border-primary focus:outline-none"
      >
        {options.map(option => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  )
}

// Sem nenhum filtro preenchido isso vira uma query string só com page/pageSize
// — a listagem chama a mesma consulta de sempre, preservando o comportamento
// atual quando nenhum filtro é aplicado (mesmo padrão de montarQuery em
// web/src/pages/tours/Dashboard.tsx).
function montarQueryTours(busca: string, sistema: string, status: StatusFiltro, passos: FiltroPassos, origem: string, pagina: number, sort: { key: SortKey; direction: SortDirection } | null): string {
  const params = new URLSearchParams()
  params.set('page', String(pagina))
  params.set('pageSize', String(PAGE_SIZE))
  if (busca.trim()) params.set('busca', busca.trim())
  if (sistema) params.set('sistema', sistema)
  if (status !== 'todos') params.set('status', status)
  if (passos !== 'todos') params.set('passos', passos)
  if (origem) params.set('origem', origem)
  if (sort) {
    params.set('sortKey', sort.key)
    params.set('sortDirection', sort.direction)
  }
  return `?${params.toString()}`
}

export function ToursIndex() {
  const { user } = useAuth()
  // Fase 4 de permissões personalizadas (ver utils/permissions.ts) — VIEWER/
  // NENHUM só lê; esconder os botões aqui é só UX, o backend já bloqueia 403.
  const podeEscrever = podeGerenciarModulo(user, 'TOURS')
  // Excluir (hard delete) e importar tour — mais restrito que criar/editar:
  // exige GERENCIAR e continua limitado a ADMIN/SUPER_ADMIN, mesmo com
  // GERENCIAR personalizado (ver podeExcluirOuImportarModulo).
  const podeExcluirOuImportar = podeExcluirOuImportarModulo(user, 'TOURS')
  // Cada resultado guarda o escopo em que foi pedido: dado de outra conta/permissão nunca é exibido.
  const [resposta, setResposta] = useState<{ escopo: string | null; dados: TourGuiadoListaPaginada } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)
  const [lista, atualizarLista, retorno] = useMemoriaLista('TOURS', LISTA_PADRAO)
  const { busca, sistema: filterSistema, status: filterAtivo, passos: filterPassos, origem: filterOrigem, sort, page } = lista
  const escopo = memoriaListas.TOURS.escopo()
  const data = resposta && resposta.escopo === escopo ? resposta.dados : null
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [buscaAberta, setBuscaAberta] = useState(false)
  const [colunasAberto, setColunasAberto] = useState(false)
  const [filtrosAberto, setFiltrosAberto] = useState(false)
  const [colunasVisiveis, setColunasVisiveis] = useState(COLUNAS_INICIAIS)
  const [duplicandoId, setDuplicandoId] = useState<string | null>(null)
  const [exportandoId, setExportandoId] = useState<string | null>(null)
  const [removendoId, setRemovendoId] = useState<string | null>(null)
  const [alternandoId, setAlternandoId] = useState<string | null>(null)
  const [tourRemover, setTourRemover] = useState<TourGuiado | null>(null)
  const [dependenciasRemocao, setDependenciasRemocao] = useState<TourDependenciaJornada[]>([])
  const [consultandoImpactoId, setConsultandoImpactoId] = useState<string | null>(null)
  const [modalImportarAberto, setModalImportarAberto] = useState(false)
  const [importarViaGravador, setImportarViaGravador] = useState(false)
  // Veio do gravador sem permissão de importar: orienta a colar no editor.
  const [orientarColagem, setOrientarColagem] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const navigate = useNavigate()
  // Toda saída da listagem leva a referência dela, para o fluxo poder voltar ao mesmo estado.
  const abrir = (to: string) => navigate(to, retorno)
  const redirectTimer = useRef<number | null>(null)
  // Entrada do histórico + escopo em vigor; null depois de desmontar.
  const vigenteRef = useRef<{ escopo: string | null } | null>(null)
  const importarPendenteRef = useRef(false)
  const digitandoRef = useRef(false)
  const colunasRef = useRef<HTMLDivElement | null>(null)
  const filtrosRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    vigenteRef.current = { escopo }
    return () => {
      vigenteRef.current = null
      if (redirectTimer.current) window.clearTimeout(redirectTimer.current)
    }
  }, [escopo, location.key])

  // Outra entrada (menu na própria lista) ou outro escopo sem remontar: mensagem e modais não passam adiante.
  const contexto = `${escopo} ${location.key}`
  const [contextoTela, setContextoTela] = useState(contexto)
  if (contextoTela !== contexto) {
    setContextoTela(contexto)
    setMensagem(null)
    setTourRemover(null)
    setDependenciasRemocao([])
    setModalImportarAberto(false)
    setImportarViaGravador(false)
    setOrientarColagem(false)
  }

  // Chamado no início de cada ação assíncrona, para conferir depois se o resultado ainda vale.
  const capturarContexto = () => {
    const inicio = vigenteRef.current
    return {
      mesmaEntrada: () => inicio !== null && vigenteRef.current === inicio,
      mesmaIdentidade: () => inicio !== null && vigenteRef.current?.escopo === inicio.escopo,
    }
  }

  // Espera o feedback aparecer antes de sair da listagem; reconfere ao disparar.
  const abrirEditorDepois = (id: string, mesmaEntrada: () => boolean) => {
    redirectTimer.current = window.setTimeout(() => { if (mesmaEntrada()) abrir(`/tours/${id}/editar`) }, 900)
  }

  useEffect(() => {
    if (!colunasAberto) return
    const onMouseDown = (e: MouseEvent) => {
      if (colunasRef.current && !colunasRef.current.contains(e.target as Node)) setColunasAberto(false)
    }
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setColunasAberto(false) }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [colunasAberto])

  useEffect(() => {
    if (!filtrosAberto) return
    const onMouseDown = (e: MouseEvent) => {
      if (filtrosRef.current && !filtrosRef.current.contains(e.target as Node)) setFiltrosAberto(false)
    }
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setFiltrosAberto(false) }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filtrosAberto])

  // Vindo do Gravador de Fluxo ("Copiar e abrir importação" no widget): o JSON
  // já foi copiado pra área de transferência lá — aqui só abre o modal
  // sozinho, pra o usuário colar. O parâmetro nunca carrega o JSON em si (só
  // um sinal de "abra o modal"), e é removido da URL logo em seguida (replace
  // pelo router) pra não reabrir o modal num refresh ou ao voltar a página.
  // O replace troca location.key: retornoLista aponta pra entrada anterior
  // pra o estado da listagem não se perder.
  //
  // Ajuste pós-revisão (Fase 5) — o Gravador é gate GERENCIAR em TOURS, mas
  // importar exige o teto mais restrito de podeExcluirOuImportar (ADMIN/
  // SUPER_ADMIN). Um EDITOR alcança o Gravador (tem GERENCIAR) mas não deve
  // ver o modal de importação, que o backend (POST /tours/importar) já
  // bloquearia com 403 — sem essa checagem aqui, o link do widget abria o
  // modal mesmo assim, inconsistente com o botão "Importar JSON" (já
  // corretamente escondido pra EDITOR, ver podeExcluirOuImportar acima).
  // O modal só abre já na entrada substituída, pois a troca de entrada fecha modais.
  useEffect(() => {
    if (searchParams.get('importarJson') === '1') {
      importarPendenteRef.current = true
      setSearchParams({}, { replace: true, state: { ...location.state, retornoLista: location.key } })
      return
    }
    if (!importarPendenteRef.current) return
    importarPendenteRef.current = false
    if (!podeExcluirOuImportar) {
      if (podeEscrever) setOrientarColagem(true)
      return
    }
    setModalImportarAberto(true)
    setImportarViaGravador(true)
  }, [searchParams, setSearchParams, location.state, location.key, podeExcluirOuImportar, podeEscrever])

  // Única fonte de carga. Mudança de consulta, recarga ou escopo aborta a
  // anterior (inclusive a que ainda espera o debounce).
  const query = montarQueryTours(busca, filterSistema, filterAtivo, filterPassos, filterOrigem, page, sort)
  useEffect(() => {
    const controller = new AbortController()
    const atraso = digitandoRef.current ? BUSCA_DEBOUNCE_MS : 0
    digitandoRef.current = false
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(() => {
      get<TourGuiadoListaPaginada>(`/tours${query}`, { signal: controller.signal })
        .then(dados => {
          if (controller.signal.aborted) return
          // Página além do fim (exclusão, desativação, lista menor no retorno):
          // vai para a última e carrega de novo. Só diminui, então não há loop.
          const ultima = Math.max(1, Math.ceil(dados.total / dados.per_page))
          if (page > ultima) { atualizarLista({ page: ultima }); return }
          setResposta({ escopo, dados })
          setLoading(false)
        })
        .catch(e => {
          if (controller.signal.aborted) return
          setError(mensagemLeituraApi(e, 'os tours guiados'))
          setLoading(false)
        })
    }, atraso)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, recarga, escopo])

  // Recarrega com os filtros e a página de agora, não os de quando a ação começou.
  const recarregar = () => {
    digitandoRef.current = false
    setRecarga(n => n + 1)
  }
  const aplicar = (parcial: Partial<typeof LISTA_PADRAO>) => {
    digitandoRef.current = false
    atualizarLista(parcial)
  }
  const digitarBusca = (valor: string) => {
    if (valor.trim() === busca.trim()) { atualizarLista({ busca: valor }); return }
    digitandoRef.current = true
    atualizarLista({ busca: valor, page: 1 })
  }

  // O sistema filtrado continua visível mesmo que tenha saído das opções.
  const sistemas = data?.sistemas ?? []
  const opcoesSistema = filterSistema && !sistemas.includes(filterSistema) ? [...sistemas, filterSistema] : sistemas
  const items = data?.items ?? []
  const resumo = data?.resumo ?? { total: 0, ativos: 0, inativos: 0, somente_jornada: 0, total_passos: 0 }
  // Fase 6E — resumo.total já é o TOTAL cadastrado do tenant, sem depender
  // de filtro/busca (ver server/src/controllers/tours.ts listar()) —
  // reaproveitado direto, sem endpoint novo.
  const limiteTours = limiteTrial(user?.tenant.plano, user?.tenant.plano?.limite_tours_ativos, resumo.total, 'tour')
  const totalFiltrado = data?.total ?? 0
  const perPageAtual = data?.per_page ?? PAGE_SIZE

  const clearFilters = () => aplicar({ busca: '', sistema: '', status: STATUS_FILTRO_PADRAO, passos: 'todos', origem: '', page: 1 })
  const totalFiltrosAtivos = [Boolean(filterSistema), filterAtivo !== STATUS_FILTRO_PADRAO, filterPassos !== 'todos', Boolean(filterOrigem)].filter(Boolean).length
  const hasFilters = Boolean(busca || totalFiltrosAtivos > 0)
  const totalColunasSelecionadas = TABLE_COLUMNS.filter(col => colunasVisiveis[col.key]).length

  const mudarSistema = (v: string) => aplicar({ sistema: v, page: 1 })
  const mudarStatus = (v: StatusFiltro) => aplicar({ status: v, page: 1 })
  const mudarPagina = (p: number) => aplicar({ page: p })
  const limparBusca = () => { setBuscaAberta(false); aplicar({ busca: '', page: 1 }) }
  const alternarColuna = (key: ColumnKey) => {
    if (key === 'tour') return
    setColunasVisiveis(prev => ({ ...prev, [key]: !prev[key] }))
  }
  const mudarPassos = (v: FiltroPassos) => aplicar({ passos: v, page: 1 })
  const mudarOrigem = (v: string) => aplicar({ origem: v, page: 1 })
  const ordenarPor = (key: SortKey) => {
    aplicar({ sort: { key, direction: sort?.key === key && sort.direction === 'asc' ? 'desc' : 'asc' }, page: 1 })
  }

  const duplicarTour = async (tour: TourGuiado) => {
    const { mesmaEntrada, mesmaIdentidade } = capturarContexto()
    setDuplicandoId(tour.id)
    setMensagem(null)
    try {
      const copia = await post<TourGuiado>(`/tours/${tour.id}/duplicar`, {})
      if (!mesmaEntrada()) {
        if (mesmaIdentidade()) recarregar()
        return
      }
      setMensagem({ tipo: 'sucesso', texto: `Tour duplicado com sucesso: "${copia.titulo}".` })
      abrirEditorDepois(copia.id, mesmaEntrada)
    } catch (e) {
      if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível duplicar o tour. Tente novamente.' })
    } finally {
      setDuplicandoId(null)
    }
  }

  const alternarAtivo = async (tour: TourGuiado, ativo: boolean) => {
    if (!tour.permite_autonomo) {
      setMensagem({ tipo: 'erro', texto: 'Este tour está configurado somente para Jornadas. Habilite a execução independente na edição para ativá-lo.' })
      return
    }
    const { mesmaEntrada, mesmaIdentidade } = capturarContexto()
    setAlternandoId(tour.id)
    setMensagem(null)
    try {
      // CONS-02: o token é o da linha que o usuário viu — não publica/desativa uma versão que ele não reviu.
      await put<TourGuiado>(`/tours/${tour.id}`, { ativo, atualizado_em: tour.atualizado_em })
      if (mesmaEntrada()) setMensagem({ tipo: 'sucesso', texto: `Exibição autônoma ${ativo ? 'ativada' : 'desativada'} para "${tour.titulo}".` })
      if (mesmaIdentidade()) recarregar()
    } catch (e) {
      if (ehEdicaoConcorrente(e)) {
        // Sem repetir o toggle: só relê a lista (se falhar, o banner de erro oferece tentar de novo).
        if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: `"${tour.titulo}" foi alterado depois que esta lista foi carregada; a exibição não foi mudada. Confira o estado atual na lista antes de tentar de novo.` })
        if (mesmaIdentidade()) recarregar()
      } else if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível alterar a exibição do tour.' })
    } finally {
      setAlternandoId(null)
    }
  }

  const removerTour = async () => {
    if (!tourRemover) return
    const tour = tourRemover
    const { mesmaEntrada, mesmaIdentidade } = capturarContexto()
    setRemovendoId(tour.id)
    setMensagem(null)
    try {
      await del(`/tours/${tour.id}?confirmar=true`)
      if (mesmaEntrada()) {
        setMensagem({ tipo: 'sucesso', texto: 'Tour removido com sucesso.' })
        setTourRemover(null)
        setDependenciasRemocao([])
      }
      // Recarrega a página atual — remover muda o total/paginação (não dá pra
      // só tirar o item da lista local sem também reconferir total/resumo).
      if (mesmaIdentidade()) recarregar()
    } catch (e) {
      if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível remover o tour. Tente novamente.' })
    } finally {
      setRemovendoId(null)
    }
  }

  const prepararRemocao = async (tour: TourGuiado) => {
    const { mesmaEntrada } = capturarContexto()
    setMensagem(null)
    setConsultandoImpactoId(tour.id)
    try {
      const dependencias = await get<TourDependenciaJornada[]>(`/tours/${tour.id}/dependencias`)
      if (!mesmaEntrada()) return
      setDependenciasRemocao(dependencias)
      setTourRemover(tour)
    } catch (e) {
      if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível consultar o impacto da remoção.' })
    } finally {
      setConsultandoImpactoId(null)
    }
  }

  const exportarTour = async (tour: TourGuiado) => {
    const { mesmaEntrada, mesmaIdentidade } = capturarContexto()
    setExportandoId(tour.id)
    setMensagem(null)
    try {
      const envelope = await get<TourExportEnvelope>(`/tours/${tour.id}/exportar`)
      if (mesmaIdentidade()) downloadJson(`${tour.slug}.json`, envelope)
    } catch (e) {
      if (mesmaEntrada()) setMensagem({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível exportar o tour. Tente novamente.' })
    } finally {
      setExportandoId(null)
    }
  }

  // Chamado antes do POST; devolve o que fazer com a resposta.
  const iniciarImportacao = () => {
    const { mesmaEntrada, mesmaIdentidade } = capturarContexto()
    return (tour: TourGuiado) => {
      if (!mesmaEntrada()) {
        if (mesmaIdentidade()) recarregar()
        return
      }
      setModalImportarAberto(false)
      setImportarViaGravador(false)
      setMensagem({ tipo: 'sucesso', texto: 'Tour importado com sucesso.' })
      abrirEditorDepois(tour.id, mesmaEntrada)
    }
  }

  // Mesmo padrão de web/src/pages/tours/Dashboard.tsx: spinner de tela cheia
  // só na carga inicial; erro de tela cheia só se ainda não houver dado
  // nenhum pra mostrar. Trocas de página/filtro depois disso mantêm a
  // listagem atual visível (esmaecida) enquanto a próxima página carrega —
  // ver o wrapper com opacity-50 mais abaixo.
  if (!data) {
    return (
      <div className="px-4 lg:px-margin-desktop py-5">
        {error ? <ErrorState message={error} onRetry={recarregar} /> : <LoadingSpinner />}
      </div>
    )
  }

  return (
    <div>
      <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
        {mensagem && (
          <div className={`mb-4 p-3 rounded-xl text-body-md flex items-center gap-2 ${
            mensagem.tipo === 'sucesso' ? 'bg-tertiary/10 text-tertiary' : 'bg-error-container text-on-error-container'
          }`}>
            <span className="material-symbols-outlined text-[18px]">{mensagem.tipo === 'sucesso' ? 'check_circle' : 'error'}</span>
            {mensagem.texto}
          </div>
        )}

        {orientarColagem && podeEscrever && (
          <div role="status" className="mb-4 rounded-2xl border border-primary/30 bg-primary/5 p-4 text-body-md text-on-surface">
            <p className="font-bold">Terminou de gravar?</p>
            <p className="mt-1">Volte à aba do editor onde você começou e clique em “Colar passos gravados”. Seu rascunho está lá.</p>
            <p className="mt-1">Se fechou aquela aba, abra um novo tour e cole o que foi copiado.</p>
            <Button
              type="button"
              variant="ghost"
              className="mt-3"
              onClick={() => {
                if (limiteTours.atingido) { setMensagem({ tipo: 'erro', texto: limiteTours.mensagem! }); return }
                abrir('/tours/novo?gravar=1')
              }}
            >
              Abrir novo tour para colar
            </Button>
          </div>
        )}

        <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm overflow-visible">
          <ListPageHeader
            title="Tours Guiados"
            secondaryActions={[
              { label: 'Guia de Uso', icon: 'menu_book', onClick: () => abrir('/tours/guia') },
              ...(podeExcluirOuImportar ? [{
                label: 'Importar JSON',
                icon: 'upload_file',
                onClick: () => {
                  // Fase 6E — trial no limite: importar também cria um tour
                  // novo (mesmo bloqueio do backend em tours.ts importar()),
                  // então nem abre o modal, só avisa.
                  if (limiteTours.atingido) { setMensagem({ tipo: 'erro', texto: limiteTours.mensagem! }); return }
                  setImportarViaGravador(false)
                  setModalImportarAberto(true)
                },
              }] : []),
            ]}
            primaryAction={podeEscrever ? {
              label: 'Novo Tour Guiado',
              onClick: () => {
                // Fase 6E — trial no limite: nem navega pro formulário,
                // só avisa (mesma mensagem do backend). Continua
                // permitido editar/excluir tours existentes.
                if (limiteTours.atingido) { setMensagem({ tipo: 'erro', texto: limiteTours.mensagem! }); return }
                abrir('/tours/novo')
              },
            } : undefined}
          />

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 p-3 sm:gap-4 sm:p-5 border-b border-outline-variant/30 bg-surface-container-low/30">
            <MetricCard label="Total de tours" value={resumo.total.toLocaleString('pt-BR')} icon="map" />
            <MetricCard label="Exibição autônoma ativa" value={resumo.ativos.toLocaleString('pt-BR')} icon="play_circle" />
            <MetricCard label="Exibição autônoma inativa" value={resumo.inativos.toLocaleString('pt-BR')} icon="pause_circle" />
            <MetricCard label="Somente em jornadas" value={resumo.somente_jornada.toLocaleString('pt-BR')} icon="route" />
          </div>

          <div className="flex flex-col gap-3 px-5 py-3 border-b border-outline-variant/30 bg-surface-container-lowest xl:flex-row xl:items-center xl:justify-between">
            <div>
              <p className="flex items-center gap-1.5 text-label-md font-bold uppercase tracking-wide text-on-surface-variant">
                <span className="material-symbols-outlined text-[16px] text-primary">list_alt</span>
                Localizados
              </p>
              <p className="text-label-md text-outline">
                {totalFiltrado.toLocaleString('pt-BR')} de {resumo.total.toLocaleString('pt-BR')} tour{resumo.total === 1 ? '' : 's'}
              </p>
            </div>

            <div className="flex items-center gap-2 xl:justify-end">
              {buscaAberta ? (
                <div className="relative w-full min-w-[220px] xl:w-80">
                  <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-outline">search</span>
                  <input
                    autoFocus
                    value={busca}
                    onChange={e => digitarBusca(e.target.value)}
                    placeholder="Filtrar por título ou sistema..."
                    className="h-9 w-full rounded-xl border border-outline-variant bg-surface-bright pl-9 pr-9 text-body-md focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <button
                    type="button"
                    onClick={limparBusca}
                    aria-label="Limpar busca"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-outline transition-colors hover:text-on-surface"
                  >
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                </div>
              ) : busca ? (
                <button
                  type="button"
                  onClick={() => { setBuscaAberta(true); setColunasAberto(false); setFiltrosAberto(false) }}
                  className="inline-flex h-9 max-w-[260px] items-center gap-2 rounded-xl border border-outline-variant bg-surface-bright px-3 text-label-md font-bold text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[18px]">search</span>
                  <span className="truncate">{busca}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => { setBuscaAberta(true); setColunasAberto(false); setFiltrosAberto(false) }}
                  aria-label="Buscar tour"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-outline-variant bg-surface-bright text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[20px]">search</span>
                </button>
              )}

              <div className="relative" ref={colunasRef}>
                <button
                  type="button"
                  onClick={() => { setColunasAberto(v => !v); setBuscaAberta(false); setFiltrosAberto(false) }}
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-outline-variant bg-surface-bright px-3 text-label-md font-bold text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[18px]">view_column</span>
                  Colunas
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{totalColunasSelecionadas}</span>
                </button>
                {colunasAberto && (
                  <div className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest shadow-xl">
                    <div className="border-b border-outline-variant/30 px-4 py-3"><p className="text-label-md font-bold text-on-surface">Colunas visíveis</p></div>
                    <div className="p-2">
                      <button type="button" onClick={() => setColunasVisiveis(COLUNAS_INICIAIS)} className="mb-1 flex w-full items-center justify-between rounded-xl px-3 py-2 text-body-md font-bold text-primary transition-colors hover:bg-primary-fixed">
                        Mostrar todas
                        <span className="material-symbols-outlined text-[16px]">select_all</span>
                      </button>
                      {TABLE_COLUMNS.map(col => (
                        <label key={col.key} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-body-md text-on-surface transition-colors hover:bg-surface-container-low">
                          <input type="checkbox" checked={colunasVisiveis[col.key]} disabled={col.key === 'tour'} onChange={() => alternarColuna(col.key)} className="h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary" />
                          <span className={col.key === 'tour' ? 'text-on-surface-variant' : ''}>{col.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="relative" ref={filtrosRef}>
                <button
                  type="button"
                  onClick={() => { setFiltrosAberto(v => !v); setColunasAberto(false); setBuscaAberta(false) }}
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-outline-variant bg-surface-bright px-3 text-label-md font-bold text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[18px]">filter_list</span>
                  Filtros
                  {totalFiltrosAtivos > 0 && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{totalFiltrosAtivos}</span>}
                </button>
                {filtrosAberto && (
                  <div className="absolute right-0 z-[80] mt-2 max-h-[min(32rem,calc(100vh-8rem))] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-outline-variant bg-surface-container-lowest shadow-xl">
                    <div className="flex items-center justify-between gap-3 border-b border-outline-variant/30 px-4 py-3">
                      <p className="text-label-md font-bold text-on-surface">Filtrar tours</p>
                      {totalFiltrosAtivos > 0 && <button type="button" onClick={clearFilters} className="text-label-md font-bold text-primary hover:underline">Limpar</button>}
                    </div>
                    <div className="grid grid-cols-1 gap-3 p-4">
                      <FilterSelect label="Exibição autônoma" value={filterAtivo} options={STATUS_FILTRO} onChange={value => mudarStatus(value as StatusFiltro)} />
                      <FilterSelect
                        label="Sistema"
                        value={filterSistema}
                        options={[{ value: '', label: 'Todos os sistemas' }, ...opcoesSistema.map(s => ({ value: s, label: s }))]}
                        onChange={mudarSistema}
                      />
                      <FilterSelect
                        label="Passos"
                        value={filterPassos}
                        options={[
                          { value: 'todos', label: 'Todos' },
                          { value: 'com', label: 'Com passos' },
                          { value: 'sem', label: 'Sem passos' },
                        ]}
                        onChange={value => mudarPassos(value as FiltroPassos)}
                      />
                      <FilterSelect label="Origem" value={filterOrigem} options={[{ value: '', label: 'Todas' }, { value: 'autonomo', label: 'Independente' }, { value: 'jornada', label: 'Jornada' }, { value: 'ambos', label: 'Ambos' }]} onChange={mudarOrigem} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {hasFilters && (
            <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-outline-variant/30 bg-surface-container-low/30">
              {busca && <FilterChip label={busca} onRemove={limparBusca} />}
              {filterSistema && <FilterChip label={filterSistema} onRemove={() => mudarSistema('')} />}
              {filterAtivo !== STATUS_FILTRO_PADRAO && (
                <FilterChip label={filterAtivo === 'ativos' ? 'Ativas' : filterAtivo === 'inativos' ? 'Inativas' : 'Somente em jornadas'} onRemove={() => mudarStatus(STATUS_FILTRO_PADRAO)} />
              )}
              {filterPassos !== 'todos' && (
                <FilterChip label={filterPassos === 'com' ? 'Com passos' : 'Sem passos'} onRemove={() => mudarPassos('todos')} />
              )}
              {filterOrigem && <FilterChip label={filterOrigem === 'autonomo' ? 'Independente' : filterOrigem === 'jornada' ? 'Jornada' : 'Ambos'} onRemove={() => mudarOrigem('')} />}
              <button type="button" onClick={clearFilters} className="ml-auto text-label-md font-bold text-on-surface-variant transition-colors hover:text-error">
                Limpar filtros
              </button>
            </div>
          )}

          {error && (
            <p className="px-5 py-3 text-label-md text-error flex items-center gap-1.5 border-b border-outline-variant/30">
              <span className="material-symbols-outlined text-[16px]">error</span>
              {error}
              <button type="button" onClick={recarregar} className="ml-auto font-bold underline">Tentar novamente</button>
            </p>
          )}

          <div className={loading ? 'opacity-50 pointer-events-none transition-opacity' : 'transition-opacity'}>
          {items.length === 0 ? (
            <EmptyState
              icon="map"
              title={resumo.total === 0 ? 'Nenhum tour guiado criado ainda' : 'Nenhum tour encontrado'}
              description={resumo.total === 0 ? 'Crie o primeiro tour para guiar seus usuários pela aplicação.' : 'Ajuste os filtros para ver outros tours.'}
              action={
                resumo.total === 0 && podeEscrever ? (
                  <button
                    onClick={() => abrir('/tours/novo')}
                    className="px-6 py-2.5 bg-primary text-on-primary rounded-xl font-bold text-label-md"
                  >
                    Novo Tour Guiado
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop (>= xl): tabela. Com a sidebar aberta (248px), lg (1024px) só
                  sobra ~776px de conteúdo — estreito demais para 6 colunas + ações,
                  cortando a coluna de Ações. xl (1280px) garante ~1032px de conteúdo,
                  e overflow-x-auto é a rede de segurança para telas ainda mais
                  apertadas (não deixa as ações serem cortadas, rola em vez disso). */}
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-container-low/50 border-b border-outline-variant/40">
                      {TABLE_COLUMNS.filter(col => colunasVisiveis[col.key]).map(col => {
                        const active = sort?.key === col.sortKey
                        const align = col.key === 'acoes' ? ' text-right' : col.key === 'status' || col.key === 'uso' || col.key === 'passos' ? ' text-center' : ''
                        return (
                          <th key={col.key} className={`px-3 py-3 text-[11px] text-on-surface-variant font-bold uppercase tracking-wide${align}`}>
                            {col.sortKey ? (
                              <button type="button" onClick={() => ordenarPor(col.sortKey!)} className="inline-flex items-center gap-1 rounded-lg transition-colors hover:text-primary">
                                {col.label}
                                <span className={`material-symbols-outlined text-[14px] leading-none transition-opacity ${active ? 'opacity-100' : 'opacity-35'}`}>
                                  {active && sort.direction === 'desc' ? 'keyboard_arrow_down' : 'keyboard_arrow_up'}
                                </span>
                              </button>
                            ) : col.label}
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {items.map(tour => (
                      <tr key={tour.id} className="group transition-colors hover:bg-surface-container-low/60">
                        {colunasVisiveis.tour && <td className="px-3 py-4 align-middle">
                          <div className="max-w-[220px] break-words 2xl:max-w-[360px]">
                          {podeEscrever ? (
                            <button
                              onClick={() => abrir(`/tours/${tour.id}/editar`)}
                              className="text-body-md font-bold text-on-surface hover:text-primary transition-colors text-left"
                            >
                              {tour.titulo}
                            </button>
                          ) : (
                            <span className="text-body-md font-bold text-on-surface">{tour.titulo}</span>
                          )}
                          {tour.descricao && (
                            <p className="text-label-sm text-on-surface-variant truncate">{tour.descricao}</p>
                          )}
                          </div>
                        </td>}
                        {colunasVisiveis.sistema && <td className="px-3 py-4 align-middle">
                          <p className="max-w-[160px] break-words text-body-md font-semibold text-on-surface 2xl:max-w-[220px]">{tour.sistema}</p>
                          <p className="mt-0.5 max-w-[160px] truncate text-[12px] text-on-surface-variant 2xl:max-w-[220px]" title={destinoTour(tour)}>{destinoTour(tour)}</p>
                        </td>}
                        {colunasVisiveis.status && <td className="px-3 py-4 align-middle text-center whitespace-nowrap">
                          <StatusControl tour={tour} podeEscrever={podeEscrever} alternando={alternandoId === tour.id} bloqueado={alternandoId !== null} onChange={ativo => alternarAtivo(tour, ativo)} />
                        </td>}
                        {colunasVisiveis.uso && <td className="px-3 py-4 align-middle text-center">
                          <UsoBadge tour={tour} />
                        </td>}
                        {colunasVisiveis.passos && <td className="px-3 py-4 align-middle text-body-md font-bold text-center text-on-surface whitespace-nowrap">
                          {tour._count?.passos ?? tour.passos?.length ?? 0} passo(s)
                        </td>}
                        {colunasVisiveis.acoes && <td className="px-3 py-4 align-middle whitespace-nowrap">
                          <div className="flex items-center justify-end opacity-70 group-hover:opacity-100 transition-opacity">
                            <TourActions
                              compacto
                              tour={tour}
                              abrir={abrir}
                              duplicandoId={duplicandoId}
                              onDuplicar={duplicarTour}
                              exportandoId={exportandoId}
                              onExportar={exportarTour}
                              removendoId={removendoId}
                              onRemover={prepararRemocao}
                              consultandoImpactoId={consultandoImpactoId}
                              podeEscrever={podeEscrever}
                              podeExcluir={podeExcluirOuImportar}
                            />
                          </div>
                        </td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Abaixo de xl (mobile, tablet e telas menores com sidebar aberta): cards */}
              <div className="xl:hidden divide-y divide-outline-variant/20">
                {items.map(tour => (
                  <div key={tour.id} className="p-4">
                    <div className="flex items-start justify-between gap-3 mb-1.5">
                      {podeEscrever ? (
                        <button
                          onClick={() => abrir(`/tours/${tour.id}/editar`)}
                          className="text-body-md font-bold text-on-surface hover:text-primary transition-colors text-left min-w-0 truncate"
                        >
                          {tour.titulo}
                        </button>
                      ) : (
                        <span className="text-body-md font-bold text-on-surface min-w-0 truncate">{tour.titulo}</span>
                      )}
                    </div>
                    {tour.descricao && (
                      <p className="text-label-sm text-on-surface-variant line-clamp-2 mb-2">{tour.descricao}</p>
                    )}
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 text-label-sm text-on-surface-variant">
                        <UsoBadge tour={tour} />
                        <span>{tour.sistema}</span>
                        <span>· {tour._count?.passos ?? tour.passos?.length ?? 0} passo(s)</span>
                      </div>
                      <StatusControl tour={tour} podeEscrever={podeEscrever} alternando={alternandoId === tour.id} bloqueado={alternandoId !== null} onChange={ativo => alternarAtivo(tour, ativo)} compact />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <div className="flex items-center gap-1 shrink-0">
                        <TourActions
                          tour={tour}
                          abrir={abrir}
                          duplicandoId={duplicandoId}
                          onDuplicar={duplicarTour}
                          exportandoId={exportandoId}
                          onExportar={exportarTour}
                          removendoId={removendoId}
                          onRemover={prepararRemocao}
                          consultandoImpactoId={consultandoImpactoId}
                          podeEscrever={podeEscrever}
                          podeExcluir={podeExcluirOuImportar}
                          size="lg"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <Pagination page={page} total={totalFiltrado} perPage={perPageAtual} onChange={mudarPagina} />
            </>
          )}
          </div>
        </div>
      </section>

      {modalImportarAberto && podeExcluirOuImportar && (
        <ImportarTourModal
          onClose={() => { setModalImportarAberto(false); setImportarViaGravador(false) }}
          onImportar={iniciarImportacao}
          avisoColar={importarViaGravador}
        />
      )}

      {tourRemover && (
        <ConfirmDialog
          title={`Remover "${tourRemover.titulo}"?`}
          description={dependenciasRemocao.length > 0
            ? `Esta ação removerá o Tour e deixará ${dependenciasRemocao.length} etapa(s), em ${new Set(dependenciasRemocao.map(item => item.jornada_id)).size} Jornada(s), sem Tour vinculado: ${dependenciasRemocao.map(item => `${item.jornada_titulo} / ${item.bloco_titulo} / ${item.etapa_titulo}`).join('; ')}.`
            : 'Esta ação não poderá ser desfeita. O Tour e seus passos serão removidos permanentemente. Nenhuma Jornada será afetada.'}
          confirmLabel="Remover tour"
          variant="danger"
          loading={removendoId === tourRemover.id}
          onConfirm={removerTour}
          onCancel={() => { setTourRemover(null); setDependenciasRemocao([]) }}
        />
      )}
    </div>
  )
}

function destinoTour(tour: TourGuiado): string {
  if (!tour.permite_autonomo) return 'Execução por jornada'
  if (tour.modo_identificacao === 'data_cy') return tour.data_cy ? `Elemento: ${tour.data_cy}` : 'Elemento não configurado'
  if (tour.modo_identificacao === 'url_contem') return tour.url_contem ? `URL contém: ${tour.url_contem}` : 'URL não configurada'
  return tour.tela ? `Tela: ${tour.tela}` : 'Tela não configurada'
}

function UsoBadge({ tour }: { tour: TourGuiado }) {
  const texto = tour.permite_autonomo && tour.permite_jornada
    ? 'Autônomo + Jornada'
    : tour.permite_jornada ? 'Somente Jornada' : 'Somente autônomo'
  return (
    <span className="inline-flex rounded-full border border-outline-variant/60 bg-surface-container-low px-2.5 py-1 text-[11px] font-bold text-on-surface-variant">
      {texto}
    </span>
  )
}

function StatusControl({ tour, podeEscrever, alternando, bloqueado, onChange, compact = false }: {
  tour: TourGuiado
  podeEscrever: boolean
  alternando: boolean
  bloqueado: boolean
  onChange: (ativo: boolean) => void
  compact?: boolean
}) {
  if (!tour.permite_autonomo) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-outline" title="Este tour não permite execução autônoma">
        <span className="h-2 w-2 rounded-full bg-outline-variant" />
        Não configurada
      </span>
    )
  }
  if (!podeEscrever) return <StatusBadge ativo={tour.ativo} />

  return (
    <div className={`flex items-center ${compact ? 'justify-end' : 'justify-center'} gap-1`}>
      <ToggleSwitch
        checked={tour.ativo}
        onChange={onChange}
        disabled={bloqueado}
        ariaLabel={`${tour.ativo ? 'Desativar' : 'Ativar'} exibição autônoma de ${tour.titulo}`}
      />
      <span className={`min-w-[52px] text-left text-[12px] font-bold ${tour.ativo ? 'text-tertiary' : 'text-on-surface-variant'}`}>
        {alternando ? 'Salvando' : tour.ativo ? 'Ligada' : 'Desligada'}
      </span>
    </div>
  )
}

function StatusBadge({ ativo }: { ativo: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-label-md font-bold ${ativo ? 'text-tertiary' : 'text-on-surface-variant'}`}>
      <span className={`h-2 w-2 rounded-full ${ativo ? 'bg-tertiary' : 'bg-outline'}`} />
      {ativo ? 'Ligada' : 'Desligada'}
    </span>
  )
}

function TourActions({
  tour, abrir, duplicandoId, onDuplicar, exportandoId, onExportar, removendoId, onRemover, consultandoImpactoId, podeEscrever, podeExcluir, size = 'md', compacto = false,
}: {
  tour: TourGuiado
  abrir: (to: string) => void
  duplicandoId: string | null
  onDuplicar: (tour: TourGuiado) => void
  exportandoId: string | null
  onExportar: (tour: TourGuiado) => void
  removendoId: string | null
  onRemover: (tour: TourGuiado) => void
  consultandoImpactoId: string | null
  podeEscrever: boolean
  podeExcluir: boolean
  size?: 'md' | 'lg'
  // Tabela: só Dashboard e Editar visíveis; o restante vai para o menu.
  compacto?: boolean
}) {
  const btnPad = size === 'lg' ? 'h-11 w-11 shrink-0' : 'h-10 w-10 shrink-0'
  const btnCls = `${btnPad} inline-flex items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high transition-colors`
  return (
    <>
      {!compacto && (
        <Tooltip label={podeEscrever ? 'Testar tour' : 'Ver resumo'}>
          <button onClick={() => abrir(`/tours/${tour.id}/preview`)} aria-label={`${podeEscrever ? 'Testar tour' : 'Ver resumo de'} ${tour.titulo}`} className={`${btnPad} inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-primary hover:bg-primary-fixed transition-colors`}>
            <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>{podeEscrever ? 'play_circle' : 'visibility'}</span>
          </button>
        </Tooltip>
      )}
      <Tooltip label="Ver dashboard">
        <button onClick={() => abrir(`/tours/${tour.id}/dashboard`)} aria-label={`Abrir dashboard de ${tour.titulo}`} className={`${btnPad} inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-secondary hover:bg-secondary-fixed transition-colors`}>
          <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>query_stats</span>
        </button>
      </Tooltip>
      {podeEscrever && (
        <Tooltip label="Editar">
          <button onClick={() => abrir(`/tours/${tour.id}/editar`)} aria-label={`Editar ${tour.titulo}`} className={btnCls}>
            <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>edit</span>
          </button>
        </Tooltip>
      )}
      {compacto ? (
        <MenuAcoes
          ariaLabel={`Mais ações de ${tour.titulo}`}
          itens={[
            { label: podeEscrever ? 'Testar tour' : 'Ver resumo', icon: podeEscrever ? 'play_circle' : 'visibility', onSelect: () => abrir(`/tours/${tour.id}/preview`) },
            ...(podeEscrever ? [{ label: 'Duplicar', icon: 'content_copy', disabled: duplicandoId === tour.id, carregando: duplicandoId === tour.id, onSelect: () => onDuplicar(tour) }] : []),
            { label: 'Exportar JSON', icon: 'download', disabled: exportandoId === tour.id, carregando: exportandoId === tour.id, onSelect: () => onExportar(tour) },
            ...(podeExcluir ? [{
              label: 'Remover',
              icon: 'delete',
              perigo: true,
              disabled: removendoId === tour.id || consultandoImpactoId === tour.id,
              carregando: removendoId === tour.id || consultandoImpactoId === tour.id,
              onSelect: () => onRemover(tour),
            }] : []),
          ]}
        />
      ) : (<>
      {podeEscrever && (
        <Tooltip label="Duplicar">
          <button onClick={() => onDuplicar(tour)} disabled={duplicandoId === tour.id} aria-label={`Duplicar ${tour.titulo}`} className={`${btnCls} disabled:opacity-40`}>
            <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${duplicandoId === tour.id ? 'animate-spin' : ''}`}>
              {duplicandoId === tour.id ? 'progress_activity' : 'content_copy'}
            </span>
          </button>
        </Tooltip>
      )}
      <Tooltip label="Exportar JSON">
        <button onClick={() => onExportar(tour)} disabled={exportandoId === tour.id} aria-label={`Exportar JSON de ${tour.titulo}`} className={`${btnCls} disabled:opacity-40`}>
          <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${exportandoId === tour.id ? 'animate-spin' : ''}`}>
            {exportandoId === tour.id ? 'progress_activity' : 'download'}
          </span>
        </button>
      </Tooltip>
      {podeExcluir && (
        <Tooltip label="Remover">
          <button
            onClick={() => onRemover(tour)}
            disabled={removendoId === tour.id || consultandoImpactoId === tour.id}
            aria-label={`Remover ${tour.titulo}`}
            className={`${btnPad} inline-flex items-center justify-center rounded-full text-error hover:bg-error-container transition-colors disabled:opacity-40`}
          >
            <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${removendoId === tour.id || consultandoImpactoId === tour.id ? 'animate-spin' : ''}`}>
              {removendoId === tour.id || consultandoImpactoId === tour.id ? 'progress_activity' : 'delete'}
            </span>
          </button>
        </Tooltip>
      )}
      </>)}
    </>
  )
}

function ImportarTourModal({ onClose, onImportar, avisoColar = false }: {
  onClose: () => void
  onImportar: () => (tour: TourGuiado) => void
  // true quando aberto via /tours?importarJson=1 (botão "Copiar e abrir
  // importação" do Gravador de Fluxo) — o JSON já foi copiado lá, então só
  // orienta o usuário a colar e foca o campo de texto pra facilitar.
  avisoColar?: boolean
}) {
  const [texto, setTexto] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [colarAviso, setColarAviso] = useState<string | null>(null)
  const [colarStatus, setColarStatus] = useState<'idle' | 'colado'>('idle')
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const colarTimer = useRef<number | null>(null)

  useEffect(() => {
    if (avisoColar) textareaRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => {
    if (colarTimer.current) window.clearTimeout(colarTimer.current)
  }, [])

  // "Colar JSON": só lê a área de transferência e preenche o textarea — nunca
  // importa sozinho (o botão "Importar" continua exigindo clique manual, com
  // a mesma validação de sempre). Nada é salvo em localStorage/sessionStorage
  // nem enviado a lugar nenhum além do próprio campo de texto local.
  const colarJson = async () => {
    setColarAviso(null)
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      setColarAviso('Não foi possível acessar a área de transferência. Use Ctrl+V para colar manualmente.')
      return
    }
    try {
      const conteudo = await navigator.clipboard.readText()
      if (!conteudo.trim()) {
        setColarAviso('A área de transferência está vazia.')
        return
      }
      setTexto(conteudo)
      setErro(null)
      textareaRef.current?.focus()
      setColarStatus('colado')
      if (colarTimer.current) window.clearTimeout(colarTimer.current)
      colarTimer.current = window.setTimeout(() => setColarStatus('idle'), 1600)
    } catch {
      setColarAviso('Não foi possível acessar a área de transferência. Use Ctrl+V para colar manualmente.')
    }
  }

  // Validação básica no cliente antes de gastar uma chamada de API — o
  // backend revalida tudo de novo (mesma validarPassos usada em criar/editar).
  const validarFormatoBasico = (json: unknown): string | null => {
    if (!json || typeof json !== 'object') return 'JSON inválido.'
    const obj = json as Record<string, unknown>
    const tour = (obj.tour && typeof obj.tour === 'object') ? (obj.tour as Record<string, unknown>) : obj
    if (!tour.titulo || typeof tour.titulo !== 'string') return 'Campo "titulo" ausente ou inválido.'
    if (!tour.sistema || typeof tour.sistema !== 'string') return 'Campo "sistema" ausente ou inválido.'
    const passos = tour.passos_v3 ?? tour.passos
    if (!Array.isArray(passos) || passos.length === 0) return 'O tour precisa ter ao menos um passo em "passos".'
    return null
  }

  const importar = async () => {
    setErro(null)
    let json: unknown
    try {
      json = JSON.parse(texto)
    } catch {
      setErro('JSON malformado. Confira se colou o conteúdo completo.')
      return
    }
    const erroFormato = validarFormatoBasico(json)
    if (erroFormato) {
      setErro(erroFormato)
      return
    }
    setEnviando(true)
    const concluir = onImportar()
    try {
      const tour = await post<TourGuiado>('/tours/importar?nav=2', json)
      concluir(tour)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível importar o tour. Tente novamente.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="bg-surface-container-lowest rounded-xl border border-outline-variant shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-outline-variant/30 shrink-0">
          <h3 className="text-title-lg font-bold text-on-surface">Importar tour (JSON)</h3>
          <button onClick={onClose} title="Fechar" aria-label="Fechar" className="p-1 text-outline hover:text-on-surface transition-colors">
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          {avisoColar && (
            <div className="p-2.5 bg-tertiary/10 text-tertiary rounded-lg text-label-sm flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px]">content_paste</span>
                Cole abaixo para criar um tour. Se começou pelo editor, volte àquela aba e use “Colar passos gravados”.
              </span>
              <button
                type="button"
                onClick={colarJson}
                className="shrink-0 flex items-center gap-1 px-3 py-1.5 bg-surface-bright border border-tertiary/30 text-tertiary rounded-lg text-label-sm font-bold hover:bg-tertiary/10 transition-colors"
              >
                <span className="material-symbols-outlined text-[15px]">{colarStatus === 'colado' ? 'check' : 'content_paste_go'}</span>
                {colarStatus === 'colado' ? 'Colado!' : 'Colar JSON'}
              </button>
            </div>
          )}
          {colarAviso && (
            <div className="p-2.5 bg-surface-container-low text-on-surface-variant rounded-lg text-label-sm flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]">info</span>
              {colarAviso}
            </div>
          )}
          <p className="text-label-md text-on-surface-variant">
            Cole o JSON exportado de outro tour. O tour será criado com novo id e slug e com a exibição autônoma inativa; revise título, descrição e seletores antes de ativar. Já pode ser usado como etapa de uma jornada.
          </p>
          <textarea
            ref={textareaRef}
            value={texto}
            onChange={e => setTexto(e.target.value)}
            rows={10}
            placeholder={'{\n  "formato": "userpulse.tour.v1",\n  "tour": { "titulo": "...", "sistema": "...", "passos": [...] }\n}'}
            className="w-full bg-surface-bright border border-outline-variant rounded-lg px-3 py-2.5 text-[12px] font-mono focus:outline-none focus:ring-2 focus:ring-primary resize-none"
          />
          {erro && (
            <div className="p-3 bg-error-container text-on-error-container rounded-xl text-body-sm flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]">error</span>
              {erro}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-outline-variant/30 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-outline-variant rounded-xl text-label-md text-on-surface-variant hover:bg-surface-container-low transition-all"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={importar}
            disabled={!texto.trim() || enviando}
            className="px-4 py-2 bg-primary text-on-primary rounded-xl text-label-md font-bold shadow-md hover:opacity-90 transition-all disabled:opacity-50"
          >
            {enviando ? 'Importando…' : 'Importar'}
          </button>
        </div>
      </div>
    </div>
  )
}
