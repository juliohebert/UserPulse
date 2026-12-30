import { useCallback, useEffect, useRef, useState } from 'react'
import { get } from '../../services/api'
import { mensagemLeituraRegua, type CanalRegua } from '../../utils/reguaFeedback'
import { Button } from '../../components/ui/Button'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'

// REG-08 — resultados de UMA régua selecionada explicitamente (sem requisição por linha). Espelha
// server/src/controllers/reguaFeedback.ts (resumo/respostas); contagem e expiração são decididas no servidor.

interface Resumo { total: number; exibidas: number; respondidas: number; canceladas: number; expiradas: number; pendentes: number; aguardando: number; esgotadas: number }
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

interface Props { regraId: string; canal: CanalRegua; nome: string; titulo?: string; sistema?: string; detalhe: string; onFechar: () => void }

export function ReguaResultados({ regraId, canal, nome, titulo, sistema, detalhe, onFechar }: Props) {
  const email = canal === 'EMAIL'
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [erroResumo, setErroResumo] = useState<string | null>(null)
  const [itens, setItens] = useState<Resposta[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erroLista, setErroLista] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)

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
    <section className="rounded-2xl bg-surface-container-low p-3 sm:p-5" aria-label="Resultados da regra">
      <div className="mx-auto max-w-[1040px]">
        <p className="text-[13px] leading-5 text-[#687c8e]">Régua pós-feedback / Resultados</p>
        <h3 className="mb-5 mt-1 text-[25px] font-bold leading-8 text-[#172b3a]">Resultados da régua</h3>

        <div className="rounded-[20px] border border-[#dce5ed] bg-surface p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className={QUEBRA}>
              <h4 className="text-[20px] font-bold leading-[30px] text-[#172b3a]">{nome}</h4>
              {(sistema || titulo) && <p className="mt-[5px] text-[13px] leading-5 text-[#627589]">{[sistema, titulo].filter(Boolean).join('  ·  ')}</p>}
            </div>
            <div className="flex gap-2">
              <Button className="!px-4 !py-2 !text-[13px]" iconLeft={<span aria-hidden="true" className="material-symbols-outlined !text-[16px]">refresh</span>} onClick={() => setRecarga(n => n + 1)}>Atualizar</Button>
              <Button variant="ghost" className="!border !border-[#d9e3ed] !bg-white !px-4 !py-2 !text-[13px] !text-[#405365]" onClick={onFechar}>Fechar</Button>
            </div>
          </div>

          {erroResumo ? <ErrorState message={erroResumo} onRetry={() => setRecarga(n => n + 1)} /> : !resumo ? <LoadingSpinner /> : (
            <>
              <div className="mb-2.5 mt-[22px] grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <Cartao rotulo="Agendadas" valor={resumo.total} />
                <Cartao rotulo={email ? 'Aguardando envio' : 'Aguardando exibição'} valor={resumo.pendentes} />
                <Cartao rotulo="Aguardando resposta" valor={resumo.aguardando} />
                <Cartao destaque rotulo="Respondidas" valor={resumo.respondidas} />
              </div>
              <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1 pb-0.5 pt-1.5 text-[12px] leading-[18px] text-[#6e7f8e]">
                <Indicador rotulo={email ? 'Enviadas (acumulado)' : 'Exibidas (acumulado)'} valor={resumo.exibidas} />
                <Indicador rotulo="Expiradas" valor={resumo.expiradas} />
                <Indicador rotulo="Canceladas" valor={resumo.canceladas} />
                <Indicador rotulo="Tentativas esgotadas" valor={resumo.esgotadas} />
                <details className="open:basis-full">
                  <summary aria-label="Como interpretar os indicadores" title="Como interpretar os indicadores" className={`inline-block cursor-pointer list-none [&::-webkit-details-marker]:hidden ${FOCO}`}>ⓘ</summary>
                  <div className="mt-1 space-y-1">
                    <p>Regra: {detalhe}.</p>
                    <p>Agendadas é o total. {email ? 'Aguardando envio: ainda não enviadas e válidas' : 'Aguardando exibição: ainda não exibidas e válidas'}. Aguardando resposta: já {email ? 'enviadas' : 'exibidas'} e válidas.</p>
                    <p>{email ? 'Enviadas' : 'Exibidas'} é sobreposta: inclui respondidas e expiradas que chegaram a ser {email ? 'enviadas' : 'exibidas'}; não soma ao total.</p>
                    <p>Tentativas esgotadas é sobreposta: parte de “Aguardando resposta” que já usou todas as {email ? 'tentativas' : 'exibições'}; ainda aceita resposta até a validade.</p>
                    <p>Os cinco grupos de situação ({email ? 'aguardando envio' : 'aguardando exibição'}, aguardando resposta, respondidas, expiradas e canceladas) somam o total. Pausar a regra não cancela entregas já agendadas: elas só deixam de ser {email ? 'enviadas' : 'exibidas'}. No canal e-mail, {email ? '“enviada”' : '“exibida”'} significa aceita pelo provedor de envio, não aberta pelo destinatário.</p>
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
        </div>
      </div>
    </section>
  )
}
