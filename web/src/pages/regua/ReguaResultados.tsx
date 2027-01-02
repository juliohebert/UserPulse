import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { get } from '../../services/api'
import {
  detalheDaRegra, mensagemLeituraRegua, ROTULO_STATUS, VARIANTE_STATUS, type CampanhaRegua, type CanalRegua, type Regra,
} from '../../utils/reguaFeedback'
import { useAuth } from '../../hooks/useAuth'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { DesignStatusBadge } from '../../components/ui/DesignStatusBadge'
import { Button } from '../../components/ui/Button'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'

// REG-08 — resultados de UMA régua selecionada explicitamente (sem requisição por linha). Espelha
// server/src/controllers/reguaFeedback.ts (resumo/respostas); contagem e expiração são decididas no servidor.

interface Resumo { total: number; exibidas: number; respondidas: number; canceladas: number; expiradas: number; pendentes: number; aguardando: number; esgotadas: number; pendentes_esgotadas?: number }
// `origem` só vem para quem pode ler Campanhas.
interface Origem { avaliacao: { nota: number; min: number; max: number } | null; nome: string | null; identificador: string; email_envio: string | null }
interface Resposta { id: string; canal: CanalRegua; mensagem: string; resposta_texto: string | null; respondido_em: string; origem?: Origem | null }
interface Pagina { itens: Resposta[]; proximo_cursor: string | null }

