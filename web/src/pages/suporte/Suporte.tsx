import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useProtecaoSaida, useSaidaProtegida } from '../../hooks/useProtecaoSaida'
import { post } from '../../services/api'
import type { CategoriaChamado, Chamado } from '../../types'
import { Button } from '../../components/ui/Button'
import { EmptyState, LoadingSpinner } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'
import { ASSUNTO_MAX, CATEGORIA_LABEL, criarEnvio, TEXTO_MAX, type FalhaEnvio } from '../../utils/suporte'
import {
  Aviso, CAMPO_CLS, CARD_CLS, PAGINA_CLS, StatusChamadoBadge, dataHora, useDetalhe, useIdentidade, useLista, useSincronia, useVivo,
} from './comum'
import { Historico, Resposta } from './Conversa'

export function SuporteLista() {
  return <Lista key={useIdentidade()} />
}

export function SuporteNovo() {
  return <Novo key={useIdentidade()} />
}

export function SuporteDetalhe() {
  const { id = '' } = useParams()
  return <Detalhe key={`${useIdentidade()}:${id}`} id={id} />
}

function Lista() {
  const navigate = useNavigate()
  const lista = useLista<Chamado>('/suporte')
  return (
    <div className={PAGINA_CLS}>
      <PageHeader
        title="Suporte"
        description="Abra e acompanhe os seus chamados com a equipe UserPulse."
        actions={<Button onClick={() => navigate('/suporte/novo')}>Novo chamado</Button>}
      />
      {lista.erro && (
        <div className="mb-3 space-y-2">
          <Aviso>{lista.erro}</Aviso>
          <Button variant="ghost" onClick={lista.recarregar}>Tentar novamente</Button>
        </div>
      )}
      {lista.itens?.length === 0 && (
        <EmptyState icon="support_agent" title="Nenhum chamado" description="Quando você abrir um chamado, ele aparece aqui." />
      )}
      <ul className="space-y-3">
        {lista.itens?.map(c => (
          <li key={c.id}>
            <Link to={`/suporte/${c.id}`} className={`${CARD_CLS} flex flex-col gap-2 hover:border-primary sm:flex-row sm:items-center sm:justify-between`}>
              <span className="min-w-0">
                <span className="block [overflow-wrap:anywhere] text-title-md font-bold text-on-surface">{c.assunto}</span>
                <span className="block text-label-md text-on-surface-variant">{c.protocolo} · {CATEGORIA_LABEL[c.categoria]} · {dataHora(c.criado_em)}</span>
              </span>
              <span className="shrink-0"><StatusChamadoBadge status={c.status} /></span>
            </Link>
          </li>
        ))}
      </ul>
      {lista.carregando && <LoadingSpinner />}
      {lista.temMais && !lista.carregando && (
        <div className="mt-4 text-center"><Button variant="ghost" onClick={lista.mais} fullWidthMobile>Carregar mais</Button></div>
      )}
    </div>
  )
}

function Novo() {
  const navigate = useNavigate()
  const [assunto, setAssunto] = useState('')
  const [categoria, setCategoria] = useState<CategoriaChamado | ''>('')
  const [descricao, setDescricao] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<FalhaEnvio | null>(null)
  const [envio] = useState(() => criarEnvio())
  const vivo = useVivo()
  useProtecaoSaida(Boolean(assunto.trim() || categoria || descricao.trim()), enviando)
  const pedirSaida = useSaidaProtegida()
  const completo = Boolean(assunto.trim() && categoria && descricao.trim())

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (!completo) return
    setEnviando(true)
    setFalha(null)
    const r = await envio.enviar(chave_criacao => post<{ chamado: Chamado }>('/suporte', {
      assunto: assunto.trim(), categoria, descricao: descricao.trim(), chave_criacao,
    }))
    if (!r || !vivo.current) return
    if (r.ok) {
      navigate(`/suporte/${r.valor.chamado.id}`, { replace: true })
      return
    }
    setFalha(r.falha)
    setEnviando(false)
  }

  return (
    <div className={PAGINA_CLS}>
      <PageHeader title="Novo chamado" description="Não inclua senhas nem chaves de acesso." />
      <form onSubmit={enviar} className={`${CARD_CLS} space-y-4`}>
        <label className="block text-label-md font-bold text-on-surface">
          Assunto
          <input className={CAMPO_CLS} required maxLength={ASSUNTO_MAX} value={assunto} disabled={enviando} onChange={e => setAssunto(e.target.value)} />
        </label>
        <label className="block text-label-md font-bold text-on-surface">
          Categoria
          <select className={CAMPO_CLS} required value={categoria} disabled={enviando} onChange={e => setCategoria(e.target.value as CategoriaChamado | '')}>
            <option value="">Escolha…</option>
            {Object.entries(CATEGORIA_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="block text-label-md font-bold text-on-surface">
          Descrição
          <textarea className={CAMPO_CLS} rows={8} required maxLength={TEXTO_MAX} value={descricao} disabled={enviando} onChange={e => setDescricao(e.target.value)} />
        </label>
        {falha && <Aviso>{falha.mensagem}</Aviso>}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button type="button" variant="ghost" fullWidthMobile disabled={enviando} onClick={() => pedirSaida(() => navigate('/suporte'))}>
            {falha?.tipo === 'chave' ? 'Ver meus chamados' : 'Cancelar'}
          </Button>
          {falha?.tipo === 'chave' && (
            <Button type="button" variant="ghost" fullWidthMobile onClick={() => { envio.descartarChave(); setFalha(null) }}>
              Já conferi, abrir como novo
            </Button>
          )}
          <Button type="submit" fullWidthMobile disabled={enviando || !completo || falha?.tipo === 'chave'}>
            {enviando ? 'Enviando…' : 'Abrir chamado'}
          </Button>
        </div>
      </form>
    </div>
  )
}

function Detalhe({ id }: { id: string }) {
  const navigate = useNavigate()
  const pedirSaida = useSaidaProtegida()
  const d = useDetalhe<Chamado>(`/suporte/${encodeURIComponent(id)}`)
  const sincronia = useSincronia(d.recarregar)
  const chamado = d.dados?.chamado
  return (
    <div className={`${PAGINA_CLS} space-y-4`}>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={() => pedirSaida(() => navigate('/suporte'))}>Voltar</Button>
        <Button variant="ghost" onClick={sincronia.atualizar} disabled={d.carregando || sincronia.ocupado}>Atualizar</Button>
      </div>
      {d.erro && <Aviso>{d.erro}</Aviso>}
      {!d.dados && d.carregando && <LoadingSpinner />}
      {d.dados && chamado && (
        <>
          <PageHeader
            className="[overflow-wrap:anywhere]"
            title={chamado.assunto}
            description={`${chamado.protocolo} · ${CATEGORIA_LABEL[chamado.categoria]} · aberto em ${dataHora(chamado.criado_em)}`}
            actions={<StatusChamadoBadge status={chamado.status} />}
          />
          <Historico eventos={d.dados.eventos} temAnteriores={Boolean(d.dados.proximo_cursor)} carregando={d.carregando || sincronia.ocupado} onAnteriores={() => sincronia.ler(d.anteriores)} />
          <Resposta caminho={`/suporte/${chamado.id}`} sincronia={sincronia} />
        </>
      )}
    </div>
  )
}
