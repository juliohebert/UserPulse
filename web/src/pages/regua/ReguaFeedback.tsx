import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { get, post, put } from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { podeGerenciarModulo } from '../../utils/permissions'
import { Button } from '../../components/ui/Button'
import { Pagination } from '../../components/ui/Pagination'
import { Select } from '../../components/ui/Select'
import { DesignStatusBadge } from '../../components/ui/DesignStatusBadge'
import { TooltipIconButton } from '../../components/ui/TooltipIconButton'
import { ICONE_CONTIDO } from '../../components/ui/iconeContido'
import { useMemoriaLista } from '../../hooks/useMemoriaLista'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { CONFERENCIA_FALHOU, ERRO_INCERTO, type Resultado } from '../../utils/sistemas'
import {
  CRIACAO_INCERTA, PAUSA_NAO_CONFIRMADA, REGRA_MUDOU, ROTULO_STATUS, camposDaRegra, conferirEdicaoRegra, ehConflitoRegra,
  detalheDaRegra, mensagemLeituraRegua, payloadCriacao, payloadEdicao, recusaRegra, regraDe, relatoPausa,
  ROTULO_CANAL, ROTULO_PUBLICO, VARIANTE_STATUS,
  type CampanhaRegua, type CamposRegra, type CanalRegua, type Regra, type StatusRegra,
} from '../../utils/reguaFeedback'

// REG-03b — configuração da régua pós-feedback. Espelha o contrato de server/src/controllers/reguaFeedback.ts; as regras de
// negócio (faixa, limites, capacidade de ativação, versão) são decididas e validadas no servidor, aqui só UX.

interface Capacidades { in_app_ativavel: boolean; email_ativavel: boolean; whatsapp_ativavel: boolean }
interface Lista { itens: Regra[]; total: number; pagina: number; limite: number; capacidades: Capacidades }

const POR_PAGINA = 10
const LISTA_PADRAO = { pagina: 1 }
const ACAO = 'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors disabled:cursor-not-allowed disabled:opacity-40'
const CHAVE_CAPACIDADE: Record<CanalRegua, keyof Capacidades> = { IN_APP: 'in_app_ativavel', EMAIL: 'email_ativavel', WHATSAPP: 'whatsapp_ativavel' }

const FORM_NOVO: CamposRegra = {
  campanha_id: '', status: 'RASCUNHO', canal: 'IN_APP', nota_min: 0, nota_max: 6, publico: 'SEM_OBSERVACAO', mensagem: '',
  atraso_minutos: 60, validade_horas: 168, max_tentativas: 1, prioridade: 100,
}

const CAMPO = 'h-10 w-full rounded-xl border border-outline-variant bg-surface-bright px-3 text-body-md text-on-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60'

// Mesmo visual pill do Select compartilhado (usado só no select nativo de Situação).
const CAMPO_PILL = 'h-11 w-full rounded-full border border-[#ced0d4] bg-surface-bright px-4 text-body-md text-on-surface focus:border-2 focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60'

// Leitura de uma regra por id, abortada em 15 s.
async function lerRegra(id: string): Promise<Regra> {
  const controle = new AbortController()
  const limite = window.setTimeout(() => controle.abort(), 15_000)
  try {
    return regraDe(await get<Regra>(`/regua-feedback/${id}`, { signal: controle.signal }))
  } finally { window.clearTimeout(limite) }
}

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
  const podeEscrever = podeGerenciarModulo(user, 'REGUA_FEEDBACK')
  // Troca de identidade, tenant ou permissão remonta a tela: editor e diálogo são descartados e respostas antigas ignoradas.
  return <ReguaFeedback key={`${user?.id}:${user?.tenant.id}:${podeEscrever}`} podeEscrever={podeEscrever} />
}