const CANAL: Record<CanalRegua, string> = { IN_APP: 'In-app', EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' }
const QUEBRA = 'min-w-0 [overflow-wrap:anywhere]'
const FOCO = 'rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary'

function Cartao({ rotulo, valor, destaque }: { rotulo: string; valor: number; destaque?: boolean }) {
  return (
    <div className={`min-w-0 rounded-[12px] border px-4 py-[13px] ${destaque ? 'border-[#cdebd6] bg-[#eaf7ee] text-[#19774b]' : 'border-[#e0e8ef] bg-[#fafbfd] text-[#627589]'}`}>
      <p className="text-[12px] leading-[18px]">{rotulo}</p>
      <p className={`text-[27px] font-bold leading-[1.3] ${destaque ? '' : 'text-[#172b3a]'}`}>{valor}</p>
    </div>
  )
}

function Indicador({ rotulo, valor }: { rotulo: string; valor: number }) {
  return <span>{rotulo}: <b className="text-[#324a5f]">{valor}</b></span>
}

// Cor semântica só na escala NPS (0–10); qualquer outra escala fica neutra.
function corNota({ nota, min, max }: { nota: number; min: number; max: number }) {
  if (min !== 0 || max !== 10) return 'bg-surface-container-low text-on-surface-variant'
  if (nota <= 6) return 'bg-[#fff0ee] text-[#b63d31]'
  return nota <= 8 ? 'bg-amber-100 text-amber-800' : 'bg-[#eaf7ee] text-[#19774b]'
}

// Nome/ID vêm do sistema integrado (não verificados); só `email_envio` é endereço comprovado, e é o destino, não o autor.
function CartaoResposta({ r }: { r: Resposta }) {
  const o = r.origem
  const inicial = Array.from(o?.nome?.trim() ?? '')[0]?.toLocaleUpperCase('pt-BR')
  const data = new Date(r.respondido_em)
  return (
    <li className="rounded-[14px] border border-[#dbe5ef] p-3.5 sm:p-[18px]">
      {o && (
        <div className="mb-[15px] flex items-start gap-3">
          <div aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center self-center rounded-full bg-[#edf4ff] text-[16px] font-extrabold text-primary">
            {inicial ?? <span className="material-symbols-outlined !text-[20px]">person</span>}
          </div>
          <div className={`flex-1 self-center ${QUEBRA}`}>
            <p className="text-[15px] font-bold leading-[22px] text-[#122c40]">
              {o.nome ?? `ID ${o.identificador}`}
              {o.nome && <span className="ml-2 text-[11px] font-normal text-outline">ID {o.identificador}</span>}
            </p>
            {o.email_envio && <p className="text-[13px] leading-5 text-[#64778a]">E-mail de envio: {o.email_envio}</p>}
          </div>
          {o.avaliacao && (
            <div className={`shrink-0 rounded-[10px] px-3 py-[7px] text-center ${corNota(o.avaliacao)}`}>
              <p aria-hidden="true" className="text-[19px] font-extrabold leading-[1.15]">{o.avaliacao.nota}/{o.avaliacao.max}</p>
              <p aria-hidden="true" className="mt-[3px] text-[10px] font-semibold leading-[1.15]">Nota original</p>
              <p className="sr-only">Nota original: {o.avaliacao.nota}, em uma escala de {o.avaliacao.min} a {o.avaliacao.max}.</p>
            </div>
          )}
        </div>
      )}
      <p className={`whitespace-pre-wrap rounded-[9px] border-l-[3px] border-primary bg-[#f5f8fc] px-4 py-3.5 text-[16px] leading-6 text-[#142c40] ${QUEBRA}`}>{r.resposta_texto}</p>
      <p className="mt-3 flex flex-wrap items-center gap-[9px] text-[12px] text-[#607589]">
        <span className="rounded-full bg-[#eaf3ff] px-[9px] py-0.5 font-semibold text-primary">{CANAL[r.canal]}</span>
        <time dateTime={r.respondido_em}>{data.toLocaleDateString('pt-BR')} às {data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
      </p>
      <details className="group mt-3.5 text-[12px] text-[#526b83]">
        <summary className={`inline-block cursor-pointer list-none underline [&::-webkit-details-marker]:hidden ${FOCO}`}>
          Ver mensagem original da régua <span aria-hidden="true" className="inline-block group-open:rotate-180">⌄</span>
        </summary>
        <p className={`mt-2 whitespace-pre-wrap ${QUEBRA}`}>{r.mensagem}</p>
      </details>
    </li>
  )
}

interface Props { regraId: string; canal: CanalRegua; nome: string; titulo?: string; sistema?: string; detalhe: string; selo: ReactNode }

function ReguaResultados({ regraId, canal, nome, titulo, sistema, detalhe, selo }: Props) {
  const email = canal === 'EMAIL'
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [erroResumo, setErroResumo] = useState<string | null>(null)
  const [itens, setItens] = useState<Resposta[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erroLista, setErroLista] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)
  // Ausente (servidor anterior, no rollout) ou canal in-app: mantém o grupo único, sem inventar número.
  const semConfirmacao = email ? resumo?.pendentes_esgotadas : undefined

  // Uma "geração" por carga (troca de regra, Atualizar, desmontagem): toda requisição (resumo, 1ª página, "Carregar mais",
  // retry) usa o AbortController da geração e só aplica resposta se a geração ainda for a vigente (mesmo com abort tardio).
  const geracao = useRef(0)
  const controle = useRef<AbortController | null>(null)
  const emVoo = useRef(false) // bloqueia clique duplicado de paginação/retry

  const buscarPagina = useCallback((proximo: string | null) => {
    if (emVoo.current || !controle.current) return
    const g = geracao.current; const sinal = controle.current.signal
    emVoo.current = true; setCarregando(true); setErroLista(null)
    const q = proximo ? `?cursor=${encodeURIComponent(proximo)}` : ''
    get<Pagina>(`/regua-feedback/${regraId}/respostas${q}`, { signal: sinal })
      .then(p => { if (g !== geracao.current) return; setItens(atual => (proximo ? [...atual, ...p.itens] : p.itens)); setCursor(p.proximo_cursor) })
      .catch(e => { if (g !== geracao.current) return; setErroLista(mensagemLeituraRegua(e, 'as respostas')) })
      .finally(() => { if (g !== geracao.current) return; emVoo.current = false; setCarregando(false) })
  }, [regraId])

  useEffect(() => {
    const g = ++geracao.current
    controle.current?.abort()
    const ctl = new AbortController(); controle.current = ctl
    emVoo.current = false
    setResumo(null); setErroResumo(null); setItens([]); setCursor(null)
    get<Resumo>(`/regua-feedback/${regraId}/resumo`, { signal: ctl.signal })
      .then(r => { if (g === geracao.current) setResumo(r) })
      .catch(e => { if (g === geracao.current) setErroResumo(mensagemLeituraRegua(e, 'o resumo')) })
    buscarPagina(null)
    return () => { geracao.current++; ctl.abort() }
  }, [regraId, recarga, buscarPagina])

  return (
    <section className="rounded-[20px] border border-[#dce5ed] bg-surface p-4 sm:p-6" aria-label="Resultados da regra">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className={QUEBRA}>
              <p className="text-[13px] leading-5 text-[#687c8e]">Resultados da régua</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-[20px] font-bold leading-[30px] text-[#172b3a]">{nome}</h3>
                {selo}
              </div>
              {(sistema || titulo) && <p className="mt-[5px] text-[13px] leading-5 text-[#627589]">{[sistema, titulo].filter(Boolean).join('  ·  ')}</p>}
            </div>
            <Button className="!px-4 !py-2 !text-[13px]" iconLeft={<span aria-hidden="true" className="material-symbols-outlined !text-[16px]">refresh</span>} onClick={() => setRecarga(n => n + 1)}>Atualizar</Button>
          </div>

          {erroResumo ? <ErrorState message={erroResumo} onRetry={() => setRecarga(n => n + 1)} /> : !resumo ? <LoadingSpinner /> : (
            <>
              <div className={`mb-2.5 mt-[22px] grid grid-cols-2 gap-2.5 ${semConfirmacao === undefined ? 'lg:grid-cols-4' : 'lg:grid-cols-5'}`}>
                <Cartao rotulo="Agendadas" valor={resumo.total} />
                <Cartao rotulo={email ? 'Aguardando envio' : 'Aguardando exibição'} valor={resumo.pendentes - (semConfirmacao ?? 0)} />
                {semConfirmacao !== undefined && <Cartao rotulo="Sem confirmação de envio · tentativas esgotadas" valor={semConfirmacao} />}
                <Cartao rotulo="Aguardando resposta" valor={resumo.aguardando} />
                <Cartao destaque rotulo="Respondidas" valor={resumo.respondidas} />
              </div>
              <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1 pb-0.5 pt-1.5 text-[12px] leading-[18px] text-[#6e7f8e]">
                <Indicador rotulo={email ? 'Enviadas (acumulado)' : 'Exibidas (acumulado)'} valor={resumo.exibidas} />
                <Indicador rotulo="Expiradas" valor={resumo.expiradas} />
                <Indicador rotulo="Canceladas" valor={resumo.canceladas} />
                <Indicador rotulo={email ? 'Tentativas esgotadas após envio' : 'Tentativas esgotadas'} valor={resumo.esgotadas} />
                <details className="open:basis-full">
                  <summary aria-label="Como interpretar os indicadores" title="Como interpretar os indicadores" className={`inline-block cursor-pointer list-none [&::-webkit-details-marker]:hidden ${FOCO}`}>ⓘ</summary>
                  <div className="mt-1 space-y-1">
                    <p>Regra: {detalhe}.</p>
                    <p>Agendadas é o total. {email ? 'Aguardando envio: pendentes sem confirmação, ainda em processamento ou com tentativas restantes' : 'Aguardando exibição: ainda não exibidas e válidas'}. Aguardando resposta: já {email ? 'enviadas' : 'exibidas'} e válidas.</p>
                    <p>{email ? 'Enviadas' : 'Exibidas'} é sobreposta: inclui respondidas e expiradas que chegaram a ser {email ? 'enviadas' : 'exibidas'}; não soma ao total.</p>
                    {semConfirmacao !== undefined && <p>Sem confirmação de envio: o envio não foi confirmado e não haverá novas tentativas. Se a mensagem tiver chegado, a resposta ainda é aceita até a validade.</p>}
                    <p>{email ? 'Tentativas esgotadas após envio' : 'Tentativas esgotadas'} é sobreposta: parte de “Aguardando resposta” que já usou todas as {email ? 'tentativas' : 'exibições'}; ainda aceita resposta até a validade.</p>
                    <p>Os {semConfirmacao === undefined ? 'cinco' : 'seis'} grupos de situação ({email ? 'aguardando envio' : 'aguardando exibição'}, {semConfirmacao !== undefined && 'sem confirmação de envio, '}aguardando resposta, respondidas, expiradas e canceladas) somam o total. Pausar a regra não cancela entregas já agendadas: elas só deixam de ser {email ? 'enviadas' : 'exibidas'}. {email && 'No e-mail, “enviada” significa aceita pelo provedor de envio ou com resposta recebida após envio sem confirmação; não significa aberta pelo destinatário.'}</p>
                  </div>
                </details>
              </div>
            </>
          )}

          <div className="mt-[25px]">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h4 className="text-[18px] font-bold leading-[27px] text-[#172b3a]">Respostas recebidas</h4>
              {resumo && <span className="shrink-0 rounded-full bg-[#eaf3ff] px-2.5 py-[3px] text-[12px] font-bold text-primary">{resumo.respondidas} {resumo.respondidas === 1 ? 'resposta' : 'respostas'}</span>}
            </div>
            {itens.some(r => r.origem) && <p className="mb-2 text-[11px] leading-4 text-outline">Nome e ID vêm do sistema integrado.{itens.some(r => r.origem?.email_envio) && ' “E-mail de envio” não comprova quem digitou.'}</p>}
            {erroLista && <ErrorState message={erroLista} onRetry={() => buscarPagina(itens.length ? cursor : null)} />}
            {!erroLista && !carregando && itens.length === 0 && <p className="text-body-md text-on-surface-variant">Nenhuma resposta ainda.</p>}
            <ul className="space-y-3">
              {itens.map(r => <CartaoResposta key={r.id} r={r} />)}
            </ul>
            {carregando && itens.length > 0 && <p className="mt-2 text-label-md text-outline">Carregando…</p>}
            {carregando && itens.length === 0 && !erroLista && <LoadingSpinner />}
            {cursor && !carregando && <Button size="sm" variant="secondary" className="mt-3" onClick={() => buscarPagina(cursor)}>Carregar mais</Button>}
          </div>
    </section>
  )
}

// Rota /regua-feedback/:id/resultados: tudo é relido por id (deep link e reload), sem depender da listagem.
export function ReguaResultadosPage() {
  const { id = '' } = useParams<{ id: string }>()
  const { user } = useAuth()
  // Troca de regra, identidade, tenant ou leitura de Campanhas remonta: nada do escopo anterior fica na tela.
  return <ResultadosDaRegra key={`${id}:${user?.id}:${user?.tenant.id}:${user?.permissoes_efetivas.CAMPANHAS}`} id={id} />
}

function ResultadosDaRegra({ id }: { id: string }) {
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const [dados, setDados] = useState<{ regra: Regra; campanhas: CampanhaRegua[] | null } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)

  useEffect(() => {
    const ctl = new AbortController()
    const opcoes = { signal: ctl.signal }
    setDados(null); setErro(null)
    Promise.all([
      get<Regra>(`/regua-feedback/${encodeURIComponent(id)}`, opcoes),
      get<CampanhaRegua[]>('/regua-feedback/campanhas', opcoes).catch(() => null), // só nomes: falhar não esconde os resultados
    ])
      .then(([regra, campanhas]) => { if (!ctl.signal.aborted) setDados({ regra, campanhas }) })
      .catch(e => { if (!ctl.signal.aborted) setErro(mensagemLeituraRegua(e, 'a regra')) })
    return () => ctl.abort()
  }, [id, tentativa])

  const campanha = dados?.campanhas?.find(c => c.id === dados.regra.campanha_id)

  return (
    <div className="w-full px-4 py-5 lg:px-margin-desktop">
      <button type="button" onClick={() => navigate('/regua-feedback', retornoLista)} className={`mb-4 text-label-md font-bold text-primary hover:underline ${FOCO}`}>← Voltar para Régua pós-feedback</button>
      {erro ? <ErrorState message={erro} onRetry={() => setTentativa(t => t + 1)} /> : !dados ? <LoadingSpinner /> : (
        <>
          {!dados.campanhas && (
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-body-md text-on-surface-variant">
              Não foi possível carregar o nome da campanha.
              <Button size="sm" variant="secondary" onClick={() => setTentativa(t => t + 1)}>Tentar novamente</Button>
            </div>
          )}
          <ReguaResultados regraId={dados.regra.id} canal={dados.regra.canal} nome={campanha?.nome_interno ?? 'Campanha'}
            titulo={campanha?.titulo} sistema={campanha?.sistema} detalhe={detalheDaRegra(dados.regra)}
            selo={<DesignStatusBadge variant={VARIANTE_STATUS[dados.regra.status]}>{ROTULO_STATUS[dados.regra.status]}</DesignStatusBadge>} />
        </>
      )}
    </div>
  )
}
