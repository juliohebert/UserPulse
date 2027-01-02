import { useEffect, useRef, useState } from 'react'
import { get, put, HttpError } from '../../services/api'
import type { ItemOrdemCentral, PaginaOrdemCentral, Sistema } from '../../types'
import { Button } from '../../components/ui/Button'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { recusaAjuda } from '../../utils/centralAjuda'
import { ICONE_CONTIDO } from '../../components/ui/iconeContido'

// Ordem de exibição na Central, por sistema. Cada ↑/↓ é gravado na hora e a lista é relida do servidor (sem ordem
// otimista). Sem busca: a troca nunca acontece sobre lista filtrada. Quem renderiza remonta por sistema (key).

type Aba = 'JORNADA' | 'DOCUMENTACAO' | 'NOVIDADE'
const ABAS: Array<{ value: Aba; label: string }> = [
  { value: 'JORNADA', label: 'Jornadas' },
  { value: 'DOCUMENTACAO', label: 'Documentações' },
  { value: 'NOVIDADE', label: 'Novidades' },
]
// Mesmo visual das ações ↑↓ do formulário de Jornada.
const BOTAO = 'flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-low disabled:opacity-30'

interface Props {
  sistema: Sistema
  podeAlterar: boolean // mesma permissão da configuração da Central; o backend é a autoridade
  bloqueado: boolean
  versaoConteudos: number
}

