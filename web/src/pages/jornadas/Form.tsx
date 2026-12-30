import { useEffect, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { get, post, put, HttpError } from '../../services/api'
import type { Campanha, Jornada, Sistema, TipoEtapaJornada, TourGuiado } from '../../types'
import { LoadingSpinner, EmptyState, ErrorState } from '../../components/ui/EmptyState'
import { Select } from '../../components/ui/Select'
import { ToggleSwitch } from '../../components/ui/ToggleSwitch'
import { Button } from '../../components/ui/Button'
import { Tooltip } from '../../components/ui/Tooltip'
import { OpcoesAvancadas } from '../../components/ui/OpcoesAvancadas'
import { ICONE_CONTIDO } from '../../components/ui/iconeContido'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { useAuth } from '../../hooks/useAuth'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { useProtecaoSaida, useSessaoEditor } from '../../hooks/useProtecaoSaida'
import { limiteTrial } from '../../utils/limiteTrial'
import { podeGerenciarModulo, podeVisualizarModulo } from '../../utils/permissions'
import { assinaturaRascunho, impedeSalvar, itemDaMensagem, pendenciasJornada, podeVincularTourCriado, resumoQualidadeTour, rotuloPassosTour, rotuloSalvar, sistemaDoTourExclusivo, tituloDaEtapa,type Pendencia, type SistemaTourExclusivo } from './jornadaForm.utils'
import { TestarJornadaModal } from './TestarJornadaModal'

interface FormState {
  titulo: string
  descricao: string
  ativo: boolean
  permitir_refazer: boolean
  permitir_pacotes_fora_ordem: boolean
  feedback_habilitado: boolean
  segmentar_cliente_ids: string[]
  segmentar_unidade_ids: string[]
  segmentar_perfis: string[]
  segmentar_usuario_tipos: string[]
  segmentar_estados: string[]
  // Hostnames puros (sem protocolo/porta/path) — Jornada não tem sistema/tela
  // (ver comentário no topo de widget.ts, seção Jornadas), então o catálogo
  // oferecido aqui é a união de Sistema.dominios de TODOS os sistemas do
  // tenant (ver sistemasDominiosUnificados em JornadaForm), não de um único
  // sistema como em Campanha/Tour.
  segmentar_dominios: string[]
  // F04: '' = Todos os sistemas (null na API); senão id de um Sistema do tenant.
  sistema_id: string
}

const EMPTY: FormState = {
  titulo: '',
  descricao: '',
  ativo: false,
  permitir_refazer: false,
  permitir_pacotes_fora_ordem: true,
  feedback_habilitado: false,
  segmentar_cliente_ids: [],
  segmentar_unidade_ids: [],
  segmentar_perfis: [],
  segmentar_usuario_tipos: [],
  segmentar_estados: [],
  segmentar_dominios: [],
  sistema_id: '',
}

interface EtapaFormState {
  id?: string
  titulo: string
  descricao: string
  tipo: TipoEtapaJornada
  tour_id: string
  campanha_id: string
  url: string
  texto_cta: string
  abrir_nova_aba: boolean
  obrigatoria: boolean
  ativo: boolean
}

const ETAPA_VAZIA: EtapaFormState = {
  titulo: '',
  descricao: '',
  tipo: 'link',
  tour_id: '',
  campanha_id: '',
  url: '',
  texto_cta: 'Abrir',
  abrir_nova_aba: true,
  obrigatoria: true,
  ativo: true,
}

// Nome técnico: BlocoJornada. Nome visual nesta tela e no widget: "Pacote".
interface BlocoFormState {
  id?: string
  titulo: string
  descricao: string
  obrigatorio: boolean
  ativo: boolean
  etapas: EtapaFormState[]
}

const BLOCO_VAZIO: BlocoFormState = {
  titulo: '',
  descricao: '',
  obrigatorio: true,
  ativo: true,
  etapas: [],
}

type Selecionado =
  | { tipo: 'jornada' }
  | { tipo: 'segmentacao' }
  | { tipo: 'bloco'; blocoIndex: number }
  | { tipo: 'etapa'; blocoIndex: number; etapaIndex: number }

const field = 'w-full h-11 rounded-xl border border-[#ced0d4] bg-white px-3 text-body-md text-on-surface outline-none transition-colors focus:border-2 focus:border-primary'
const textarea = `${field} h-auto resize-none py-3`

const TIPOS_ETAPA: { value: TipoEtapaJornada; label: string; icon: string; desc: string }[] = [
  { value: 'tour', label: 'Tour guiado', icon: 'map', desc: 'Mostra o passo a passo na tela do sistema.' },
  { value: 'campanha', label: 'Campanha', icon: 'campaign', desc: 'Usa uma campanha já cadastrada.' },
  { value: 'link', label: 'Link externo', icon: 'link', desc: 'Abre uma página em outro endereço.' },
]

const SEGMENTOS: Array<{ key: keyof Pick<FormState, 'segmentar_cliente_ids' | 'segmentar_unidade_ids' | 'segmentar_perfis' | 'segmentar_usuario_tipos' | 'segmentar_estados'>; label: string; hint: string }> = [
  { key: 'segmentar_cliente_ids', label: 'Cliente IDs', hint: 'cliente_id no init()' },
  { key: 'segmentar_unidade_ids', label: 'Unidade IDs', hint: 'unidade_id no init()' },
  { key: 'segmentar_perfis', label: 'Perfis', hint: 'Perfil no init()' },
  { key: 'segmentar_usuario_tipos', label: 'Tipos de usuário', hint: 'usuario_tipo no init()' },
  { key: 'segmentar_estados', label: 'Estados', hint: 'Estado no init()' },
]

function tipoEtapaConfig(tipo: TipoEtapaJornada) {
  return TIPOS_ETAPA.find(t => t.value === tipo) ?? TIPOS_ETAPA[2]
}

function blocosDaJornada(jornada: Jornada): BlocoFormState[] {
  return (jornada.blocos ?? []).map(b => ({
    id: b.id,
    titulo: b.titulo,
    descricao: b.descricao ?? '',
    obrigatorio: b.obrigatorio,
    ativo: b.ativo,
    etapas: (b.etapas ?? []).map(e => ({
      id: e.id,
      titulo: e.titulo,
      descricao: e.descricao ?? '',
      tipo: e.tipo,
      tour_id: e.tour_id ?? '',
      campanha_id: e.campanha_id ?? '',
      url: e.url ?? '',
      texto_cta: e.texto_cta ?? 'Abrir',
      abrir_nova_aba: e.abrir_nova_aba,
      obrigatoria: e.obrigatoria,
      ativo: e.ativo,
    })),
  }))
}

function totalSegmentos(form: FormState): number {
  return SEGMENTOS.reduce((total, segmento) => total + form[segmento.key].length, 0) + form.segmentar_dominios.length
}

export function JornadaForm() {
  const { id } = useParams<{ id: string }>()
  const sessao = useSessaoEditor(id, 'JORNADAS')
  return <JornadaEditor key={sessao} />
}

function JornadaEditor() {
  const { id } = useParams<{ id: string }>()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const location = useLocation()
  const retornoLista = useRetornoLista()
  const { user } = useAuth()
  const podeGerenciarTours = podeGerenciarModulo(user, 'TOURS')
  const podeVisualizarTours = podeVisualizarModulo(user, 'TOURS')
  const podeVisualizarCampanhas = podeVisualizarModulo(user, 'CAMPANHAS')

  const [form, setForm] = useState<FormState>(EMPTY)
  const [slug, setSlug] = useState('')
  const [blocos, setBlocos] = useState<BlocoFormState[]>([])
  // null significa catálogo desconhecido/não carregável. Uma lista vazia só
  // representa ausência real depois de uma leitura autorizada bem-sucedida.
  const [tours, setTours] = useState<TourGuiado[] | null>(null)
  const [campanhas, setCampanhas] = useState<Campanha[] | null>(null)
  const [todasJornadas, setTodasJornadas] = useState<Jornada[]>([])
  // Só o id efetivamente lido pode ser exibido e salvo.
  const [idCarregado, setIdCarregado] = useState<string | null>(null)
  const [erroCarga, setErroCarga] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const [carregandoLimite, setCarregandoLimite] = useState(!isEdit)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [selecionado, setSelecionado] = useState<Selecionado>({ tipo: 'jornada' })
  const [previewBlocoIndex, setPreviewBlocoIndex] = useState<number | null>(null)
  const [testeAberto, setTesteAberto] = useState(false)
  const [criandoTourInline, setCriandoTourInline] = useState(false)
  const [erroTourInline, setErroTourInline] = useState<string | null>(null)
  const [avisoTourCriado, setAvisoTourCriado] = useState<string | null>(null)
  const [carregandoCatalogos, setCarregandoCatalogos] = useState(false)
  const [avisoCatalogos, setAvisoCatalogos] = useState('')
  // Leitura de catálogos em andamento: guarda síncrona contra clique repetido e resposta obsoleta.
  const cargaCatalogosRef = useRef<AbortController | null>(null)
  // A criação do Tour é assíncrona: o alvo é conferido contra a estrutura do momento da resposta.
  const blocosRef = useRef<BlocoFormState[]>([])
  // Status como está no servidor: define o rótulo do botão principal.
  const [ativaSalva, setAtivaSalva] = useState(false)
  const [tentouSalvar, setTentouSalvar] = useState(false)
  const [pacoteParaRemover, setPacoteParaRemover] = useState<number | null>(null)
  const campoPendente = useRef<string | null>(null)
  const origemRemocao = useRef<HTMLElement | null>(null)
  const [assinaturaSalva, setAssinaturaSalva] = useState<string | null>(() => (id ? null : assinaturaRascunho(EMPTY, [])))
  // CONS-02: carimbo da versão sobre a qual o rascunho foi montado (só muda em carga ou save bem-sucedido).
  const [tokenEdicao, setTokenEdicao] = useState<string | null>(null)
  const [conflito, setConflito] = useState<string | null>(null)
  const [recarregando, setRecarregando] = useState(false)
  const tituloRef = useRef<HTMLHeadingElement>(null)
  const estruturaRef = useRef<HTMLDivElement>(null)
  const painelRef = useRef<HTMLDivElement>(null)
  const painelTituloRef = useRef<HTMLHeadingElement>(null)
  const [pedidoFoco, setPedidoFoco] = useState(0)
  const estruturaTituloRef = useRef<HTMLHeadingElement>(null)
  const previaRef = useRef<HTMLDivElement>(null)
  const previaTituloRef = useRef<HTMLHeadingElement>(null)
  const pendenciasRef = useRef<HTMLDivElement>(null)
  const avisoErroRef = useRef<HTMLDivElement>(null)
  // Barra fixa do editor: a altura dela (varia com a quebra de linha) vira folga de rolagem.
  const [barra, setBarra] = useState<HTMLDivElement | null>(null)
  // Rolar ou focar um campo não pode deixá-lo sob a Topbar (64px) nem sob a barra.
  useEffect(() => {
    if (!barra) return
    const raiz = document.documentElement
    const medir = () => { raiz.style.scrollPaddingTop = `${64 + barra.offsetHeight + 8}px` }
    medir()
    const observador = new ResizeObserver(medir)
    observador.observe(barra)
    return () => {
      observador.disconnect()
      raiz.style.scrollPaddingTop = ''
    }
  }, [barra])
  const irParaArea = (area: RefObject<HTMLElement>, titulo: RefObject<HTMLElement>) => {
    area.current?.scrollIntoView({ block: 'start' })
    titulo.current?.focus({ preventScroll: true })
  }
  // Ordenar/remover: alvos (data-foco) a tentar depois de a estrutura ser redesenhada.
  const focoPendente = useRef<string[] | null>(null)
  const emAcaoRef = useRef(false) // guarda síncrona contra duplo envio
  const montadoRef = useRef(true)
  useEffect(() => {
    montadoRef.current = true
    return () => { montadoRef.current = false }
  }, [])

  blocosRef.current = blocos
  const pronto = !isEdit || idCarregado === id
  const sujo = pronto && assinaturaSalva !== null && assinaturaSalva !== assinaturaRascunho(form, blocos)
  const ocupado = submitting || criandoTourInline || recarregando
  const pedirSaida = useProtecaoSaida(sujo, ocupado)
  const voltarParaLista = () => pedirSaida(() => navigate('/jornadas', retornoLista))

  useEffect(() => {
    if (isEdit && (location.state as { justSaved?: boolean } | null)?.justSaved) {
      setSuccessMsg('Jornada criada com sucesso.')
      navigate(location.pathname, { replace: true, state: retornoLista?.state ?? null })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, location.state])

  // Lê só os catálogos permitidos e nunca toca no rascunho. Com `manterAnterior`, uma falha preserva a lista da tela.
  // Devolve false quando alguma leitura falha ou passa de 15 s.
  const carregarCatalogos = async (manterAnterior: boolean): Promise<boolean> => {
    cargaCatalogosRef.current?.abort()
    const controller = new AbortController()
    cargaCatalogosRef.current = controller
    setCarregandoCatalogos(true)
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    const vigente = () => cargaCatalogosRef.current === controller
    const ler = async <T,>(permitido: boolean, caminho: string, aplicar: (lista: T | null) => void) => {
      if (!permitido) { aplicar(null); return true }
      try {
        const lista = await get<T>(caminho, { signal: controller.signal })
        if (vigente()) aplicar(lista)
        return true
      } catch {
        if (vigente() && !manterAnterior) aplicar(null)
        return false
      }
    }
    const lidos = await Promise.all([
      ler<TourGuiado[]>(podeVisualizarTours, '/tours', lista => setTours(lista && lista.filter(t => t.permite_jornada !== false))),
      ler<Campanha[]>(podeVisualizarCampanhas, '/campanhas', setCampanhas),
    ])
    window.clearTimeout(limite)
    if (vigente()) {
      cargaCatalogosRef.current = null
      setCarregandoCatalogos(false)
    }
    return lidos.every(Boolean)
  }

  useEffect(() => {
    void carregarCatalogos(false)
    return () => {
      cargaCatalogosRef.current?.abort()
      cargaCatalogosRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [podeVisualizarCampanhas, podeVisualizarTours])

  // Depois de gravar passos ou publicar uma campanha em outra aba.
  const atualizarCatalogos = async () => {
    if (emAcaoRef.current || cargaCatalogosRef.current) return
    setAvisoCatalogos('')
    const ok = await carregarCatalogos(true)
    if (!montadoRef.current) return
    setAvisoCatalogos(ok ? 'Listas atualizadas. Seu rascunho continua como estava.' : 'Não foi possível atualizar. Seu rascunho foi mantido; tente de novo.')
  }

  // Catálogo de domínios pro campo de segmentação abaixo — Jornada não tem
  // sistema/tela (central aberta manualmente pelo usuário), então oferece a
  // união de Sistema.dominios de TODOS os sistemas do tenant, não de um
  // único sistema (diferente de CampanhaForm/tours Form.tsx).
  const [sistemasConfig, setSistemasConfig] = useState<Sistema[]>([])
  const [estadoSistemas, setEstadoSistemas] = useState<'carregando' | 'pronto' | 'erro'>('carregando')
  const [tentativaSistemas, setTentativaSistemas] = useState(0)
  // Só vale para Jornada em "Todos os sistemas"; não faz parte do rascunho da Jornada.
  const [sistemaNovoTour, setSistemaNovoTour] = useState('')
  useEffect(() => {
    setEstadoSistemas('carregando')
    get<Sistema[]>('/sistemas?ativo=true')
      .then(lista => { setSistemasConfig(lista); setEstadoSistemas('pronto') })
      .catch(() => setEstadoSistemas('erro'))
  }, [tentativaSistemas])
  const catalogoDominios = Array.from(new Set(sistemasConfig.flatMap(s => s.dominios)))
  // F04: sistema já vinculado (pode estar inativo e, então, fora do catálogo ativo acima).
  const [sistemaVinculado, setSistemaVinculado] = useState<Jornada['sistema']>(null)

  useEffect(() => {
    get<Jornada[]>('/jornadas').then(setTodasJornadas).catch(() => {}).finally(() => setCarregandoLimite(false))
  }, [])

  // Única entrada de uma versão lida no editor: rascunho, referência de "sujo" e token mudam juntos.
  const aplicarJornada = (j: Jornada) => {
    const proximoForm: FormState = {
      titulo: j.titulo,
      descricao: j.descricao ?? '',
      ativo: j.ativo,
      permitir_refazer: j.permitir_refazer ?? false,
      permitir_pacotes_fora_ordem: j.permitir_pacotes_fora_ordem ?? true,
      feedback_habilitado: j.feedback_habilitado ?? false,
      segmentar_cliente_ids: j.segmentar_cliente_ids ?? [],
      segmentar_unidade_ids: j.segmentar_unidade_ids ?? [],
      segmentar_perfis: j.segmentar_perfis ?? [],
      segmentar_usuario_tipos: j.segmentar_usuario_tipos ?? [],
      segmentar_estados: j.segmentar_estados ?? [],
      segmentar_dominios: j.segmentar_dominios ?? [],
      sistema_id: j.sistema_id ?? '',
    }
    const proximosBlocos = blocosDaJornada(j)
    setSistemaVinculado(j.sistema ?? null)
    setAtivaSalva(j.ativo)
    setTentouSalvar(false)
    setForm(proximoForm)
    setSlug(j.slug)
    setBlocos(proximosBlocos)
    setAssinaturaSalva(assinaturaRascunho(proximoForm, proximosBlocos))
    setTokenEdicao(j.atualizado_em)
    setConflito(null)
    setIdCarregado(j.id)
  }

  useEffect(() => {
    setTokenEdicao(null)
    setConflito(null)
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    setErroCarga(null)
    get<Jornada>(`/jornadas/${id}`, { signal })
      .then(j => {
        if (signal.aborted) return
        aplicarJornada(j)
      })
      .catch(e => {
        if (signal.aborted) return
        setErroCarga(e instanceof HttpError && e.status === 404 ? 'Jornada não encontrada.' : 'Não foi possível carregar a jornada.')
      })
    return () => controller.abort()
  }, [id, tentativa])

  // Descartar após conflito: o rascunho só é trocado se a leitura der certo (a falha sobe para o diálogo).
  const recarregarVersaoAtual = async () => {
    if (emAcaoRef.current) throw new Error('Outra ação em andamento.') // o diálogo oferece tentar de novo
    emAcaoRef.current = true
    setRecarregando(true)
    // Sem limite, uma leitura pendurada manteria o editor travado; o abort rejeita e o diálogo oferece tentar de novo.
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const atual = await get<Jornada>(`/jornadas/${id}`, { signal: controller.signal })
      if (!montadoRef.current) return // trocou de registro ou saiu: resposta obsoleta
      aplicarJornada(atual)
      setSelecionado({ tipo: 'jornada' })
      setPreviewBlocoIndex(null)
      setError(null)
      setSuccessMsg('Versão atual carregada.')
      tituloRef.current?.focus() // o aviso (dono do foco) sai da tela
    } finally {
      window.clearTimeout(limite)
      emAcaoRef.current = false
      if (montadoRef.current) setRecarregando(false)
    }
  }

  const set = (key: keyof FormState, value: string | boolean | string[]) =>
    setForm(prev => ({ ...prev, [key]: value }))

  const setBloco = (index: number, patch: Partial<BlocoFormState>) =>
    setBlocos(prev => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)))

  // A prévia acompanha o pacote em edição; a segmentação não muda o que ela mostra.
  const marcarSelecao = (alvo: Selecionado) => {
    setSelecionado(alvo)
    setAvisoCatalogos('')
    if (alvo.tipo !== 'segmentacao') setPreviewBlocoIndex(alvo.tipo === 'jornada' ? null : alvo.blocoIndex)
  }
  const selecionar = (alvo: Selecionado) => {
    marcarSelecao(alvo)
    setPedidoFoco(n => n + 1)
  }

  // Sem painel fixo: se o topo dele estiver fora da área útil, rola até lá antes de focar.
  useEffect(() => {
    const painel = painelRef.current
    if (!pedidoFoco || !painel) return
    const campo = campoPendente.current
    campoPendente.current = null
    if (campo) {
      // Pendência: leva ao campo (no painel) ou ao botão de adicionar (na estrutura).
      const marcado = painel.querySelector<HTMLElement>(`[data-campo="${campo}"]`)
        ?? estruturaRef.current?.querySelector<HTMLElement>(`[data-foco="${campo}"]`)
      const controle = marcado?.matches('button, input') ? marcado : marcado?.querySelector<HTMLElement>('input, button')
      if (controle) {
        controle.focus({ preventScroll: true })
        controle.scrollIntoView({ block: 'center' })
        return
      }
    }
    const { top } = painel.getBoundingClientRect()
    if (top < 64 + (barra?.offsetHeight ?? 0) || top > window.innerHeight * 0.6) painel.scrollIntoView({ block: 'start' })
    painelTituloRef.current?.focus({ preventScroll: true })
  }, [pedidoFoco])

  // As chaves das listas são por posição: o foco precisa ser levado ao item certo.
  useEffect(() => {
    const alvos = focoPendente.current
    if (!alvos) return
    focoPendente.current = null
    for (const alvo of alvos) {
      const botao = estruturaRef.current?.querySelector<HTMLButtonElement>(`[data-foco="${alvo}"]`)
      if (botao && !botao.disabled) {
        botao.focus({ preventScroll: true })
        botao.scrollIntoView({ block: 'nearest' }) // só rola o necessário
        return
      }
    }
    estruturaTituloRef.current?.focus()
  }, [blocos])

  // Depois de mover: mesma seta no novo lugar; na ponta da lista ela desabilita, então a oposta.
  const focarMovido = (chave: string, dir: -1 | 1) => {
    focoPendente.current = dir < 0 ? [`${chave}:cima`, `${chave}:baixo`] : [`${chave}:baixo`, `${chave}:cima`]
  }

  const addBloco = () => {
    const novoIndex = blocos.length
    setBlocos(prev => [...prev, { ...BLOCO_VAZIO }])
    selecionar({ tipo: 'bloco', blocoIndex: novoIndex })
  }

  const removeBloco = (index: number) => {
    // Foco no item vizinho (nunca na lixeira, para um Enter repetido não remover outro).
    focoPendente.current = [blocos.length > 1 ? `b${Math.min(index, blocos.length - 2)}:item` : 'add-pacote']
    setBlocos(prev => prev.filter((_, i) => i !== index))
    marcarSelecao({ tipo: 'jornada' })
  }

  const moveBloco = (index: number, dir: -1 | 1) => {
    focarMovido(`b${index + dir}`, dir)
    setBlocos(prev => {
      const next = [...prev]
      const target = index + dir
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    marcarSelecao({ tipo: 'bloco', blocoIndex: index + dir })
  }

  const setEtapa = (blocoIndex: number, etapaIndex: number, patch: Partial<EtapaFormState>) =>
    setBlocos(prev => prev.map((b, bi) => (
      bi !== blocoIndex ? b : { ...b, etapas: b.etapas.map((e, ei) => (ei === etapaIndex ? { ...e, ...patch } : e)) }
    )))

  const addEtapa = (blocoIndex: number, tipo: TipoEtapaJornada = 'link') => {
    const etapaIndex = blocos[blocoIndex]?.etapas.length ?? 0
    setBlocos(prev => prev.map((b, bi) => (bi === blocoIndex ? { ...b, etapas: [...b.etapas, { ...ETAPA_VAZIA, tipo }] } : b)))
    selecionar({ tipo: 'etapa', blocoIndex, etapaIndex })
  }

  const removeEtapa = (blocoIndex: number, etapaIndex: number) => {
    const total = blocos[blocoIndex]?.etapas.length ?? 0
    focoPendente.current = [total > 1 ? `e${blocoIndex}-${Math.min(etapaIndex, total - 2)}:item` : `b${blocoIndex}:item`]
    setBlocos(prev => prev.map((b, bi) => (
      bi !== blocoIndex ? b : { ...b, etapas: b.etapas.filter((_, ei) => ei !== etapaIndex) }
    )))
    marcarSelecao({ tipo: 'bloco', blocoIndex })
  }

  const moveEtapa = (blocoIndex: number, etapaIndex: number, dir: -1 | 1) => {
    focarMovido(`e${blocoIndex}-${etapaIndex + dir}`, dir)
    setBlocos(prev => prev.map((b, bi) => {
      if (bi !== blocoIndex) return b
      const next = [...b.etapas]
      const target = etapaIndex + dir
      if (target < 0 || target >= next.length) return b
      ;[next[etapaIndex], next[target]] = [next[target], next[etapaIndex]]
      return { ...b, etapas: next }
    }))
    marcarSelecao({ tipo: 'etapa', blocoIndex, etapaIndex: etapaIndex + dir })
  }

  // F04: identificador do sistema escolhido ('' = todos → referências livres); vem do catálogo ativo ou do vínculo atual.
  const identificadorSistema = form.sistema_id
    ? (sistemasConfig.find(s => s.id === form.sistema_id) ?? (sistemaVinculado?.id === form.sistema_id ? sistemaVinculado : null))?.identificador ?? null
    : null
  const pendencias = pendenciasJornada({ titulo: form.titulo, blocos, tours, campanhas, identificadorSistema })

  const irParaPendencia = (p: Pendencia) => {
    const alvo: Selecionado = p.blocoIndex === undefined
      ? { tipo: 'jornada' }
      : p.etapaIndex === undefined
        ? { tipo: 'bloco', blocoIndex: p.blocoIndex }
        : { tipo: 'etapa', blocoIndex: p.blocoIndex, etapaIndex: p.etapaIndex }
    campoPendente.current = p.campo === 'add-etapa' ? `b${p.blocoIndex}:add` : p.campo
    selecionar(alvo)
  }

  // Pacote com etapas só sai depois de confirmação.
  const pedirRemocaoBloco = (index: number) => {
    if (!blocos[index]?.etapas.length) return removeBloco(index)
    origemRemocao.current = document.activeElement as HTMLElement | null
    setPacoteParaRemover(index)
  }
  const cancelarRemocao = () => {
    setPacoteParaRemover(null)
    origemRemocao.current?.focus()
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pronto || conflito || emAcaoRef.current) return

    const primeira = pendencias.find(p => impedeSalvar(p, form.ativo))
    if (primeira) {
      setTentouSalvar(true)
      setError(null)
      setSuccessMsg(null)
      irParaPendencia(primeira)
      return
    }
    setTentouSalvar(false)
    setAvisoTourCriado(null)

    emAcaoRef.current = true
    setSubmitting(true)
    setError(null)
    setSuccessMsg(null)
    try {
      const payload = {
        titulo: form.titulo.trim(),
        descricao: form.descricao.trim() || null,
        ativo: form.ativo,
        permitir_refazer: form.permitir_refazer,
        permitir_pacotes_fora_ordem: form.permitir_pacotes_fora_ordem,
        feedback_habilitado: form.feedback_habilitado,
        segmentar_cliente_ids: form.segmentar_cliente_ids,
        segmentar_unidade_ids: form.segmentar_unidade_ids,
        segmentar_perfis: form.segmentar_perfis,
        segmentar_usuario_tipos: form.segmentar_usuario_tipos,
        segmentar_estados: form.segmentar_estados,
        segmentar_dominios: form.segmentar_dominios,
        sistema_id: form.sistema_id || null,
        blocos: blocos.map(b => ({
          id: b.id,
          titulo: b.titulo.trim(),
          descricao: b.descricao.trim() || null,
          obrigatorio: b.obrigatorio,
          ativo: b.ativo,
          etapas: b.etapas.map(et => ({
            id: et.id,
            titulo: et.titulo.trim(),
            descricao: et.descricao.trim() || null,
            tipo: et.tipo,
            tour_id: et.tipo === 'tour' ? et.tour_id : undefined,
            campanha_id: et.tipo === 'campanha' ? et.campanha_id : undefined,
            url: et.tipo === 'link' ? et.url.trim() : undefined,
            texto_cta: et.tipo === 'link' ? (et.texto_cta.trim() || 'Abrir') : undefined,
            abrir_nova_aba: et.tipo === 'link' ? et.abrir_nova_aba : undefined,
            obrigatoria: et.obrigatoria,
            ativo: et.ativo,
          })),
        })),
      }

      const saved = isEdit
        ? await put<Jornada>(`/jornadas/${id}`, { ...payload, atualizado_em: tokenEdicao ?? undefined })
        : await post<Jornada>('/jornadas', payload)

      if (!montadoRef.current) return // saiu durante o envio: não puxa de volta
      if (isEdit) {
        const blocosSalvos = blocosDaJornada(saved)
        setBlocos(blocosSalvos)
        setTokenEdicao(saved.atualizado_em)
        setAtivaSalva(saved.ativo)
        setAssinaturaSalva(assinaturaRascunho(form, blocosSalvos))
        setSuccessMsg('Jornada atualizada com sucesso.')
      } else {
        setAssinaturaSalva(assinaturaRascunho(form, blocos))
        navigate(`/jornadas/${saved.id}/editar`, { state: { ...retornoLista?.state, justSaved: true } })
      }
    } catch (e) {
      if (ehEdicaoConcorrente(e)) setConflito(e.message)
      else setError(e instanceof Error ? e.message : 'Não foi possível salvar a jornada. Tente novamente.')
    } finally {
      emAcaoRef.current = false
      setSubmitting(false)
    }
  }

  const abrirPreviewHospedado = () => {
    if (!id) {
      setError('Salve a Jornada como rascunho antes de iniciar o teste.')
      return
    }
    if (assinaturaSalva !== assinaturaRascunho(form, blocos)) {
      setError('Salve as alterações da Jornada antes de testar. O preview sempre usa a última versão salva.')
      return
    }
    setError(null)
    setTesteAberto(true)
  }

  const criarTourInline = async (sistema: string, blocoIndex: number, etapaIndex: number) => {
    if (!podeGerenciarTours || emAcaoRef.current || cargaCatalogosRef.current) return
    const noClique = blocos[blocoIndex]?.etapas[etapaIndex]
    if (!noClique) return
    const titulo = window.prompt('Título do novo Tour para esta Jornada:', 'Novo tour de Jornada')?.trim()
    if (!titulo) return
    emAcaoRef.current = true
    setCriandoTourInline(true)
    setErroTourInline(null)
    setAvisoTourCriado(null)
    try {
      const tour = await post<TourGuiado>('/tours', {
        titulo, descricao: null, sistema,
        modo_identificacao: 'sistema_tela', tela: null, data_cy: null, url_contem: null, ativo: false,
        permite_autonomo: false, permite_jornada: true, publico_geral: true, gatilhos: [], frequencia: 'uma_vez_por_usuario',
        frequencia_intervalo_dias: null, passos: [], segmentacao_regras: null,
      })
      if (!montadoRef.current) return
      // Catálogo desconhecido continua desconhecido: uma lista só com o novo tour acusaria as outras etapas.
      setTours(prev => prev && [...prev, tour])
      const alvo = blocosRef.current[blocoIndex]?.etapas[etapaIndex]
      if (alvo && podeVincularTourCriado(alvo, noClique)) {
        const anteriores = [tours?.find(t => t.id === alvo.tour_id)?.titulo]
        setEtapa(blocoIndex, etapaIndex, { tour_id: tour.id, titulo: tituloDaEtapa(alvo.titulo, anteriores, tour.titulo) })
      } else {
        setAvisoTourCriado(`O Tour “${titulo}” foi criado como rascunho, mas não foi vinculado porque a etapa mudou durante a criação. Para usá-lo, abra a etapa de Tour guiado desejada, clique em “Atualizar lista de tours” e selecione-o.`)
      }
    } catch (e) {
      setErroTourInline(e instanceof Error ? e.message : 'Não foi possível criar o Tour em rascunho.')
    } finally {
      emAcaoRef.current = false
      setCriandoTourInline(false)
    }
  }

  if (!pronto && erroCarga) {
    return (
      <div className="px-4 lg:px-margin-desktop py-stack-md">
        <ErrorState message={erroCarga} onRetry={() => setTentativa(n => n + 1)} />
        <div className="flex justify-center"><Button type="button" variant="ghost" onClick={voltarParaLista}>Voltar para Jornadas</Button></div>
      </div>
    )
  }

  if (!pronto || carregandoLimite) return <div className="px-4 lg:px-margin-desktop py-stack-md"><LoadingSpinner /></div>

  if (!isEdit) {
    const limite = limiteTrial(user?.tenant.plano, user?.tenant.plano?.limite_jornadas_ativas, todasJornadas.length, 'jornada')
    if (limite.atingido) {
      return (
        <div className="px-4 lg:px-margin-desktop py-10">
          <EmptyState
            icon="lock"
            title="Limite do teste grátis atingido"
            description={limite.mensagem!}
            action={<Button onClick={() => navigate('/jornadas', retornoLista)}>Voltar para Jornadas</Button>}
          />
        </div>
      )
    }
  }

  const destinoNovoTour = sistemaDoTourExclusivo({ sistemaIdJornada: form.sistema_id, ativos: estadoSistemas === 'pronto' ? sistemasConfig : null, escolhidoId: sistemaNovoTour })
  const bloqueantes = pendencias.filter(p => impedeSalvar(p, form.ativo))
  const itemDoErro = error ? itemDaMensagem(error) : null
  const segmentos = totalSegmentos(form)
  const selecionadoExiste = selecionado.tipo === 'bloco'
    ? Boolean(blocos[selecionado.blocoIndex])
    : selecionado.tipo === 'etapa'
      ? Boolean(blocos[selecionado.blocoIndex]?.etapas[selecionado.etapaIndex])
      : true
  const selecaoAtual = selecionadoExiste ? selecionado : { tipo: 'jornada' as const }
  const errosDoItem = bloqueantes.filter(p => selecaoAtual.tipo === 'etapa'
    ? p.blocoIndex === selecaoAtual.blocoIndex && p.etapaIndex === selecaoAtual.etapaIndex
    : selecaoAtual.tipo === 'bloco'
      ? p.blocoIndex === selecaoAtual.blocoIndex && p.etapaIndex === undefined
      : selecaoAtual.tipo === 'jornada' && p.blocoIndex === undefined)

  return (
    <div className="min-h-[calc(100vh-64px)] bg-surface-container-lowest">
      <div className="bg-surface px-4 pb-2 pt-4 lg:px-margin-desktop">
        <button type="button" onClick={voltarParaLista} disabled={ocupado} className="mb-2 inline-flex items-center gap-1 text-label-md font-bold text-on-surface-variant transition-colors hover:text-primary disabled:opacity-50">
          <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>arrow_back</span>
          Jornadas
        </button>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 ref={tituloRef} tabIndex={-1} className="text-headline-sm font-semibold text-on-surface">{isEdit ? 'Editar jornada' : 'Criar jornada'}</h2>
            {isEdit && slug && <p className="mt-1 break-all text-label-sm text-outline">Slug: {slug}</p>}
          </div>
          <Button type="button" onClick={voltarParaLista} variant="ghost" disabled={ocupado}>Cancelar</Button>
        </div>
        <p className="mt-1 text-label-md text-on-surface-variant">
          {form.ativo
            ? ativaSalva ? 'Jornada ativa: as mudanças valem para os usuários assim que você salvar.' : 'Ao salvar, a jornada fica disponível para os usuários.'
            : ativaSalva ? 'Ao salvar, a jornada deixa de aparecer para os usuários.' : 'Rascunho: os usuários não veem esta jornada.'}
        </p>
      </div>

      {/* Fica sob a Topbar. O scroll-mt negativo evita que o foco por teclado nos botões dela role a página. */}
      <div ref={setBarra} data-barra-editor className="sticky top-16 z-30 border-b border-outline-variant/40 bg-surface/95 px-4 py-2 backdrop-blur lg:px-margin-desktop [&_button]:scroll-mt-[-12rem]">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Áreas do editor" className="flex flex-wrap gap-1 min-[1680px]:hidden">
            <button type="button" onClick={() => irParaArea(estruturaRef, estruturaTituloRef)} className={`${ATALHO} xl:hidden`}>Estrutura</button>
            <button type="button" onClick={() => irParaArea(painelRef, painelTituloRef)} className={ATALHO}>Voltar à edição</button>
            <button type="button" onClick={() => irParaArea(previaRef, previaTituloRef)} className={ATALHO}>Ver prévia</button>
          </nav>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <p role="status" className="text-label-md font-bold text-tertiary">{successMsg && !sujo ? 'Salvo' : ''}</p>
            {(error || conflito) && (
              <button type="button" onClick={() => irParaArea(avisoErroRef, avisoErroRef)} className={`${ATALHO} !text-error`}>Ver erro</button>
            )}
            <button type="button" onClick={() => irParaArea(pendenciasRef, pendenciasRef)} className={ATALHO}>Pendências ({pendencias.length})</button>
            <Button form="jornada-form" type="submit" disabled={ocupado || Boolean(conflito)} variant="gradient" className="min-h-11 whitespace-nowrap">
              {submitting ? 'Salvando...' : rotuloSalvar(ativaSalva, form.ativo)}
            </Button>
          </div>
        </div>
      </div>

      <section className="px-4 lg:px-margin-desktop py-5">
        <div ref={avisoErroRef} tabIndex={-1}>
        {conflito && (
          <AvisoEdicaoConcorrente mensagem={conflito} urlVersaoAtual={`/jornadas/${id}/editar`} onRecarregar={recarregarVersaoAtual} />
        )}
        {successMsg && (
          <div className="mb-5 rounded-2xl border border-tertiary/20 bg-tertiary/10 p-4 text-tertiary">
            <p className="flex items-center gap-2 text-body-md font-bold"><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>check_circle</span>{successMsg}</p>
          </div>
        )}
        {error && (
          <div role="alert" className="mb-5 rounded-2xl bg-error-container p-4 text-on-error-container">
            <p className="flex items-center gap-2 text-body-md font-bold"><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>error</span>{error}</p>
            {itemDoErro && blocos[itemDoErro.blocoIndex] && (
              <button type="button" onClick={() => irParaPendencia({ nivel: 'salvar', mensagem: error, campo: itemDoErro.etapaIndex === undefined ? 'bloco-titulo' : 'etapa-ref', ...itemDoErro })} className="min-h-11 text-label-md font-bold underline">Ir para o item</button>
            )}
          </div>
        )}
        </div>
        {tentouSalvar && bloqueantes.length > 0 && (
          <div role="alert" className="mb-5 rounded-2xl bg-error-container p-4 text-on-error-container">
            <p className="flex items-center gap-2 text-body-md font-bold">
              <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>error</span>
              Ainda não salvamos: {bloqueantes.length === 1 ? 'falta corrigir 1 item' : `faltam corrigir ${bloqueantes.length} itens`}.
            </p>
            <button type="button" onClick={() => irParaPendencia(bloqueantes[0])} className="min-h-11 text-label-md font-bold underline">Ir para o primeiro item</button>
          </div>
        )}

        {/* DOM = estrutura → edição → prévia: é a ordem visual e de teclado em telas estreitas. */}
        <form id="jornada-form" noValidate onSubmit={handleSubmit} aria-busy={submitting} className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[360px_minmax(0,1fr)] xl:grid-rows-[auto_1fr] min-[1680px]:grid-cols-[340px_minmax(0,1fr)_380px] min-[1680px]:grid-rows-1">
          <fieldset disabled={submitting || recarregando} className="contents">
            <div ref={estruturaRef} className="min-w-0 xl:row-span-2 min-[1680px]:row-span-1">
              <EstruturaJornada
                tituloRef={estruturaTituloRef}
                titulo={form.titulo}
                blocos={blocos}
                selecionado={selecaoAtual}
                onSelecionar={selecionar}
                onAddBloco={addBloco}
                onAddEtapa={addEtapa}
                onMoveBloco={moveBloco}
                onRemoveBloco={pedirRemocaoBloco}
                onMoveEtapa={moveEtapa}
                onRemoveEtapa={removeEtapa}
                ordemTravada={criandoTourInline}
              />
            </div>

            <div ref={painelRef} className="min-w-0 rounded-[28px] border border-outline-variant bg-surface shadow-sm">
              <div className="rounded-t-[28px] border-b border-outline-variant/50 bg-surface-container-low/50 p-4">
                {selecaoAtual.tipo === 'segmentacao' && (
                  <button type="button" onClick={() => selecionar({ tipo: 'jornada' })} className="mb-1 flex min-h-11 items-center gap-1 text-label-md font-bold text-primary hover:underline">
                    <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>arrow_back</span>
                    Informações da jornada
                  </button>
                )}
                <p className="text-label-md font-bold uppercase tracking-wide text-primary">Painel de edição</p>
                <h3 ref={painelTituloRef} tabIndex={-1} className="mt-1 break-words text-title-md font-bold text-on-surface">{tituloPainel(selecaoAtual, blocos)}</h3>
              </div>
              <div className="p-4">
                {avisoTourCriado && <p role="status" className="mb-4 break-words rounded-2xl bg-error-container p-3 text-body-md text-on-error-container">{avisoTourCriado}</p>}
                {tentouSalvar && errosDoItem.length > 0 && (
                  <ul className="mb-4 space-y-1 rounded-2xl bg-error-container p-3 text-body-md text-on-error-container">
                    {errosDoItem.map(p => <li key={p.mensagem}>{p.mensagem}</li>)}
                  </ul>
                )}
                {selecaoAtual.tipo === 'jornada' && (
                  <PainelJornada form={form} slug={slug} isEdit={isEdit} segmentos={segmentos} sistemas={sistemasConfig} sistemaVinculado={sistemaVinculado} onSet={set} onOpenSegmentacao={() => selecionar({ tipo: 'segmentacao' })} />
                )}
                {selecaoAtual.tipo === 'segmentacao' && <PainelSegmentacao form={form} onSet={set} catalogoDominios={catalogoDominios} />}
                {selecaoAtual.tipo === 'bloco' && blocos[selecaoAtual.blocoIndex] && (
                  <PainelBloco
                    bloco={blocos[selecaoAtual.blocoIndex]}
                    index={selecaoAtual.blocoIndex}
                    onPatch={patch => setBloco(selecaoAtual.blocoIndex, patch)}
                    onAddEtapa={tipo => addEtapa(selecaoAtual.blocoIndex, tipo)}
                  />
                )}
                {selecaoAtual.tipo === 'etapa' && blocos[selecaoAtual.blocoIndex]?.etapas[selecaoAtual.etapaIndex] && (
                  <PainelEtapa
                    etapa={blocos[selecaoAtual.blocoIndex].etapas[selecaoAtual.etapaIndex]}
                    blocoIndex={selecaoAtual.blocoIndex}
                    etapaIndex={selecaoAtual.etapaIndex}
                    tours={tours}
                    campanhas={campanhas}
                    identificadorSistema={identificadorSistema}
                    podeGerenciarTours={podeGerenciarTours}
                    criandoTour={criandoTourInline}
                    erroCriacaoTour={erroTourInline}
                    destinoNovoTour={destinoNovoTour}
                    estadoSistemas={estadoSistemas}
                    sistemasParaEscolha={!form.sistema_id && estadoSistemas === 'pronto' && sistemasConfig.length > 1 ? sistemasConfig : null}
                    sistemaNovoTour={sistemaNovoTour}
                    onSistemaNovoTour={setSistemaNovoTour}
                    onRecarregarSistemas={() => setTentativaSistemas(n => n + 1)}
                    onCriarTour={() => {
                      if (destinoNovoTour.tipo !== 'pronto') return
                      criarTourInline(destinoNovoTour.identificador, selecaoAtual.blocoIndex, selecaoAtual.etapaIndex)
                    }}
                    podeVisualizarTours={podeVisualizarTours}
                    podeVisualizarCampanhas={podeVisualizarCampanhas}
                    carregandoCatalogos={carregandoCatalogos}
                    avisoCatalogos={avisoCatalogos}
                    onAtualizarCatalogos={atualizarCatalogos}
                    onPatch={patch => setEtapa(selecaoAtual.blocoIndex, selecaoAtual.etapaIndex, patch)}
                  />
                )}
              </div>

              <div ref={pendenciasRef} tabIndex={-1} className="rounded-b-[28px] border-t border-outline-variant/50 bg-surface-container-low/40 p-4">
                <ListaPendencias pendencias={pendencias} jornadaAtiva={form.ativo} onIr={irParaPendencia} />
              </div>
            </div>

            <div ref={previaRef} className="min-w-0 rounded-[28px] border border-outline-variant bg-surface p-4 shadow-sm xl:col-start-2 min-[1680px]:col-start-3 min-[1680px]:row-start-1">
              <h3 ref={previaTituloRef} tabIndex={-1} className="text-label-md font-bold uppercase tracking-wide text-primary">Prévia ilustrativa</h3>
              <p className="mt-1 text-body-md text-on-surface-variant">Simula o rascunho, mesmo sem salvar; não é a tela real. Os usuários só veem a Central de ajuda quando ela está habilitada para o sistema. O teste na aplicação usa a última versão salva.</p>
              <Button
                type="button"
                onClick={abrirPreviewHospedado}
                variant="secondary"
                className="mt-3"
                fullWidthMobile
                iconLeft={<span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>visibility</span>}
              >
                Testar na aplicação
              </Button>
              <JornadaProdutoPreview
                form={form}
                blocos={blocos}
                blocoAbertoIndex={previewBlocoIndex}
                onAbrirBloco={setPreviewBlocoIndex}
              />
            </div>
          </fieldset>
        </form>

      </section>
      {pacoteParaRemover !== null && blocos[pacoteParaRemover] && (
        <ConfirmDialog
          title={`Excluir o pacote ${pacoteParaRemover + 1}?`}
          description={textoRemocaoPacote(blocos[pacoteParaRemover])}
          confirmLabel="Excluir pacote"
          variant="danger"
          onCancel={cancelarRemocao}
          onConfirm={() => { removeBloco(pacoteParaRemover); setPacoteParaRemover(null) }}
        />
      )}
      {testeAberto && id && (
        <TestarJornadaModal
          jornada={{ id, titulo: form.titulo, sistema_id: form.sistema_id || null, dominios: form.segmentar_dominios }}
          onFechar={() => setTesteAberto(false)}
        />
      )}
    </div>
  )
}

function textoRemocaoPacote(bloco: BlocoFormState): string {
  const total = bloco.etapas.length
  const salvo = Boolean(bloco.id) || bloco.etapas.some(e => e.id)
  return [
    `O pacote “${bloco.titulo.trim() || 'Sem título'}” tem ${total} ${total === 1 ? 'etapa, que também será excluída' : 'etapas, que também serão excluídas'}.`,
    salvo ? 'Há itens já salvos: quando você salvar a jornada, o progresso das pessoas nessas etapas deixa de contar e o histórico perde o vínculo com elas.' : '',
    'Nada é gravado até você salvar a jornada.',
  ].filter(Boolean).join(' ')
}

function ListaPendencias({ pendencias, jornadaAtiva, onIr }: { pendencias: Pendencia[]; jornadaAtiva: boolean; onIr: (p: Pendencia) => void }) {
  const erros = pendencias.filter(p => p.nivel !== 'atencao').length
  const atencoes = pendencias.length - erros
  const total = [
    erros ? `${erros} ${erros === 1 ? 'pendência' : 'pendências'}` : '',
    atencoes ? `${atencoes} ${atencoes === 1 ? 'ponto' : 'pontos'} para conferir` : '',
  ].filter(Boolean).join(' · ')
  return (
    <>
      <p className="mb-2 text-label-md font-bold text-on-surface" role="status">{jornadaAtiva ? 'Antes de salvar' : 'Antes de publicar'}{total && `: ${total}`}</p>
      {pendencias.length === 0 ? (
        <p className="flex items-start gap-2 text-body-md text-tertiary"><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>task_alt</span>Nenhuma pendência encontrada aqui. O sistema confere tudo ao salvar.</p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto text-body-md text-on-surface-variant">
          {pendencias.map((p, i) => (
            <li key={`${i}-${p.mensagem}`} className="rounded-xl border border-outline-variant bg-surface p-2">
              <p className="break-words">{p.mensagem}</p>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <span className={`text-label-sm font-bold ${impedeSalvar(p, jornadaAtiva) ? 'text-error' : 'text-on-surface-variant'}`}>
                  {p.nivel === 'atencao' ? 'Conferir' : impedeSalvar(p, jornadaAtiva) ? 'Impede salvar' : 'Só para publicar'}
                </span>
                <button type="button" onClick={() => onIr(p)} aria-label={`Ir para o item: ${p.mensagem}`} className="min-h-11 text-label-md font-bold text-primary hover:underline">Ir para o item</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function tituloPainel(selecionado: Selecionado, blocos: BlocoFormState[]): string {
  if (selecionado.tipo === 'segmentacao') return 'Público e segmentação'
  if (selecionado.tipo === 'bloco') return blocos[selecionado.blocoIndex]?.titulo || `Pacote ${selecionado.blocoIndex + 1}`
  if (selecionado.tipo === 'etapa') return blocos[selecionado.blocoIndex]?.etapas[selecionado.etapaIndex]?.titulo || `Etapa ${selecionado.etapaIndex + 1}`
  return 'Informações da jornada'
}

const ATALHO = 'inline-flex min-h-11 items-center rounded-full border border-outline-variant bg-surface px-3 text-label-md font-bold text-primary hover:border-primary'

const ACAO_ICONE = 'flex h-11 w-11 items-center justify-center rounded-full transition-colors disabled:opacity-30'

function AcoesOrdem({ chave, alvo, nome, primeiro, ultimo, travado, onMove, onRemove }: { chave: string; alvo: 'pacote' | 'etapa'; nome: string; primeiro: boolean; ultimo: boolean; travado: boolean;onMove: (dir: -1 | 1) => void; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-end gap-1 border-t border-outline-variant/50 px-2 py-1">
      <Tooltip label="Mover para cima">
        <button type="button" data-foco={`${chave}:cima`} onClick={() => onMove(-1)} disabled={primeiro || travado} aria-label={`Mover ${nome} para cima`} className={`${ACAO_ICONE} text-on-surface-variant hover:bg-surface-container-low`}><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>arrow_upward</span></button>
      </Tooltip>
      <Tooltip label="Mover para baixo">
        <button type="button" data-foco={`${chave}:baixo`} onClick={() => onMove(1)} disabled={ultimo || travado} aria-label={`Mover ${nome} para baixo`} className={`${ACAO_ICONE} text-on-surface-variant hover:bg-surface-container-low`}><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>arrow_downward</span></button>
      </Tooltip>
      <Tooltip label={`Remover ${alvo}`}>
        <button type="button" onClick={onRemove} disabled={travado} aria-label={`Remover ${nome}`} className={`${ACAO_ICONE} text-error hover:bg-error-container`}><span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>delete</span></button>
      </Tooltip>
    </div>
  )
}

function ItemEstrutura({ chave, rotulo, titulo, detalhe, selecionado, onClick }: { chave?: string; rotulo: string; titulo: string; detalhe?: string; selecionado: boolean; onClick: () => void }) {
  return (
    <button type="button" data-foco={chave && `${chave}:item`} onClick={onClick} aria-current={selecionado ? 'true' : undefined} className="flex min-h-11 w-full items-center gap-3 rounded-t-2xl p-3 text-left transition-colors hover:bg-surface-container-low/60">
      <span className="min-w-0 flex-1">
        <span className="block text-label-sm font-bold uppercase text-on-surface-variant">{rotulo}</span>
        <span className="block break-words text-body-md font-bold text-on-surface">{titulo}</span>
        {detalhe && <span className="block text-label-md text-on-surface-variant">{detalhe}</span>}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-label-md font-bold text-primary">
        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>edit</span>
        Editar
      </span>
    </button>
  )
}

function bordaItem(selecionado: boolean): string {
  return `rounded-2xl border ${selecionado ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-outline-variant bg-surface'}`
}

// Única área onde a composição muda (adicionar, ordenar, remover); a prévia é só leitura.
function EstruturaJornada({ tituloRef, titulo, blocos, selecionado, onSelecionar, onAddBloco, onAddEtapa, onMoveBloco, onRemoveBloco, onMoveEtapa, onRemoveEtapa, ordemTravada }: {
  tituloRef: RefObject<HTMLHeadingElement>
  titulo: string
  blocos: BlocoFormState[]
  selecionado: Selecionado
  onSelecionar: (alvo: Selecionado) => void
  onAddBloco: () => void
  onAddEtapa: (blocoIndex: number, tipo: TipoEtapaJornada) => void
  onMoveBloco: (index: number, dir: -1 | 1) => void
  onRemoveBloco: (index: number) => void
  onMoveEtapa: (blocoIndex: number, etapaIndex: number, dir: -1 | 1) => void
  onRemoveEtapa: (blocoIndex: number, etapaIndex: number) => void
  ordemTravada: boolean
}) {
  const informacoes = selecionado.tipo === 'jornada' || selecionado.tipo === 'segmentacao'
  return (
    <div className="rounded-[28px] border border-outline-variant bg-surface p-4 shadow-sm">
      <h3 ref={tituloRef} tabIndex={-1} className="text-title-md font-bold text-on-surface">Estrutura da jornada</h3>
      <p className="mt-1 text-body-md text-on-surface-variant">Pacotes agrupam etapas. A ordem daqui é a ordem da jornada.</p>
      {ordemTravada && <p role="status" className="mt-2 text-label-md font-bold text-on-surface-variant">Criando o Tour: mover e excluir voltam em instantes.</p>}

      <div className={`mt-3 ${bordaItem(informacoes)}`}>
        <ItemEstrutura rotulo="Informações da jornada" titulo={titulo || 'Sem título'} detalhe="Título, sistema, regras e público" selecionado={informacoes} onClick={() => onSelecionar({ tipo: 'jornada' })} />
      </div>

      {blocos.length === 0 ? (
        <p className="mt-3 rounded-2xl border border-dashed border-outline-variant p-4 text-center text-body-md text-on-surface-variant">Nenhum pacote ainda.</p>
      ) : (
        <ol className="mt-3 space-y-3">
          {blocos.map((bloco, bi) => {
            const pacoteSelecionado = selecionado.tipo === 'bloco' && selecionado.blocoIndex === bi
            return (
              <li key={bi} className="rounded-[20px] border border-outline-variant bg-surface-container-low/40 p-2">
                <div className={bordaItem(pacoteSelecionado)}>
                  <ItemEstrutura chave={`b${bi}`} rotulo={`Pacote ${bi + 1}${bloco.ativo ? '' : ' · inativo'}`} titulo={bloco.titulo || 'Sem título'} selecionado={pacoteSelecionado} onClick={() => onSelecionar({ tipo: 'bloco', blocoIndex: bi })} />
                  <AcoesOrdem chave={`b${bi}`} alvo="pacote" nome={`pacote ${bi + 1}`} primeiro={bi === 0} ultimo={bi === blocos.length - 1} travado={ordemTravada} onMove={dir => onMoveBloco(bi, dir)} onRemove={() => onRemoveBloco(bi)} />
                </div>

                <div className="mt-2 border-l-2 border-outline-variant pl-2">
                  {bloco.etapas.length === 0 ? (
                    <p className="p-2 text-body-md text-on-surface-variant">Nenhuma etapa neste pacote.</p>
                  ) : (
                    <ol className="space-y-2">
                      {bloco.etapas.map((etapa, ei) => {
                        const etapaSelecionada = selecionado.tipo === 'etapa' && selecionado.blocoIndex === bi && selecionado.etapaIndex === ei
                        return (
                          <li key={ei} className={bordaItem(etapaSelecionada)}>
                            <ItemEstrutura chave={`e${bi}-${ei}`} rotulo={`Etapa ${ei + 1} · ${tipoEtapaConfig(etapa.tipo).label}${etapa.ativo ? '' : ' · inativa'}`} titulo={etapa.titulo || 'Sem título'} selecionado={etapaSelecionada} onClick={() => onSelecionar({ tipo: 'etapa', blocoIndex: bi, etapaIndex: ei })} />
                            <AcoesOrdem chave={`e${bi}-${ei}`} alvo="etapa" nome={`etapa ${ei + 1} do pacote ${bi + 1}`} primeiro={ei === 0} ultimo={ei === bloco.etapas.length - 1} travado={ordemTravada} onMove={dir => onMoveEtapa(bi, ei, dir)} onRemove={() => onRemoveEtapa(bi, ei)} />
                          </li>
                        )
                      })}
                    </ol>
                  )}

                  <p className="mb-1 mt-3 text-label-md font-bold text-on-surface-variant">Adicionar etapa</p>
                  <div className="flex flex-wrap gap-2">
                    {TIPOS_ETAPA.map(tipo => (
                      <button key={tipo.value} type="button" data-foco={tipo.value === 'tour' ? `b${bi}:add` : undefined} onClick={() => onAddEtapa(bi, tipo.value)} aria-label={`Adicionar etapa ${tipo.label} ao pacote ${bi + 1}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-outline-variant bg-surface px-3 text-label-md font-bold text-primary transition-colors hover:border-primary">
                        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>{tipo.icon}</span>
                        {tipo.label}
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <Button type="button" data-foco="add-pacote" onClick={onAddBloco} variant="secondary" className="mt-3 w-full" iconLeft={<span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>add</span>}>Adicionar pacote</Button>
    </div>
  )
}

type AbaCentralPrevia = 'JORNADAS' | 'DOCUMENTACAO' | 'NOVIDADE'
const ABAS_CENTRAL_PREVIA: Array<{ id: AbaCentralPrevia; rotulo: string }> = [
  { id: 'JORNADAS', rotulo: 'Jornadas' },
  { id: 'DOCUMENTACAO', rotulo: 'Documentações' },
  { id: 'NOVIDADE', rotulo: 'Novidades' },
]

// Em fluxo normal e sem altura fixa: nada encolhe, rola por dentro ou se sobrepõe.
function JornadaProdutoPreview({ form, blocos, blocoAbertoIndex, onAbrirBloco }: {
  form: FormState
  blocos: BlocoFormState[]
  blocoAbertoIndex: number | null
  onAbrirBloco: (blocoIndex: number | null) => void
}) {
  const [aba, setAba] = useState<AbaCentralPrevia>('JORNADAS')
  // Seleção ou mudança de composição na estrutura volta à aba Jornadas.
  useEffect(() => { setAba('JORNADAS') }, [blocoAbertoIndex, blocos.length])
  const blocoAberto = blocoAbertoIndex == null ? null : blocos[blocoAbertoIndex]
  const blocosAtivos = blocos.filter(b => b.ativo).length
  const descricao = form.descricao.trim()

  return (
    <div className="mx-auto mt-3 w-full max-w-[400px] break-words rounded-[20px] border border-[#e0e2ef] bg-white shadow-sm">
      <div className="border-b border-[#e0e2ef]/70 px-[18px] py-4">
        <h3 className="m-0 text-[16px] font-extrabold text-[#0b1c30]">Central de ajuda</h3>
      </div>

      <div className="flex flex-col gap-[14px] px-4 py-[14px]">
        {/* Mesmos rótulos das abas da Central real (widget.js CENTRAL_ABAS). Só visual: estado local, sem fetch nem dados de catálogo. */}
        <div role="tablist" aria-label="Seções da Central de ajuda" className="flex flex-wrap gap-1.5">
          {ABAS_CENTRAL_PREVIA.map((a, i) => {
            const sel = aba === a.id
            return (
              <button
                key={a.id}
                type="button"
                role="tab"
                id={`previa-aba-${a.id}`}
                aria-selected={sel}
                aria-controls="previa-aba-painel"
                tabIndex={sel ? 0 : -1}
                onClick={() => setAba(a.id)}
                onKeyDown={e => {
                  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
                  e.preventDefault()
                  const prox = ABAS_CENTRAL_PREVIA[(i + (e.key === 'ArrowRight' ? 1 : ABAS_CENTRAL_PREVIA.length - 1)) % ABAS_CENTRAL_PREVIA.length]
                  setAba(prox.id)
                  document.getElementById(`previa-aba-${prox.id}`)?.focus()
                }}
                className={`min-h-9 rounded-full border px-3 text-[12px] font-extrabold transition-colors ${sel ? 'border-[#0058be] bg-[#eff4ff] text-[#0058be]' : 'border-[#e0e2ef] text-[#727785] hover:bg-[#f1f3fa]'}`}
              >
                {a.rotulo}
              </button>
            )
          })}
        </div>
        <div id="previa-aba-painel" role="tabpanel" aria-labelledby={`previa-aba-${aba}`} className="flex flex-col gap-[14px]">
          {aba !== 'JORNADAS' ? (
            <div className="rounded-[14px] border border-dashed border-[#e0e2ef] bg-[#f8f9ff] p-4 text-[12.5px] leading-[1.45] text-[#424754]">
              <p className="m-0 font-extrabold text-[#0b1c30]">{aba === 'DOCUMENTACAO' ? 'Documentações' : 'Novidades'} são gerenciadas por sistema</p>
              <p className="m-0 mt-1">O catálogo desta aba é cadastrado em Jornadas → Central de Ajuda, por sistema, e não faz parte desta jornada. Esta prévia não carrega nem edita esse conteúdo.</p>
            </div>
          ) : blocoAberto ? (
            <PreviewEtapasPacote bloco={blocoAberto} blocoIndex={blocoAbertoIndex!} onVoltar={() => onAbrirBloco(null)} />
          ) : (
            <>
              <div aria-hidden="true" className="flex h-9 items-center gap-2 rounded-[10px] border border-[#e0e2ef] bg-[#f8f9ff] px-2.5 text-[12.5px] text-[#8a90a3]">
                <span className={`${ICONE_CONTIDO} text-[16px]`}>search</span>
                <span className="truncate">Buscar etapas, pacotes ou jornadas</span>
              </div>

              <div className="flex flex-col gap-[14px]">
                <h4 className="m-0 text-[11px] font-extrabold uppercase tracking-[.04em] text-[#8a90a3]">Jornadas</h4>
                <div className="up-jorn-jornada">
                  <p className="m-0 text-[14px] font-extrabold text-[#0b1c30]">{form.titulo || 'Jornada de ativação'}</p>
                  {descricao && <p className="mb-2 mt-1 text-[12.5px] leading-[1.4] text-[#424754]">{descricao}</p>}
                  {blocos.length > 0 && <p className="mb-2 text-[11px] font-bold text-[#727785]">0 de {blocos.length} pacotes concluídos</p>}

                  {blocos.length === 0 ? (
                    <p className="m-0 mt-2 rounded-[14px] border border-dashed border-[#e0e2ef] bg-[#f8f9ff] p-5 text-center text-[13px] text-[#727785]">Nenhum pacote ainda.</p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {blocos.map((bloco, bi) => (
                        <PreviewPacoteCard key={bi} bloco={bloco} index={bi} onOpen={() => onAbrirBloco(bi)} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="rounded-b-[20px] border-t border-[#e0e2ef] px-4 py-3 text-[11px] font-bold text-[#727785]">
        {blocosAtivos} pacote{blocosAtivos === 1 ? '' : 's'} ativo{blocosAtivos === 1 ? '' : 's'} nesta prévia
      </div>
    </div>
  )
}

function PreviewPacoteCard({ bloco, index, onOpen }: { bloco: BlocoFormState; index: number; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-2 rounded-[12px] border border-[#e0e2ef] bg-white p-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-[13px] font-bold text-[#0b1c30]">{bloco.titulo || `Pacote ${index + 1}`}</span>
          <span className={`inline-flex shrink-0 items-center gap-1 text-[10px] font-extrabold uppercase tracking-[.02em] ${bloco.ativo ? 'text-[#8a90a3]' : 'text-[#e65100]'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${bloco.ativo ? 'bg-[#8a90a3]' : 'bg-[#e65100]'}`} />
            {bloco.ativo ? 'Não iniciado' : 'Inativo · oculto ao usuário'}
          </span>
        </span>
        {bloco.descricao && <span className="mt-1 block text-[11.5px] leading-[1.35] text-[#424754]">{bloco.descricao}</span>}
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#e0e2ef]"><span className="block h-full w-0 rounded-full bg-[#0058be]" /></span>
        <span className="mt-1 block text-[11px] font-bold text-[#727785]">0 de {bloco.etapas.length} etapas concluídas</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eff4ff] px-2.5 py-1 text-[11px] font-extrabold text-[#0058be]">
        Abrir
        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[14px]`}>chevron_right</span>
      </span>
    </button>
  )
}

function PreviewEtapasPacote({ bloco, blocoIndex, onVoltar }: { bloco: BlocoFormState; blocoIndex: number; onVoltar: () => void }) {
  return (
    <div>
      <button type="button" onClick={onVoltar} className="mb-2 flex min-h-11 items-center gap-1 text-[12px] font-bold text-[#0058be] hover:underline">
        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[15px]`}>arrow_back</span>
        Voltar para pacotes
      </button>
      <h4 className="m-0 text-[14px] font-extrabold text-[#0b1c30]">{bloco.titulo || `Pacote ${blocoIndex + 1}`}</h4>
      {bloco.descricao && <p className="mb-0 mt-1 text-[12.5px] leading-[1.4] text-[#424754]">{bloco.descricao}</p>}

      {bloco.etapas.length === 0 ? (
        <p className="m-0 mt-3 rounded-[14px] border border-dashed border-[#e0e2ef] bg-[#f8f9ff] p-5 text-center text-[13px] text-[#727785]">Nenhuma etapa neste pacote.</p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {bloco.etapas.map((etapa, ei) => (
            <div key={ei} className="flex items-start gap-2.5 rounded-[12px] border border-[#e0e2ef] bg-white p-3">
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#eff4ff] text-[11px] font-extrabold text-[#0058be]">{ei + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-bold text-[#0b1c30]">{etapa.titulo || `Etapa ${ei + 1}`}</span>
                {etapa.descricao && <span className="mt-0.5 block text-[11.5px] leading-[1.35] text-[#424754]">{etapa.descricao}</span>}
                <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[.02em] text-[#8a90a3]">{tipoEtapaConfig(etapa.tipo).label}{etapa.obrigatoria ? '' : ' · opcional'}{etapa.ativo ? '' : ' · inativa, oculta ao usuário'}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function PainelJornada({ form, slug, isEdit, segmentos, sistemas, sistemaVinculado, onSet, onOpenSegmentacao }: { form: FormState; slug: string; isEdit: boolean; segmentos: number; sistemas: Sistema[]; sistemaVinculado: Jornada['sistema']; onSet: (key: keyof FormState, value: string | boolean | string[]) => void; onOpenSegmentacao: () => void }) {
  // Catálogo ativo + (se já vinculado a um sistema que ficou inativo) o próprio vínculo, sinalizado, para não "virar global".
  const vinculadoInativo = sistemaVinculado && !sistemaVinculado.ativo && form.sistema_id === sistemaVinculado.id
  const opcoesSistema = [
    { value: '', label: 'Todos os sistemas' },
    ...sistemas.map(s => ({ value: s.id, label: s.nome })),
    ...(sistemaVinculado && !sistemas.some(s => s.id === sistemaVinculado.id) ? [{ value: sistemaVinculado.id, label: `${sistemaVinculado.nome} (inativo)` }] : []),
  ]
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Título <span className="text-error">*</span></span>
        <input data-campo="titulo" required value={form.titulo} onChange={e => onSet('titulo', e.target.value)} placeholder="Ex: Primeiros passos na agenda" className={field} />
        {isEdit && slug && <span className="mt-1 block text-label-sm text-outline">O slug não muda ao editar o título.</span>}
      </label>
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Descrição</span>
        <textarea rows={4} value={form.descricao} onChange={e => onSet('descricao', e.target.value)} placeholder="Texto de apresentação exibido na central de onboarding." className={textarea} />
      </label>
      <div>
        <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Sistema</label>
        <Select ariaLabel="Sistema da jornada" value={form.sistema_id} options={opcoesSistema} onChange={v => onSet('sistema_id', v)} />
        <p className={`mt-1 text-label-sm ${vinculadoInativo ? 'text-error' : 'text-outline'}`}>
          {vinculadoInativo
            ? 'Sistema inativo: esta jornada não é exibida nem recebe eventos até o sistema ser reativado.'
            : form.sistema_id
              ? 'Tours e campanhas das etapas precisam ser deste sistema. Trocar o sistema só é possível com a jornada inativa e sem eventos.'
              : 'Todos os sistemas: referências livres (comportamento atual). Trocar o sistema depois só é possível com a jornada inativa e sem eventos.'}
        </p>
      </div>
      <SwitchRow checked={form.ativo} onChange={v => onSet('ativo', v)} title={form.ativo ? 'Jornada ativa' : 'Jornada inativa'} desc="Jornadas inativas não aparecem para os usuários." />
      <OpcoesAvancadas resumo="Refazer etapas, ordem dos pacotes e avaliação" abrirSe={form.permitir_refazer || !form.permitir_pacotes_fora_ordem || form.feedback_habilitado}>
        <SwitchRow checked={form.permitir_refazer} onChange={v => onSet('permitir_refazer', v)} title="Permitir refazer etapas" desc="Etapas concluídas continuam acessíveis para o usuário final." />
        <SwitchRow checked={form.permitir_pacotes_fora_ordem} onChange={v => onSet('permitir_pacotes_fora_ordem', v)} title="Liberar pacotes fora de ordem" desc="Se desligado, o usuário precisa concluir o pacote anterior." />
        <SwitchRow checked={form.feedback_habilitado} onChange={v => onSet('feedback_habilitado', v)} title="Pedir avaliação ao concluir" desc="Opcional para o usuário: 3 opções (não ajudou, ajudou, muito útil), sem texto livre. Uma resposta por usuário nesta jornada." />
      </OpcoesAvancadas>
      <button type="button" onClick={onOpenSegmentacao} className="flex w-full items-center justify-between rounded-2xl border border-outline-variant bg-surface-container-low/60 p-3 text-left transition-colors hover:border-primary">
        <span>
          <span className="block text-body-md font-bold text-on-surface">Público e segmentação</span>
          <span className="block text-label-md text-on-surface-variant">{segmentos === 0 ? 'Exibir para todos' : `${segmentos} regra${segmentos === 1 ? '' : 's'} definida${segmentos === 1 ? '' : 's'}`}</span>
        </span>
        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] text-on-surface-variant`}>chevron_right</span>
      </button>
    </div>
  )
}

function PainelSegmentacao({ form, onSet, catalogoDominios }: { form: FormState; onSet: (key: keyof FormState, value: string | boolean | string[]) => void; catalogoDominios: string[] }) {
  return (
    <div className="space-y-4">
      <p className="text-body-md text-on-surface-variant">Opcional. Deixe tudo vazio para exibir a jornada para todos os usuários.</p>
      {SEGMENTOS.map(({ key, label, hint }) => (
        <div key={key}>
          <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">{label}</label>
          <ChipInput ariaLabel={label} values={form[key]} onChange={v => onSet(key, v)} placeholder={`${hint} — Enter ou vírgula`} />
        </div>
      ))}
      <div>
        <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Domínios permitidos</label>
        <CampoDominiosJornada
          catalogo={catalogoDominios}
          value={form.segmentar_dominios}
          onChange={v => onSet('segmentar_dominios', v)}
        />
      </div>
    </div>
  )
}

// Jornada não tem sistema/tela (ver comentário de FormState.segmentar_dominios
// acima) — o catálogo é a união de Sistema.dominios de todos os sistemas do
// tenant, não de um único sistema como em CampanhaForm/tours Form.tsx. Mesmo
// tratamento de preservar valores fora do catálogo atual (drift histórico).
function CampoDominiosJornada({ catalogo, value, onChange }: {
  catalogo: string[]
  value: string[]
  onChange: (value: string[]) => void
}) {
  const foraDoCatalogo = value.filter(v => !catalogo.includes(v))
  const opcoes = [...catalogo, ...foraDoCatalogo]

  function alternar(dominio: string) {
    onChange(value.includes(dominio) ? value.filter(v => v !== dominio) : [...value, dominio])
  }

  if (opcoes.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-outline-variant bg-surface-container-low/60 p-3 text-body-sm text-on-surface-variant">
        Nenhum domínio cadastrado ainda em nenhum sistema (Configurações → Sistemas). Cadastre lá pra poder restringir esta jornada a um ou mais domínios.
      </p>
    )
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {opcoes.map(dominio => (
        <label
          key={dominio}
          className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-label-sm font-semibold ${value.includes(dominio) ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant bg-white text-on-surface'}`}
        >
          <input type="checkbox" checked={value.includes(dominio)} onChange={() => alternar(dominio)} className="h-3 w-3 accent-primary" />
          {dominio}
          {!catalogo.includes(dominio) && <span className="text-[10px] font-normal text-on-surface-variant">(fora do catálogo)</span>}
        </label>
      ))}
    </div>
  )
}

function PainelBloco({ bloco, index, onPatch, onAddEtapa }: { bloco: BlocoFormState; index: number; onPatch: (patch: Partial<BlocoFormState>) => void; onAddEtapa: (tipo: TipoEtapaJornada) => void }) {
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Título do pacote <span className="text-error">*</span></span>
        <input data-campo="bloco-titulo" required value={bloco.titulo} onChange={e => onPatch({ titulo: e.target.value })} placeholder={`Pacote ${index + 1}`} className={field} />
      </label>
      {bloco.etapas.length === 0 && (
        <div role="group" aria-labelledby="escolha-primeira-etapa" className="rounded-2xl border border-primary/40 bg-primary/5 p-3">
          <p id="escolha-primeira-etapa" className="text-body-md font-bold text-on-surface">Como será a primeira etapa?</p>
          <p className="mt-0.5 text-label-md text-on-surface-variant">Depois você pode adicionar outras, de qualquer tipo.</p>
          <div className="mt-2 space-y-2">
            {TIPOS_ETAPA.map(tipo => (
              <button key={tipo.value} type="button" data-escolha={tipo.value} onClick={() => onAddEtapa(tipo.value)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-outline-variant bg-surface p-3 text-left transition-colors hover:border-primary">
                <span aria-hidden="true" className={`${ICONE_CONTIDO} shrink-0 text-[20px] text-primary`}>{tipo.icon}</span>
                <span className="min-w-0">
                  <span className="block text-body-md font-bold text-primary">{tipo.label}</span>
                  <span className="block text-label-md text-on-surface-variant">{tipo.desc}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Descrição</span>
        <textarea rows={3} value={bloco.descricao} onChange={e => onPatch({ descricao: e.target.value })} placeholder="Explique o objetivo deste pacote." className={textarea} />
      </label>
      <div data-campo="bloco-ativo"><SwitchRow checked={bloco.ativo} onChange={v => onPatch({ ativo: v })} title={bloco.ativo ? 'Pacote ativo' : 'Pacote inativo'} desc="Pacotes inativos não aparecem na jornada." /></div>
      <SwitchRow checked={bloco.obrigatorio} onChange={v => onPatch({ obrigatorio: v })} title="Pacote obrigatório" desc="O usuário precisa concluir este pacote para avançar." />
    </div>
  )
}

function PainelEtapa({ etapa, blocoIndex, etapaIndex, tours: todosTours, campanhas: todasCampanhas, identificadorSistema, podeGerenciarTours, criandoTour, erroCriacaoTour, destinoNovoTour, estadoSistemas, sistemasParaEscolha, sistemaNovoTour, onSistemaNovoTour, onRecarregarSistemas, onCriarTour, podeVisualizarTours, podeVisualizarCampanhas, carregandoCatalogos, avisoCatalogos, onAtualizarCatalogos, onPatch }: { etapa: EtapaFormState; blocoIndex: number; etapaIndex: number; tours: TourGuiado[] | null; campanhas: Campanha[] | null; identificadorSistema: string | null; podeGerenciarTours: boolean; criandoTour: boolean; erroCriacaoTour: string | null; destinoNovoTour: SistemaTourExclusivo; estadoSistemas: 'carregando' | 'pronto' | 'erro'; sistemasParaEscolha: Sistema[] | null; sistemaNovoTour: string; onSistemaNovoTour: (id: string) => void; onRecarregarSistemas: () => void; onCriarTour: () => void; podeVisualizarTours: boolean; podeVisualizarCampanhas: boolean; carregandoCatalogos: boolean; avisoCatalogos: string; onAtualizarCatalogos: () => void; onPatch: (patch: Partial<EtapaFormState>) => void }) {
  // F04: jornada de um sistema só oferece tours/campanhas desse sistema. A seleção atual incompatível continua visível
  // (não é apagada); o aviso orienta e o servidor recusa o salvamento. "Todos os sistemas" = referências livres.
  const compativel = (sistema: string) => !identificadorSistema || sistema === identificadorSistema
  const tours = todosTours && todosTours.filter(t => compativel(t.sistema) || t.id === etapa.tour_id)
  const campanhas = todasCampanhas && todasCampanhas.filter(c => compativel(c.sistema) || c.id === etapa.campanha_id)
  const tourIncompativel = Boolean(etapa.tour_id && todosTours?.some(t => t.id === etapa.tour_id && !compativel(t.sistema)))
  const campanhaIncompativel = Boolean(etapa.campanha_id && todasCampanhas?.some(c => c.id === etapa.campanha_id && !compativel(c.sistema)))
  const avisoSistema = (incompativel: boolean) => (
    <p className={`mt-1 text-label-sm ${incompativel ? 'text-error' : 'text-outline'}`}>
      {incompativel
        ? `A seleção atual é de outro sistema e não pode ser salva nesta jornada (sistema: ${identificadorSistema}). Escolha uma opção compatível.`
        : identificadorSistema ? `Mostrando só conteúdos do sistema "${identificadorSistema}".` : 'Todos os sistemas: referências livres.'}
    </p>
  )
  const tourVinculado = todosTours?.find(t => t.id === etapa.tour_id)
  const titulosAnteriores = [tourVinculado?.titulo, todasCampanhas?.find(c => c.id === etapa.campanha_id)?.titulo]
  const selecionarReferencia = (patch: Partial<EtapaFormState>, titulo: string | undefined) =>
    onPatch({ ...patch, titulo: tituloDaEtapa(etapa.titulo, titulosAnteriores, titulo) })
  // Fora de um catálogo lido com sucesso (excluído ou não liberado para jornadas), não há o que abrir.
  const podeAbrirPassos = podeGerenciarTours && Boolean(etapa.tour_id) && (todosTours === null || Boolean(tourVinculado))
  // aria-disabled (e não disabled) para o botão não perder o foco enquanto atualiza.
  const atualizarLista = (nome: 'tours' | 'campanhas') => (
    <div>
      <button type="button" aria-disabled={carregandoCatalogos || criandoTour} onClick={onAtualizarCatalogos} className="inline-flex min-h-11 items-center gap-1.5 text-label-md font-bold text-primary hover:underline aria-disabled:opacity-50">
        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>refresh</span>
        {carregandoCatalogos ? 'Atualizando...' : `Atualizar lista de ${nome}`}
      </button>
      <p role="status" className="break-words text-label-sm text-on-surface-variant">{avisoCatalogos}</p>
    </div>
  )
  return (
    <div className="space-y-4">
      <p className="text-label-md font-bold text-primary">Pacote {blocoIndex + 1} · Etapa {etapaIndex + 1}</p>
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Título da etapa <span className="text-error">*</span></span>
        <input data-campo="etapa-titulo" required value={etapa.titulo} onChange={e => onPatch({ titulo: e.target.value })} placeholder="Ex: Conheça a agenda" className={field} />
        {etapa.tipo !== 'link' && <span className="mt-1 block text-label-sm text-outline">Em branco, recebe o título do conteúdo escolhido abaixo.</span>}
      </label>
      <label className="block">
        <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Descrição</span>
        <textarea rows={3} value={etapa.descricao} onChange={e => onPatch({ descricao: e.target.value })} placeholder="Texto exibido para esta etapa." className={textarea} />
      </label>
      <div>
        <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Tipo <span className="text-error">*</span></label>
        <Select ariaLabel="Tipo da etapa" size="sm" value={etapa.tipo} onChange={v => onPatch({ tipo: v as TipoEtapaJornada })} options={TIPOS_ETAPA.map(t => ({ value: t.value, label: t.label }))} />
      </div>
      {etapa.tipo === 'tour' && (
        <div data-campo="etapa-ref">
          <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Tour guiado <span className="text-error">*</span></label>
           <Select ariaLabel="Tour guiado" size="sm" value={etapa.tour_id} onChange={v => selecionarReferencia({ tour_id: v }, todosTours?.find(t => t.id === v)?.titulo)} placeholder="Selecione um tour existente" options={tours?.map(t => ({ value: t.id, label: `${t.titulo} · ${resumoQualidadeTour(t)}` })) ?? (etapa.tour_id ? [{ value: etapa.tour_id, label: 'Tour atual (catálogo indisponível)' }] : [])} />
           {podeAbrirPassos && (
             <div className="mt-3 rounded-2xl border border-outline-variant bg-surface-container-low/50 p-3">
               <Link to={`/tours/${encodeURIComponent(etapa.tour_id)}/editar?gravar=1`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-primary bg-surface px-4 text-label-md font-bold text-primary hover:bg-primary/5">
                 <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[16px]`}>open_in_new</span>
                 {rotuloPassosTour(tourVinculado)}
                 <span className="sr-only"> (abre em nova aba)</span>
               </Link>
               <p className="mt-2 text-label-sm text-on-surface-variant">O Tour abre em uma nova aba. Grave ou ajuste os passos e <strong>salve o Tour</strong> lá. Depois, volte aqui e atualize a lista. Sua jornada continua aberta nesta aba.</p>
             </div>
           )}
           {podeVisualizarTours && atualizarLista('tours')}
           {podeGerenciarTours ? (
             <div className="mt-2">
               {sistemasParaEscolha && (
                 <div className="mb-1">
                   <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Sistema do novo Tour</span>
                   <Select ariaLabel="Sistema do novo Tour" size="sm" value={sistemaNovoTour} onChange={onSistemaNovoTour} placeholder="Selecione um sistema" options={sistemasParaEscolha.map(s => ({ value: s.id, label: s.nome }))} />
                 </div>
               )}
               <button type="button" disabled={criandoTour || carregandoCatalogos || destinoNovoTour.tipo !== 'pronto'} onClick={onCriarTour} className="min-h-11 text-label-md font-bold text-primary hover:underline disabled:opacity-50">{criandoTour ? 'Criando rascunho...' : '+ Criar Tour exclusivo desta Jornada'}</button>
               <p role="status" className={`break-words text-label-sm ${destinoNovoTour.tipo === 'indisponivel' && estadoSistemas !== 'carregando' ? 'text-error' : 'text-outline'}`}>
                 {estadoSistemas === 'carregando' ? 'Carregando sistemas...'
                   : destinoNovoTour.tipo === 'indisponivel' ? destinoNovoTour.motivo
                     : destinoNovoTour.tipo === 'escolher' ? 'Escolha o sistema do novo Tour para criá-lo.'
                       : destinoNovoTour.nome ? `O novo Tour será um rascunho do sistema “${destinoNovoTour.nome}”.`
                         : 'Nenhum sistema ativo cadastrado: o rascunho usará o identificador provisório “aplicacao”.'}
               </p>
               {estadoSistemas === 'erro' && <button type="button" onClick={onRecarregarSistemas} className="min-h-11 text-label-md font-bold text-primary hover:underline">Tentar carregar os sistemas novamente</button>}
             </div>
           ) : <p className="mt-2 text-label-sm text-on-surface-variant">Você não tem permissão para criar Tours inline.</p>}
           {erroCriacaoTour && <p className="mt-1 rounded-lg bg-error-container p-2 text-label-sm text-on-error-container">{erroCriacaoTour}</p>}
          {tours !== null && avisoSistema(tourIncompativel)}
          {tours === null && <p className="mt-1 text-label-sm text-outline">O catálogo de Tours não está disponível. A referência atual será preservada e validada pelo servidor.</p>}
          {tours?.length === 0 && <p className="mt-1 text-label-sm text-outline">Nenhum tour guiado cadastrado ainda.</p>}
        </div>
      )}
      {etapa.tipo === 'campanha' && (
        <div data-campo="etapa-ref">
          <label className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Campanha <span className="text-error">*</span></label>
          <Select ariaLabel="Campanha" size="sm" value={etapa.campanha_id} onChange={v => selecionarReferencia({ campanha_id: v }, todasCampanhas?.find(c => c.id === v)?.titulo)} placeholder="Selecione uma campanha existente" options={campanhas?.map(c => ({ value: c.id, label: `${c.nome_interno} — ${c.titulo}${c.status === 'RASCUNHO' ? ' (rascunho)' : c.status === 'INATIVA' ? ' (inativa)' : ''}` })) ?? (etapa.campanha_id ? [{ value: etapa.campanha_id, label: 'Campanha atual (catálogo indisponível)' }] : [])} />
          {podeVisualizarCampanhas && atualizarLista('campanhas')}
          {campanhas !== null && avisoSistema(campanhaIncompativel)}
          {campanhas === null && <p className="mt-1 text-label-sm text-outline">O catálogo de Campanhas não está disponível. A referência atual será preservada e validada pelo servidor.</p>}
          {campanhas?.length === 0 && <p className="mt-1 text-label-sm text-outline">Nenhuma campanha cadastrada ainda.</p>}
        </div>
      )}
      {etapa.tipo === 'link' && (
        <>
          <label className="block">
            <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">URL <span className="text-error">*</span></span>
            <input data-campo="etapa-ref" type="url" required value={etapa.url} onChange={e => onPatch({ url: e.target.value })} placeholder="https://..." className={field} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Texto do botão</span>
            <input value={etapa.texto_cta} onChange={e => onPatch({ texto_cta: e.target.value })} placeholder="Abrir" className={field} />
          </label>
          <SwitchRow checked={etapa.abrir_nova_aba} onChange={v => onPatch({ abrir_nova_aba: v })} title="Abrir em nova aba" desc="Mantém o produto aberto na aba atual." />
        </>
      )}
      <SwitchRow checked={etapa.obrigatoria} onChange={v => onPatch({ obrigatoria: v })} title="Etapa obrigatória" desc="Conta como requisito de conclusão do pacote." />
      <div data-campo="etapa-ativo"><SwitchRow checked={etapa.ativo} onChange={v => onPatch({ ativo: v })} title="Etapa ativa" desc="Etapas inativas ficam ocultas para os usuários." /></div>
    </div>
  )
}

function SwitchRow({ checked, onChange, title, desc }: { checked: boolean; onChange: (value: boolean) => void; title: string; desc: string }) {
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-2xl border border-outline-variant bg-surface-container-low/50 p-3">
      <ToggleSwitch ariaLabel={title} checked={checked} onChange={onChange} />
      <div>
        <p className="text-body-md font-bold text-on-surface">{title}</p>
        <p className="mt-0.5 text-label-md text-on-surface-variant">{desc}</p>
      </div>
    </div>
  )
}

function ChipInput({ ariaLabel, values, onChange, placeholder }: { ariaLabel: string; values: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [input, setInput] = useState('')

  const commit = () => {
    const toAdd = input.split(',').map(s => s.trim()).filter(s => s && !values.includes(s))
    if (toAdd.length) onChange([...values, ...toAdd])
    setInput('')
  }

  return (
    <div
      className="flex min-h-[42px] cursor-text flex-wrap gap-1.5 rounded-xl border border-outline-variant bg-surface-bright px-2.5 py-2 transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30"
      onClick={e => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}
    >
      {values.map(v => (
        <span key={v} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[12px] font-medium text-primary">
          {v}
          <Tooltip label="Remover">
            <button type="button" onClick={e => { e.stopPropagation(); onChange(values.filter(x => x !== v)) }} aria-label={`Remover ${v}`} className="-my-2 ml-0.5 flex h-11 w-11 items-center justify-center leading-none hover:text-error">
              <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[12px]`}>close</span>
            </button>
          </Tooltip>
        </span>
      ))}
      <input
        aria-label={ariaLabel}
        className="min-w-[120px] flex-1 bg-transparent text-body-md text-on-surface outline-none placeholder:text-outline"
        value={input}
        onChange={e => setInput(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Backspace' && !input && values.length > 0) {
            onChange(values.slice(0, -1))
          }
        }}
        onBlur={commit}
        placeholder={values.length === 0 ? (placeholder ?? 'Separar por vírgula ou Enter') : ''}
      />
    </div>
  )
}
