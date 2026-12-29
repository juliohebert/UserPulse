import { useEffect, useState } from 'react'
import { get, post, put, del } from '../../services/api'
import type { PlanoAdmin } from '../../types'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'
import { ToggleSwitch } from '../../components/ui/ToggleSwitch'
import { Select } from '../../components/ui/Select'
import { Button } from '../../components/ui/Button'
import { Tooltip } from '../../components/ui/Tooltip'
import { ConfirmDialog, type ConfirmDialogVariant } from '../../components/ui/ConfirmDialog'
import { AdminSaasTabs } from '../../components/admin/AdminSaasTabs'
import { gerarSlug } from '../../utils/campanha'

const EMPTY_FORM = {
  nome: '',
  slug: '',
  descricao: '',
  preco_mensal: '',
  // Fase 8B — hierarquia explícita entre planos comerciais (upgrade/
  // downgrade), nunca inferida por preço. Obrigatório quando interno=false
  // (ver validarCamposPlano em server/src/controllers/adminPlanos.ts).
  nivel: '',
  limite_campanhas_ativas: '',
  limite_tours_ativos: '',
  limite_eventos_mes: '',
  limite_usuarios_admin: '',
  permite_tours: true,
  permite_jornadas: true,
  permite_white_label: false,
  ativo: true,
  // Nunca exposto como checkbox no formulário (só "Interno (Quark)" usa
  // isso, gerido pelo seed) — só faz round-trip aqui pra editar outros
  // campos do plano interno (ex.: descrição) não resetar o flag pra false.
  interno: false,
  // Config da assinatura Asaas correspondente (fundação/sandbox, ver
  // server/src/services/asaasClient.ts) — todos opcionais.
  asaas_external_reference: '',
  asaas_subscription_value: '',
  asaas_billing_cycle: '',
}

const CICLO_ASAAS_OPCOES = [
  { value: '', label: 'Não definido' },
  { value: 'WEEKLY', label: 'Semanal' },
  { value: 'BIWEEKLY', label: 'Quinzenal' },
  { value: 'MONTHLY', label: 'Mensal' },
  { value: 'BIMONTHLY', label: 'Bimestral' },
  { value: 'QUARTERLY', label: 'Trimestral' },
  { value: 'SEMIANNUALLY', label: 'Semestral' },
  { value: 'YEARLY', label: 'Anual' },
]

type FormState = typeof EMPTY_FORM

type FiltroPlano = 'ativos' | 'inativos' | 'internos' | 'todos'

const FILTRO_OPCOES: { key: FiltroPlano; label: string; icon: string }[] = [
  { key: 'ativos', label: 'Ativos', icon: 'play_circle' },
  { key: 'inativos', label: 'Inativos', icon: 'pause_circle' },
  { key: 'internos', label: 'Internos', icon: 'shield' },
  { key: 'todos', label: 'Todos', icon: 'apps' },
]

function pertenceAoFiltro(plano: PlanoAdmin, filtro: FiltroPlano): boolean {
  if (filtro === 'todos') return true
  if (filtro === 'internos') return plano.interno
  if (filtro === 'ativos') return plano.ativo && !plano.interno
  return !plano.ativo && !plano.interno // inativos
}

// Planos comerciais padrão do UserPulse (ver server/prisma/seedPlanos.ts) —
// nunca removíveis, mesmo sem cliente vinculado, só editáveis/inativáveis.
// Mantido em sincronia manual com SLUGS_PLANOS_OFICIAIS em
// server/src/controllers/adminPlanos.ts — isso aqui é só UX (esconder o
// botão Remover); o backend é quem de fato bloqueia a exclusão.
const PLANOS_OFICIAIS = new Set(['teste-gratis', 'starter', 'growth', 'scale', 'enterprise'])

function podeRemover(plano: PlanoAdmin): boolean {
  return !plano.interno && !PLANOS_OFICIAIS.has(plano.slug)
}

type TipoAcaoPlano = 'inativar' | 'reativar' | 'remover'

