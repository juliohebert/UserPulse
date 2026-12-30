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

function Cartao({ rotulo, valor, dica, destaque }: { rotulo: string; valor: number; dica?: string; destaque?: boolean }) {
  return (
    <div className={`min-w-0 rounded-2xl border px-3 py-2 ${destaque ? 'border-primary/30 bg-primary/5' : 'border-outline-variant bg-surface'}`}>
      <p className="text-label-md font-bold text-on-surface-variant">{rotulo}</p>
      <p className={`text-title-lg font-bold ${destaque ? 'text-primary' : 'text-on-surface'}`}>{valor}</p>
      {dica && <p className="text-label-md text-outline">{dica}</p>}
    </div>
  )
}

function Indicador({ rotulo, valor }: { rotulo: string; valor: number }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-label-md text-on-surface-variant">{rotulo}</dt>
      <dd className="text-body-sm font-bold text-on-surface">{valor}</dd>
    </div>
  )
}

// Nome/ID vêm do sistema integrado (não verificados); só `email_envio` é endereço comprovado, e é o destino, não o autor.
function CartaoResposta({ r }: { r: Resposta }) {
  const o = r.origem
  return (
    <li className="space-y-2 rounded-2xl border border-outline-variant bg-surface-container-lowest p-3 sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <div className={QUEBRA}>
          {o && <p className="text-body-md font-semibold text-on-surface">{o.nome ?? `ID ${o.identificador}`}</p>}
          {o?.nome && <p className="text-label-md text-outline">ID {o.identificador}</p>}
          {o?.email_envio && <p className="text-label-md text-on-surface-variant">Enviado para: {o.email_envio}</p>}
        </div>
        {o?.avaliacao && (
          <div className="shrink-0 rounded-xl bg-primary/10 px-3 py-1 text-center">
            <p aria-hidden="true" className="text-title-lg font-bold text-primary">{o.avaliacao.nota}/{o.avaliacao.max}</p>
            <p aria-hidden="true" className="text-label-md text-on-surface-variant">Nota original</p>
            <p className="sr-only">Nota original: {o.avaliacao.nota}, em uma escala de {o.avaliacao.min} a {o.avaliacao.max}.</p>
          </div>
        )}
      </div>
      <p className={`whitespace-pre-wrap rounded-r-xl border-l-4 border-primary bg-primary/5 px-3 py-2 text-body-md text-on-surface ${QUEBRA}`}>{r.resposta_texto}</p>
      <p className="flex flex-wrap items-center gap-x-2 text-label-md text-outline">
        <span>{CANAL[r.canal]}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={r.respondido_em}>{new Date(r.respondido_em).toLocaleString('pt-BR')}</time>
      </p>
      <details className="text-label-md text-on-surface-variant">
        <summary className="cursor-pointer rounded font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Mensagem da régua</summary>
        <p className={`mt-1 whitespace-pre-wrap ${QUEBRA}`}>{r.mensagem}</p>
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
    <section className="space-y-4 rounded-3xl border border-outline-variant bg-surface p-4 sm:p-6" aria-label="Resultados da regra">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={QUEBRA}>
          <h3 className="text-title-lg font-bold text-on-surface">Resultados — {nome}</h3>
          {(titulo || sistema) && <p className="text-body-sm text-on-surface-variant">{[titulo, sistema && `Sistema: ${sistema}`].filter(Boolean).join(' · ')}</p>}
          <p className="text-label-md text-outline">{detalhe}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setRecarga(n => n + 1)}>Atualizar</Button>
          <Button size="sm" variant="ghost" onClick={onFechar}>Fechar</Button>
        </div>
      </div>

      {erroResumo ? <ErrorState message={erroResumo} onRetry={() => setRecarga(n => n + 1)} /> : !resumo ? <LoadingSpinner /> : (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Cartao rotulo="Agendadas (total)" valor={resumo.total} />
            <Cartao rotulo={email ? 'Aguardando envio' : 'Aguardando exibição'} valor={resumo.pendentes} dica={email ? 'ainda não enviadas e válidas' : 'ainda não exibidas e válidas'} />
            <Cartao rotulo="Aguardando resposta" valor={resumo.aguardando} dica={email ? 'já enviadas e válidas' : 'já exibidas e válidas'} />
            <Cartao destaque rotulo="Respondidas" valor={resumo.respondidas} />
          </div>
          <div className="rounded-2xl border border-dashed border-outline-variant px-3 py-2">
            <dl className="flex flex-wrap gap-x-5 gap-y-1">
              <Indicador rotulo={email ? 'Enviadas (acumulado)' : 'Exibidas (acumulado)'} valor={resumo.exibidas} />
              <Indicador rotulo="Expiradas" valor={resumo.expiradas} />
              <Indicador rotulo="Canceladas" valor={resumo.canceladas} />
              <Indicador rotulo="Esgotadas" valor={resumo.esgotadas} />
            </dl>
            <details className="mt-1 text-label-md text-on-surface-variant">
              <summary className="cursor-pointer rounded py-1 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Como interpretar os indicadores</summary>
              <div className="mt-1 space-y-1">
                <p>{email ? 'Enviadas' : 'Exibidas'} é sobreposta: inclui respondidas e expiradas que chegaram a ser {email ? 'enviadas' : 'exibidas'}; não soma ao total.</p>
                <p>Esgotadas é sobreposta: parte de “Aguardando resposta” que já usou todas as {email ? 'tentativas' : 'exibições'}; ainda aceita resposta até a validade.</p>
                <p>Os cinco grupos de situação ({email ? 'aguardando envio' : 'aguardando exibição'}, aguardando resposta, respondidas, expiradas e canceladas) somam o total. Pausar a regra não cancela entregas já agendadas: elas só deixam de ser {email ? 'enviadas' : 'exibidas'}. No canal e-mail, {email ? '“enviada”' : '“exibida”'} significa aceita pelo provedor de envio, não aberta pelo destinatário.</p>
              </div>
            </details>
          </div>
        </>
      )}

      <div className="space-y-2">
        <h4 className="flex items-center gap-2 text-body-md font-bold text-on-surface">
          Respostas recebidas
          {resumo && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-label-md text-primary">{resumo.respondidas}</span>}
        </h4>
        {itens.some(r => r.origem) && <p className="text-label-md text-outline">Nome e ID vêm do sistema integrado.{itens.some(r => r.origem?.email_envio) && ' “Enviado para” não comprova quem digitou.'}</p>}
        {erroLista && <ErrorState message={erroLista} onRetry={() => buscarPagina(itens.length ? cursor : null)} />}
        {!erroLista && !carregando && itens.length === 0 && <p className="text-body-md text-on-surface-variant">Nenhuma resposta ainda.</p>}
        <ul className="space-y-2">
          {itens.map(r => <CartaoResposta key={r.id} r={r} />)}
        </ul>
        {carregando && itens.length > 0 && <p className="text-label-md text-outline">Carregando…</p>}
        {carregando && itens.length === 0 && !erroLista && <LoadingSpinner />}
        {cursor && !carregando && <Button size="sm" variant="secondary" onClick={() => buscarPagina(cursor)}>Carregar mais</Button>}
      </div>
    </section>
  )
}
