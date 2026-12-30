import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { del, get, post, put } from '../services/api'
import type { Sistema } from '../types'
import { ErrorState, LoadingSpinner } from '../components/ui/EmptyState'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { ToggleSwitch } from '../components/ui/ToggleSwitch'
import { Button } from '../components/ui/Button'
import { Tooltip } from '../components/ui/Tooltip'
import { AvisoEdicaoConcorrente } from '../components/ui/AvisoEdicaoConcorrente'
import { useAuth } from '../hooks/useAuth'
import { CredencialIntegracao } from './CredencialIntegracao'
import { podeGerenciarModulo } from '../utils/permissions'
import { ehEdicaoConcorrente } from '../utils/edicaoConcorrente'
import {
  CONFERENCIA_FALHOU, ERRO_INCERTO, SISTEMA_MUDOU, conferirEdicao, conferirStatus, criacaoPodeExistir, mensagemLeitura,
  mesmaVersao, prepararStatus, recusaSistema, textoImpacto, type PayloadSistema, type Resultado,
} from '../utils/sistemas'

const EMPTY_FORM = {
  nome: '',
  slug: '',
  identificador: '',
  descricao: '',
  url_base: '',
  ativo: true,
  padrao: false,
  dominios: '',
}

type FormState = typeof EMPTY_FORM

// Confirmação de ativar/desativar: pela lista (alvo capturado na abertura) ou pelo formulário.
type Dialogo =
  | { origem: 'lista'; alvo: Sistema; erro: string | null; incerto: boolean }
  | { origem: 'form'; nome: string; ativar: boolean }

// String[] <-> texto separado por vírgula, mesmo padrão de edição usado nas
// listas de segmentação de Campanha/Tour/Jornada — normalização real
// (hostname puro, lowercase) acontece no backend (ver normalizarDominio em
// lib/dominio.ts), aqui só faz split/trim.
function dominiosParaTexto(dominios: string[] | null | undefined): string {
  return (dominios ?? []).join(', ')
}

function textoParaDominios(texto: string): string[] {
  return texto.split(',').map(item => item.trim()).filter(Boolean)
}

const field = 'h-11 w-full rounded-lg border border-[#ced0d4] bg-white px-3 text-body-md text-on-surface outline-none placeholder:text-outline focus:border-2 focus:border-primary'
const textareaField = 'w-full rounded-lg border border-[#ced0d4] bg-white px-3 py-3 text-body-md text-on-surface outline-none placeholder:text-outline focus:border-2 focus:border-primary'

function sugerirSlug(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

const FOCAVEL = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled)'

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

export function SistemasPage() {
  const { user } = useAuth()
  // Fase 4 de permissões personalizadas — a rota exige só VISUALIZAR em
  // CONFIGURACOES (ver App.tsx), então EDITOR/VIEWER podem chegar aqui em
  // modo leitura agora; escrever (criar/editar sistema) continua exigindo
  // GERENCIAR, checado botão a botão (evita mostrar controle que o backend
  // já bloquearia com 403 — ver requireGerenciarModuloConfiguracoes).
  const podeGerenciar = podeGerenciarModulo(user, 'CONFIGURACOES')
  // Troca de identidade, tenant ou permissão remonta a tela: formulário e diálogo são descartados
  // e respostas antigas são ignoradas.
  return <Sistemas key={`${user?.id}:${user?.tenant.id}:${podeGerenciar}`} podeGerenciar={podeGerenciar} />
}