export function OrdemCentral({ sistema, podeAlterar, bloqueado, versaoConteudos }: Props) {
  const [aberto, setAberto] = useState(false)
  const [aba, setAba] = useState<Aba>('JORNADA')
  // null em DOCUMENTACAO = lista de pastas; { id: '' } = "Sem categoria".
  const [pasta, setPasta] = useState<ItemOrdemCentral | null>(null)
  const [pagina, setPagina] = useState(1)
  const [dados, setDados] = useState<(PaginaOrdemCentral & { chave: string }) | null>(null)
  const [erro, setErro] = useState<{ chave: string; texto: string } | null>(null)
  const [recarga, setRecarga] = useState(0)
  const [salvando, setSalvando] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const emAcao = useRef(false) // guarda síncrona contra duplo clique

  const escopo: Record<string, string> = aba === 'JORNADA' ? { escopo: 'JORNADA' }
    : aba === 'NOVIDADE' ? { escopo: 'ITEM', tipo: 'NOVIDADE' }
      : !pasta ? { escopo: 'PASTA' }
        : { escopo: 'ITEM', tipo: 'DOCUMENTACAO', ...(pasta.id ? { categoria: pasta.id } : { sem_categoria: 'true' }) }
  const consulta = new URLSearchParams({ ...escopo, pagina: String(pagina) }).toString()
  const base = `/ajuda/sistemas/${sistema.id}/ordem`
  const chave = `${base}?${consulta}`
  const listandoPastas = aba === 'DOCUMENTACAO' && !pasta
  const editavel = podeAlterar && sistema.ativo

  useEffect(() => {
    if (!aberto) return
    const ctrl = new AbortController()
    setErro(null)
    get<PaginaOrdemCentral>(chave, { signal: ctrl.signal })
      .then(p => { if (!ctrl.signal.aborted) setDados({ ...p, chave }) })
      .catch(e => { if (!ctrl.signal.aborted) { setDados(null); setErro({ chave, texto: recusaAjuda(e) ?? 'Erro ao carregar a ordem. Tente novamente.' }) } })
    return () => ctrl.abort()
  }, [aberto, chave, recarga, versaoConteudos])

  const navegar = (novaAba: Aba, novaPasta: ItemOrdemCentral | null = null) => {
    setAba(novaAba); setPasta(novaPasta); setPagina(1); setAviso(null)
  }

  const atual = dados?.chave === chave ? dados : null
  const falha = erro?.chave === chave ? erro.texto : null

  const moverItem = async (indice: number, direcao: 'subir' | 'descer') => {
    if (!atual || !editavel || bloqueado || emAcao.current) return
    const item = atual.itens[indice]
    const vizinho = direcao === 'subir' ? atual.itens[indice - 1]?.id ?? atual.antes : atual.itens[indice + 1]?.id ?? atual.depois
    if (vizinho === null) return
    emAcao.current = true; setSalvando(true); setAviso(null)
    try {
      await put(base, { ...escopo, id: item.id, vizinho, direcao })
      setAviso({ tipo: 'sucesso', texto: `"${item.titulo}" movido para ${direcao === 'subir' ? 'cima' : 'baixo'}.` })
    } catch (e) {
      const conflito = e instanceof HttpError && e.status === 409
      setAviso({ tipo: 'erro', texto: recusaAjuda(e) ?? (conflito ? 'A lista mudou. Confira a ordem atual.' : 'Não foi possível confirmar se a ordem foi salva. Confira a lista recarregada.') })
    } finally {
      // Nunca reenvia: a releitura mostra o que ficou gravado.
      setDados(null); setRecarga(n => n + 1)
      emAcao.current = false; setSalvando(false)
    }
  }

  return (
    <div className="border-b border-outline-variant/30 p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h4 className="text-body-md font-bold text-on-surface">Ordem na Central</h4>
          <p className="text-label-md text-on-surface-variant">
            Defina a ordem de jornadas, pastas, documentações e novidades na Central de <strong className="break-words">{sistema.nome}</strong>.
            Sem ajuste, vale a ordem padrão.
          </p>
        </div>
        <Button size="sm" variant="secondary" aria-expanded={aberto} onClick={() => setAberto(a => !a)}>{aberto ? 'Fechar' : 'Ordenar'}</Button>
      </div>

      {aberto && (
        <div className="mt-4">
          <p className="mb-3 text-label-sm text-outline">
            Itens já ordenados vêm primeiro; os novos entram depois deles. A mudança vale na próxima abertura da Central; pode ser preciso recarregar a página do site.
            {!sistema.ativo ? ' Sistema inativo: somente leitura.' : !podeAlterar ? ' Somente administradores alteram.' : ''}
          </p>
          <div role="tablist" aria-label="O que ordenar" className="flex flex-wrap gap-2">
            {ABAS.map(t => (
              <button key={t.value} type="button" role="tab" aria-selected={aba === t.value} onClick={() => navegar(t.value)}
                className={`rounded-full border px-4 py-1.5 text-label-md font-bold ${aba === t.value ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant'}`}>
                {t.label}
              </button>
            ))}
          </div>

          {aba === 'DOCUMENTACAO' && pasta && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => navegar('DOCUMENTACAO')}>Voltar às pastas</Button>
              <span className="min-w-0 break-words text-label-md font-bold text-on-surface">{pasta.titulo}</span>
            </div>
          )}

          {aviso && (
            <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={`mt-3 break-words rounded-xl p-2 text-label-md ${aviso.tipo === 'erro' ? 'bg-error-container text-on-error-container' : 'bg-tertiary/10 text-tertiary'}`}>{aviso.texto}</p>
          )}

          {!atual && !falha && <LoadingSpinner />}
          {falha && <ErrorState message={falha} onRetry={() => setRecarga(n => n + 1)} />}
          {atual && atual.itens.length === 0 && (
            <EmptyState icon="swap_vert" title="Nada para ordenar" description={aba === 'JORNADA' ? 'Não há jornada ativa para este sistema.' : 'Não há conteúdo publicado aqui.'} />
          )}
          {atual && atual.itens.length > 0 && (
            <ol className="mt-2 divide-y divide-outline-variant/30">
              {atual.itens.map((item, i) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="break-words text-body-md text-on-surface">{item.titulo}</p>
                    {item.oculto && <p className="text-label-sm text-outline">Oculto na Central</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {listandoPastas && <Button size="sm" variant="ghost" aria-label={`Ordenar itens da pasta ${item.titulo}`} onClick={() => navegar('DOCUMENTACAO', item)}>Itens</Button>}
                    <button type="button" className={BOTAO} aria-label={`Mover ${item.titulo} para cima`} disabled={!editavel || bloqueado || salvando || (i === 0 && atual.antes === null)} onClick={() => void moverItem(i, 'subir')}>
                      <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>arrow_upward</span>
                    </button>
                    <button type="button" className={BOTAO} aria-label={`Mover ${item.titulo} para baixo`} disabled={!editavel || bloqueado || salvando || (i === atual.itens.length - 1 && atual.depois === null)} onClick={() => void moverItem(i, 'descer')}>
                      <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px]`}>arrow_downward</span>
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {(pagina > 1 || (atual && atual.depois !== null)) && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-label-md text-on-surface-variant">
              <Button size="sm" variant="ghost" disabled={pagina === 1} onClick={() => setPagina(p => p - 1)}>Página anterior</Button>
              <span>Página {pagina}</span>
              <Button size="sm" variant="ghost" disabled={!atual || atual.depois === null} onClick={() => setPagina(p => p + 1)}>Próxima página</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
