import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { get, post, put } from '../../services/api'
import type { Campanha } from '../../types'
import { useAuth } from '../../hooks/useAuth'
import { podeGerenciarModulo } from '../../utils/permissions'
import { Button } from '../../components/ui/Button'
import { Pagination } from '../../components/ui/Pagination'
import { Select } from '../../components/ui/Select'
import { DesignStatusBadge } from '../../components/ui/DesignStatusBadge'
import type { DesignStatusBadgeVariant } from '../../components/ui/DesignStatusBadge'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { ReguaResultados } from './ReguaResultados'

// REG-03b — configuração da régua pós-feedback. Espelha o contrato de server/src/controllers/reguaFeedback.ts; as regras de
// negócio (faixa, limites, capacidade de ativação, versão) são decididas e validadas no servidor, aqui só UX.

type Status = 'RASCUNHO' | 'ATIVA' | 'PAUSADA'
type Canal = 'IN_APP' | 'EMAIL' | 'WHATSAPP'
interface Regra {
  id: string; campanha_id: string; status: Status; canal: Canal; nota_min: number; nota_max: number
  publico: 'SEM_OBSERVACAO' | 'TODOS_DA_FAIXA'; mensagem: string; atraso_minutos: number; validade_horas: number
  max_tentativas: number; prioridade: number; versao: number
}
type CampanhaRegua = Pick<Campanha, 'id' | 'nome_interno' | 'tipo_avaliacao_feedback' | 'feedback_habilitado'>
interface Capacidades { in_app_ativavel: boolean; email_ativavel: boolean; whatsapp_ativavel: boolean }
interface Lista { itens: Regra[]; total: number; pagina: number; limite: number; capacidades: Capacidades }

const POR_PAGINA = 10
const ROTULO_STATUS: Record<Status, string> = { RASCUNHO: 'Rascunho', ATIVA: 'Ativa', PAUSADA: 'Pausada' }
const ROTULO_CANAL: Record<Canal, string> = { IN_APP: 'In-app (no sistema)', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' }
const VARIANTE_STATUS: Record<Status, DesignStatusBadgeVariant> = { RASCUNHO: 'promo', ATIVA: 'success', PAUSADA: 'neutral' }
const CHAVE_CAPACIDADE: Record<Canal, keyof Capacidades> = { IN_APP: 'in_app_ativavel', EMAIL: 'email_ativavel', WHATSAPP: 'whatsapp_ativavel' }
const ROTULO_PUBLICO = { SEM_OBSERVACAO: 'Só quem não deixou comentário', TODOS_DA_FAIXA: 'Todos da faixa' }

type Form = Omit<Regra, 'id' | 'versao'> & { id?: string; versao?: number }
const FORM_NOVO: Form = {
  campanha_id: '', status: 'RASCUNHO', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'SEM_OBSERVACAO', mensagem: '',
  atraso_minutos: 60, validade_horas: 168, max_tentativas: 1, prioridade: 100,
}

const CAMPO = 'h-10 w-full rounded-xl border border-outline-variant bg-surface-bright px-3 text-body-md text-on-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

// Mesmo visual pill do Select compartilhado (usado só no select nativo de Situação).
const CAMPO_PILL = 'h-11 w-full rounded-full border border-[#ced0d4] bg-surface-bright px-4 text-body-md text-on-surface focus:border-2 focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60'

function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">{rotulo}</span>
      {children}
      {dica && <span className="mt-1 block text-label-md text-outline">{dica}</span>}
    </label>
  )
}

