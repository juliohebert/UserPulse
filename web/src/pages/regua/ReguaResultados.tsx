import { useCallback, useEffect, useRef, useState } from 'react'
import { get } from '../../services/api'
import { mensagemLeituraRegua } from '../../utils/reguaFeedback'
import { Button } from '../../components/ui/Button'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'

// REG-08 — resultados de UMA régua selecionada explicitamente (sem requisição por linha). Espelha
// server/src/controllers/reguaFeedback.ts (resumo/respostas); contagem e expiração são decididas no servidor.

interface Resumo { total: number; exibidas: number; respondidas: number; canceladas: number; expiradas: number; pendentes: number; aguardando: number; esgotadas: number }
interface Resposta { id: string; mensagem: string; resposta_texto: string | null; respondido_em: string }
interface Pagina { itens: Resposta[]; proximo_cursor: string | null }

function Cartao({ rotulo, valor, dica, sobreposta }: { rotulo: string; valor: number; dica?: string; sobreposta?: boolean }) {
  return (
    <div className={`rounded-2xl border bg-surface px-3 py-2 ${sobreposta ? 'border-dashed border-outline' : 'border-outline-variant'}`}>
      <p className="text-label-md font-bold text-on-surface-variant">{rotulo}</p>
      <p className="text-title-md font-semibold text-on-surface">{valor}</p>
      {dica && <p className="text-label-md text-outline">{dica}</p>}
    </div>
  )
}

export function ReguaResultados({ regraId, nome, onFechar }: { regraId: string; nome: string; onFechar: () => void }) {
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
        <h3 className="min-w-0 truncate text-title-lg font-bold text-on-surface">Resultados — {nome}</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setRecarga(n => n + 1)}>Atualizar</Button>
          <Button size="sm" variant="ghost" onClick={onFechar}>Fechar</Button>
        </div>
      </div>

      {erroResumo ? <ErrorState message={erroResumo} onRetry={() => setRecarga(n => n + 1)} /> : !resumo ? <LoadingSpinner /> : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Cartao rotulo="Agendadas (total)" valor={resumo.total} />
            <Cartao rotulo="Aguardando exibição" valor={resumo.pendentes} dica="ainda não exibidas e válidas" />
            <Cartao rotulo="Aguardando resposta" valor={resumo.aguardando} dica="já exibidas e válidas" />
            <Cartao rotulo="Respondidas" valor={resumo.respondidas} />
            <Cartao rotulo="Expiradas" valor={resumo.expiradas} dica="vencidas sem resposta" />
            <Cartao rotulo="Canceladas" valor={resumo.canceladas} />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Cartao sobreposta rotulo="Exibidas (acumulado)" valor={resumo.exibidas} dica="Sobreposta: inclui respondidas e expiradas que chegaram a ser exibidas; não soma ao total." />
            <Cartao sobreposta rotulo="Esgotadas" valor={resumo.esgotadas} dica="Sobreposta: parte de “Aguardando resposta” que já usou todas as exibições; ainda aceita resposta até a validade." />
          </div>
          <p className="text-label-md text-outline">Os cinco grupos de situação (aguardando exibição, aguardando resposta, respondidas, expiradas e canceladas) somam o total. Pausar a regra não cancela entregas já agendadas: elas só deixam de ser exibidas. No canal e-mail, “exibida” significa aceita pelo provedor de envio, não aberta pelo destinatário.</p>
        </>
      )}

      <div className="space-y-2">
        <h4 className="text-body-md font-bold text-on-surface">Respostas</h4>
        {erroLista && <ErrorState message={erroLista} onRetry={() => buscarPagina(itens.length ? cursor : null)} />}
        {!erroLista && !carregando && itens.length === 0 && <p className="text-body-md text-on-surface-variant">Nenhuma resposta ainda.</p>}
        <ul className="space-y-2">
          {itens.map(r => (
            <li key={r.id} className="rounded-2xl border border-outline-variant px-3 py-2">
              <p className="break-words text-body-md text-on-surface">{r.resposta_texto}</p>
              <p className="mt-1 text-label-md text-outline">{new Date(r.respondido_em).toLocaleString('pt-BR')} · Mensagem: {r.mensagem}</p>
            </li>
          ))}
        </ul>
        {carregando && itens.length > 0 && <p className="text-label-md text-outline">Carregando…</p>}
        {carregando && itens.length === 0 && !erroLista && <LoadingSpinner />}
        {cursor && !carregando && <Button size="sm" variant="secondary" onClick={() => buscarPagina(cursor)}>Carregar mais</Button>}
      </div>
    </section>
  )
}
