import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { get } from '../../services/api'
import type { ConteudoAjuda, PastaConteudoAjuda, StatusConteudoAjuda, TipoConteudoAjuda } from '../../types'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'
import { Button } from '../../components/ui/Button'
import { recusaAjuda } from '../../utils/centralAjuda'

export type PosicaoPasta = { cursor: string | null; pagina: number }

interface Props {
  id: string
  pasta: PastaConteudoAjuda
  sistemaId: string
  tipo: TipoConteudoAjuda
  status: '' | StatusConteudoAjuda
  posicao: PosicaoPasta | undefined // ausente = recolhida
  ocupado: boolean
  onPosicao: (posicao: PosicaoPasta | undefined) => void
  renderItem: (item: ConteudoAjuda) => ReactNode
}

// Uma categoria do catálogo inteiro: os itens só são lidos quando a pasta está aberta, uma página por vez.
export function PastaConteudos({ id, pasta, sistemaId, tipo, status, posicao, ocupado, onPosicao, renderItem }: Props) {
  const aberta = posicao !== undefined
  return (
    <li className="py-2">
      <button type="button" aria-expanded={aberta} aria-controls={id}
        onClick={() => onPosicao(aberta ? undefined : { cursor: null, pagina: 1 })}
        className="flex w-full items-center gap-3 rounded-xl border border-outline-variant/50 bg-surface-bright px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <span className="min-w-0 flex-1 break-words text-body-md font-bold text-on-surface">{pasta.categoria ?? 'Sem categoria'}</span>
        <span className="shrink-0 text-label-md text-on-surface-variant">{pasta.total} {pasta.total === 1 ? 'item' : 'itens'}</span>
        <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[20px] text-outline">{aberta ? 'expand_less' : 'expand_more'}</span>
      </button>
      <div id={id} hidden={!aberta} className="px-2">
        {posicao && (
          <Itens categoria={pasta.categoria} sistemaId={sistemaId} tipo={tipo} status={status} posicao={posicao} ocupado={ocupado}
            onPosicao={onPosicao} renderItem={renderItem} />
        )}
      </div>
    </li>
  )
}

type PropsItens = Pick<Props, 'sistemaId' | 'tipo' | 'status' | 'ocupado' | 'onPosicao' | 'renderItem'> & { categoria: string | null; posicao: PosicaoPasta }

function Itens({ categoria, sistemaId, tipo, status, posicao, ocupado, onPosicao, renderItem }: PropsItens) {
  const [dados, setDados] = useState<{ itens: ConteudoAjuda[]; proximo_cursor: string | null } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const { cursor, pagina } = posicao

  useEffect(() => {
    const ctrl = new AbortController()
    setDados(null); setErro(null)
    const qs = new URLSearchParams({ sistema_id: sistemaId, tipo })
    if (status) qs.set('status', status)
    if (categoria === null) qs.set('sem_categoria', 'true'); else qs.set('categoria', categoria)
    if (cursor) qs.set('cursor', cursor)
    get<{ itens: ConteudoAjuda[]; proximo_cursor: string | null }>(`/ajuda/conteudos?${qs.toString()}`, { signal: ctrl.signal })
      .then(p => { if (!ctrl.signal.aborted) setDados(p) })
      .catch(e => { if (!ctrl.signal.aborted) setErro(recusaAjuda(e) ?? 'Erro ao carregar conteúdos. Tente novamente.') })
    return () => ctrl.abort()
  }, [sistemaId, tipo, status, categoria, cursor, tentativa])

  if (erro) return <ErrorState message={erro} onRetry={() => setTentativa(n => n + 1)} />
  if (!dados) return <LoadingSpinner />
  return (
    <>
      {dados.itens.length === 0
        ? <p className="py-3 text-body-md text-on-surface-variant">Nada nesta página.</p>
        : <ul className="divide-y divide-outline-variant/30">{dados.itens.map(renderItem)}</ul>}
      {(cursor || dados.proximo_cursor) && (
        <div className="my-2 flex items-center justify-between gap-2 text-label-md text-on-surface-variant">
          <Button size="sm" variant="ghost" disabled={!cursor || ocupado} onClick={() => onPosicao({ cursor: null, pagina: 1 })}>Voltar ao início</Button>
          <span className="shrink-0 whitespace-nowrap">Página {pagina}</span>
          <Button size="sm" variant="ghost" disabled={!dados.proximo_cursor || ocupado} onClick={() => onPosicao({ cursor: dados.proximo_cursor, pagina: pagina + 1 })}>Próxima página</Button>
        </div>
      )}
    </>
  )
}