// Textos do ConfirmDialog por ação — nunca window.confirm (ver
// ConfirmDialog.tsx e o mesmo padrão já usado em Tenants.tsx).
const ACAO_CFG: Record<TipoAcaoPlano, { titulo: string; descricao: string; confirmLabel: string; variant: ConfirmDialogVariant }> = {
  inativar: {
    titulo: 'Inativar',
    descricao: 'O plano deixa de aparecer como opção para novos clientes. Quem já está nesse plano continua normalmente, nada muda para eles.',
    confirmLabel: 'Inativar',
    variant: 'warning',
  },
  reativar: {
    titulo: 'Reativar',
    descricao: 'O plano volta a aparecer como opção para novos clientes.',
    confirmLabel: 'Reativar',
    variant: 'default',
  },
  remover: {
    titulo: 'Remover',
    descricao: 'Esta ação não pode ser desfeita. Só é possível remover planos sem nenhum cliente vinculado.',
    confirmLabel: 'Remover',
    variant: 'danger',
  },
}

const field =
  'w-full h-11 rounded-lg border border-[#ced0d4] bg-white px-3 text-body-md text-on-surface placeholder:text-outline outline-none transition-colors focus:border-2 focus:border-primary'

const label = 'block text-label-md text-on-surface-variant mb-1.5'
const grupo = 'rounded-xl border border-outline-variant/60 px-4'

function formatarLimite(valor: number | null): string {
  return valor == null ? 'Ilimitado' : String(valor)
}

