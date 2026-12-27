import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { del, get, post, put } from '../../services/api'
import type { Sistema, TelaCatalogo } from '../../types'
import { ErrorState, LoadingSpinner } from '../../components/ui/EmptyState'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { ToggleSwitch } from '../../components/ui/ToggleSwitch'
import { Button } from '../../components/ui/Button'
import { TooltipIconButton } from '../../components/ui/TooltipIconButton'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { TelaCatalogoModal, TELA_CATALOGO_EMPTY_FORM, formTelaCatalogoDeTela, normalizarPathUrl, pathUrlValido } from '../../components/catalogo/TelaCatalogoModal'
import { useAuth } from '../../hooks/useAuth'
import { podeGerenciarModulo } from '../../utils/permissions'
import { CONFERENCIA_FALHOU, ERRO_INCERTO, type Resultado } from '../../utils/sistemas'
import {
  AVISO_CRIACAO_INCERTA, CRIACAO_INCERTA, TELA_MUDOU, conferirEdicaoTela, conferirStatusTela, mensagemLeituraCatalogo,
  mesmaVersaoTela, prepararStatusTela, recusaTela, textoImpactoTela, type PayloadTela,
} from '../../utils/catalogoTelas'

const MODO_ICONE: Record<string, string> = {
  url_contem: 'link',
  data_cy: 'tag',
  sistema_tela: 'view_quilt',
}

const MODO_LABEL: Record<string, string> = {
  url_contem: 'Caminho da URL',
  sistema_tela: 'Tela informada pelo sistema',
  data_cy: 'Elemento da tela (data-cy)',
}

// Confirmação de ativar/desativar: pela lista (alvo capturado na abertura) ou pelo formulário.
type Dialogo =
  | { origem: 'lista'; alvo: TelaCatalogo; erro: string | null; incerto: boolean }
  | { origem: 'form'; nome: string; ativar: boolean }

const FOCAVEL = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]'

// Mantém o Tab dentro do modal (`area`: diálogo aninhado, quando houver).
function prenderFoco(e: KeyboardEvent<HTMLElement>, area: HTMLElement = e.currentTarget) {
  if (e.key !== 'Tab') return
  const itens = area.querySelectorAll<HTMLElement>(FOCAVEL)
  const primeiro = itens[0]
  const ultimo = itens[itens.length - 1]
  if (!primeiro) { e.preventDefault(); return }
  if (!area.contains(document.activeElement)) { e.preventDefault(); primeiro.focus(); return }
  if (e.shiftKey && (document.activeElement === primeiro || document.activeElement === area)) {
    e.preventDefault()
    ultimo.focus()
  } else if (!e.shiftKey && document.activeElement === ultimo) {
    e.preventDefault()
    primeiro.focus()
  }
}

function AtivoBadge({ ativo }: { ativo: boolean }) {
  return ativo
    ? <span className="inline-flex w-[76px] justify-center rounded-full bg-tertiary px-3 py-1 text-label-sm font-bold uppercase text-on-tertiary">Ativa</span>
    : <span className="inline-flex w-[76px] justify-center rounded-full bg-surface-dim px-3 py-1 text-label-sm font-bold uppercase text-on-surface-variant">Inativa</span>
}

function nomeSistema(tela: TelaCatalogo): string {
  return tela.sistemaConfig?.nome ?? tela.sistema
}

function alvoTela(tela: TelaCatalogo): string {
  return tela.url_contem ?? tela.tela ?? tela.data_cy ?? '—'
}

export function CatalogoTelasIndex() {
  const { user } = useAuth()
  // Fase 4 de permissões personalizadas — rota exige só VISUALIZAR em
  // CONFIGURACOES (ver App.tsx); escrever (criar/editar/inativar tela)
  // continua exigindo GERENCIAR, checado botão a botão.
  const podeGerenciar = podeGerenciarModulo(user, 'CONFIGURACOES')
  // Troca de identidade, tenant ou permissão remonta a tela: formulário e diálogo são descartados
  // e respostas antigas são ignoradas.
  return <CatalogoTelas key={`${user?.id}:${user?.tenant.id}:${podeGerenciar}`} podeGerenciar={podeGerenciar} />
}

