import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { get, post, put } from '../../services/api'
import { useAcaoStatusCampanha } from './useAcaoStatusCampanha'
import { ConferenciasPendentes } from './ConferenciasPendentes'
import type { AcaoStatus } from './publicacao'
import type { Campanha, CampanhaListaPaginada, StatusCampanha } from '../../types'
import { getStatus, rotaEditarCampanha } from '../../utils/campanha'
import { useAuth } from '../../hooks/useAuth'
import { useMemoriaLista } from '../../hooks/useMemoriaLista'
import { podeGerenciarModulo } from '../../utils/permissions'
import { limiteTrial } from '../../utils/limiteTrial'
import { TypeBadge } from '../../components/ui/TypeBadge'
import { Pagination } from '../../components/ui/Pagination'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { Button } from '../../components/ui/Button'
import { ListPageHeader } from '../../components/ui/PageHeader'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Tooltip } from '../../components/ui/Tooltip'
import { TooltipIconButton } from '../../components/ui/TooltipIconButton'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { CampanhaQuickView } from './CampanhaQuickView'
import { ReordenarPrioridade } from './ReordenarPrioridade'
import { agruparCampanhasConcorrentes } from './grupoConcorrente'
import { mesclarStatus } from './versaoCampanha'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import {
  AVISO_ACESSO_ALTERADO, ERRO_INCERTO, descricaoPublicacao, inicioAgendado, mensagemErroPublicacao, podeConfirmarPublicacao,
} from './publicacao'
import { escopoListas } from '../../utils/memoriaListas'
import { mensagemLeituraApi } from '../../utils/erroApi'
import { avaliarFalhaCadastro, montarTentativa, registroDuplicacoes, type Duplicacao, type TentativaCadastro } from '../../utils/cadastroCampanha'

const PER_PAGE = 10
const BUSCA_DEBOUNCE_MS = 300

type SortKey = 'campanha' | 'tipo' | 'sistema' | 'status' | 'respostas'
type SortDirection = 'asc' | 'desc'
type ColumnKey = SortKey | 'acoes'
type FiltroStatus = 'todas' | StatusCampanha
type FiltroRespostas = 'todas' | 'com' | 'sem'
const FILTRO_STATUS_PADRAO: FiltroStatus = 'ativa'
const LISTA_PADRAO = {
  busca: '',
  status: FILTRO_STATUS_PADRAO as FiltroStatus,
  tipo: '',
  sistema: '',
  respostas: 'todas' as FiltroRespostas,
  sort: null as { key: SortKey; direction: SortDirection } | null,
  page: 1,
}

const TIPOS = ['comunicado', 'melhoria', 'pesquisa']
const STATUS_FILTRO: Array<{ value: FiltroStatus; label: string }> = [
  { value: 'todas', label: 'Todas' },
  { value: 'rascunho', label: 'Rascunhos' },
  { value: 'ativa', label: 'Ativas' },
  { value: 'inativa', label: 'Inativas' },
  { value: 'agendada', label: 'Agendadas' },
  { value: 'encerrada', label: 'Encerradas' },
]

const TABLE_COLUMNS: Array<{ label: string; key: ColumnKey; sortKey: SortKey | null }> = [
  { label: 'Campanha', key: 'campanha', sortKey: 'campanha' },
  { label: 'Tipo', key: 'tipo', sortKey: 'tipo' },
  { label: 'Sistema / Tela', key: 'sistema', sortKey: 'sistema' },
  { label: 'Status', key: 'status', sortKey: 'status' },
  { label: 'Respostas', key: 'respostas', sortKey: 'respostas' },
  { label: 'Ações', key: 'acoes', sortKey: null },
]

const COLUNAS_INICIAIS: Record<ColumnKey, boolean> = {
  campanha: true,
  tipo: true,
  sistema: true,
  status: true,
  respostas: true,
  acoes: true,
}

const gruposDe = (lista: Campanha[]) => agruparCampanhasConcorrentes(lista.filter(c => getStatus(c) === 'ativa'))

function MetricCard({ label, value, icon }: { label: string; value: string | number; icon: string }) {
  return (
    <div className="rounded-3xl border border-outline-variant bg-surface px-6 py-5">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary">
          <span className="material-symbols-outlined text-[16px]">{icon}</span>
        </span>
        <p className="text-label-md font-bold text-on-surface-variant">{label}</p>
      </div>
      <p className="mt-3 text-headline-md font-semibold leading-none text-on-surface">{value}</p>
    </div>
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

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#ced0d4] bg-white px-2.5 py-1 text-label-md font-bold text-on-surface">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remover filtro ${label}`} className="rounded-full p-0.5 transition-colors hover:text-error">
        <span className="material-symbols-outlined text-[14px] leading-none">close</span>
      </button>
    </span>
  )
}