function formatarPreco(valor: string | null): string {
  if (valor == null) return 'Sem preço definido'
  return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function AdminPlanosIndex() {
  const [planos, setPlanos] = useState<PlanoAdmin[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [showForm, setShowForm] = useState(false)
  const [editando, setEditando] = useState<PlanoAdmin | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [filtro, setFiltro] = useState<FiltroPlano>('ativos')

  // Inativar/reativar/remover — pendura a ação até confirmar no ConfirmDialog.
  const [confirmAcao, setConfirmAcao] = useState<{ plano: PlanoAdmin; tipo: TipoAcaoPlano } | null>(null)
  const [confirmSaving, setConfirmSaving] = useState(false)
  const [confirmErro, setConfirmErro] = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    setError(null)
    get<PlanoAdmin[]>('/admin/planos')
      .then(setPlanos)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm(prev => ({ ...prev, [key]: value }))

  const abrirNovo = () => {
    setEditando(null)
    setForm(EMPTY_FORM)
    setFormError(null)
    setShowForm(true)
  }

  const abrirEditar = (plano: PlanoAdmin) => {
    setEditando(plano)
    setForm({
      nome: plano.nome,
      slug: plano.slug,
      descricao: plano.descricao ?? '',
      preco_mensal: plano.preco_mensal ?? '',
      nivel: plano.nivel != null ? String(plano.nivel) : '',
      limite_campanhas_ativas: plano.limite_campanhas_ativas != null ? String(plano.limite_campanhas_ativas) : '',
      limite_tours_ativos: plano.limite_tours_ativos != null ? String(plano.limite_tours_ativos) : '',
      limite_eventos_mes: plano.limite_eventos_mes != null ? String(plano.limite_eventos_mes) : '',
      limite_usuarios_admin: plano.limite_usuarios_admin != null ? String(plano.limite_usuarios_admin) : '',
      permite_tours: plano.permite_tours,
      permite_jornadas: plano.permite_jornadas,
      permite_white_label: plano.permite_white_label,
      ativo: plano.ativo,
      interno: plano.interno,
      asaas_external_reference: plano.asaas_external_reference ?? '',
      asaas_subscription_value: plano.asaas_subscription_value ?? '',
      asaas_billing_cycle: plano.asaas_billing_cycle ?? '',
    })
    setFormError(null)
    setShowForm(true)
  }

  const fecharForm = () => {
    setShowForm(false)
    setEditando(null)
    setFormError(null)
  }

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFormError(null)
    try {
      const payload = {
        nome: form.nome.trim(),
        slug: form.slug.trim(),
        descricao: form.descricao.trim() || null,
        preco_mensal: form.preco_mensal.trim() || null,
        // Plano interno nunca tem nível comercial (ver validarCamposPlano no
        // backend, que já zera pra null nesse caso) — normalizado aqui pra
        // number pra não mandar string numérica no payload.
        nivel: form.interno ? null : (form.nivel.trim() ? Number(form.nivel.trim()) : null),
        limite_campanhas_ativas: form.limite_campanhas_ativas.trim() || null,
        limite_tours_ativos: form.limite_tours_ativos.trim() || null,
        limite_eventos_mes: form.limite_eventos_mes.trim() || null,
        limite_usuarios_admin: form.limite_usuarios_admin.trim() || null,
        permite_tours: form.permite_tours,
        permite_jornadas: form.permite_jornadas,
        permite_white_label: form.permite_white_label,
        ativo: form.ativo,
        interno: form.interno,
        asaas_external_reference: form.asaas_external_reference.trim() || null,
        asaas_subscription_value: form.asaas_subscription_value.trim() || null,
        asaas_billing_cycle: form.asaas_billing_cycle || null,
      }
      if (editando) {
        await put(`/admin/planos/${editando.id}`, payload)
      } else {
        await post('/admin/planos', payload)
      }
      fecharForm()
      load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Erro ao salvar.')
    } finally {
      setSaving(false)
    }
  }

  const toggle = (campo: 'ativo' | 'permite_tours' | 'permite_jornadas' | 'permite_white_label', rotulo: string) => (
    <div className="flex items-center gap-3">
      <ToggleSwitch checked={form[campo]} onChange={v => set(campo, v)} ariaLabel={rotulo} />
      <span onClick={() => set(campo, !form[campo])} className="text-body-md text-on-surface cursor-pointer select-none">{rotulo}</span>
    </div>
  )

  // Só abre o ConfirmDialog — a chamada de fato fica em confirmarAcaoPlano.
  const pedirAcaoPlano = (plano: PlanoAdmin, tipo: TipoAcaoPlano) => {
    setConfirmAcao({ plano, tipo })
    setConfirmErro(null)
  }

  const fecharConfirmAcao = () => {
    setConfirmAcao(null)
    setConfirmErro(null)
  }

  const confirmarAcaoPlano = async () => {
    if (!confirmAcao) return
    const { plano, tipo } = confirmAcao
    setConfirmSaving(true)
    setConfirmErro(null)
    try {
      if (tipo === 'remover') {
        await del(`/admin/planos/${plano.id}`)
      } else {
        // PUT substitui o registro inteiro (ver validarCamposPlano no
        // backend) — reenvia todos os campos do plano já carregado,
        // trocando só `ativo`. Mesmo cuidado de Tenants.tsx/mudarStatus.
        await put(`/admin/planos/${plano.id}`, {
          nome: plano.nome,
          slug: plano.slug,
          descricao: plano.descricao,
          preco_mensal: plano.preco_mensal,
          nivel: plano.nivel,
          limite_campanhas_ativas: plano.limite_campanhas_ativas,
          limite_tours_ativos: plano.limite_tours_ativos,
          limite_eventos_mes: plano.limite_eventos_mes,
          limite_usuarios_admin: plano.limite_usuarios_admin,
          permite_tours: plano.permite_tours,
          permite_jornadas: plano.permite_jornadas,
          permite_white_label: plano.permite_white_label,
          interno: plano.interno,
          asaas_external_reference: plano.asaas_external_reference,
          asaas_subscription_value: plano.asaas_subscription_value,
          asaas_billing_cycle: plano.asaas_billing_cycle,
          ativo: tipo === 'reativar',
        })
      }
      setConfirmAcao(null)
      load()
    } catch (e) {
      // Fica com o dialog aberto mostrando o motivo (ex.: "vinculado a
      // clientes") — não fecha sozinho num erro esperado como esse.
      setConfirmErro(e instanceof Error ? e.message : 'Erro ao executar ação.')
    } finally {
      setConfirmSaving(false)
    }
  }

  // Sempre client-side, em cima da lista já carregada (painel interno,
  // poucos planos) — mesmo padrão dos filtros de Clientes em Tenants.tsx.
  const planosFiltrados = planos.filter(p => pertenceAoFiltro(p, filtro))

  return (
    <div className="px-4 lg:px-margin-desktop py-5">
      <AdminSaasTabs />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-title-lg font-bold text-on-surface">Planos</h2>
          <p className="text-body-md text-on-surface-variant mt-0.5">Planos comerciais disponíveis para vincular a um cliente.</p>
        </div>
        <Button
          onClick={abrirNovo}
          variant="gradient"
          size="lg"
          className="shrink-0"
          iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>}
        >
          Novo Plano
        </Button>
      </div>

      {/* Filtro — client-side sobre a lista já carregada, mesmo padrão dos
          filtros de status em Tenants.tsx/tours/jornadas Index. */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-container rounded-xl w-fit mb-5">
        {FILTRO_OPCOES.map(opcao => {
          const count = planos.filter(p => pertenceAoFiltro(p, opcao.key)).length
          return (
            <button
              key={opcao.key}
              onClick={() => setFiltro(opcao.key)}
              aria-pressed={filtro === opcao.key}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-label-md font-bold transition-all ${
                filtro === opcao.key ? 'bg-surface-bright text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">{opcao.icon}</span>
              {opcao.label}
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                filtro === opcao.key ? 'bg-primary/10 text-primary' : 'bg-surface-container-high text-on-surface-variant'
              }`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {loading && <LoadingSpinner />}
      {!loading && error && <ErrorState message={error} onRetry={load} />}

      {!loading && !error && planosFiltrados.length === 0 && (
        <div className="py-16 text-center text-on-surface-variant">
          {planos.length === 0 ? 'Nenhum plano cadastrado ainda.' : 'Nenhum plano encontrado para este filtro.'}
        </div>
      )}

      {!loading && !error && planosFiltrados.length > 0 && (
        <ul className="rounded-2xl border border-outline-variant divide-y divide-outline-variant text-body-sm">
          {planosFiltrados.map(plano => (
            <li key={plano.id} className="px-4 py-2.5 space-y-1">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 grow basis-[32rem] grid grid-cols-3 sm:grid-cols-[2fr_1fr_1fr_0.8fr] gap-2 break-words">
                  <div className="min-w-0 col-span-3 sm:col-span-1">
                    <p className="font-semibold text-body-md text-on-surface">
                      {plano.nome}
                      {plano.interno && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 align-middle text-[11px] font-bold text-primary">Plano interno</span>}
                    </p>
                    <p className="text-[12px] text-on-surface-variant">{plano.slug}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12px] text-outline">Preço</p>
                    <p className="font-semibold text-on-surface">
                      {formatarPreco(plano.preco_mensal)}
                      {plano.preco_mensal != null && <span className="font-normal text-on-surface-variant">/mês</span>}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12px] text-outline">Estado</p>
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${plano.ativo ? 'bg-tertiary/10 text-tertiary' : 'bg-outline-variant/30 text-outline'}`}>
                      {plano.ativo ? 'Ativo' : 'Inativo'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12px] text-outline">Nível</p>
                    <p className="text-on-surface">{plano.nivel ?? '—'}</p>
                  </div>
                </div>

                {/* Inativar/Reativar/Remover — nunca pro plano interno (ver
                    comentário no schema.prisma: Interno (Quark) é permanente,
                    tratado à parte de qualquer plano comercial). */}
                <div className="flex flex-wrap gap-2 lg:min-w-[22rem] lg:justify-end">
                  <Button variant="ghost" className="max-sm:px-3" onClick={() => abrirEditar(plano)} aria-label={`Editar ${plano.nome}`}>Editar</Button>
                  {!plano.interno && (
                    <Button variant="ghost" className="max-sm:px-3" onClick={() => pedirAcaoPlano(plano, plano.ativo ? 'inativar' : 'reativar')} aria-label={`${plano.ativo ? 'Inativar' : 'Reativar'} ${plano.nome}`}>
                      {plano.ativo ? 'Inativar' : 'Reativar'}
                    </Button>
                  )}
                  {podeRemover(plano) && (
                    <Button variant="danger" className="max-sm:px-3" onClick={() => pedirAcaoPlano(plano, 'remover')} aria-label={`Remover ${plano.nome}`}>Remover</Button>
                  )}
                </div>
              </div>

              <details>
                <summary className="cursor-pointer py-2 lg:py-1 text-label-md text-primary">Limites e recursos</summary>
                {plano.descricao && <p className="mt-2 break-words text-on-surface-variant">{plano.descricao}</p>}
                <dl className="mt-2 grid grid-cols-2 lg:grid-cols-4 gap-3 [&_dt]:text-[12px] [&_dt]:text-outline">
                  <div><dt>Campanhas ativas</dt><dd>{formatarLimite(plano.limite_campanhas_ativas)}</dd></div>
                  <div><dt>Tours</dt><dd>{formatarLimite(plano.limite_tours_ativos)}</dd></div>
                  {/* Rótulo comercial "Volume mensal de uso" — campo técnico
                      continua limite_eventos_mes (payload/schema/backend
                      inalterados, só o texto exibido mudou). */}
                  <div><dt>Volume mensal de uso</dt><dd>{formatarLimite(plano.limite_eventos_mes)}</dd></div>
                  <div><dt>Usuários admin</dt><dd>{formatarLimite(plano.limite_usuarios_admin)}</dd></div>
                  <div><dt>Tours guiados</dt><dd>{plano.permite_tours ? 'Incluído' : 'Não incluído'}</dd></div>
                  <div><dt>Jornadas</dt><dd>{plano.permite_jornadas ? 'Incluído' : 'Não incluído'}</dd></div>
                  <div><dt>White label</dt><dd>{plano.permite_white_label ? 'Incluído' : 'Não incluído'}</dd></div>
                </dl>
              </details>
            </li>
          ))}
        </ul>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-surface rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-outline-variant">
              <h3 className="text-title-md font-bold text-on-surface">{editando ? 'Editar Plano' : 'Novo Plano'}</h3>
              <Tooltip label="Fechar">
                <button onClick={fecharForm} aria-label="Fechar" className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-container-high transition-colors">
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </Tooltip>
            </div>

            <form onSubmit={salvar} className="flex flex-col min-h-0 flex-1">
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-3">
                <div>
                  <label htmlFor="plano-nome" className={label}>Nome <span className="text-error">*</span></label>
                  <input
                    id="plano-nome"
                    required
                    value={form.nome}
                    onChange={e => {
                      const nome = e.target.value
                      setForm(prev => ({ ...prev, nome, slug: editando ? prev.slug : gerarSlug(nome) }))
                    }}
                    placeholder="Ex: Plano Pro"
                    className={field}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="plano-preco" className={label}>Preço mensal (R$)</label>
                    <input
                      id="plano-preco"
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.preco_mensal}
                      onChange={e => set('preco_mensal', e.target.value)}
                      placeholder="Vazio = sem preço definido"
                      className={field}
                    />
                  </div>
                  <div>
                    <label htmlFor="plano-nivel" className={label}>
                      Nível do plano {!form.interno && <span className="text-error">*</span>}
                    </label>
                    <input
                      id="plano-nivel"
                      type="number"
                      min={0}
                      step={1}
                      required={!form.interno}
                      value={form.nivel}
                      onChange={e => set('nivel', e.target.value)}
                      placeholder={form.interno ? 'Não se aplica a plano interno' : 'Ex: 0, 1, 2…'}
                      disabled={form.interno}
                      className={field}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-on-surface-variant">
                  O nível define a ordem para upgrades e downgrades. Quanto maior, superior é o plano.
                </p>
                {toggle('ativo', 'Plano ativo')}

                {/* onInvalid abre o bloco se um campo recolhido travar o envio. */}
                <details open={!!editando} onInvalid={e => { e.currentTarget.open = true }} className={grupo}>
                  <summary className="cursor-pointer py-3 text-label-md text-primary">Slug e descrição</summary>
                  <div className="space-y-3 pb-4">
                    <div>
                      <label htmlFor="plano-slug" className={label}>Slug <span className="text-error">*</span></label>
                      <input id="plano-slug" required value={form.slug} onChange={e => set('slug', e.target.value)} placeholder="Ex: pro" className={field} />
                    </div>
                    <div>
                      <label htmlFor="plano-descricao" className={label}>Descrição</label>
                      <textarea id="plano-descricao" value={form.descricao} onChange={e => set('descricao', e.target.value)} rows={2} className={field} />
                    </div>
                  </div>
                </details>

                <fieldset className={`${grupo} pb-3`}>
                  <legend className="px-1 text-label-md text-on-surface">Limites e recursos</legend>
                  <p className="text-[12px] text-on-surface-variant mb-2">Limite vazio = ilimitado.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      ['limite_campanhas_ativas', 'Campanhas ativas'],
                      ['limite_tours_ativos', 'Tours'],
                      ['limite_eventos_mes', 'Volume mensal de uso'],
                      ['limite_usuarios_admin', 'Usuários admin'],
                    ] as const).map(([campo, rotulo]) => (
                      <div key={campo}>
                        <label htmlFor={`plano-${campo}`} className={label}>{rotulo}</label>
                        <input
                          id={`plano-${campo}`}
                          type="number"
                          min="0"
                          step="1"
                          value={form[campo]}
                          onChange={e => set(campo, e.target.value)}
                          placeholder="Ilimitado"
                          className={field}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-2">
                    {toggle('permite_tours', 'Permite Tours guiados')}
                    {toggle('permite_jornadas', 'Permite Jornadas')}
                    {toggle('permite_white_label', 'Permite White label')}
                  </div>
                </fieldset>

                <details open={!!editando} onInvalid={e => { e.currentTarget.open = true }} className={grupo}>
                  <summary className="cursor-pointer py-3 text-label-md text-primary">Assinatura Asaas (sandbox, opcional)</summary>
                  <div className="space-y-3 pb-4">
                    <p className="text-[12px] text-on-surface-variant">
                      Usado só ao criar uma assinatura Asaas pra um cliente neste plano (ver Gestão SaaS &gt; Clientes &gt; Cobrança Asaas). Sem valor definido, não é possível criar a assinatura.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="plano-asaas-valor" className={label}>Valor da assinatura (R$)</label>
                        <input
                          id="plano-asaas-valor"
                          type="number"
                          min="0"
                          step="0.01"
                          value={form.asaas_subscription_value}
                          onChange={e => set('asaas_subscription_value', e.target.value)}
                          placeholder="Vazio = não configurado"
                          className={field}
                        />
                      </div>
                      <div>
                        <label htmlFor="plano-asaas-ciclo" className={label}>Ciclo de cobrança</label>
                        <Select id="plano-asaas-ciclo" value={form.asaas_billing_cycle} options={CICLO_ASAAS_OPCOES} onChange={v => set('asaas_billing_cycle', v)} />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="plano-asaas-referencia" className={label}>Referência externa (externalReference)</label>
                      <input
                        id="plano-asaas-referencia"
                        value={form.asaas_external_reference}
                        onChange={e => set('asaas_external_reference', e.target.value)}
                        placeholder="Opcional"
                        className={field}
                      />
                    </div>
                  </div>
                </details>
              </div>

              <div className="shrink-0 px-5 py-4 border-t border-outline-variant space-y-3">
                {formError && <div role="alert" className="max-h-24 overflow-y-auto p-3 bg-error-container text-on-error-container rounded-xl text-body-md">{formError}</div>}
                <div className="flex justify-end gap-2">
                  <Button type="button" onClick={fecharForm} variant="ghost">
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={saving} size="md">
                    {saving ? 'Salvando…' : editando ? 'Salvar' : 'Criar'}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ConfirmDialog padrão (ver components/ui/ConfirmDialog.tsx) — nunca
          window.confirm, mesmo padrão já usado em Tenants.tsx. */}
      {confirmAcao && (
        <ConfirmDialog
          title={`${ACAO_CFG[confirmAcao.tipo].titulo} "${confirmAcao.plano.nome}"?`}
          description={ACAO_CFG[confirmAcao.tipo].descricao}
          confirmLabel={ACAO_CFG[confirmAcao.tipo].confirmLabel}
          variant={ACAO_CFG[confirmAcao.tipo].variant}
          loading={confirmSaving}
          erro={confirmErro}
          onConfirm={confirmarAcaoPlano}
          onCancel={fecharConfirmAcao}
        />
      )}
    </div>
  )
}