function CatalogoTelas({ podeGerenciar }: { podeGerenciar: boolean }) {
  // `null` = nenhuma leitura concluída ainda.
  const [telas, setTelas] = useState<TelaCatalogo[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [erroLista, setErroLista] = useState<string | null>(null)
  const [sistemas, setSistemas] = useState<Sistema[] | null>(null)
  const [loadingSistemas, setLoadingSistemas] = useState(true)
  const [erroSistemas, setErroSistemas] = useState<string | null>(null)
  const [aviso, setAviso] = useState<Resultado | null>(null)
  const [busca, setBusca] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editando, setEditando] = useState<TelaCatalogo | null>(null)
  const [form, setForm] = useState(TELA_CATALOGO_EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  // Envio sem resultado confirmado: o rascunho fica congelado.
  const [incerto, setIncerto] = useState(false)
  // O registro em edição mudou no servidor: só salva depois de descartar e recarregar (ou reabrir).
  const [conflito, setConflito] = useState<string | null>(null)
  const [dialogo, setDialogo] = useState<Dialogo | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const travaRef = useRef(false)
  const montadoRef = useRef(true)
  const leituraRef = useRef(0)
  const leituraSistemasRef = useRef(0)
  const enviadoRef = useRef<PayloadTela | null>(null)
  const origemRef = useRef<HTMLElement | null>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const dialogoRef = useRef<HTMLDivElement>(null)

  // Uma operação por vez, travada de forma síncrona (o estado só serve para a tela).
  const travar = () => {
    if (travaRef.current) return false
    travaRef.current = true
    setOcupado(true)
    return true
  }
  const destravar = () => {
    travaRef.current = false
    setOcupado(false)
  }

  // Só leitura. Devolve null se falhou, foi superada ou a tela saiu.
  const load = async (signal?: AbortSignal): Promise<TelaCatalogo[] | null> => {
    const leitura = ++leituraRef.current
    const vigente = () => montadoRef.current && leituraRef.current === leitura
    setLoading(true)
    setErroLista(null)
    try {
      const lista = await get<TelaCatalogo[]>('/catalogo-telas', { signal })
      if (!vigente()) return null
      setTelas(lista)
      return lista
    } catch (e) {
      if (vigente()) setErroLista(mensagemLeituraCatalogo(e, 'as telas'))
      return null
    } finally {
      if (vigente()) setLoading(false)
    }
  }

  // Inclui inativos: a edição precisa mostrar o sistema atual da tela.
  const loadSistemas = async (signal?: AbortSignal): Promise<Sistema[] | null> => {
    const leitura = ++leituraSistemasRef.current
    const vigente = () => montadoRef.current && leituraSistemasRef.current === leitura
    setLoadingSistemas(true)
    setErroSistemas(null)
    try {
      const lista = await get<Sistema[]>('/sistemas', { signal })
      if (!vigente()) return null
      setSistemas(lista)
      return lista
    } catch (e) {
      if (vigente()) setErroSistemas(mensagemLeituraCatalogo(e, 'os sistemas'))
      return null
    } finally {
      if (vigente()) setLoadingSistemas(false)
    }
  }

  useEffect(() => {
    montadoRef.current = true
    void load()
    void loadSistemas()
    return () => { montadoRef.current = false }
  }, [])

  // Foco: fica no modal aberto (inclusive com controles desabilitados) e volta à origem ao fechar.
  // No formulário vai para um campo, nunca para "Fechar", que um Enter seguinte acionaria.
  useEffect(() => {
    const area = dialogo ? dialogoRef.current : showForm ? formRef.current : null
    if (area) {
      if (!area.contains(document.activeElement)) {
        (area.querySelector<HTMLElement>(dialogo ? FOCAVEL : 'input:not(:disabled)') ?? area).focus()
      }
    } else if (!ocupado && !loading && origemRef.current) {
      if (origemRef.current.isConnected) origemRef.current.focus()
      origemRef.current = null
    }
  })

  // Sem leitura concluída (em andamento ou com falha) não se inicia escrita.
  const semLeitura = loading || erroLista !== null
  const semSistemas = loadingSistemas || erroSistemas !== null || sistemas === null

  // `tela` é a versão vista: seu `atualizado_em` é o token do envio.
  const preencherForm = (tela: TelaCatalogo | null) => {
    setEditando(tela)
    setForm(tela ? formTelaCatalogoDeTela(tela) : TELA_CATALOGO_EMPTY_FORM)
    setFormError(null)
    setIncerto(false)
    setConflito(null)
  }

  const abrirForm = (tela: TelaCatalogo | null) => {
    if (travaRef.current || semLeitura || semSistemas) return
    origemRef.current = document.activeElement as HTMLElement | null
    preencherForm(tela)
    setAviso(null)
    setShowForm(true)
  }

  const limparForm = () => {
    setShowForm(false)
    setEditando(null)
    setFormError(null)
    setIncerto(false)
    setConflito(null)
  }

  const fecharForm = () => {
    if (travaRef.current || dialogo) return
    limparForm()
    if (!incerto && !conflito) return
    if (!editando) setAviso({ tipo: 'aviso', texto: AVISO_CRIACAO_INCERTA })
    void load()
  }

  // Descarte confirmado no aviso: só troca o rascunho se telas E sistemas forem relidos (a falha sobe para o diálogo).
  const recarregarVersaoAtual = async () => {
    if (!editando || !travar()) throw new Error('Ação indisponível.')
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const [lista, listaSistemas] = await Promise.all([load(controller.signal), loadSistemas(controller.signal)])
      if (!montadoRef.current) return
      const atual = lista?.find(t => t.id === editando.id)
      if (!atual || !listaSistemas) throw new Error('Versão atual indisponível.')
      preencherForm(atual)
    } finally {
      window.clearTimeout(limite)
      destravar()
    }
  }

  const enviar = async () => {
    if (!travar()) return
    setFormError(null)
    const payload: PayloadTela = {
      ...form,
      sistema: sistemas?.find(s => s.id === form.sistema_id)?.identificador ?? form.sistema,
      tela: form.tela.trim() || null,
      url_contem: normalizarPathUrl(form.url_contem) || null,
      data_cy: form.data_cy.trim() || null,
    }
    enviadoRef.current = payload
    try {
      if (editando) {
        // Releitura evita um envio já sabidamente obsoleto; quem garante é o token conferido no servidor.
        const lista = await load()
        if (!montadoRef.current) return
        if (!lista) { setFormError('Não foi possível reler a tela. Nada foi enviado; tente salvar novamente.'); return }
        if (!mesmaVersaoTela(lista.find(t => t.id === editando.id), editando)) {
          setConflito(TELA_MUDOU)
          return
        }
        await put(`/catalogo-telas/${editando.id}`, { ...payload, atualizado_em: editando.atualizado_em })
      } else {
        await post('/catalogo-telas', payload)
      }
      if (!montadoRef.current) return
      limparForm()
      setAviso({ tipo: 'sucesso', texto: editando ? 'Alterações salvas.' : 'Tela criada.' })
      void load()
    } catch (e) {
      if (!montadoRef.current) return
      if (editando && ehEdicaoConcorrente(e)) { setConflito(e.message); return }
      const recusa = recusaTela(e)
      setIncerto(!recusa)
      setFormError(recusa ?? ERRO_INCERTO)
    } finally {
      destravar()
    }
  }

  const salvar = (e: FormEvent) => {
    e.preventDefault()
    // Na edição, uma releitura falha não impede tentar de novo: o envio relê antes do PUT.
    if (dialogo || incerto || conflito || travaRef.current || loading || (!editando && erroLista)) return
    if (form.modo_identificacao === 'url_contem' && !pathUrlValido(normalizarPathUrl(form.url_contem))) {
      setFormError('Informe apenas um caminho relativo, como /app/faturamento. A URL completa vem do embed do widget no sistema.')
      return
    }
    // Sistema inativo só é aceito quando já é o da tela em edição.
    const escolhido = sistemas?.find(s => s.id === form.sistema_id)
    if (!escolhido || (!escolhido.ativo && escolhido.id !== editando?.sistema_id)) {
      setFormError('Selecione um sistema ativo.')
      return
    }
    if (editando && form.ativo !== editando.ativo) {
      setDialogo({ origem: 'form', nome: editando.nome, ativar: form.ativo })
      return
    }
    void enviar()
  }

  const conferirForm = async () => {
    const enviado = enviadoRef.current
    if (!enviado || !travar()) return
    try {
      const lista = await load()
      if (!montadoRef.current) return
      if (!lista) { setFormError(CONFERENCIA_FALHOU); return }
      // Criação incerta não tem id nem unicidade: este formulário nunca volta a enviar.
      if (!editando) { setFormError(CRIACAO_INCERTA); return }
      const resultado = conferirEdicaoTela(lista.find(t => t.id === editando.id), enviado, editando)
      if (resultado === 'aplicado') {
        limparForm()
        setAviso({ tipo: 'sucesso', texto: 'Resultado conferido: as alterações estão salvas.' })
      } else if (resultado === 'intacto') {
        setIncerto(false)
        setFormError('O registro continua como antes do envio. Revise o rascunho e, se quiser, salve novamente.')
      } else {
        // Rascunho preservado, sem trocar a base em silêncio.
        setIncerto(false)
        setFormError(null)
        setConflito(TELA_MUDOU)
      }
    } finally {
      destravar()
    }
  }

  const pedirStatus = (tela: TelaCatalogo) => {
    if (travaRef.current || semLeitura) return
    origemRef.current = document.activeElement as HTMLElement | null
    setAviso(null)
    setDialogo({ origem: 'lista', alvo: tela, erro: null, incerto: false })
  }

  const confirmarStatus = async (alvo: TelaCatalogo) => {
    if (!travar()) return
    setDialogo({ origem: 'lista', alvo, erro: null, incerto: false })
    const falhar = (erro: string, incertoEnvio = false) =>
      setDialogo({ origem: 'lista', alvo, erro, incerto: incertoEnvio })
    try {
      const lista = await load()
      // Contexto mudou ou tela saiu durante a releitura: não envia.
      if (!montadoRef.current) return
      if (!lista) { falhar('Não foi possível reler a tela. Nada foi enviado.'); return }
      const preparo = prepararStatusTela(alvo, lista.find(t => t.id === alvo.id))
      if ('motivo' in preparo) {
        setDialogo(null)
        setAviso({ tipo: 'aviso', texto: preparo.motivo })
        return
      }
      // Token do registro confirmado no diálogo.
      if (alvo.ativo) await del(`/catalogo-telas/${alvo.id}?atualizado_em=${encodeURIComponent(alvo.atualizado_em)}`)
      else await put(`/catalogo-telas/${alvo.id}`, { ...preparo.payload, atualizado_em: alvo.atualizado_em })
      if (!montadoRef.current) return
      setDialogo(null)
      setAviso({ tipo: 'sucesso', texto: alvo.ativo ? 'Tela desativada.' : 'Tela ativada.' })
      void load()
    } catch (e) {
      if (!montadoRef.current) return
      if (ehEdicaoConcorrente(e)) {
        // O alvo ficou velho: fecha, mostra, relê e exige nova confirmação.
        setDialogo(null)
        setAviso({ tipo: 'aviso', texto: e.message })
        void load()
        return
      }
      const recusa = recusaTela(e)
      falhar(recusa ?? ERRO_INCERTO, !recusa)
    } finally {
      destravar()
    }
  }

  const conferirAlvo = async (alvo: TelaCatalogo) => {
    if (!travar()) return
    try {
      const lista = await load()
      if (!montadoRef.current) return
      if (!lista) {
        setDialogo({ origem: 'lista', alvo, erro: CONFERENCIA_FALHOU, incerto: true })
        return
      }
      setDialogo(null)
      setAviso(conferirStatusTela(lista.find(t => t.id === alvo.id), !alvo.ativo))
    } finally {
      destravar()
    }
  }

  const cancelarDialogo = () => {
    if (travaRef.current) return
    const reler = dialogo?.origem === 'lista' && dialogo.erro !== null
    setDialogo(null)
    if (reler) void load()
  }

  const bloqueado = ocupado || dialogo !== null || showForm || semLeitura
  const formBloqueado = ocupado || dialogo !== null

  // Novo cadastro oferece só sistemas ativos; a edição mantém também o atual da tela, mesmo inativo.
  const sistemasDoForm = (sistemas ?? [])
    .filter(s => s.ativo || s.id === editando?.sistema_id)
    .map(s => (s.ativo ? s : { ...s, nome: `${s.nome} (inativo)` }))
  const sistemaInativo = sistemas?.some(s => s.id === form.sistema_id && !s.ativo)

  let confirmacao = null
  if (dialogo) {
    const ativar = dialogo.origem === 'lista' ? !dialogo.alvo.ativo : dialogo.ativar
    const nome = dialogo.origem === 'lista' ? dialogo.alvo.nome : dialogo.nome
    const conferir = dialogo.origem === 'lista' && dialogo.incerto
    confirmacao = (
      <div ref={dialogoRef} tabIndex={-1} onKeyDown={prenderFoco}>
        <ConfirmDialog
          title={`${ativar ? 'Ativar' : 'Desativar'} "${nome}"?`}
          description={textoImpactoTela(ativar)}
          confirmLabel={conferir ? 'Conferir resultado' : ativar ? 'Ativar' : 'Desativar'}
          cancelLabel={conferir ? 'Fechar' : 'Cancelar'}
          variant={ativar ? 'default' : 'warning'}
          loading={dialogo.origem === 'lista' && ocupado}
          erro={dialogo.origem === 'lista' ? dialogo.erro : null}
          onConfirm={() => {
            if (dialogo.origem === 'form') { setDialogo(null); void enviar() }
            else if (conferir) void conferirAlvo(dialogo.alvo)
            else void confirmarStatus(dialogo.alvo)
          }}
          onCancel={cancelarDialogo}
        />
      </div>
    )
  }

  const filtradas = (telas ?? []).filter(t => {
    if (!busca.trim()) return true
    const q = busca.toLowerCase()
    return (
      t.nome.toLowerCase().includes(q) ||
      t.sistema.toLowerCase().includes(q) ||
      (t.sistemaConfig?.nome ?? '').toLowerCase().includes(q) ||
      (t.url_contem ?? '').toLowerCase().includes(q)
    )
  })

  const telasOrdenadas = [...filtradas].sort((a, b) =>
    nomeSistema(a).localeCompare(nomeSistema(b)) ||
    a.nome.localeCompare(b.nome)
  )

  const botaoNova = (size: 'md' | 'lg', className: string) => (
    <Button onClick={() => abrirForm(null)} disabled={bloqueado || semSistemas} variant="gradient" size={size} className={className} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>}>
      Nova Tela
    </Button>
  )

  return (
    <div>
      <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
        <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm overflow-visible">
          <div className="px-5 py-4 border-b border-outline-variant/30 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-title-lg font-bold text-on-surface">Catálogo de Telas</h3>
              <p className="text-body-md text-on-surface-variant mt-0.5">
                Telas cadastradas para preenchimento automático em campanhas.
              </p>
            </div>
            {podeGerenciar && botaoNova('lg', 'shrink-0')}
          </div>

          <div className="p-5">
            {/* Busca */}
            <div className="relative mb-5 max-w-md">
              <span className="material-symbols-outlined pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[18px] text-outline">search</span>
              <input
                value={busca}
                onChange={e => setBusca(e.target.value)}
                placeholder="Buscar por nome, sistema ou URL…"
                aria-label="Buscar por nome, sistema ou URL"
                className="h-11 w-full rounded-full border border-outline-variant bg-surface-container-low pl-11 pr-10 text-body-sm text-on-surface outline-none placeholder:text-on-surface-variant focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/10"
              />
              {busca && (
                <button
                  type="button"
                  onClick={() => setBusca('')}
                  title="Limpar busca"
                  aria-label="Limpar busca"
                  className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px] leading-none">close</span>
                </button>
              )}
            </div>

            {aviso && (
              <p role="status" className={`mb-3 rounded-xl p-3 text-body-md ${aviso.tipo === 'sucesso' ? 'bg-primary/10 text-on-surface' : 'bg-amber-100 text-on-surface'}`}>
                {aviso.texto}
              </p>
            )}

            {podeGerenciar && erroSistemas && (
              <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-error-container p-3 text-body-md text-on-error-container">
                <span className="min-w-0">{erroSistemas} Criar e editar telas ficam bloqueados até carregar.</span>
                <Button onClick={() => void loadSistemas()} disabled={ocupado} variant="ghost">Tentar novamente</Button>
              </div>
            )}

            {/* Conteúdo */}
            {loading && telas === null && <LoadingSpinner />}
            {!loading && telas === null && erroLista && <ErrorState message={erroLista} onRetry={() => void load()} />}

            {telas !== null && erroLista && (
              <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-error-container p-3 text-body-md text-on-error-container">
                <span className="min-w-0">{erroLista} A lista abaixo pode estar desatualizada; alterações ficam bloqueadas até atualizar.</span>
                <Button onClick={() => void load()} disabled={ocupado} variant="ghost">Tentar novamente</Button>
              </div>
            )}

            {telas !== null && filtradas.length === 0 && (
              <div className="rounded-2xl border border-outline-variant bg-surface px-6 py-16 text-center">
                <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <span className="material-symbols-outlined text-[24px] leading-none">grid_view</span>
                </span>
                <p className="text-body-md text-on-surface-variant">
                  {busca ? 'Nenhuma tela encontrada para essa busca.' : 'Nenhuma tela cadastrada ainda.'}
                </p>
                {!busca && podeGerenciar && botaoNova('md', 'mt-5')}
              </div>
            )}

            {filtradas.length > 0 && (
              <div className="min-h-[calc(100vh-320px)] overflow-x-auto rounded-2xl border border-outline-variant bg-surface">
                <table className="min-w-full table-fixed text-left">
                  <thead className="bg-surface-container-low/50">
                    <tr className="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">
                      <th className="w-[15%] px-4 py-3">Sistema</th>
                      <th className="w-[40%] px-4 py-3">Tela (tipo)</th>
                      <th className="w-[30%] px-4 py-3">Alvo</th>
                      <th className="w-[96px] px-4 py-3">Status</th>
                      <th className="w-[112px] px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/40">
                    {telasOrdenadas.map(tela => (
                      <tr key={tela.id} className="group hover:bg-surface-container-low/60 transition-colors">
                        <td className="px-4 py-3 align-middle">
                          <div className="min-w-[150px]">
                            <span className="truncate text-body-md text-on-surface">{nomeSistema(tela)}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-middle">
                          <div className="flex min-w-[180px] items-center gap-2">
                            <span className="group/tipo relative flex h-8 w-8 shrink-0 cursor-help items-center justify-center rounded-full bg-primary/10 text-primary" tabIndex={0} aria-label={MODO_LABEL[tela.modo_identificacao] ?? tela.modo_identificacao}>
                              <span aria-hidden="true" className="material-symbols-outlined text-[18px] leading-none">{MODO_ICONE[tela.modo_identificacao] ?? 'link'}</span>
                              <span className="pointer-events-none absolute left-1/2 top-full z-50 mt-2 hidden -translate-x-1/2 whitespace-nowrap rounded-full bg-on-surface px-3 py-2 text-label-sm font-bold text-surface group-hover/tipo:block group-focus/tipo:block">
                                {MODO_LABEL[tela.modo_identificacao] ?? tela.modo_identificacao}
                              </span>
                            </span>
                            <span className="text-body-md text-on-surface">{tela.nome}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-middle">
                          <span className="block truncate font-mono text-label-sm text-on-surface-variant" title={alvoTela(tela)}>{alvoTela(tela)}</span>
                        </td>
                        <td className="px-4 py-3 align-middle">
                          <AtivoBadge ativo={tela.ativo} />
                        </td>
                        <td className="px-4 py-3 align-middle text-right">
                          {podeGerenciar && (
                            <div className="flex items-center justify-end gap-1">
                              <fieldset disabled={bloqueado || semSistemas} className="contents">
                                <TooltipIconButton
                                  label="Editar"
                                  onClick={() => abrirForm(tela)}
                                  ariaLabel={`Editar ${tela.nome}`}
                                  className="flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant hover:text-primary hover:bg-surface-container-high transition-all disabled:opacity-50"
                                >
                                  <span aria-hidden="true" className="material-symbols-outlined text-[18px]">edit</span>
                                </TooltipIconButton>
                              </fieldset>
                              <ToggleSwitch checked={tela.ativo} onChange={() => pedirStatus(tela)} disabled={bloqueado} ariaLabel={`Tela ativa: ${tela.nome}`} />
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>

      {showForm && (
        <div
          ref={formRef}
          tabIndex={-1}
          onKeyDown={e => {
            // Com a lista de sistemas aberta, Esc fecha só ela.
            // Com o diálogo de descarte aberto, Escape é dele e o Tab fica nele.
            const aninhado = e.currentTarget.querySelector<HTMLElement>('[role="alertdialog"]')
            if (aninhado) prenderFoco(e, aninhado)
            else if (e.key !== 'Escape') prenderFoco(e)
            else if (!formRef.current?.querySelector('[aria-expanded="true"]')) fecharForm()
          }}
        >
          <TelaCatalogoModal
            form={form}
            sistemas={sistemasDoForm}
            editando={editando}
            saving={ocupado}
            error={formError}
            avisoSistema={sistemaInativo ? 'Este sistema está inativo. Você pode salvar mantendo-o ou escolher um sistema ativo.' : undefined}
            bloqueado={formBloqueado}
            // Com envio incerto o rascunho fica congelado: é o que será conferido.
            camposBloqueados={formBloqueado || incerto}
            submitDisabled={conflito !== null}
            fecharLabel={incerto || conflito ? 'Fechar' : undefined}
            aviso={conflito && (
              <AvisoEdicaoConcorrente mensagem={conflito} orientacao="Copie o que precisar ou descarte e recarregue." onRecarregar={recarregarVersaoAtual} />
            )}
            onConferir={incerto ? () => void conferirForm() : undefined}
            onClose={fecharForm}
            onSubmit={salvar}
            setForm={setForm}
          />
        </div>
      )}

      {confirmacao}
    </div>
  )
}
