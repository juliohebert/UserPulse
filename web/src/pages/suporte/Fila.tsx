import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useSaidaProtegida } from '../../hooks/useProtecaoSaida'
import { patch } from '../../services/api'
import type { ChamadoFila, PrioridadeChamado, StatusChamado } from '../../types'
import { AdminSaasTabs } from '../../components/admin/AdminSaasTabs'
import { Button } from '../../components/ui/Button'
import { EmptyState, LoadingSpinner } from '../../components/ui/EmptyState'
import {
  avaliarFalhaEnvio, CATEGORIA_LABEL, comConsulta, corpoAtualizacao, PRIORIDADE_LABEL, STATUS_CHAMADO_LABEL,
} from '../../utils/suporte'
import {
  Aviso, CAMPO_CLS, CARD_CLS, PAGINA_CLS, StatusChamadoBadge, dataHora, useDetalhe, useIdentidade, useLista, useSincronia, useVivo,
} from './comum'
import { Historico, Resposta } from './Conversa'

type Atualizacao = NonNullable<ReturnType<typeof corpoAtualizacao>>

export function FilaLista() {
  return <Lista key={useIdentidade()} />
}

export function FilaDetalhe() {
  const { id = '' } = useParams()
  return <Detalhe key={`${useIdentidade()}:${id}`} id={id} />
}

