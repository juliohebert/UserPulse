import { useEffect, useRef, useState } from 'react'
import { get, put, HttpError } from '../../services/api'
import type { ItemVisibilidadeCentral, Sistema, TipoVisibilidadeCentral } from '../../types'
import { Button } from '../../components/ui/Button'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { recusaAjuda } from '../../utils/centralAjuda'
import { aplicarConfirmados, type Confirmados } from '../../utils/exibicaoCentral'

// UX-HELP-02 — marcação "Exibir na Central" por item de um sistema. Cada item é gravado sozinho; a caixa mostra sempre o
// estado confirmado pelo servidor. Quem renderiza remonta por sistema (key), então resposta antiga não entra em outro.

const ABAS: Array<{ value: TipoVisibilidadeCentral; label: string }> = [
  { value: 'JORNADA', label: 'Jornadas' },
  { value: 'DOCUMENTACAO', label: 'Documentações' },
  { value: 'NOVIDADE', label: 'Novidades' },
]
const INCERTO = 'Não foi possível confirmar se a mudança foi salva. Use "Conferir" antes de alterar de novo.'
const campo = 'w-full rounded-xl border border-outline-variant bg-surface-bright px-3 py-2 text-body-md focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

interface Pagina { itens: ItemVisibilidadeCentral[]; proximo_cursor: string | null }
type Fase = 'salvando' | 'incerto' | 'conferindo'

interface Props {
  sistema: Sistema
  podeAlterar: boolean // mesma permissão da configuração da Central; o backend é a autoridade
  bloqueado: boolean // leitura dos sistemas pendente
  versaoConteudos: number // muda quando a lista de conteúdos é relida (publicar/arquivar)
}