function Sistemas({ podeGerenciar }: { podeGerenciar: boolean }) {
  // `null` = nenhuma leitura concluída ainda.
  const [sistemas, setSistemas] = useState<Sistema[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [erroLista, setErroLista] = useState<string | null>(null)
  const [aviso, setAviso] = useState<Resultado | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [editando, setEditando] = useState<Sistema | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  // Envio sem resultado confirmado: só libera novo envio depois de conferir.
  const [incerto, setIncerto] = useState(false)
  // O registro em edição mudou no servidor: só salva depois de descartar e recarregar (ou reabrir).
  const [conflito, setConflito] = useState<string | null>(null)
  const [dialogo, setDialogo] = useState<Dialogo | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const travaRef = useRef(false)
  const montadoRef = useRef(true)
  const leituraRef = useRef(0)
  const enviadoRef = useRef<PayloadSistema | null>(null)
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
  const load = async (signal?: AbortSignal): Promise<Sistema[] | null> => {
    const leitura = ++leituraRef.current
    const vigente = () => montadoRef.current && leituraRef.current === leitura
    setLoading(true)
    setErroLista(null)
    try {
      const lista = await get<Sistema[]>('/sistemas', { signal })
      if (!vigente()) return null
      setSistemas(lista)
      return lista
    } catch (e) {
      if (vigente()) setErroLista(mensagemLeitura(e))
      return null
    } finally {
      if (vigente()) setLoading(false)
    }
  }

  useEffect(() => {
    montadoRef.current = true
    void load()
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

  const set = (key: keyof FormState, value: string | boolean) => {
    setForm(prev => ({ ...prev, [key]: value }))
  }

  // Sem leitura concluída (em andamento ou com falha) não se inicia escrita. Todo resultado
  // incerto dispara uma releitura antes de liberar a lista.
  const semLeitura = loading || erroLista !== null

  // `sistema` é a versão vista: seu `atualizado_em` é o token do envio.
  const preencherForm = (sistema: Sistema | null) => {
    setEditando(sistema)
    setForm(sistema ? {
      nome: sistema.nome,
      slug: sistema.slug,
      identificador: sistema.identificador,
      descricao: sistema.descricao ?? '',
      url_base: sistema.url_base ?? '',
      ativo: sistema.ativo,
      padrao: sistema.padrao,
      dominios: dominiosParaTexto(sistema.dominios),
    } : EMPTY_FORM)
    setFormError(null)
    setIncerto(false)
    setConflito(null)
  }

  const abrirForm = (sistema: Sistema | null) => {
    if (travaRef.current || semLeitura) return
    origemRef.current = document.activeElement as HTMLElement | null
    preencherForm(sistema)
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
    if (incerto || conflito) void load()
  }

  // Descarte confirmado no aviso: só troca o rascunho se a leitura der certo (a falha sobe para o diálogo).
  const recarregarVersaoAtual = async () => {
    if (!editando || !travar()) throw new Error('Ação indisponível.')
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const lista = await load(controller.signal)
      if (!montadoRef.current) return
      const atual = lista?.find(s => s.id === editando.id)
      if (!atual) throw new Error('Versão atual indisponível.')
      preencherForm(atual)
    } finally {
      window.clearTimeout(limite)
      destravar()
    }
  }

  const enviar = async () => {
    if (!travar()) return
    setFormError(null)
    const payload: PayloadSistema = {
      ...form,
      descricao: form.descricao.trim() || null,
      url_base: form.url_base.trim() || null,
      dominios: textoParaDominios(form.dominios),
    }
    enviadoRef.current = payload
    try {
      if (editando) {
        // Releitura evita um envio já sabidamente obsoleto; quem garante é o token conferido no servidor.
        const lista = await load()
        if (!montadoRef.current) return
        if (!lista) { setFormError('Não foi possível reler o sistema. Nada foi enviado; tente salvar novamente.'); return }
        if (!mesmaVersao(lista.find(s => s.id === editando.id), editando)) {
          setConflito(SISTEMA_MUDOU)
          return
        }
        await put(`/sistemas/${editando.id}`, { ...payload, atualizado_em: editando.atualizado_em })
      } else {
        await post('/sistemas', payload)
      }
      if (!montadoRef.current) return
      limparForm()
      setAviso({ tipo: 'sucesso', texto: editando ? 'Alterações salvas.' : 'Sistema criado.' })
      void load()
    } catch (e) {
      if (!montadoRef.current) return
      if (editando && ehEdicaoConcorrente(e)) { setConflito(e.message); return }
      const recusa = recusaSistema(e)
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
      if (editando) {
        const resultado = conferirEdicao(lista.find(s => s.id === editando.id), enviado, editando)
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
          setConflito(SISTEMA_MUDOU)
        }
      } else if (criacaoPodeExistir(lista, enviado)) {
        setFormError('Há um sistema com este slug ou identificador, mas não é possível confirmar que é o deste envio. Para evitar duplicata, feche e confira na lista.')
      } else {
        setIncerto(false)
        setFormError('Nenhum sistema com este slug ou identificador apareceu na lista. Se quiser, tente criar novamente.')
      }
    } finally {
      destravar()
    }
  }

  const pedirStatus = (sistema: Sistema) => {
    if (travaRef.current || semLeitura || sistema.padrao) return
    origemRef.current = document.activeElement as HTMLElement | null
    setAviso(null)
    setDialogo({ origem: 'lista', alvo: sistema, erro: null, incerto: false })
  }

  const confirmarStatus = async (alvo: Sistema) => {
    if (!travar()) return
    setDialogo({ origem: 'lista', alvo, erro: null, incerto: false })
    const falhar = (erro: string, incertoEnvio = false) =>
      setDialogo({ origem: 'lista', alvo, erro, incerto: incertoEnvio })
    try {
      const lista = await load()
      // Contexto mudou ou tela saiu durante a releitura: não envia.
      if (!montadoRef.current) return
      if (!lista) { falhar('Não foi possível reler o sistema. Nada foi enviado.'); return }
      const preparo = prepararStatus(alvo, lista.find(s => s.id === alvo.id))
      if ('motivo' in preparo) {
        setDialogo(null)
        setAviso({ tipo: 'aviso', texto: preparo.motivo })
        return
      }
      // Token do registro confirmado no diálogo.
      if (alvo.ativo) await del(`/sistemas/${alvo.id}?atualizado_em=${encodeURIComponent(alvo.atualizado_em)}`)
      else await put(`/sistemas/${alvo.id}`, { ...preparo.payload, atualizado_em: alvo.atualizado_em })
      if (!montadoRef.current) return
      setDialogo(null)
      setAviso({ tipo: 'sucesso', texto: alvo.ativo ? 'Sistema desativado.' : 'Sistema ativado.' })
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
      const recusa = recusaSistema(e)
      falhar(recusa ?? ERRO_INCERTO, !recusa)
    } finally {
      destravar()
    }
  }

  const conferirAlvo = async (alvo: Sistema) => {
    if (!travar()) return
    try {
      const lista = await load()
      if (!montadoRef.current) return
      if (!lista) {
        setDialogo({ origem: 'lista', alvo, erro: CONFERENCIA_FALHOU, incerto: true })
        return
      }
      setDialogo(null)
      setAviso(conferirStatus(lista.find(s => s.id === alvo.id), !alvo.ativo))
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
  // Com envio incerto o rascunho fica congelado: é o que será conferido.
  const camposBloqueados = formBloqueado || incerto
  const travaPadrao = !!editando?.padrao

  let confirmacao = null
  if (dialogo) {
    const ativar = dialogo.origem === 'lista' ? !dialogo.alvo.ativo : dialogo.ativar
    const nome = dialogo.origem === 'lista' ? dialogo.alvo.nome : dialogo.nome
    const conferir = dialogo.origem === 'lista' && dialogo.incerto
    confirmacao = (
      <div ref={dialogoRef} tabIndex={-1} onKeyDown={prenderFoco}>
        <ConfirmDialog
          title={`${ativar ? 'Ativar' : 'Desativar'} "${nome}"?`}
          description={textoImpacto(ativar)}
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

  const botaoNovo = (size: 'md' | 'lg', className: string) => (
    <Button onClick={() => abrirForm(null)} disabled={bloqueado} variant="gradient" size={size} className={className} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>}>
      Novo Sistema
    </Button>
  )

  return (
    <div>
      <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
        <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm overflow-visible">
          <div className="px-5 py-4 border-b border-outline-variant/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-title-lg font-bold text-on-surface">Sistemas</h3>
              <p className="text-body-md text-on-surface-variant mt-0.5">
                Cadastre os produtos ou aplicações usados por campanhas, tours, catálogo e widget.
              </p>
            </div>
            {podeGerenciar && botaoNovo('lg', 'shrink-0')}
          </div>

          <div className="p-5">
            {aviso && (
              <p role="status" className={`mb-3 rounded-xl p-3 text-body-md ${aviso.tipo === 'sucesso' ? 'bg-primary/10 text-on-surface' : 'bg-amber-100 text-on-surface'}`}>
                {aviso.texto}
              </p>
            )}

            {loading && sistemas === null && <LoadingSpinner />}
            {!loading && sistemas === null && erroLista && <ErrorState message={erroLista} onRetry={() => void load()} />}

            {sistemas !== null && erroLista && (
              <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-error-container p-3 text-body-md text-on-error-container">
                <span className="min-w-0">{erroLista} A lista abaixo pode estar desatualizada; alterações ficam bloqueadas até atualizar.</span>
                <Button onClick={() => void load()} disabled={ocupado} variant="ghost">Tentar novamente</Button>
              </div>
            )}

            {sistemas !== null && sistemas.length === 0 && (
              <div className="rounded-2xl border border-outline-variant bg-surface px-6 py-16 text-center">
                <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <span className="material-symbols-outlined text-[24px] leading-none">dns</span>
                </span>
                <p className="text-body-md text-on-surface-variant">Nenhum sistema cadastrado ainda.</p>
                {podeGerenciar && botaoNovo('md', 'mt-5')}
              </div>
            )}

            {sistemas !== null && sistemas.length > 0 && (
              <div className="space-y-3">
                {sistemas.map(sistema => (
                  <div key={sistema.id} className="flex flex-col gap-4 rounded-2xl border border-outline-variant bg-surface p-5 sm:flex-row sm:items-center">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <span className="material-symbols-outlined text-[22px] leading-none">dns</span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="min-w-0 break-words text-body-md font-bold text-on-surface">{sistema.nome}</span>
                        <span className="rounded-full bg-surface-container-low px-3 py-1 text-label-sm text-on-surface-variant">{sistema.identificador}</span>
                        <span className={`rounded-full px-3 py-1 text-label-sm font-bold uppercase ${sistema.ativo ? 'bg-tertiary text-on-tertiary' : 'bg-surface-dim text-on-surface-variant'}`}>
                          {sistema.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                        {sistema.padrao && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-label-sm font-bold uppercase text-primary">
                            <span className="material-symbols-outlined text-[14px] leading-none">star</span>
                            Padrão
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono text-label-sm text-on-surface-variant">/{sistema.slug}</p>
                      {sistema.descricao && <p className="mt-1 truncate text-body-sm text-on-surface-variant">{sistema.descricao}</p>}
                      {podeGerenciar && sistema.padrao && (
                        <p className="mt-1 text-label-sm text-on-surface-variant">O status do sistema padrão é protegido. Para alterar, defina outro como padrão.</p>
                      )}
                    </div>
                    <div className="hidden shrink-0 items-center gap-2 text-body-sm text-on-surface-variant sm:flex">
                      <span>{sistema._count?.telas ?? 0} telas</span>
                    </div>
                    {podeGerenciar && (
                      <div className="flex shrink-0 items-center gap-3">
                        <ToggleSwitch checked={sistema.ativo} onChange={() => pedirStatus(sistema)} disabled={bloqueado || sistema.padrao} ariaLabel={`Sistema ativo: ${sistema.nome}`} />
                        <Tooltip label="Editar">
                          <button type="button" onClick={() => abrirForm(sistema)} disabled={bloqueado} aria-label={`Editar ${sistema.nome}`} className="flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant text-on-surface-variant transition-colors hover:bg-surface-container-high disabled:opacity-50">
                            <span className="material-symbols-outlined text-[18px] leading-none">edit</span>
                          </button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {showForm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div
            ref={formRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="sistema-form-titulo"
            onKeyDown={e => {
              // Com o diálogo de descarte aberto, Escape é dele e o Tab fica nele.
              const aninhado = e.currentTarget.querySelector<HTMLElement>('[role="alertdialog"]')
              if (aninhado) prenderFoco(e, aninhado)
              else if (e.key === 'Escape') fecharForm()
              else prenderFoco(e)
            }}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-outline-variant/30 px-6 py-5">
              <h3 id="sistema-form-titulo" className="text-title-md font-bold text-on-surface">{editando ? 'Editar Sistema' : 'Novo Sistema'}</h3>
              <Tooltip label="Fechar">
                <button type="button" onClick={fecharForm} disabled={formBloqueado} aria-label="Fechar" className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high transition-colors disabled:opacity-50">
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </Tooltip>
            </div>

            <form onSubmit={salvar} className="space-y-5 px-6 py-5">
              {conflito && (
                <AvisoEdicaoConcorrente mensagem={conflito} orientacao="Copie o que precisar ou descarte e recarregue." onRecarregar={recarregarVersaoAtual} />
              )}
              {formError && (
                <div role="alert" className="flex items-center gap-2 p-3 rounded-xl text-body-md bg-error-container text-on-error-container">
                  <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
                  {formError}
                </div>
              )}

              <fieldset disabled={camposBloqueados} className="min-w-0 space-y-5">
                <div>
                  <label htmlFor="sistema-nome" className="mb-1.5 block text-label-md text-on-surface-variant">Nome <span className="text-error">*</span></label>
                  <input id="sistema-nome" autoFocus required value={form.nome} onChange={e => {
                    const nome = e.target.value
                    setForm(prev => ({ ...prev, nome, slug: editando ? prev.slug : sugerirSlug(nome), identificador: editando ? prev.identificador : sugerirSlug(nome) }))
                  }} placeholder="Ex: Portal do Paciente" className={field} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sistema-slug" className="mb-1.5 block text-label-md text-on-surface-variant">Slug <span className="text-error">*</span></label>
                    <input id="sistema-slug" required value={form.slug} onChange={e => set('slug', e.target.value)} placeholder="portal-paciente" className={field} />
                  </div>
                  <div>
                    <label htmlFor="sistema-identificador" className="mb-1.5 block text-label-md text-on-surface-variant">Identificador técnico <span className="text-error">*</span></label>
                    <input id="sistema-identificador" required value={form.identificador} onChange={e => set('identificador', e.target.value)} placeholder="portal-paciente" className={field} />
                  </div>
                </div>
                <div>
                  <label htmlFor="sistema-url" className="mb-1.5 block text-label-md text-on-surface-variant">URL base</label>
                  <input id="sistema-url" value={form.url_base} onChange={e => set('url_base', e.target.value)} placeholder="https://app.cliente.com" className={field} />
                </div>
                <div>
                  <label htmlFor="sistema-dominios" className="mb-1.5 block text-label-md text-on-surface-variant">Domínios</label>
                  <input id="sistema-dominios" value={form.dominios} onChange={e => set('dominios', e.target.value)} placeholder="ng.quarkclinic.com.br, gng.quarkclinic.com.br" className={field} />
                  <p className="mt-1.5 text-label-sm text-on-surface-variant">
                    Separe múltiplos domínios por vírgula. Use quando este mesmo sistema roda em várias URLs — as campanhas, tours e jornadas passam a poder restringir a exibição a um ou mais destes domínios.
                  </p>
                </div>
                <div>
                  <label htmlFor="sistema-descricao" className="mb-1.5 block text-label-md text-on-surface-variant">Descrição</label>
                  <textarea id="sistema-descricao" value={form.descricao} onChange={e => set('descricao', e.target.value)} rows={3} placeholder="Uso interno para orientar o time." className={textareaField} />
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <ToggleSwitch checked={form.ativo} onChange={v => set('ativo', v)} disabled={travaPadrao} ariaLabel="Sistema ativo" />
                  <span onClick={() => { if (!travaPadrao && !camposBloqueados) set('ativo', !form.ativo) }} className={`select-none text-body-md text-on-surface ${travaPadrao ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>{form.ativo ? 'Sistema ativo' : 'Sistema inativo'}</span>
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <ToggleSwitch checked={form.padrao} onChange={v => set('padrao', v)} disabled={travaPadrao} ariaLabel="Sistema padrão" />
                  <span onClick={() => { if (!travaPadrao && !camposBloqueados) set('padrao', !form.padrao) }} className={`min-w-0 select-none text-body-md text-on-surface ${travaPadrao ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>
                    Sistema padrão
                    <span className="ml-1 text-label-sm text-on-surface-variant">{travaPadrao ? '(para trocar, marque outro sistema como padrão)' : '(pré-selecionado em novos cadastros)'}</span>
                  </span>
                </div>

              </fieldset>

              {editando && podeGerenciar && <CredencialIntegracao key={editando.id} sistemaId={editando.id} />}

              <fieldset disabled={formBloqueado} className="flex min-w-0 flex-wrap justify-end gap-2 pt-2">
                <Button type="button" onClick={fecharForm} variant="ghost">{incerto || conflito ? 'Fechar' : 'Cancelar'}</Button>
                {incerto ? (
                  <Button type="button" onClick={() => void conferirForm()} variant="gradient">{ocupado ? 'Conferindo...' : 'Conferir resultado'}</Button>
                ) : (
                  <Button type="submit" disabled={conflito !== null} variant="gradient">{ocupado ? 'Salvando...' : editando ? 'Salvar' : 'Criar'}</Button>
                )}
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {confirmacao}
    </div>
  )
}