function Opcoes({ rotulos }: { rotulos: Record<string, string> }) {
  return <>{Object.entries(rotulos).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</>
}

function Lista() {
  // Filtros na URL: voltar do detalhe os preserva.
  const [params, setParams] = useSearchParams()
  const statusUrl = params.get('status') ?? ''
  const prioridadeUrl = params.get('prioridade') ?? ''
  const status = Object.keys(STATUS_CHAMADO_LABEL).includes(statusUrl) ? statusUrl : ''
  const prioridade = Object.keys(PRIORIDADE_LABEL).includes(prioridadeUrl) ? prioridadeUrl : ''
  const lista = useLista<ChamadoFila>(comConsulta('/admin/suporte', { status, prioridade }))
  const filtrar = (nome: 'status' | 'prioridade', valor: string) =>
    setParams(comConsulta('', { status, prioridade, [nome]: valor }).slice(1), { replace: true })

  return (
    <div className="px-4 lg:px-margin-desktop py-5">
      <AdminSaasTabs />
      <div className="mb-4">
        <h2 className="text-title-lg font-bold text-on-surface">Chamados</h2>
        <p className="text-body-md text-on-surface-variant mt-0.5">Fila de suporte de todos os clientes, ordenada pela data de abertura (mais recentes primeiro).</p>
      </div>
      <div className="mb-4 grid gap-3 sm:max-w-xl sm:grid-cols-2">
        <label className="text-label-md font-bold text-on-surface">
          Status
          <select aria-label="Filtrar por status" className={CAMPO_CLS} value={status} onChange={e => filtrar('status', e.target.value)}>
            <option value="">Todos</option>
            <Opcoes rotulos={STATUS_CHAMADO_LABEL} />
          </select>
        </label>
        <label className="text-label-md font-bold text-on-surface">
          Prioridade
          <select aria-label="Filtrar por prioridade" className={CAMPO_CLS} value={prioridade} onChange={e => filtrar('prioridade', e.target.value)}>
            <option value="">Todas</option>
            <Opcoes rotulos={PRIORIDADE_LABEL} />
          </select>
        </label>
      </div>
      {lista.erro && (
        <div className="mb-3 space-y-2">
          <Aviso>{lista.erro}</Aviso>
          <Button variant="ghost" onClick={lista.recarregar}>Tentar novamente</Button>
        </div>
      )}
      {lista.itens?.length === 0 && <EmptyState icon="inbox" title="Nenhum chamado" description="Nada encontrado com estes filtros." />}
      {Boolean(lista.itens?.length) && (
        <ul className="rounded-2xl border border-outline-variant divide-y divide-outline-variant overflow-hidden text-body-sm">
          {lista.itens?.map(c => (
            <li key={c.id}>
              <Link
                to={`/admin/chamados/${c.id}`}
                state={{ filtros: params.toString() }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 [overflow-wrap:anywhere] hover:bg-surface-container-low xl:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_13rem_9rem]"
              >
                <span className="min-w-0">
                  <span className="block text-body-md font-bold text-on-surface">{c.assunto}</span>
                  <span className="block text-label-md text-on-surface-variant">
                    <span className="font-bold text-on-surface">{c.protocolo}</span> · {CATEGORIA_LABEL[c.categoria]} · Aberto em {dataHora(c.criado_em)}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-on-surface">{c.cliente.nome} (#{c.cliente.codigo})</span>
                  <span className="block text-label-md text-on-surface-variant">{c.autor.nome}</span>
                </span>
                <span className="min-w-0">
                  <StatusChamadoBadge status={c.status} />
                  <span className="mt-1 block text-label-md text-on-surface">Prioridade {PRIORIDADE_LABEL[c.prioridade]}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-[12px] text-outline">Última movimentação</span>
                  <span className="block text-on-surface">{dataHora(c.atualizado_em)}</span>
                  <span className="block text-label-md font-bold text-primary">Abrir chamado</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {lista.carregando && <LoadingSpinner />}
      {lista.temMais && !lista.carregando && (
        <div className="mt-4 text-center"><Button variant="ghost" onClick={lista.mais} fullWidthMobile>Carregar mais</Button></div>
      )}
    </div>
  )
}

/** Remontado a cada carimbo novo: os campos voltam ao que o servidor tem, sem intenção antiga pendurada. */
function Controles({ chamado, bloqueado, onSalvar }: {
  chamado: ChamadoFila; bloqueado: boolean; onSalvar: (corpo: Atualizacao) => void
}) {
  const [status, setStatus] = useState<StatusChamado>(chamado.status)
  const [prioridade, setPrioridade] = useState<PrioridadeChamado>(chamado.prioridade)
  const corpo = corpoAtualizacao(chamado, status, prioridade)
  const salvar = (e: FormEvent) => {
    e.preventDefault()
    if (corpo && !bloqueado) onSalvar(corpo)
  }
  return (
    <form onSubmit={salvar} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="text-label-md font-bold text-on-surface">
        Status
        <select aria-label="Status do chamado" className={CAMPO_CLS} value={status} disabled={bloqueado} onChange={e => setStatus(e.target.value as StatusChamado)}>
          <Opcoes rotulos={STATUS_CHAMADO_LABEL} />
        </select>
      </label>
      <label className="text-label-md font-bold text-on-surface">
        Prioridade
        <select aria-label="Prioridade do chamado" className={CAMPO_CLS} value={prioridade} disabled={bloqueado} onChange={e => setPrioridade(e.target.value as PrioridadeChamado)}>
          <Opcoes rotulos={PRIORIDADE_LABEL} />
        </select>
      </label>
      <Button type="submit" disabled={bloqueado || !corpo}>Salvar</Button>
    </form>
  )
}

function Detalhe({ id }: { id: string }) {
  const caminho = `/admin/suporte/${encodeURIComponent(id)}`
  const d = useDetalhe<ChamadoFila>(caminho)
  const sincronia = useSincronia(d.recarregar, true)
  const [aviso, setAviso] = useState<{ erro: boolean; texto: string } | null>(null)
  const vivo = useVivo()
  const navigate = useNavigate()
  const pedirSaida = useSaidaProtegida()
  const filtros = (useLocation().state as { filtros?: string } | null)?.filtros ?? ''

  // Um PATCH por clique. Sem chave de idempotência: resultado incerto só se resolve por releitura.
  const salvar = (corpo: Atualizacao) => sincronia.escrever(
    async () => {
      setAviso(null)
      try {
        await patch(caminho, corpo)
        return { erro: false, texto: 'Alteração salva.' }
      } catch (e) {
        const falha = avaliarFalhaEnvio(e)
        return {
          erro: true,
          texto: falha.tipo === 'incerto' ? 'Não foi possível confirmar a alteração. Confira o status e a prioridade antes de salvar de novo.' : falha.mensagem,
        }
      }
    },
    resultado => {
      if (!vivo.current) return false
      setAviso(resultado)
      return true
    },
  )

  const chamado = d.dados?.chamado
  return (
    <div className={`${PAGINA_CLS} space-y-4`}>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={() => pedirSaida(() => navigate({ pathname: '/admin/chamados', search: filtros }))}>Voltar à fila</Button>
        <Button variant="ghost" onClick={sincronia.atualizar} disabled={d.carregando || sincronia.ocupado}>Atualizar</Button>
      </div>
      {d.erro && <Aviso>{d.erro}</Aviso>}
      {!d.dados && d.carregando && <LoadingSpinner />}
      {d.dados && chamado && (
        <>
          <div className={`${CARD_CLS} space-y-4`}>
            <div className="[overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="min-w-0 text-title-lg font-bold text-on-surface">{chamado.assunto}</h2>
                <StatusChamadoBadge status={chamado.status} />
              </div>
              <p className="mt-1 text-body-md font-semibold text-on-surface">
                {chamado.cliente.nome} (#{chamado.cliente.codigo}) · {chamado.autor.nome} · {chamado.autor.email}
                {!chamado.autor.ativo && ' · usuário desativado'}
              </p>
              <p className="text-label-md text-on-surface-variant">
                {chamado.protocolo} · {CATEGORIA_LABEL[chamado.categoria]} · aberto em {dataHora(chamado.criado_em)} · Última movimentação: {dataHora(chamado.atualizado_em)}
              </p>
            </div>
            <Controles key={chamado.atualizado_em} chamado={chamado} bloqueado={sincronia.ocupado || sincronia.desatualizado || d.carregando} onSalvar={salvar} />
            {aviso && (aviso.erro ? <Aviso>{aviso.texto}</Aviso> : <p role="status" className="text-body-md text-on-surface-variant">{aviso.texto}</p>)}
            {sincronia.desatualizado && !sincronia.ocupado && <Aviso>Os dados não foram relidos. Use “Atualizar” antes de fazer alterações.</Aviso>}
          </div>
          <Historico eventos={d.dados.eventos} temAnteriores={Boolean(d.dados.proximo_cursor)} carregando={d.carregando || sincronia.ocupado} onAnteriores={() => sincronia.ler(d.anteriores)} />
          <Resposta caminho={caminho} carimbo={chamado.atualizado_em} sincronia={sincronia} />
        </>
      )}
    </div>
  )
}