export function ReguaFeedbackPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const podeEscrever = podeGerenciarModulo(user, 'REGUA_FEEDBACK')
  const [lista, setLista] = useState<Lista | null>(null)
  const [campanhas, setCampanhas] = useState<CampanhaRegua[]>([])
  const [campanhasErro, setCampanhasErro] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const [recarga, setRecarga] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [resultadosId, setResultadosId] = useState<string | null>(null) // REG-08: regra selecionada explicitamente
  const [form, setForm] = useState<Form | null>(null)
  const [ocupado, setOcupado] = useState(false) // save/pausa em andamento: bloqueia novas interações
  const [aviso, setAviso] = useState<{ tipo: 'erro' | 'conflito'; texto: string } | null>(null)
  const [avisoLista, setAvisoLista] = useState<{ tipo: 'erro' | 'conflito'; texto: string } | null>(null)

  const recarregar = () => setRecarga(n => n + 1)

  // Campanhas (só para nomes e seleção): UMA vez por montagem, com nova tentativa explícita; falhar não esconde a lista.
  const carregarCampanhas = useCallback(() => {
    setCampanhasErro(null)
    get<CampanhaRegua[]>('/regua-feedback/campanhas').then(setCampanhas).catch(e => setCampanhasErro(e.message))
  }, [])
  useEffect(() => { carregarCampanhas() }, [carregarCampanhas])

  // Lista de regras: depende só de página/recarga; resposta ultrapassada é cancelada (troca de página rápida).
  useEffect(() => {
    const controle = new AbortController()
    setCarregando(true); setErro(null)
    get<Lista>(`/regua-feedback?pagina=${pagina}&limite=${POR_PAGINA}`, { signal: controle.signal })
      .then(l => { setLista(l); setCarregando(false) })
      .catch(e => { if (controle.signal.aborted) return; setErro(e.message); setCarregando(false) })
    return () => controle.abort()
  }, [pagina, recarga])

  const nomeCampanha = useMemo(() => new Map(campanhas.map(c => [c.id, c.nome_interno])), [campanhas])
  const elegiveis = useMemo(() => campanhas.filter(c => c.tipo_avaliacao_feedback === 'nps' && c.feedback_habilitado), [campanhas])
  const caps = lista?.capacidades
  const ativavel = (canal: Canal) => caps?.[CHAVE_CAPACIDADE[canal]] === true // sempre o valor do backend, por canal
  const algumAtivavel = (Object.keys(CHAVE_CAPACIDADE) as Canal[]).some(ativavel)

  async function salvar() {
    if (!form || ocupado) return
    setOcupado(true); setAviso(null)
    const { id, versao, campanha_id, status, ...campos } = form
    try {
      if (id) await put(`/regua-feedback/${id}`, { ...campos, status, versao })
      else await post('/regua-feedback', { ...campos, campanha_id }) // criação é sempre rascunho (servidor)
      setForm(null); recarregar()
    } catch (e) {
      const texto = (e as Error).message
      setAviso({ tipo: /alterada por outra pessoa/i.test(texto) ? 'conflito' : 'erro', texto })
    } finally { setOcupado(false) }
  }

  async function reabrir() { // 409: recarrega a versão atual do servidor mantendo o formulário coerente
    if (!form?.id || ocupado) return
    setOcupado(true)
    try { const atual = await get<Regra>(`/regua-feedback/${form.id}`); setForm(atual); setAviso(null); recarregar() } catch (e) { setAviso({ tipo: 'erro', texto: (e as Error).message }) } finally { setOcupado(false) }
  }

  async function pausar(r: Regra) { // pausa explícita: só status + versão (funciona mesmo se a campanha mudou)
    if (ocupado) return
    setOcupado(true); setAvisoLista(null)
    try { await put(`/regua-feedback/${r.id}`, { status: 'PAUSADA', versao: r.versao }); recarregar() } catch (e) {
      const texto = (e as Error).message
      setAvisoLista({ tipo: /alterada por outra pessoa/i.test(texto) ? 'conflito' : 'erro', texto })
    } finally { setOcupado(false) }
  }

  const abrirNovaRegra = useCallback(() => { setForm(FORM_NOVO); setAviso(null) }, []) // rascunho local: nada é salvo/ativado aqui

  // Atalho "+ Novo" da Topbar (?novo=1): intenção de uso único. Abre o mesmo formulário de "Nova regra" só se
  // houver permissão e nada em edição/mutação; em qualquer caso limpa o parâmetro (replace).
  useEffect(() => {
    if (searchParams.get('novo') === null) return
    if (searchParams.get('novo') === '1' && podeEscrever && !form && !ocupado) abrirNovaRegra()
    setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('novo'); return p }, { replace: true })
  }, [searchParams, setSearchParams, podeEscrever, form, ocupado, abrirNovaRegra])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => (f ? { ...f, [k]: v } : f))
  const num = (v: string) => (v === '' ? NaN : Number(v))

  return (
    <div className="w-full px-4 py-5 lg:px-margin-desktop">
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm">
      <header className="flex flex-col justify-between gap-3 border-b border-outline-variant/30 px-5 py-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <h3 className="text-title-lg font-bold text-on-surface">Régua pós-feedback</h3>
          <p className="text-label-md text-on-surface-variant">Defina o acompanhamento de respostas NPS (ex.: notas de 0 a 6) para pedir um comentário adicional.</p>
        </div>
        {podeEscrever && !form && (
          <Button variant="gradient" size="lg" className="shrink-0" disabled={ocupado} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>} onClick={abrirNovaRegra}>Nova regra</Button>
        )}
      </header>

      <div className="space-y-5 p-5">
      <div className="rounded-2xl border border-outline-variant bg-surface px-4 py-3 text-body-md text-on-surface-variant" role="note">
        {caps && algumAtivavel ? (
          <>
            <strong className="text-on-surface">Regras em rascunho ou pausadas nunca enviam nada.</strong> Só uma regra Ativa em um canal habilitado neste ambiente é entregue; no in-app,
            a mensagem aparece para a pessoa ao voltar ao sistema.
          </>
        ) : (
          <>
            <strong className="text-on-surface">Nenhuma mensagem é enviada nesta etapa.</strong> Aqui você só configura a régua; nenhum canal pode ser ativado neste ambiente por enquanto.
          </>
        )}
        {caps && (
          <span className="mt-1 block">
            Ativação neste ambiente: {(Object.keys(ROTULO_CANAL) as Canal[]).map(c => `${ROTULO_CANAL[c]} — ${ativavel(c) ? 'disponível' : 'indisponível'}`).join(' · ')}.
          </span>
        )}
      </div>
      {campanhasErro && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-outline-variant bg-surface px-4 py-3 text-body-md text-on-surface-variant">
          Não foi possível carregar as campanhas (nomes e seleção): {campanhasErro}
          <Button size="sm" variant="secondary" onClick={carregarCampanhas}>Tentar novamente</Button>
        </div>
      )}

      {form && (
        <section className="space-y-4 rounded-3xl border border-outline-variant bg-surface p-4 sm:p-6" aria-label={form.id ? 'Editar regra' : 'Nova regra'}>
          <h2 className="text-title-md font-semibold text-on-surface">{form.id ? 'Editar regra' : 'Nova regra (criada como rascunho)'}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Campanha NPS" dica={form.id ? 'A campanha não pode ser alterada.' : 'Só campanhas NPS com feedback habilitado.'}>
              <Select ariaLabel="Campanha NPS" value={form.campanha_id} disabled={!!form.id} onChange={v => set('campanha_id', v)}
                options={[{ value: '', label: 'Selecione…' },
                  ...(form.id && !elegiveis.some(c => c.id === form.campanha_id) ? [{ id: form.campanha_id, nome_interno: nomeCampanha.get(form.campanha_id) ?? form.campanha_id }] : elegiveis)
                    .map(c => ({ value: c.id, label: c.nome_interno }))]} />
            </Campo>
            <Campo rotulo="Quem recebe">
              <Select ariaLabel="Quem recebe" value={form.publico} onChange={v => set('publico', v as Form['publico'])}
                options={Object.entries(ROTULO_PUBLICO).map(([v, t]) => ({ value: v, label: t }))} />
            </Campo>
            <Campo rotulo="Nota mínima (0–10)"><input className={CAMPO} type="number" min={0} max={10} value={Number.isNaN(form.nota_min) ? '' : form.nota_min} onChange={e => set('nota_min', num(e.target.value))} /></Campo>
            <Campo rotulo="Nota máxima (0–10)"><input className={CAMPO} type="number" min={0} max={10} value={Number.isNaN(form.nota_max) ? '' : form.nota_max} onChange={e => set('nota_max', num(e.target.value))} /></Campo>
            <div className="sm:col-span-2">
              <Campo rotulo="Mensagem para a pessoa (texto simples, até 500 caracteres)" dica={`${form.mensagem.length}/500`}>
                <textarea className={`${CAMPO} h-28 py-2`} maxLength={500} value={form.mensagem} onChange={e => set('mensagem', e.target.value)} />
              </Campo>
            </div>
            <Campo rotulo="Canal" dica="Um canal por regra. Canais indisponíveis só podem ficar como rascunho ou pausados.">
              <Select ariaLabel="Canal" value={form.canal} onChange={v => set('canal', v as Canal)}
                options={(Object.keys(ROTULO_CANAL) as Canal[]).map(c => ({ value: c, label: `${ROTULO_CANAL[c]}${ativavel(c) ? '' : ' — indisponível para ativação'}` }))} />
            </Campo>
            <Campo rotulo="Situação" dica={!form.id ? 'Novas regras sempre começam como rascunho.' : !ativavel(form.canal) ? 'Ativar não está disponível para este canal/ambiente.' : undefined}>
              {/* Select nativo: o Select compartilhado não suporta opção desabilitada (ATIVA indisponível, inclusive legado). */}
              <select aria-label="Situação" className={CAMPO_PILL} value={form.status} disabled={!form.id} onChange={e => set('status', e.target.value as Status)}>
                <option value="RASCUNHO">Rascunho</option>
                <option value="PAUSADA">Pausada</option>
                <option value="ATIVA" disabled={!ativavel(form.canal)}>Ativa{ativavel(form.canal) ? '' : ' (indisponível)'}</option>
              </select>
            </Campo>
            <Campo rotulo="Aguardar antes de exibir (minutos)" dica="0 a 10080"><input className={CAMPO} type="number" min={0} max={10080} value={Number.isNaN(form.atraso_minutos) ? '' : form.atraso_minutos} onChange={e => set('atraso_minutos', num(e.target.value))} /></Campo>
            <Campo rotulo="Validade (horas)" dica="1 a 720"><input className={CAMPO} type="number" min={1} max={720} value={Number.isNaN(form.validade_horas) ? '' : form.validade_horas} onChange={e => set('validade_horas', num(e.target.value))} /></Campo>
            <Campo rotulo="Máximo de tentativas" dica="Padrão 1; até 3"><input className={CAMPO} type="number" min={1} max={3} value={Number.isNaN(form.max_tentativas) ? '' : form.max_tentativas} onChange={e => set('max_tentativas', num(e.target.value))} /></Campo>
            <Campo rotulo="Prioridade (0–1000)" dica="Se mais de uma regra servir, vence a de maior prioridade."><input className={CAMPO} type="number" min={0} max={1000} value={Number.isNaN(form.prioridade) ? '' : form.prioridade} onChange={e => set('prioridade', num(e.target.value))} /></Campo>
          </div>
          {aviso && (
            <div role="alert" className="rounded-2xl border border-error/40 bg-error/5 px-4 py-3 text-body-md text-error">
              {aviso.texto}
              {aviso.tipo === 'conflito' && <Button className="mt-2" size="sm" variant="secondary" disabled={ocupado} onClick={reabrir}>Recarregar versão atual</Button>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" disabled={ocupado} onClick={() => { setForm(null); setAviso(null) }}>Cancelar</Button>
            <Button size="md" variant="gradient" onClick={salvar} disabled={ocupado || (!form.id && !form.campanha_id)}>{ocupado ? 'Salvando…' : form.id ? 'Salvar alterações' : 'Salvar como rascunho'}</Button>
          </div>
        </section>
      )}

      {resultadosId && (
        <ReguaResultados key={resultadosId} regraId={resultadosId} nome={nomeCampanha.get(lista?.itens.find(r => r.id === resultadosId)?.campanha_id ?? '') ?? 'Campanha'} onFechar={() => setResultadosId(null)} />
      )}
      {avisoLista && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-error/40 bg-error/5 px-4 py-3 text-body-md text-error">
          {avisoLista.texto}
          <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => { setAvisoLista(null); recarregar() }}>{avisoLista.tipo === 'conflito' ? 'Atualizar lista' : 'Fechar e atualizar'}</Button>
        </div>
      )}
      {carregando && !lista ? <LoadingSpinner /> : erro ? <ErrorState message={erro} onRetry={recarregar} /> : !lista || lista.itens.length === 0 ? (
        <EmptyState icon="tune" title="Nenhuma regra configurada" description={podeEscrever ? 'Crie uma regra para acompanhar notas baixas de uma campanha NPS.' : 'Ainda não há regras para exibir.'} />
      ) : (
        <>
          <ul className="space-y-3">
            {lista.itens.map(r => (
              <li key={r.id} className="rounded-3xl border border-outline-variant bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-body-md font-semibold text-on-surface">{nomeCampanha.get(r.campanha_id) ?? 'Campanha'}</p>
                    <p className="text-label-md text-on-surface-variant">Notas {r.nota_min}–{r.nota_max} · {ROTULO_PUBLICO[r.publico]} · {ROTULO_CANAL[r.canal]}</p>
                  </div>
                  <DesignStatusBadge variant={VARIANTE_STATUS[r.status]}>{ROTULO_STATUS[r.status]}</DesignStatusBadge>
                </div>
                <p className="mt-2 break-words text-body-md text-on-surface-variant">{r.mensagem}</p>
                <p className="mt-1 text-label-md text-outline">Após {r.atraso_minutos} min · válida por {r.validade_horas} h · {r.max_tentativas} tentativa(s) · prioridade {r.prioridade}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setResultadosId(r.id)}>Resultados</Button>
                  {podeEscrever && <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => { setForm(r); setAviso(null); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Editar</Button>}
                  {podeEscrever && r.status !== 'PAUSADA' && <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => pausar(r)}>Pausar</Button>}
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={pagina} total={lista.total} perPage={POR_PAGINA} onChange={p => { if (!ocupado) setPagina(p) }} />
        </>
      )}
      </div>
      </div>
    </div>
  )
}