export function ExibicaoCentral({ sistema, podeAlterar, bloqueado, versaoConteudos }: Props) {
  const [aberto, setAberto] = useState(false) // nada é pedido enquanto o bloco está fechado
  const [aba, setAba] = useState<TipoVisibilidadeCentral>('JORNADA')
  const [termo, setTermo] = useState('')
  const [busca, setBusca] = useState('')
  const [cursor, setCursor] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const [dados, setDados] = useState<(Pagina & { chave: string }) | null>(null)
  const [erro, setErro] = useState<{ chave: string; texto: string } | null>(null)
  const [recarga, setRecarga] = useState(0)
  const [fases, setFases] = useState<Record<string, Fase | undefined>>({})
  const [aviso, setAviso] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const emAcao = useRef(new Set<string>()) // guarda síncrona por item contra duplo clique
  const confirmados = useRef<Confirmados>(new Map())
  const ordem = useRef(0)

  const chave = JSON.stringify([aba, busca, cursor])
  const base = `/ajuda/sistemas/${sistema.id}/visibilidade`
  const editavel = podeAlterar && sistema.ativo

  const primeiraPagina = () => { setCursor(null); setPagina(1) }

  useEffect(() => {
    const novo = termo.trim()
    if (novo === busca) return
    const timer = window.setTimeout(() => { setBusca(novo); primeiraPagina() }, 300)
    return () => window.clearTimeout(timer)
  }, [termo, busca])

  useEffect(() => {
    if (!aberto) return
    const ctrl = new AbortController()
    const desde = ordem.current
    const qs = new URLSearchParams({ tipo: aba })
    if (busca) qs.set('busca', busca)
    if (cursor) qs.set('cursor', cursor)
    setDados(null); setErro(null)
    get<Pagina>(`${base}?${qs.toString()}`, { signal: ctrl.signal })
      .then(p => { if (!ctrl.signal.aborted) setDados({ ...p, itens: aplicarConfirmados(p.itens, confirmados.current, desde), chave }) })
      .catch(e => { if (!ctrl.signal.aborted) setErro({ chave, texto: recusaAjuda(e) ?? 'Erro ao carregar os itens. Tente novamente.' }) })
    return () => ctrl.abort()
  }, [aberto, base, aba, busca, cursor, chave, recarga, versaoConteudos])

  const trocarAba = (nova: TipoVisibilidadeCentral) => {
    if (nova === aba) return
    setAba(nova); setTermo(''); setBusca(''); setAviso(null); primeiraPagina()
  }

  const marcarFase = (id: string, fase?: Fase) => setFases(f => ({ ...f, [id]: fase }))

  const confirmar = (id: string, exibir: boolean) => {
    confirmados.current.set(id, { exibir, ordem: ++ordem.current })
    setDados(d => d && { ...d, itens: d.itens.map(i => (i.id === id ? { ...i, exibir } : i)) })
  }

  // Recusa definitiva: mostra o motivo; 404/409 significam que a lista mudou.
  const recusar = (e: unknown, texto: string) => {
    setAviso({ tipo: 'erro', texto })
    if (e instanceof HttpError && (e.status === 404 || e.status === 409)) setRecarga(n => n + 1)
  }

  const alternar = async (item: ItemVisibilidadeCentral) => {
    if (!editavel || bloqueado || fases[item.id] || emAcao.current.has(item.id)) return
    emAcao.current.add(item.id); marcarFase(item.id, 'salvando'); setAviso(null)
    try {
      const r = await put<{ id: string; exibir: boolean }>(`${base}/${aba}/${item.id}`, { exibir: !item.exibir, anterior: item.exibir })
      confirmar(item.id, r.exibir); marcarFase(item.id)
      setAviso({ tipo: 'sucesso', texto: `"${item.titulo}": ${r.exibir ? 'volta a aparecer' : 'deixa de aparecer'} na Central deste sistema.` })
    } catch (e) {
      const recusa = recusaAjuda(e)
      if (recusa) { marcarFase(item.id); recusar(e, recusa) }
      else { marcarFase(item.id, 'incerto'); setAviso({ tipo: 'erro', texto: INCERTO }) } // nunca reenvia sozinho
    } finally { emAcao.current.delete(item.id) }
  }

  // Só leitura, sob clique.
  const conferir = async (item: ItemVisibilidadeCentral, tipo: TipoVisibilidadeCentral) => {
    if (emAcao.current.has(item.id)) return
    emAcao.current.add(item.id); marcarFase(item.id, 'conferindo')
    const ctrl = new AbortController()
    const limite = window.setTimeout(() => ctrl.abort(), 15_000)
    try {
      const atual = await get<ItemVisibilidadeCentral>(`${base}/${tipo}/${item.id}`, { signal: ctrl.signal })
      if (typeof atual.exibir !== 'boolean') throw new Error('Resposta inválida.')
      confirmar(item.id, atual.exibir); marcarFase(item.id)
      setAviso({ tipo: 'sucesso', texto: `Conferido no servidor: "${item.titulo}" ${atual.exibir ? 'aparece' : 'está oculto'} na Central deste sistema.` })
    } catch (e) {
      const recusa = recusaAjuda(e)
      if (recusa) { marcarFase(item.id); recusar(e, recusa) }
      else { marcarFase(item.id, 'incerto'); setAviso({ tipo: 'erro', texto: 'Não foi possível conferir. Tente novamente.' }) }
    } finally { window.clearTimeout(limite); emAcao.current.delete(item.id) }
  }

  const atual = dados?.chave === chave ? dados : null
  const falha = erro?.chave === chave ? erro.texto : null

  return (
    <div className="border-b border-outline-variant/30 p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h4 className="text-body-md font-bold text-on-surface">Exibição na Central</h4>
          <p className="text-label-md text-on-surface-variant">
            Escolha o que aparece na Central de <strong className="break-words">{sistema.nome}</strong>. Desmarcar só esconde aqui:
            não desativa nem arquiva o conteúdo, não muda outros sistemas, progresso, tours ou campanhas e <strong>não é controle de acesso</strong> (um link direto continua abrindo).
          </p>
        </div>
        <Button size="sm" variant="secondary" aria-expanded={aberto} onClick={() => setAberto(a => !a)}>{aberto ? 'Fechar' : 'Escolher itens'}</Button>
      </div>

      {aberto && (
        <div className="mt-4">
          <p className="mb-3 text-label-sm text-outline">
            Todos aparecem por padrão. Entram as jornadas ativas (globais ou deste sistema) e o que está publicado neste sistema. A mudança vale na próxima abertura da Central; pode ser preciso recarregar a página do site.
            {!sistema.ativo ? ' Sistema inativo: somente leitura.' : !podeAlterar ? ' Somente administradores alteram.' : ''}
          </p>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div role="tablist" aria-label="Itens da Central" className="flex flex-wrap gap-2">
              {ABAS.map(t => (
                <button key={t.value} type="button" role="tab" aria-selected={aba === t.value} onClick={() => trocarAba(t.value)}
                  className={`rounded-full border px-4 py-1.5 text-label-md font-bold ${aba === t.value ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant'}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <input type="search" className={`${campo} md:w-64`} maxLength={100} value={termo} aria-label="Buscar itens da Central"
              placeholder="Buscar" onChange={e => setTermo(e.target.value)} />
          </div>

          {aviso && (
            <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={`mt-3 break-words rounded-xl p-2 text-label-md ${aviso.tipo === 'erro' ? 'bg-error-container text-on-error-container' : 'bg-tertiary/10 text-tertiary'}`}>{aviso.texto}</p>
          )}

          {!atual && !falha && <LoadingSpinner />}
          {falha && <ErrorState message={falha} onRetry={() => setRecarga(n => n + 1)} />}
          {atual && atual.itens.length === 0 && (
            <EmptyState icon="visibility" title={busca ? 'Nenhum resultado encontrado' : 'Nenhum item disponível'}
              description={busca ? 'Tente outro termo.' : aba === 'JORNADA' ? 'Não há jornada ativa para este sistema.' : 'Não há conteúdo publicado deste tipo neste sistema.'} />
          )}
          {atual && atual.itens.length > 0 && (
            <ul className="mt-2 divide-y divide-outline-variant/30">
              {atual.itens.map(item => {
                const fase = fases[item.id]
                return (
                  <li key={item.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="break-words text-body-md text-on-surface">{item.titulo}</p>
                      {item.global && <p className="text-label-sm text-outline">Jornada de todos os sistemas: a escolha vale só para este.</p>}
                      {(fase === 'incerto' || fase === 'conferindo') && <p className="text-label-sm text-error">Resultado não confirmado.</p>}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <label className="flex items-center gap-2 text-label-md text-on-surface">
                        <input type="checkbox" aria-label={`Exibir na Central: ${item.titulo}`} checked={item.exibir} disabled={!editavel || bloqueado || !!fase} onChange={() => void alternar(item)} />
                        {fase === 'salvando' ? 'Salvando…' : 'Exibir na Central'}
                      </label>
                      {(fase === 'incerto' || fase === 'conferindo') && (
                        <Button size="sm" variant="secondary" disabled={fase === 'conferindo'} onClick={() => void conferir(item, aba)}>
                          {fase === 'conferindo' ? 'Conferindo…' : 'Conferir'}
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {(cursor || atual?.proximo_cursor) && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-label-md text-on-surface-variant">
              <Button size="sm" variant="ghost" disabled={!cursor} onClick={primeiraPagina}>Voltar ao início</Button>
              <span>Página {pagina}</span>
              <Button size="sm" variant="ghost" disabled={!atual?.proximo_cursor} onClick={() => { setCursor(atual!.proximo_cursor); setPagina(p => p + 1) }}>Próxima página</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