// Card de campanha para telas mobile (< md) — substitui a linha da tabela,
// que fica ilegível e com ações apertadas em telas estreitas.
function CampanhaCard({
  c, status, active, duplicating, navigate, onOpen, onDuplicar, onInativar, onAtivar, onEncerrar, podeEscrever,
}: {
  c: Campanha
  status: StatusCampanha
  active: boolean
  duplicating: boolean
  navigate: (to: string) => void
  onOpen: (c: Campanha) => void
  onDuplicar: (c: Campanha) => void
  onInativar: (id: string) => void
  onAtivar: (id: string) => void
  onEncerrar: (id: string) => void
  podeEscrever: boolean
}) {
  const actionBtn = 'flex flex-col items-center justify-center gap-0.5 py-2 rounded-xl active:scale-95 transition-all'
  return (
    <div
      onClick={() => onOpen(c)}
      className={`p-4 cursor-pointer transition-colors ${c.status !== 'ATIVA' ? 'opacity-60' : ''} ${
        active ? 'bg-primary-fixed/60' : 'hover:bg-surface-container-low/60'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-body-md font-bold text-on-surface truncate">{c.nome_interno}</p>
          {(c.prioridade ?? 0) > 0 && (
            <Tooltip label={`Prioridade ${c.prioridade}`}>
              <span role="img" aria-label={`Prioridade ${c.prioridade}`} className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full border border-primary/20 bg-primary/5 px-1.5 text-[10px] font-bold leading-none text-primary">
                <span className="material-symbols-outlined text-[11px] leading-none">arrow_upward</span>
                {c.prioridade}
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
        <TypeBadge tipo={c.tipo} />
      </div>

      <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-3 pt-3 border-t border-outline-variant/20 text-[12px]">
        <StatusBadge status={status} dataInicio={c.data_inicio} />
        <span className="inline-flex items-center gap-1 text-on-surface-variant">
          <span className="material-symbols-outlined text-[14px]">forum</span>
          {(c._count?.feedbacks ?? 0).toLocaleString('pt-BR')}
        </span>
      </div>

      <div onClick={e => e.stopPropagation()} className="flex flex-wrap gap-1 mt-3 pt-3 border-t border-outline-variant/20 [&>button]:flex-1 [&>button]:min-w-[64px]">
        <button
          onClick={() => navigate(`/campanhas/${c.id}/preview`)}
          aria-label={`Abrir prévia e teste de elegibilidade de ${c.nome_interno}`}
          title="Prévia e teste de elegibilidade"
          className={`${actionBtn} text-on-surface-variant hover:text-primary hover:bg-primary-fixed`}
        >
          <span className="material-symbols-outlined text-[20px]">visibility</span>
          <span className="text-[9px] font-semibold leading-none">Prévia e teste</span>
        </button>
        <button
          onClick={() => navigate(`/campanhas/${c.id}/dashboard`)}
          aria-label={`Abrir dashboard de ${c.nome_interno}`}
          className={`${actionBtn} text-on-surface-variant hover:text-secondary hover:bg-secondary-fixed`}
        >
          <span className="material-symbols-outlined text-[20px]">query_stats</span>
          <span className="text-[9px] font-semibold leading-none">Métricas</span>
        </button>
        {podeEscrever && (
          <button
            onClick={() => navigate(rotaEditarCampanha(c))}
            aria-label={`Editar ${c.nome_interno}`}
            className={`${actionBtn} text-on-surface-variant hover:text-primary hover:bg-surface-container-high`}
          >
            <span className="material-symbols-outlined text-[20px]">edit</span>
            <span className="text-[9px] font-semibold leading-none">Editar</span>
          </button>
        )}
        {podeEscrever && (
          <button
            onClick={() => onDuplicar(c)}
            disabled={duplicating}
            aria-label={`Duplicar ${c.nome_interno}`}
            className={`${actionBtn} text-on-surface-variant hover:text-primary hover:bg-surface-container-high disabled:opacity-40`}
          >
            <span className={`material-symbols-outlined text-[20px] ${duplicating ? 'animate-spin' : ''}`}>{duplicating ? 'progress_activity' : 'content_copy'}</span>
            <span className="text-[9px] font-semibold leading-none">Duplicar</span>
          </button>
        )}
        {podeEscrever && (
          c.status === 'RASCUNHO' ? (
            <button
              onClick={() => onAtivar(c.id)}
              aria-label={`Publicar ${c.nome_interno}`}
              className={`${actionBtn} text-on-surface-variant hover:text-tertiary hover:bg-tertiary/10`}
            >
              <span className="material-symbols-outlined text-[20px]">publish</span>
              <span className="text-[9px] font-semibold leading-none">Publicar</span>
            </button>
          ) : c.status === 'ATIVA' ? (
            <>
              <button
                onClick={() => onInativar(c.id)}
                aria-label={`Desativar ${c.nome_interno}`}
                className={`${actionBtn} text-on-surface-variant hover:text-error hover:bg-error-container`}
              >
                <span className="material-symbols-outlined text-[20px]">block</span>
                <span className="text-[9px] font-semibold leading-none">Desativar</span>
              </button>
              {status === 'ativa' && (
                <button
                  onClick={() => onEncerrar(c.id)}
                  aria-label={`Encerrar ${c.nome_interno}`}
                  className={`${actionBtn} text-on-surface-variant hover:text-outline hover:bg-surface-container-high`}
                >
                  <span className="material-symbols-outlined text-[20px]">event_busy</span>
                  <span className="text-[9px] font-semibold leading-none">Encerrar</span>
                </button>
              )}
            </>
          ) : (
            <button
              onClick={() => onAtivar(c.id)}
              aria-label={`Reativar ${c.nome_interno}`}
              className={`${actionBtn} text-on-surface-variant hover:text-tertiary hover:bg-tertiary/10`}
            >
              <span className="material-symbols-outlined text-[20px]">check_circle</span>
              <span className="text-[9px] font-semibold leading-none">Reativar</span>
            </button>
          )
        )}
      </div>
    </div>
  )
}

export function CampanhasIndex() {
  const { user } = useAuth()
  // Fase 4 de permissões personalizadas (ver utils/permissions.ts) — VIEWER/
  // NENHUM só lê; esconder os botões aqui é só UX, o backend já bloqueia 403.
  const podeEscrever = podeGerenciarModulo(user, 'CAMPANHAS')
  const [resposta, setResposta] = useState<CampanhaListaPaginada | null>(null)
  const campanhas = resposta?.items ?? []
  const setCampanhas = (mudar: (itens: Campanha[]) => Campanha[]) =>
    setResposta(prev => prev && { ...prev, items: mudar(prev.items) })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lista, atualizarLista, origem] = useMemoriaLista('CAMPANHAS', LISTA_PADRAO)
  const { busca: buscaNome, status: filtroStatus, tipo: filtroTipo, sistema: filtroSistema, respostas: filtroRespostas, sort, page } = lista
  const setPage = (page: number) => atualizarLista({ page })
  const setBuscaNome = (busca: string) => atualizarLista({ busca })
  const setFiltroStatus = (status: FiltroStatus) => atualizarLista({ status })
  const setFiltroTipo = (tipo: string) => atualizarLista({ tipo })
  const setFiltroSistema = (sistema: string) => atualizarLista({ sistema })
  const setFiltroRespostas = (respostas: FiltroRespostas) => atualizarLista({ respostas })

  const [quickView, setQuickView] = useState<Campanha | null>(null)
  const duplicacoes = useSyncExternalStore(registroDuplicacoes.assinar, registroDuplicacoes.ler)
  const [avisoDuplicacao, setAvisoDuplicacao] = useState<string | null>(null)
  const [descarteDuplicacao, setDescarteDuplicacao] = useState<Duplicacao | null>(null)
  // Lista integral, buscada só ao reordenar: concorrentes podem estar em páginas diferentes.
  const [paraReordenar, setParaReordenar] = useState<Campanha[] | null>(null)
  const [preparandoReordenacao, setPreparandoReordenacao] = useState(false)
  const preparandoReordenacaoRef = useRef(false)
  const [buscaAberta, setBuscaAberta] = useState(false)
  const [colunasAberto, setColunasAberto] = useState(false)
  const [colunasVisiveis, setColunasVisiveis] = useState(COLUNAS_INICIAIS)
  const [filtrosAberto, setFiltrosAberto] = useState(false)
  const colunasRef = useRef<HTMLDivElement | null>(null)
  const filtrosRef = useRef<HTMLDivElement | null>(null)

  const [dialogoPublicacao, setDialogoPublicacao] = useState<{ campanha: Campanha; contexto: string } | null>(null)
  const [publicando, setPublicando] = useState(false)
  const [erroPublicacao, setErroPublicacao] = useState<string | null>(null)
  const [avisoPublicacao, setAvisoPublicacao] = useState<string | null>(null)
  const tentativaRef = useRef<{ contexto: string } | null>(null)
  const abertoEmRef = useRef(0)
  const { key: entrada } = useLocation()
  const identidade = `${user?.id}:${user?.tenant.id}:${entrada}`
  const contexto = `${escopoListas(user, 'CAMPANHAS')}:${podeEscrever}:${entrada}`
  const contextoRef = useRef(contexto)
  contextoRef.current = contexto
  // O diálogo só existe com permissão e no contexto em que foi aberto.
  const campanhaPublicar = podeEscrever && dialogoPublicacao?.contexto === contexto ? dialogoPublicacao.campanha : null
  const incertoRef = useRef(false)
  const identidadeRef = useRef(identidade)
  const conta = `${user?.id}:${user?.tenant.id}`
  const contaRef = useRef(conta)
  contaRef.current = conta
  // Conta de um envio sem resultado conhecido: até um GET posterior, a lista pode estar antiga.
  const listaSuspeitaRef = useRef<string | null>(null)
  const envioPendenteRef = useRef(false)
  const montadoRef = useRef(true)
  const cargaRef = useRef(0)
  // Uma confirmação por vez: os botões atrás do diálogo seguem alcançáveis por teclado.
  const confirmacaoAbertaRef = useRef(false)
  confirmacaoAbertaRef.current = Boolean(campanhaPublicar || paraReordenar || preparandoReordenacaoRef.current || descarteDuplicacao)
  const duplicacoesDaConta = duplicacoes.filter(d => d.conta === conta)
  const duplicandoId = duplicacoesDaConta.find(d => d.estado === 'enviando')?.origemId ?? null
  const duplicacoesPendentes = duplicacoesDaConta.filter(d => d.estado !== 'enviando')

  const carregandoRef = useRef(false)

  // Desativar e Encerrar (ver useAcaoStatusCampanha). Mescla só status e datas: `_count` fica.
  const acaoStatus = useAcaoStatusCampanha({
    rota: 'lista',
    podeEscrever,
    aplicar: (id, dados, origem) => {
      setCampanhas(prev => prev.map(c => (c.id === id ? mesclarStatus(c, dados, origem) : c)))
      setQuickView(prev => (prev?.id === id ? mesclarStatus(prev, dados, origem) : prev))
      // Filtro, ordem e contagens vêm do servidor: relê (e descarta um GET em voo).
      load(true)
    },
    aoConflito: (_id, mensagem) => {
      relerAposConflito()
      return `${mensagem} A lista será atualizada; confira antes de tentar de novo.`
    },
  })
  // A lista está antiga: descarta a prévia lateral e bloqueia escritas até um GET dar certo.
  const relerAposConflito = () => {
    listaSuspeitaRef.current = conta
    setQuickView(null)
    load()
  }
  const avisoLista = avisoPublicacao ?? acaoStatus.aviso?.texto

  // Mudou permissão, escopo, identidade ou entrada: fecha o diálogo (com ou sem envio)
  // e descarta as mensagens do contexto anterior.
  useEffect(() => {
    const mesmaIdentidade = identidadeRef.current === identidade
    identidadeRef.current = identidade
    tentativaRef.current = null
    setDialogoPublicacao(null)
    setPublicando(false)
    setErroPublicacao(null)
    setAvisoPublicacao(dialogoPublicacao && mesmaIdentidade && !podeEscrever ? AVISO_ACESSO_ALTERADO : null)
    // Resultado incerto já recebido: recarrega agora. Com envio pendente, recarrega quando ele terminar.
    if (listaSuspeitaRef.current === conta && !envioPendenteRef.current) {
      setQuickView(null)
      load()
    }
  }, [identidade, contexto])
  // Tela desmontada: resposta pendente é ignorada.
  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
      tentativaRef.current = null
    }
  }, [])

  const navigate = useNavigate()
  // Toda saída da listagem leva a referência dela, para o cadastro poder voltar ao mesmo estado.
  const abrir = (to: string) => navigate(to, origem)

  const parametros = new URLSearchParams({ page: String(page), pageSize: String(PER_PAGE), status: filtroStatus })
  if (buscaNome.trim()) parametros.set('busca', buscaNome.trim())
  if (filtroTipo) parametros.set('tipo', filtroTipo)
  if (filtroSistema) parametros.set('sistema', filtroSistema)
  if (filtroRespostas !== 'todas') parametros.set('respostas', filtroRespostas)
  if (sort) { parametros.set('sortKey', sort.key); parametros.set('sortDirection', sort.direction) }
  const consulta = parametros.toString()
  // Ref: respostas atrasadas chamam load() de um render antigo e devem usar os filtros atuais.
  const consultaRef = useRef(consulta)
  consultaRef.current = consulta
  const buscaAnteriorRef = useRef(buscaNome)

  const load = (silencioso = false) => {
    const carga = ++cargaRef.current
    // Só um GET iniciado sem envio pendente confirma a lista.
    const confirma = !envioPendenteRef.current
    carregandoRef.current = true
    if (!silencioso) setLoading(true)
    setError(null)
    get<CampanhaListaPaginada>(`/campanhas?${consultaRef.current}`)
      .then(dados => {
        if (carga !== cargaRef.current) return
        // Página além do fim (item desativado, lista menor no retorno): vai para a última.
        if (dados.page > dados.total_pages) { atualizarLista({ page: dados.total_pages }); return }
        setResposta(dados)
        if (confirma && !envioPendenteRef.current) listaSuspeitaRef.current = null
      })
      .catch(e => { if (carga === cargaRef.current) setError(mensagemLeituraApi(e, 'as campanhas')) })
      .finally(() => {
        if (carga !== cargaRef.current) return
        carregandoRef.current = false
        setLoading(false)
      })
  }

  useEffect(() => {
    const digitando = buscaAnteriorRef.current !== buscaNome
    buscaAnteriorRef.current = buscaNome
    // Invalida o GET anterior já na espera, para não exibir resultado de outro filtro.
    cargaRef.current++
    setLoading(true)
    const timer = window.setTimeout(() => load(), digitando ? BUSCA_DEBOUNCE_MS : 0)
    return () => window.clearTimeout(timer)
  }, [consulta])

  useEffect(() => {
    if (!colunasAberto) return
    const onMouseDown = (e: MouseEvent) => {
      if (colunasRef.current && !colunasRef.current.contains(e.target as Node)) setColunasAberto(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setColunasAberto(false)
    }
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltrosAberto(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filtrosAberto])

  const termoBusca = buscaNome.trim()
  const sistemas = resposta?.sistemas ?? []
  const totalFiltrado = resposta?.total ?? 0
  const resumo = resposta?.resumo ?? { total: 0, ativas: 0, respostas: 0, tem_concorrentes: false }
  const mediaRespostas = resumo.total > 0 ? resumo.respostas / resumo.total : 0
  // Fase 6E — resumo.total é o TOTAL cadastrado do tenant, sem filtros.
  const limiteCampanhas = limiteTrial(user?.tenant.plano, user?.tenant.plano?.limite_campanhas_ativas, resumo.total, 'campanha')
  const totalColunasSelecionadas = TABLE_COLUMNS.filter(col => colunasVisiveis[col.key]).length
  const totalFiltrosAtivos = [
    filtroStatus !== 'todas',
    Boolean(filtroTipo),
    Boolean(filtroSistema),
    filtroRespostas !== 'todas',
  ].filter(Boolean).length

  const ordenarPor = (key: SortKey) => {
    atualizarLista({ sort: { key, direction: sort?.key === key && sort.direction === 'asc' ? 'desc' : 'asc' }, page: 1 })
  }

  const abrirBusca = () => {
    setBuscaAberta(true)
    setColunasAberto(false)
  }

  const limparBusca = () => {
    setBuscaNome('')
    setBuscaAberta(false)
    setPage(1)
  }

  const alternarColuna = (key: ColumnKey) => {
    if (key === 'campanha') return
    setColunasVisiveis(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const mostrarTodasColunas = () => {
    setColunasVisiveis(COLUNAS_INICIAIS)
  }

  const limparFiltros = () => {
    setFiltroStatus('todas')
    setFiltroTipo('')
    setFiltroSistema('')
    setFiltroRespostas('todas')
    setPage(1)
  }

  // CONS-04A — só por clique. A entrada fica no registro até o sucesso, a recusa do primeiro envio ou o descarte.
  const enviarDuplicacao = async (origemId: string, nome: string, tentativa: TentativaCadastro) => {
    const dono = conta
    if (!podeEscrever || registroDuplicacoes.enviando(dono)) return
    const item = { conta: dono, origemId, nome, tentativa }
    registroDuplicacoes.gravar({ ...item, estado: 'enviando' })
    setAvisoDuplicacao(null)
    // Resposta atrasada de outra conta ou de uma listagem já fechada não navega nem mexe na tela.
    const vigente = () => montadoRef.current && contaRef.current === dono
    try {
      const copia = await post<Campanha>(`/campanhas/${origemId}/duplicar`, tentativa.corpo)
      registroDuplicacoes.remover(dono, origemId)
      if (!vigente()) return
      abrir(rotaEditarCampanha(copia))
    } catch (e) {
      const falha = avaliarFalhaCadastro(tentativa, e)
      if (falha.tentativa) {
        registroDuplicacoes.gravar({
          ...item,
          tentativa: falha.tentativa,
          estado: falha.tipo === 'conflito' ? 'conflito' : 'incerta',
          mensagem: falha.mensagem,
        })
      } else {
        registroDuplicacoes.remover(dono, origemId)
        if (vigente()) setAvisoDuplicacao(falha.mensagem)
      }
      // A cópia pode ter sido gravada: relê a lista (ela não identifica qual envio criou cada item).
      if (vigente() && falha.tipo !== 'recusa') load()
    }
  }

  const duplicarCampanha = (c: Campanha) => {
    if (registroDuplicacoes.buscar(conta, c.id)) {
      // Envio pendente desta origem: o ícone não reenvia nem gera chave nova.
      if (!registroDuplicacoes.enviando(conta)) setAvisoDuplicacao(`Há um envio sem confirmação para "${c.nome_interno}". Use o aviso acima da lista.`)
      return
    }
    enviarDuplicacao(c.id, c.nome_interno, montarTentativa({}))
  }

  // Publicação em voo ou sem resultado: nenhuma outra escrita até a lista ser relida.
  const publicacaoPendente = () => {
    // Nunca age sobre lista antiga: espera o envio anterior ou recarrega antes.
    if (envioPendenteRef.current) {
      setAvisoPublicacao('Há uma publicação anterior sem resposta. Aguarde e tente novamente.')
      return true
    }
    if (listaSuspeitaRef.current) {
      setAvisoPublicacao('Atualizando a lista. Confira o status antes de tentar de novo.')
      load()
      return true
    }
    return false
  }

  const solicitarAcaoStatus = (acao: AcaoStatus, id: string) => {
    if (!podeEscrever || loading || confirmacaoAbertaRef.current || acaoStatus.ocupada() || publicacaoPendente()) return
    const campanha = campanhas.find(c => c.id === id)
    if (!campanha) return
    setAvisoPublicacao(null)
    acaoStatus.solicitar(acao, campanha)
  }
  const solicitarInativacao = (id: string) => solicitarAcaoStatus('desativar', id)
  const solicitarEncerramento = (id: string) => solicitarAcaoStatus('encerrar', id)

  // Publicar (RASCUNHO -> ATIVA) e Reativar (INATIVA -> ATIVA) são a mesma
  // chamada — o backend decide se a transição é válida (ver
  // validarTransicaoStatusCampanha em server/src/controllers/campanhas.ts);
  // o botão certo já é escolhido por status na renderização abaixo.
  const solicitarPublicacao = (id: string) => {
    if (!podeEscrever || loading || tentativaRef.current || confirmacaoAbertaRef.current || acaoStatus.ocupada()) return
    acaoStatus.limparAviso()
    const campanha = campanhas.find(c => c.id === id)
    if (!campanha) return
    if (publicacaoPendente()) return
    // Desativar/Encerrar sem resultado nesta campanha: só confere.
    if (acaoStatus.incertaDe(id)) {
      acaoStatus.conferir(id)
      return
    }
    confirmacaoAbertaRef.current = true
    incertoRef.current = false
    abertoEmRef.current = performance.now()
    setAvisoPublicacao(null)
    setErroPublicacao(null)
    setDialogoPublicacao({ campanha, contexto })
  }

  const abrirReordenacao = async () => {
    if (!podeEscrever || loading || tentativaRef.current || confirmacaoAbertaRef.current || acaoStatus.ocupada()) return
    if (acaoStatus.incertas.length > 0) {
      setAvisoPublicacao('Confira o status pendente antes de reordenar.')
      return
    }
    if (publicacaoPendente()) return
    confirmacaoAbertaRef.current = true
    preparandoReordenacaoRef.current = true
    setPreparandoReordenacao(true)
    setAvisoPublicacao(null)
    const iniciadoEm = contextoRef.current
    const vigente = () => montadoRef.current && contextoRef.current === iniciadoEm
    try {
      const todas = await get<Campanha[]>('/campanhas')
      if (!vigente()) return
      if (gruposDe(todas).length > 0) setParaReordenar(todas)
      else { setAvisoPublicacao('Não há mais campanhas concorrentes para reordenar.'); load() }
    } catch (e) {
      if (vigente()) setAvisoPublicacao(mensagemLeituraApi(e, 'as campanhas'))
    } finally {
      preparandoReordenacaoRef.current = false
      if (montadoRef.current) setPreparandoReordenacao(false)
    }
  }

  const fecharPublicacao = () => {
    if (tentativaRef.current) return
    setDialogoPublicacao(null)
    setErroPublicacao(null)
  }

  // Resultado incerto (botão, Cancelar, Escape ou fundo): nada é reenviado; fecha e
  // recarrega a lista (filtros e página ficam).
  const atualizarAposIncerto = () => {
    if (quickView?.id === campanhaPublicar?.id) setQuickView(null)
    fecharPublicacao()
    load()
  }

  const confirmarPublicacao = async () => {
    if (!campanhaPublicar || !dialogoPublicacao || tentativaRef.current) return
    if (!podeConfirmarPublicacao({
      podeEscrever,
      contextoDialogo: dialogoPublicacao.contexto,
      contextoAtual: contextoRef.current,
      incerto: incertoRef.current,
    })) return
    // Segundo clique/toque do gesto que abriu o diálogo não confirma.
    if (performance.now() - abertoEmRef.current < 400) return
    const alvo = campanhaPublicar
    const tentativa = { contexto }
    tentativaRef.current = tentativa
    envioPendenteRef.current = true
    listaSuspeitaRef.current = conta
    // Resposta de outra conta, permissão ou entrada da lista é descartada.
    const vigente = () => tentativaRef.current === tentativa && contextoRef.current === tentativa.contexto
    setPublicando(true)
    setErroPublicacao(null)
    let conflitou = false
    try {
      const atualizada = await put<Campanha>(`/campanhas/${alvo.id}`, { status: 'ATIVA', atualizado_em: alvo.atualizado_em })
      if (!vigente()) return
      listaSuspeitaRef.current = null
      // PUT não devolve _count: preserva o já carregado.
      const mesclar = (c: Campanha): Campanha => ({ ...c, ...atualizada, _count: c._count })
      setCampanhas(prev => prev.map(c => (c.id === alvo.id ? mesclar(c) : c)))
      setQuickView(prev => (prev?.id === alvo.id ? mesclar(prev) : prev))
      setDialogoPublicacao(null)
      load(true)
      const inicio = inicioAgendado(alvo)
      setAvisoPublicacao(
        `Campanha "${alvo.nome_interno}" ${alvo.status === 'RASCUNHO' ? 'publicada' : 'reativada'}.` +
        (inicio ? ` Início programado para ${inicio}.` : '') +
        ' Se ela saiu da lista, confira o filtro de status.',
      )
    } catch (e) {
      if (vigente() && ehEdicaoConcorrente(e)) {
        // Sem gravação e sem reenvio: fecha o diálogo e relê a lista (no finally).
        conflitou = true
        setDialogoPublicacao(null)
        setAvisoPublicacao(`${e.message} A lista será atualizada; confira antes de tentar de novo.`)
      } else if (vigente()) {
        const mensagem = mensagemErroPublicacao(e)
        incertoRef.current = mensagem === ERRO_INCERTO
        // Recusa do backend não mudou o status: a lista segue válida.
        if (!incertoRef.current) listaSuspeitaRef.current = null
        setErroPublicacao(mensagem)
      }
    } finally {
      envioPendenteRef.current = false
      // Só depois de liberar o envio, para este GET confirmar a lista.
      if (conflitou) relerAposConflito()
      // Tentativa descartada por mudança de entrada/escopo: na mesma conta, só o GET.
      if (!vigente() && montadoRef.current && contaRef.current === conta) {
        setQuickView(null)
        load()
      }
      if (tentativaRef.current === tentativa) {
        tentativaRef.current = null
        setPublicando(false)
      }
    }
  }

  return (
    <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
      {/* Listagem — tabela no desktop/tablet largo, cards no mobile */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm overflow-visible">
        <ListPageHeader
          title="Campanhas"
          secondaryActions={podeEscrever && resumo.tem_concorrentes
            ? [{ label: preparandoReordenacao ? 'Carregando...' : 'Reordenar prioridade', icon: 'swap_vert', onClick: abrirReordenacao }]
            : []}
          primaryAction={podeEscrever ? {
            label: 'Nova Campanha',
            onClick: () => {
              // Fase 6E — trial no limite: nem navega pro formulário, só
              // avisa (mesma mensagem do backend). Continua permitido
              // editar/desativar/excluir campanhas existentes — só a
              // criação de uma nova é impedida aqui.
              if (limiteCampanhas.atingido) { alert(limiteCampanhas.mensagem!); return }
              abrir('/campanhas/nova')
            },
          } : undefined}
        />

        {/* Sempre montada para leitores de tela anunciarem o texto. */}
        <div role="status">
          {avisoLista && (
            <div className={`mx-5 my-3 flex items-start justify-between gap-2 rounded-xl p-3 text-body-md ${!avisoPublicacao && acaoStatus.aviso?.tipo === 'erro' ? 'bg-error-container text-on-error-container' : 'bg-tertiary/10 text-tertiary'}`}>
              <span className="min-w-0 break-words">{avisoLista}</span>
              <button type="button" onClick={() => { setAvisoPublicacao(null); acaoStatus.limparAviso() }} aria-label="Fechar aviso" className="shrink-0">
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          )}
        </div>

        {acaoStatus.incertas.length > 0 && (
          <div className="mx-5 my-3">
            <ConferenciasPendentes incertas={acaoStatus.incertas} conferindo={acaoStatus.conferindo} onConferir={acaoStatus.conferir} />
          </div>
        )}

        <div role="alert">
          {avisoDuplicacao && (
            <div className="mx-5 my-3 flex items-start justify-between gap-2 rounded-xl bg-error-container p-3 text-body-md text-on-error-container">
              <span className="min-w-0 break-words">{avisoDuplicacao}</span>
              <button type="button" onClick={() => setAvisoDuplicacao(null)} aria-label="Fechar aviso" className="shrink-0">
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          )}
          {duplicacoesPendentes.map(d => (
            <div key={d.origemId} className="mx-5 my-3 rounded-2xl bg-error-container p-4 text-body-md text-on-error-container">
              <p className="font-bold break-words">
                {d.estado === 'conflito' ? `Cópia de "${d.nome}": ${d.mensagem}` : `Cópia de "${d.nome}" sem confirmação. ${d.mensagem}`}
              </p>
              <p className="mt-1">
                {d.estado === 'conflito'
                  ? 'Confira a lista antes de duplicar de novo.'
                  : 'Ela pode ter sido criada. Repetir o mesmo envio não cria outra cópia. Se recarregar a página, este envio se perde.'}
                {' '}As cópias nascem como rascunho: confira o filtro de status.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {d.estado === 'incerta' && podeEscrever && (
                  <Button type="button" variant="primary" className="min-h-11" disabled={duplicandoId !== null} onClick={() => enviarDuplicacao(d.origemId, d.nome, d.tentativa)}>
                    Tentar o mesmo envio
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11"
                  onClick={() => (d.estado === 'conflito' ? registroDuplicacoes.remover(d.conta, d.origemId) : setDescarteDuplicacao(d))}
                >
                  {d.estado === 'conflito' ? 'Entendi' : 'Descartar tentativa'}
                </Button>
              </div>
            </div>
          ))}
        </div>

        {descarteDuplicacao && (
          <ConfirmDialog
            title="Descartar tentativa?"
            description={`A cópia de "${descarteDuplicacao.nome}" pode já ter sido criada. Se duplicar de novo depois de descartar, poderá haver duas. Confira os rascunhos antes.`}
            confirmLabel="Descartar tentativa"
            cancelLabel="Manter"
            variant="warning"
            onCancel={() => setDescarteDuplicacao(null)}
            onConfirm={() => {
              registroDuplicacoes.remover(descarteDuplicacao.conta, descarteDuplicacao.origemId)
              setDescarteDuplicacao(null)
              setAvisoDuplicacao(null)
            }}
          />
        )}

        {/* Resumo e filtros ficam montados durante a recarga: a busca não perde o foco. */}
        {resposta && !error && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 p-5 border-b border-outline-variant/30 bg-surface-container-low/30">
            <MetricCard label="Total de campanhas" value={resumo.total.toLocaleString('pt-BR')} icon="campaign" />
            <MetricCard label="Campanhas ativas" value={resumo.ativas.toLocaleString('pt-BR')} icon="play_circle" />
            <MetricCard label="Total de respostas" value={resumo.respostas.toLocaleString('pt-BR')} icon="forum" />
            <MetricCard label="Média por campanha" value={mediaRespostas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} icon="analytics" />
          </div>
        )}

        {resposta && !error && (
          <div className="flex flex-col gap-3 px-5 py-3 border-b border-outline-variant/30 bg-surface-container-lowest md:flex-row md:items-center md:justify-between">
            <div>
              <p className="flex items-center gap-1.5 text-label-md font-bold uppercase tracking-wide text-on-surface-variant">
                <span className="material-symbols-outlined text-[16px] text-primary">list_alt</span>
                Localizadas
              </p>
              <p className="text-label-md text-outline">
                {totalFiltrado.toLocaleString('pt-BR')} de {resumo.total.toLocaleString('pt-BR')} campanha{resumo.total === 1 ? '' : 's'}
              </p>
            </div>

            <div className="flex items-center gap-2 md:justify-end">
              {buscaAberta ? (
                <div className="relative w-full min-w-[220px] md:w-80">
                  <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-outline">search</span>
                  <input
                    autoFocus
                    value={buscaNome}
                    onChange={e => { setBuscaNome(e.target.value); setPage(1) }}
                    placeholder="Filtrar por nome..."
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
              ) : buscaNome ? (
                <div className="inline-flex h-9 max-w-[260px] items-center rounded-xl border border-outline-variant bg-surface-bright pr-1 text-label-md font-bold text-on-surface">
                  <button type="button" onClick={abrirBusca} className="flex h-full min-w-0 items-center gap-2 pl-3 pr-2 transition-colors hover:text-primary">
                    <span className="material-symbols-outlined text-[18px]">search</span>
                    <span className="truncate">{buscaNome}</span>
                  </button>
                  <button type="button" onClick={limparBusca} aria-label="Limpar busca" className="shrink-0 rounded-lg p-1 text-outline transition-colors hover:text-on-surface">
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={abrirBusca}
                  aria-label="Buscar campanha"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-outline-variant bg-surface-bright text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[20px]">search</span>
                </button>
              )}

              <div className="relative" ref={colunasRef}>
                <button
                  type="button"
                  onClick={() => { setColunasAberto(v => !v); setBuscaAberta(false) }}
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-outline-variant bg-surface-bright px-3 text-label-md font-bold text-on-surface transition-colors hover:border-primary/50 hover:text-primary"
                >
                  <span className="material-symbols-outlined text-[18px]">view_column</span>
                  Colunas
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{totalColunasSelecionadas}</span>
                </button>
                {colunasAberto && (
                  <div className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest shadow-xl">
                    <div className="border-b border-outline-variant/30 px-4 py-3">
                      <p className="text-label-md font-bold text-on-surface">Colunas visíveis</p>
                    </div>
                    <div className="p-2">
                      <button
                        type="button"
                        onClick={mostrarTodasColunas}
                        className="mb-1 flex w-full items-center justify-between rounded-xl px-3 py-2 text-body-md font-bold text-primary transition-colors hover:bg-primary-fixed"
                      >
                        Mostrar todas
                        <span className="material-symbols-outlined text-[16px]">select_all</span>
                      </button>
                      {TABLE_COLUMNS.map(col => (
                        <label key={col.key} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-body-md text-on-surface transition-colors hover:bg-surface-container-low">
                          <input
                            type="checkbox"
                            checked={colunasVisiveis[col.key]}
                            disabled={col.key === 'campanha'}
                            onChange={() => alternarColuna(col.key)}
                            className="h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary"
                          />
                          <span className={col.key === 'campanha' ? 'text-on-surface-variant' : ''}>{col.label}</span>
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
                  {totalFiltrosAtivos > 0 && (
                    <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">{totalFiltrosAtivos}</span>
                  )}
                </button>
                {filtrosAberto && (
                  <div className="absolute right-0 z-[80] mt-2 max-h-[min(32rem,calc(100vh-8rem))] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-outline-variant bg-surface-container-lowest shadow-xl">
                    <div className="flex items-center justify-between gap-3 border-b border-outline-variant/30 px-4 py-3">
                      <p className="text-label-md font-bold text-on-surface">Filtrar campanhas</p>
                      {totalFiltrosAtivos > 0 && (
                        <button type="button" onClick={limparFiltros} className="text-label-md font-bold text-primary hover:underline">
                          Limpar
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 p-4">
                      <FilterSelect
                        label="Status"
                        value={filtroStatus}
                        options={STATUS_FILTRO}
                        onChange={value => { setFiltroStatus(value as FiltroStatus); setPage(1) }}
                      />
                      <FilterSelect
                        label="Tipo"
                        value={filtroTipo}
                        options={[
                          { value: '', label: 'Todos os tipos' },
                          ...TIPOS.map(tipo => ({ value: tipo, label: tipo.charAt(0).toUpperCase() + tipo.slice(1) })),
                        ]}
                        onChange={value => { setFiltroTipo(value); setPage(1) }}
                      />
                      <FilterSelect
                        label="Sistema"
                        value={filtroSistema}
                        options={[
                          { value: '', label: 'Todos os sistemas' },
                          ...sistemas.map(sistema => ({ value: sistema, label: sistema })),
                        ]}
                        onChange={value => { setFiltroSistema(value); setPage(1) }}
                      />
                      <FilterSelect
                        label="Respostas"
                        value={filtroRespostas}
                        options={[
                          { value: 'todas', label: 'Todas' },
                          { value: 'com', label: 'Com respostas' },
                          { value: 'sem', label: 'Sem respostas' },
                        ]}
                        onChange={value => { setFiltroRespostas(value as FiltroRespostas); setPage(1) }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {resposta && !error && totalFiltrosAtivos > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-outline-variant/30 bg-surface-container-low/30">
            {filtroStatus !== 'todas' && (
              <FilterChip label={STATUS_FILTRO.find(s => s.value === filtroStatus)?.label ?? filtroStatus} onRemove={() => { setFiltroStatus('todas'); setPage(1) }} />
            )}
            {filtroTipo && (
              <FilterChip label={filtroTipo.charAt(0).toUpperCase() + filtroTipo.slice(1)} onRemove={() => { setFiltroTipo(''); setPage(1) }} />
            )}
            {filtroSistema && (
              <FilterChip label={filtroSistema} onRemove={() => { setFiltroSistema(''); setPage(1) }} />
            )}
            {filtroRespostas !== 'todas' && (
              <FilterChip label={filtroRespostas === 'com' ? 'Com respostas' : 'Sem respostas'} onRemove={() => { setFiltroRespostas('todas'); setPage(1) }} />
            )}
            <button type="button" onClick={limparFiltros} className="ml-auto text-label-md font-bold text-on-surface-variant transition-colors hover:text-error">
              Limpar filtros
            </button>
          </div>
        )}

        <div className="min-h-[420px]">
          {loading && <LoadingSpinner />}
          {error && <ErrorState message={error} onRetry={() => load()} />}

          {!loading && !error && campanhas.length === 0 && (
            <EmptyState
              icon="campaign"
              title={resumo.total === 0 ? 'Nenhuma campanha ainda' : 'Nenhuma campanha encontrada'}
              description={resumo.total === 0
                ? 'Crie sua primeira campanha para começar.'
                : totalFiltrosAtivos === 0
                  ? 'Ajuste a busca para ver outras campanhas.'
                  : termoBusca
                    ? 'Ajuste a busca ou limpe os filtros para ver outras campanhas.'
                    : 'Limpe os filtros para ver outras campanhas.'}
              action={
                resumo.total > 0 && totalFiltrosAtivos > 0 ? (
                  <Button onClick={limparFiltros} variant="ghost" size="md">
                    Limpar filtros
                  </Button>
                ) :
                resumo.total === 0 && podeEscrever ? (
                  <Button
                    onClick={() => abrir('/campanhas/nova')}
                    variant="gradient"
                    size="md"
                  >
                    Nova Campanha
                  </Button>
                ) : undefined
              }
            />
          )}

          {!loading && !error && campanhas.length > 0 && (
            <>
            {/* Desktop/tablet largo (>= md): tabela */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-container-low/50 border-b border-outline-variant/40">
                    {TABLE_COLUMNS.filter(col => colunasVisiveis[col.key]).map(col => {
                      const active = sort?.key === col.sortKey
                      const align = col.label === 'Ações' ? ' text-right' : col.label === 'Status' || col.label === 'Tipo' || col.label === 'Respostas' ? ' text-center' : ''
                      const visibility = `${col.label === 'Tipo' ? ' hidden md:table-cell' : ''}${col.label === 'Sistema / Tela' ? ' hidden lg:table-cell' : ''}${col.label === 'Respostas' ? ' hidden sm:table-cell' : ''}`
                      return (
                        <th
                          key={col.label}
                          aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                          className={`px-4 py-3 text-[11px] text-on-surface-variant font-bold uppercase tracking-wide whitespace-nowrap${align}${visibility}`}
                        >
                          {col.sortKey ? (
                            <button
                              type="button"
                              onClick={() => ordenarPor(col.sortKey!)}
                              className={`inline-flex items-center gap-1 rounded-lg transition-colors hover:text-primary ${
                                align.includes('center') ? 'justify-center' : ''
                              }`}
                            >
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
                  {campanhas.map(c => {
                      const status = getStatus(c)
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setQuickView(c)}
                          className={`group cursor-pointer transition-colors ${c.status !== 'ATIVA' ? 'opacity-60' : ''} ${
                            quickView?.id === c.id
                              ? 'bg-primary-fixed/60'
                              : 'hover:bg-surface-container-low/60'
                          }`}
                        >
                          {colunasVisiveis.campanha && (
                            <td className="px-4 py-4 align-middle max-w-[320px]">
                              <div className="flex items-center gap-2 min-w-0">
                                <p className="text-body-md font-bold text-on-surface truncate">{c.nome_interno}</p>
                                {(c.prioridade ?? 0) > 0 && (
                                  <Tooltip label={`Prioridade ${c.prioridade}`}>
                                    <span role="img" aria-label={`Prioridade ${c.prioridade}`} className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full border border-primary/20 bg-primary/5 px-1.5 text-[10px] font-bold leading-none text-primary">
                                      <span className="material-symbols-outlined text-[11px] leading-none">arrow_upward</span>
                                      {c.prioridade}
                                    </span>
                                  </Tooltip>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                {(c.segmentar_cliente_ids?.length > 0 || c.segmentar_unidade_ids?.length > 0 ||
                                  c.segmentar_perfis?.length > 0 || c.segmentar_usuario_tipos?.length > 0 ||
                                  c.segmentar_estados?.length > 0) && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-secondary/10 text-secondary" title="Segmentação ativa">
                                    <span className="material-symbols-outlined text-[10px]">target</span>
                                    Segmentada
                                  </span>
                                )}
                                {(c.politica_reexibicao || 'uma_vez_apos_visualizacao') === 'ate_responder_ou_confirmar' && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-primary/10 text-primary" title="Até responder/confirmar">
                                    <span className="material-symbols-outlined text-[10px]">repeat</span>
                                    Até responder
                                  </span>
                                )}
                                {c.politica_reexibicao === 'reexibir_a_cada_24h' && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-tertiary/10 text-tertiary" title="Reexibe 24 horas após o fechamento">
                                    <span className="material-symbols-outlined text-[10px]">update</span>
                                    A cada 24h
                                  </span>
                                )}
                                {(c.politica_reexibicao || 'uma_vez_apos_visualizacao') === 'reexibir_apos_dias' && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-tertiary/10 text-tertiary" title={`Reexibe após ${c.reexibir_apos_dias ?? '?'} dias`}>
                                    <span className="material-symbols-outlined text-[10px]">schedule</span>
                                    Reexibe em {c.reexibir_apos_dias ?? '?'}d
                                  </span>
                                )}
                              </div>
                            </td>
                          )}

                          {/* Tipo */}
                          {colunasVisiveis.tipo && (
                            <td className="px-4 py-4 align-middle text-center whitespace-nowrap hidden md:table-cell">
                              <TypeBadge tipo={c.tipo} />
                            </td>
                          )}

                          {/* Sistema / Tela */}
                          {colunasVisiveis.sistema && (
                            <td className="px-4 py-4 align-middle hidden lg:table-cell">
                              <p className="text-body-md text-on-surface">{c.sistema}</p>
                              <p className="text-[12px] text-on-surface-variant">{c.tela}</p>
                            </td>
                          )}

                          {/* Status */}
                          {colunasVisiveis.status && (
                            <td className="px-4 py-4 align-middle text-center">
                              <StatusBadge status={status} dataInicio={c.data_inicio} />
                            </td>
                          )}

                          {/* Respostas */}
                          {colunasVisiveis.respostas && (
                            <td className="px-4 py-4 align-middle text-body-md font-bold text-center hidden sm:table-cell">
                              {(c._count?.feedbacks ?? 0).toLocaleString('pt-BR')}
                            </td>
                          )}

                          {/* Ações */}
                          {colunasVisiveis.acoes && (
                            <td className="px-4 py-4 align-middle text-right" onClick={e => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-0.5 opacity-70 group-hover:opacity-100 transition-opacity">
                              <TooltipIconButton
                                label="Prévia e teste de elegibilidade"
                                onClick={() => abrir(`/campanhas/${c.id}/preview`)}
                                ariaLabel={`Abrir prévia e teste de elegibilidade de ${c.nome_interno}`}
                                className="p-2 text-on-surface-variant hover:text-primary hover:bg-primary-fixed rounded-full transition-all"
                              >
                                <span className="material-symbols-outlined text-[18px]">visibility</span>
                              </TooltipIconButton>
                              <TooltipIconButton
                                label="Ver dashboard"
                                onClick={() => abrir(`/campanhas/${c.id}/dashboard`)}
                                ariaLabel={`Abrir dashboard de ${c.nome_interno}`}
                                className="p-2 text-on-surface-variant hover:text-secondary hover:bg-secondary-fixed rounded-full transition-all"
                              >
                                <span className="material-symbols-outlined text-[18px]">query_stats</span>
                              </TooltipIconButton>
                              {podeEscrever && (
                                <TooltipIconButton
                                  label="Editar"
                                  onClick={() => abrir(rotaEditarCampanha(c))}
                                  ariaLabel={`Editar ${c.nome_interno}`}
                                  className="p-2 text-on-surface-variant hover:text-primary hover:bg-surface-container-high rounded-full transition-all"
                                >
                                  <span className="material-symbols-outlined text-[18px]">edit</span>
                                </TooltipIconButton>
                              )}
                              {podeEscrever && (
                                <TooltipIconButton
                                  label="Duplicar"
                                  onClick={() => duplicarCampanha(c)}
                                  ariaLabel={`Duplicar ${c.nome_interno}`}
                                  className="p-2 text-on-surface-variant hover:text-primary hover:bg-surface-container-high rounded-full transition-all"
                                >
                                  <span className={`material-symbols-outlined text-[18px] ${duplicandoId === c.id ? 'animate-spin' : ''}`}>
                                    {duplicandoId === c.id ? 'progress_activity' : 'content_copy'}
                                  </span>
                                </TooltipIconButton>
                              )}
                              {podeEscrever && (
                                c.status === 'RASCUNHO' ? (
                                  <TooltipIconButton
                                    label="Publicar"
                                    onClick={() => solicitarPublicacao(c.id)}
                                    ariaLabel={`Publicar ${c.nome_interno}`}
                                    className="p-2 text-on-surface-variant hover:text-tertiary hover:bg-tertiary/10 rounded-full transition-all"
                                  >
                                    <span className="material-symbols-outlined text-[18px]">publish</span>
                                  </TooltipIconButton>
                                ) : c.status === 'ATIVA' ? (
                                  <>
                                    <TooltipIconButton
                                      label="Desativar"
                                      onClick={() => solicitarInativacao(c.id)}
                                      ariaLabel={`Desativar ${c.nome_interno}`}
                                      className="p-2 text-on-surface-variant hover:text-error hover:bg-error-container rounded-full transition-all"
                                    >
                                      <span className="material-symbols-outlined text-[18px]">block</span>
                                    </TooltipIconButton>
                                    {status === 'ativa' && (
                                      <TooltipIconButton
                                        label="Encerrar"
                                        onClick={() => solicitarEncerramento(c.id)}
                                        ariaLabel={`Encerrar ${c.nome_interno}`}
                                        className="p-2 text-on-surface-variant hover:text-outline hover:bg-surface-container-high rounded-full transition-all"
                                      >
                                        <span className="material-symbols-outlined text-[18px]">event_busy</span>
                                      </TooltipIconButton>
                                    )}
                                  </>
                                ) : (
                                  <TooltipIconButton
                                    label="Reativar"
                                    onClick={() => solicitarPublicacao(c.id)}
                                    ariaLabel={`Reativar ${c.nome_interno}`}
                                    className="p-2 text-on-surface-variant hover:text-tertiary hover:bg-tertiary/10 rounded-full transition-all"
                                  >
                                    <span className="material-symbols-outlined text-[18px]">check_circle</span>
                                  </TooltipIconButton>
                                )
                              )}
                              </div>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>

            {/* Mobile (< md): cards */}
            <div className="md:hidden divide-y divide-outline-variant/20">
              {campanhas.map(c => {
                const status = getStatus(c)
                return (
                  <CampanhaCard
                    key={c.id}
                    c={c}
                    status={status}
                    active={quickView?.id === c.id}
                    duplicating={duplicandoId === c.id}
                    navigate={abrir}
                    onOpen={setQuickView}
                    onDuplicar={duplicarCampanha}
                    onInativar={solicitarInativacao}
                    onAtivar={solicitarPublicacao}
                    onEncerrar={solicitarEncerramento}
                    podeEscrever={podeEscrever}
                  />
                )
              })}
            </div>

              <Pagination page={page} total={totalFiltrado} perPage={PER_PAGE} onChange={setPage} />
            </>
          )}
        </div>
      </div>

      {/* Quick View Drawer */}
      {quickView && (
        <CampanhaQuickView
          campanha={quickView}
          onAbrir={abrir}
          onClose={() => setQuickView(null)}
        />
      )}

      {acaoStatus.dialogo && <ConfirmDialog {...acaoStatus.dialogo} />}

      {campanhaPublicar && (
        <ConfirmDialog
          title={`${campanhaPublicar.status === 'RASCUNHO' ? 'Publicar' : 'Reativar'} "${campanhaPublicar.nome_interno}"?`}
          description={descricaoPublicacao(campanhaPublicar)}
          confirmLabel={erroPublicacao === ERRO_INCERTO
            ? 'Atualizar lista'
            : campanhaPublicar.status === 'RASCUNHO' ? 'Publicar campanha' : 'Reativar campanha'}
          loading={publicando}
          erro={erroPublicacao}
          onConfirm={erroPublicacao === ERRO_INCERTO ? atualizarAposIncerto : confirmarPublicacao}
          onCancel={erroPublicacao === ERRO_INCERTO ? atualizarAposIncerto : fecharPublicacao}
        />
      )}

      {paraReordenar && (
        <ReordenarPrioridade
          grupos={gruposDe(paraReordenar)}
          onClose={() => setParaReordenar(null)}
          onSaved={() => { setParaReordenar(null); load() }}
          onConflito={relerAposConflito}
        />
      )}
    </section>
  )
}