function ReguaFeedback({ podeEscrever }: { podeEscrever: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [lista, setLista] = useState<Lista | null>(null)
  const [campanhas, setCampanhas] = useState<CampanhaRegua[]>([])
  const [campanhasErro, setCampanhasErro] = useState<string | null>(null)
  const navigate = useNavigate()
  const [{ pagina }, atualizarLista, origem] = useMemoriaLista('REGUA_FEEDBACK', LISTA_PADRAO)
  const [recarga, setRecarga] = useState(0)
  const [leitura, setLeitura] = useState<string | null>(null) // página:recarga da última lista lida com sucesso
  const [erro, setErro] = useState<string | null>(null)
  // Editor: `base` é a regra como foi aberta (versão e campos), imutável; `null` = criação.
  const [form, setForm] = useState<CamposRegra | null>(null)
  const [base, setBase] = useState<Regra | null>(null)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [incerto, setIncerto] = useState(false) // envio sem resposta: rascunho congelado
  const [conflito, setConflito] = useState<string | null>(null)
  const [pausando, setPausando] = useState<Regra | null>(null) // alvo do diálogo de pausa (versão vista)
  const [pausaIncerta, setPausaIncerta] = useState<Regra | null>(null)
  const [revisarLista, setRevisarLista] = useState(false) // após criação sem resposta
  const [avisoLista, setAvisoLista] = useState<Resultado | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const travaRef = useRef(false)
  const montadoRef = useRef(true)
  const enviadoRef = useRef<ReturnType<typeof payloadEdicao> | null>(null)

  useEffect(() => {
    montadoRef.current = true
    return () => { montadoRef.current = false }
  }, [])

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

  const recarregar = () => setRecarga(n => n + 1)

  // Campanhas (só para nomes e seleção): UMA vez por montagem, com nova tentativa explícita; falhar não esconde a lista.
  const carregarCampanhas = useCallback(() => {
    setCampanhasErro(null)
    get<CampanhaRegua[]>('/regua-feedback/campanhas').then(setCampanhas)
      .catch(e => setCampanhasErro(mensagemLeituraRegua(e, 'as campanhas (nomes e seleção)')))
  }, [])
  useEffect(() => { carregarCampanhas() }, [carregarCampanhas])

  // Lista de regras: depende só de página/recarga; resposta ultrapassada é cancelada (troca de página rápida).
  useEffect(() => {
    const controle = new AbortController()
    setErro(null)
    get<Lista>(`/regua-feedback?pagina=${pagina}&limite=${POR_PAGINA}`, { signal: controle.signal })
      .then(l => { if (controle.signal.aborted) return; setLista(l); setLeitura(`${pagina}:${recarga}`) })
      .catch(e => { if (!controle.signal.aborted) setErro(mensagemLeituraRegua(e, 'as regras')) })
    return () => controle.abort()
  }, [pagina, recarga])

  // Só se escreve a partir de uma lista lida para a página e recarga atuais.
  const listaPronta = erro === null && leitura === `${pagina}:${recarga}`
  const carregando = erro === null && !listaPronta
  const escritaBloqueada = ocupado || !listaPronta || !!form || !!pausando || !!pausaIncerta

  // Resultados sai desta tela: não pode descartar rascunho nem aviso de envio incerto.
  const resultadosBloqueados = ocupado || !!form || !!pausaIncerta || revisarLista

  const nomeCampanha = useMemo(() => new Map(campanhas.map(c => [c.id, c.nome_interno])), [campanhas])
  const elegiveis = useMemo(() => campanhas.filter(c => c.tipo_avaliacao_feedback === 'nps' && c.feedback_habilitado), [campanhas])
  const caps = lista?.capacidades
  const ativavel = (canal: CanalRegua) => caps?.[CHAVE_CAPACIDADE[canal]] === true // sempre o valor do backend, por canal
  const algumAtivavel = (Object.keys(CHAVE_CAPACIDADE) as CanalRegua[]).some(ativavel)
  // E-mail também depende de o sistema da campanha escolhida ter integrado.
  const semIntegracao = ativavel('EMAIL') && !!form?.campanha_id && campanhas.find(c => c.id === form.campanha_id)?.email_integrado !== true
  const ativavelNoForm = (canal: CanalRegua) => ativavel(canal) && !(canal === 'EMAIL' && semIntegracao)

  const abrirEditor = useCallback((regra: Regra | null) => {
    setBase(regra && regraDe(regra))
    setForm(regra ? camposDaRegra(regra) : FORM_NOVO) // rascunho local: nada é salvo/ativado aqui
    setErroForm(null); setIncerto(false); setConflito(null); setAvisoLista(null)
  }, [])

  const limparEditor = () => {
    setForm(null); setBase(null); setErroForm(null); setIncerto(false); setConflito(null)
  }

  const fecharEditor = () => {
    if (travaRef.current) return
    limparEditor()
    if (!base && incerto) setRevisarLista(true)
    if (incerto || conflito) recarregar()
  }

  async function salvar() {
    if (!form || incerto || conflito || !travar()) return
    setErroForm(null)
    try {
      if (base) {
        const payload = payloadEdicao(form, base.versao)
        enviadoRef.current = payload
        await put(`/regua-feedback/${base.id}`, payload)
      } else await post('/regua-feedback', payloadCriacao(form))
      if (!montadoRef.current) return
      limparEditor()
      setAvisoLista({ tipo: 'sucesso', texto: base ? 'Alterações salvas.' : 'Rascunho criado.' })
      recarregar()
    } catch (e) {
      if (!montadoRef.current) return
      if (base && ehConflitoRegra(e)) { setConflito((e as Error).message); return }
      const recusa = recusaRegra(e)
      setIncerto(!recusa)
      setErroForm(recusa ?? (base ? ERRO_INCERTO : CRIACAO_INCERTA))
    } finally { destravar() }
  }

  // Edição sem resposta: só lê a própria regra; nunca reenvia.
  async function conferirEdicao() {
    const enviado = enviadoRef.current
    if (!base || !enviado || !travar()) return
    try {
      const atual = await lerRegra(base.id)
      if (!montadoRef.current) return
      const resultado = conferirEdicaoRegra(atual, enviado, base)
      if (resultado === 'coincide') {
        limparEditor()
        setAvisoLista({ tipo: 'sucesso', texto: 'Estado conferido: a regra salva está igual ao seu rascunho.' })
        recarregar()
      } else if (resultado === 'intacta') {
        setIncerto(false)
        setErroForm('A regra continua como antes do envio. Revise o rascunho e, se quiser, salve novamente.')
      } else {
        setIncerto(false)
        setErroForm(null)
        setConflito(REGRA_MUDOU)
      }
    } catch {
      if (montadoRef.current) setErroForm(CONFERENCIA_FALHOU)
    } finally { destravar() }
  }

  // Descarte confirmado no aviso: o rascunho só é trocado se a leitura der certo (a falha sobe para o diálogo).
  async function recarregarVersaoAtual() {
    if (!base || !travar()) throw new Error('Ação indisponível.')
    try {
      const atual = await lerRegra(base.id)
      if (!montadoRef.current) return
      abrirEditor(atual)
      recarregar()
    } finally { destravar() }
  }

  // Pausa explícita: só status + versão vista (funciona mesmo se a campanha mudou).
  async function pausar(alvo: Regra) {
    if (!listaPronta || !travar()) return
    setAvisoLista(null)
    try {
      await put(`/regua-feedback/${alvo.id}`, { status: 'PAUSADA', versao: alvo.versao })
      if (!montadoRef.current) return
      setAvisoLista({ tipo: 'sucesso', texto: 'Regra pausada.' })
      recarregar()
    } catch (e) {
      if (!montadoRef.current) return
      const recusa = ehConflitoRegra(e) ? PAUSA_NAO_CONFIRMADA : recusaRegra(e)
      if (recusa) { setAvisoLista({ tipo: 'aviso', texto: recusa }); recarregar() } else setPausaIncerta(alvo)
    } finally {
      if (montadoRef.current) setPausando(null)
      destravar()
    }
  }

  async function conferirPausa(alvo: Regra) {
    if (!travar()) return
    setAvisoLista(null)
    try {
      const atual = await lerRegra(alvo.id)
      if (!montadoRef.current) return
      setPausaIncerta(null)
      setAvisoLista({ tipo: atual.status === 'PAUSADA' ? 'sucesso' : 'aviso', texto: relatoPausa(atual) })
      recarregar()
    } catch {
      if (montadoRef.current) setAvisoLista({ tipo: 'aviso', texto: CONFERENCIA_FALHOU })
    } finally { destravar() }
  }

  // Atalho "+ Novo" da Topbar (?novo=1): intenção de uso único. Abre o mesmo formulário de "Nova regra" só se houver
  // permissão e nada pendente, aguardando a lista terminar de carregar; depois limpa o parâmetro (replace).
  useEffect(() => {
    if (searchParams.get('novo') === null) return
    const podeAbrir = searchParams.get('novo') === '1' && podeEscrever && !form && !ocupado && !pausando && !pausaIncerta && !revisarLista
    if (podeAbrir && carregando) return
    if (podeAbrir && listaPronta) abrirEditor(null)
    setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('novo'); return p }, { replace: true })
  }, [searchParams, setSearchParams, podeEscrever, form, ocupado, pausando, pausaIncerta, revisarLista, carregando, listaPronta, abrirEditor])

  const set = <K extends keyof CamposRegra>(k: K, v: CamposRegra[K]) => setForm(f => (f ? { ...f, [k]: v } : f))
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
          <Button variant="gradient" size="lg" className="shrink-0" disabled={escritaBloqueada || revisarLista} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>} onClick={() => abrirEditor(null)}>Nova regra</Button>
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
            Ativação neste ambiente: {(Object.keys(ROTULO_CANAL) as CanalRegua[]).map(c => `${ROTULO_CANAL[c]} — ${!ativavel(c) ? 'indisponível' : c === 'EMAIL' ? 'disponível para sistemas integrados' : 'disponível'}`).join(' · ')}.
          </span>
        )}
      </div>
      {campanhasErro && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-outline-variant bg-surface px-4 py-3 text-body-md text-on-surface-variant">
          {campanhasErro}
          <Button size="sm" variant="secondary" onClick={carregarCampanhas}>Tentar novamente</Button>
        </div>
      )}

      {form && (
        <section className="space-y-4 rounded-3xl border border-outline-variant bg-surface p-4 sm:p-6" aria-label={base ? 'Editar regra' : 'Nova regra'}>
          <h2 className="text-title-md font-semibold text-on-surface">{base ? 'Editar regra' : 'Nova regra (criada como rascunho)'}</h2>
          {conflito && (
            <AvisoEdicaoConcorrente mensagem={conflito} orientacao="Copie o que precisar; depois descarte e recarregue para comparar com a versão atual." onRecarregar={recarregarVersaoAtual} />
          )}
          <fieldset disabled={ocupado || incerto} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Campo rotulo="Campanha NPS" dica={base ? 'A campanha não pode ser alterada.' : 'Só campanhas NPS com feedback habilitado.'}>
              <Select ariaLabel="Campanha NPS" value={form.campanha_id} disabled={!!base || ocupado || incerto} onChange={v => set('campanha_id', v)}
                options={[{ value: '', label: 'Selecione…' },
                  ...(base && !elegiveis.some(c => c.id === form.campanha_id) ? [{ id: form.campanha_id, nome_interno: nomeCampanha.get(form.campanha_id) ?? form.campanha_id }] : elegiveis)
                    .map(c => ({ value: c.id, label: c.nome_interno }))]} />
            </Campo>
            <Campo rotulo="Quem recebe">
              <Select ariaLabel="Quem recebe" value={form.publico} disabled={ocupado || incerto} onChange={v => set('publico', v as CamposRegra['publico'])}
                options={Object.entries(ROTULO_PUBLICO).map(([v, t]) => ({ value: v, label: t }))} />
            </Campo>
            <Campo rotulo="Nota mínima (0–10)"><input className={CAMPO} type="number" min={0} max={10} value={Number.isNaN(form.nota_min) ? '' : form.nota_min} onChange={e => set('nota_min', num(e.target.value))} /></Campo>
            <Campo rotulo="Nota máxima (0–10)"><input className={CAMPO} type="number" min={0} max={10} value={Number.isNaN(form.nota_max) ? '' : form.nota_max} onChange={e => set('nota_max', num(e.target.value))} /></Campo>
            <div className="sm:col-span-2">
              <Campo rotulo="Mensagem para a pessoa (texto simples, até 500 caracteres)" dica={`${form.mensagem.length}/500`}>
                <textarea className={`${CAMPO} h-28 py-2`} maxLength={500} value={form.mensagem} onChange={e => set('mensagem', e.target.value)} />
              </Campo>
            </div>
            <Campo rotulo="Canal" dica={semIntegracao ? 'E-mail: o sistema desta campanha ainda não confirmou a integração (Sistemas → editar o sistema).' : 'Um canal por regra. Canais indisponíveis só podem ficar como rascunho ou pausados.'}>
              <Select ariaLabel="Canal" value={form.canal} disabled={ocupado || incerto} onChange={v => set('canal', v as CanalRegua)}
                options={(Object.keys(ROTULO_CANAL) as CanalRegua[]).map(c => ({ value: c, label: `${ROTULO_CANAL[c]}${ativavelNoForm(c) ? '' : ' — indisponível para ativação'}` }))} />
            </Campo>
            <Campo rotulo="Situação" dica={!base ? 'Novas regras sempre começam como rascunho.' : !ativavelNoForm(form.canal) ? 'Ativar não está disponível para este canal/ambiente.' : undefined}>
              {/* Select nativo: o Select compartilhado não suporta opção desabilitada (ATIVA indisponível, inclusive legado). */}
              <select aria-label="Situação" className={CAMPO_PILL} value={form.status} disabled={!base} onChange={e => set('status', e.target.value as StatusRegra)}>
                <option value="RASCUNHO">Rascunho</option>
                <option value="PAUSADA">Pausada</option>
                <option value="ATIVA" disabled={!ativavelNoForm(form.canal)}>Ativa{ativavelNoForm(form.canal) ? '' : ' (indisponível)'}</option>
              </select>
            </Campo>
            <Campo rotulo="Aguardar antes de exibir (minutos)" dica="0 a 10080"><input className={CAMPO} type="number" min={0} max={10080} value={Number.isNaN(form.atraso_minutos) ? '' : form.atraso_minutos} onChange={e => set('atraso_minutos', num(e.target.value))} /></Campo>
            <Campo rotulo="Validade (horas)" dica="1 a 720"><input className={CAMPO} type="number" min={1} max={720} value={Number.isNaN(form.validade_horas) ? '' : form.validade_horas} onChange={e => set('validade_horas', num(e.target.value))} /></Campo>
            <Campo rotulo="Máximo de tentativas" dica="Padrão 1; até 3"><input className={CAMPO} type="number" min={1} max={3} value={Number.isNaN(form.max_tentativas) ? '' : form.max_tentativas} onChange={e => set('max_tentativas', num(e.target.value))} /></Campo>
            <Campo rotulo="Prioridade (0–1000)" dica="Se mais de uma regra servir, vence a de maior prioridade."><input className={CAMPO} type="number" min={0} max={1000} value={Number.isNaN(form.prioridade) ? '' : form.prioridade} onChange={e => set('prioridade', num(e.target.value))} /></Campo>
          </fieldset>
          {erroForm && (
            <div role="alert" className="rounded-2xl border border-error/40 bg-error/5 px-4 py-3 text-body-md text-error">{erroForm}</div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" disabled={ocupado} onClick={fecharEditor}>{incerto || conflito ? 'Fechar' : 'Cancelar'}</Button>
            {incerto && (base
              ? <Button variant="secondary" disabled={ocupado} onClick={() => void conferirEdicao()}>Conferir resultado</Button>
              : <Button variant="secondary" disabled={ocupado || carregando} onClick={recarregar}>Conferir lista</Button>)}
            <Button size="md" variant="gradient" onClick={() => void salvar()} disabled={ocupado || incerto || !!conflito || (!base && !form.campanha_id)}>{ocupado ? 'Aguarde…' : base ? 'Salvar alterações' : 'Salvar como rascunho'}</Button>
          </div>
        </section>
      )}

      {avisoLista && (
        <p role="status" className={`rounded-2xl px-4 py-3 text-body-md text-on-surface ${avisoLista.tipo === 'sucesso' ? 'bg-primary/10' : 'bg-amber-100'}`}>{avisoLista.texto}</p>
      )}
      {pausaIncerta && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-error/40 bg-error/5 px-4 py-3 text-body-md text-error">
          Não foi possível confirmar a pausa de “{nomeCampanha.get(pausaIncerta.campanha_id) ?? 'Campanha'}”. Nada será reenviado; confira antes de outra alteração.
          <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => void conferirPausa(pausaIncerta)}>Conferir estado da regra</Button>
        </div>
      )}
      {revisarLista && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-100 px-4 py-3 text-body-md text-on-surface">
          O último cadastro não foi confirmado e pode existir como rascunho. Revise a lista antes de criar outra regra.
          <Button size="sm" variant="secondary" disabled={!listaPronta} onClick={() => setRevisarLista(false)}>Já revisei a lista</Button>
        </div>
      )}
      {erro ? <ErrorState message={erro} onRetry={recarregar} /> : !lista ? <LoadingSpinner /> : lista.itens.length === 0 ? (
        <EmptyState icon="tune" title="Nenhuma regra configurada" description={podeEscrever ? 'Crie uma regra para acompanhar notas baixas de uma campanha NPS.' : 'Ainda não há regras para exibir.'} />
      ) : (
        <>
          <ul className="space-y-3">
            {lista.itens.map(r => (
              <li key={r.id} className="rounded-3xl border border-outline-variant bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-body-md font-semibold text-on-surface">{nomeCampanha.get(r.campanha_id) ?? 'Campanha'}</p>
                    <p className="text-label-md text-on-surface-variant">{detalheDaRegra(r)}</p>
                  </div>
                  <div className="ml-auto flex flex-wrap items-center justify-end gap-0.5">
                    <span className="mr-1.5"><DesignStatusBadge variant={VARIANTE_STATUS[r.status]}>{ROTULO_STATUS[r.status]}</DesignStatusBadge></span>
                    <TooltipIconButton label="Resultados" ariaLabel={`Ver resultados de ${nomeCampanha.get(r.campanha_id) ?? 'Campanha'}`} disabled={resultadosBloqueados}
                      onClick={() => navigate(`/regua-feedback/${r.id}/resultados`, origem)} className={`${ACAO} hover:bg-secondary-fixed hover:text-secondary`}>
                      <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>query_stats</span>
                    </TooltipIconButton>
                    {podeEscrever && (
                      <TooltipIconButton label="Editar" ariaLabel={`Editar regra de ${nomeCampanha.get(r.campanha_id) ?? 'Campanha'}`} disabled={escritaBloqueada}
                        onClick={() => { abrirEditor(r); window.scrollTo({ top: 0, behavior: 'smooth' }) }} className={`${ACAO} hover:bg-surface-container-high hover:text-primary`}>
                        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>edit</span>
                      </TooltipIconButton>
                    )}
                    {podeEscrever && r.status !== 'PAUSADA' && (
                      <TooltipIconButton label="Pausar" ariaLabel={`Pausar regra de ${nomeCampanha.get(r.campanha_id) ?? 'Campanha'}`} disabled={escritaBloqueada}
                        onClick={() => { setAvisoLista(null); setPausando(r) }} className={`${ACAO} hover:bg-surface-container-high hover:text-primary`}>
                        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>pause</span>
                      </TooltipIconButton>
                    )}
                  </div>
                </div>
                <p className="mt-2 break-words text-body-md text-on-surface-variant">{r.mensagem}</p>
                <p className="mt-1 text-label-md text-outline">Após {r.atraso_minutos} min · válida por {r.validade_horas} h · {r.max_tentativas} tentativa(s) · prioridade {r.prioridade}</p>
              </li>
            ))}
          </ul>
          <Pagination page={pagina} total={lista.total} perPage={POR_PAGINA} onChange={p => { if (!travaRef.current) atualizarLista({ pagina: p }) }} />
        </>
      )}
      </div>
      </div>

      {pausando && (
        <ConfirmDialog
          title={`Pausar a regra de "${nomeCampanha.get(pausando.campanha_id) ?? 'Campanha'}"?`}
          description="Enquanto pausada, a regra não agenda novas entregas nem exibe as já agendadas, que não são canceladas. Quem já viu a mensagem ainda pode responder até a validade."
          confirmLabel="Pausar"
          variant="warning"
          loading={ocupado}
          onConfirm={() => void pausar(pausando)}
          onCancel={() => { if (!travaRef.current) setPausando(null) }}
        />
      )}
    </div>
  )
}
