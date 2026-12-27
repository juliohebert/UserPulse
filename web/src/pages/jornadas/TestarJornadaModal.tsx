import { useEffect, useState } from 'react'
import { get, post } from '../../services/api'
import type { AutorizacaoPreviaResposta, Sistema } from '../../types'
import { Button } from '../../components/ui/Button'
import { Select } from '../../components/ui/Select'
import { useAutorizacaoPrevia } from '../../hooks/useAutorizacaoPrevia'
import { avisoPreviaAberta, validarDestino } from '../../utils/autorizacaoPrevia'
import { urlPermitidaNosDominios } from './jornadaForm.utils'

interface Props {
  jornada: { id: string; titulo: string; sistema_id: string | null; dominios: string[] }
  onFechar: () => void
}

// Teste hospedado (Form e listagem). O chamador só abre o modal com a Jornada salva; a autorização é
// emitida a cada clique e o token vai direto para a aba nova, sem estado, storage ou log.
export function TestarJornadaModal({ jornada, onFechar }: Props) {
  const [sistemas, setSistemas] = useState<Sistema[] | null>(null)
  const [sistemaId, setSistemaId] = useState(jornada.sistema_id ?? '')
  const [url, setUrl] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [validade, setValidade] = useState<string | null>(null)
  const { abrir, abrindo } = useAutorizacaoPrevia()

  useEffect(() => {
    let ativo = true
    get<Sistema[]>('/sistemas?ativo=true')
      .then(lista => {
        if (!ativo) return
        setSistemas(lista)
        const doVinculo = lista.find(s => s.id === jornada.sistema_id)
        if (doVinculo?.url_base) setUrl(atual => atual || doVinculo.url_base!)
      })
      .catch(() => { if (ativo) setErro('Não foi possível carregar os sistemas. Feche e tente novamente.') })
    return () => { ativo = false }
  }, [jornada.sistema_id])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape' && !abrindo) onFechar() }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [abrindo, onFechar])

  const sistema = sistemas?.find(s => s.id === sistemaId)
  const vinculoIndisponivel = !!jornada.sistema_id && sistemas !== null && !sistema

  const escolherSistema = (id: string) => {
    setSistemaId(id)
    setUrl(sistemas?.find(s => s.id === id)?.url_base ?? '')
    setErro(null)
    setValidade(null)
  }

  const testar = async () => {
    setErro(null)
    setValidade(null)
    if (!sistema) { setErro('Escolha o sistema onde o teste será aberto.'); return }
    const destino = validarDestino(url, sistema)
    if ('erro' in destino) { setErro(destino.erro); return }
    if (!urlPermitidaNosDominios(new URL(destino.url), jornada.dominios)) {
      setErro(`A URL precisa usar um dos domínios configurados nesta Jornada: ${jornada.dominios.join(', ')}.`)
      return
    }
    const resultado = await abrir({
      destino,
      parametro: 'userpulse_autorizacao_jornada',
      emitir: origin => post<AutorizacaoPreviaResposta>(`/jornadas/${jornada.id}/autorizacao-previa`, { sistema_id: sistema.id, url: origin }),
    })
    if (resultado.status === 'erro') setErro(resultado.mensagem)
    if (resultado.status === 'aberto') setValidade(avisoPreviaAberta(resultado.expira_em))
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !abrindo) onFechar() }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="testar-jornada-titulo"
    >
      <form
        onSubmit={e => { e.preventDefault(); void testar() }}
        className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-outline-variant bg-surface p-6 shadow-panel"
      >
        <div>
          <h3 id="testar-jornada-titulo" className="text-title-md font-semibold text-on-surface">Testar na aplicação</h3>
          <p className="mt-1 break-words text-body-md text-on-surface-variant">{jornada.titulo} — usa a última versão salva.</p>
        </div>

        <div>
          <label className="mb-1.5 block text-label-md text-on-surface-variant">Sistema</label>
          <Select
            ariaLabel="Sistema do teste"
            value={sistemaId}
            onChange={escolherSistema}
            disabled={abrindo || sistemas === null || !!jornada.sistema_id}
            placeholder={sistemas === null ? 'Carregando…' : 'Escolha o sistema'}
            options={(sistemas ?? []).map(s => ({ value: s.id, label: s.nome }))}
          />
          <p className="mt-1 text-[11px] text-on-surface-variant">
            {jornada.sistema_id
              ? 'Jornada vinculada a este sistema.'
              : 'Jornada global: escolha o sistema. Etapas de outros sistemas aparecem indisponíveis no teste.'}
          </p>
        </div>

        {vinculoIndisponivel && (
          <p className="rounded-2xl bg-error-container p-3 text-body-sm text-on-error-container">
            O sistema desta Jornada está inativo ou indisponível. Reative-o em Sistemas para testar.
          </p>
        )}

        <div>
          <label htmlFor="testar-jornada-url" className="mb-1.5 block text-label-md text-on-surface-variant">URL da aplicação</label>
          <input
            id="testar-jornada-url"
            autoFocus
            value={url}
            onChange={e => setUrl(e.target.value)}
            disabled={abrindo}
            placeholder="https://meusistema.com/app"
            className="h-11 w-full rounded-lg border border-[#ced0d4] bg-white px-3 font-mono text-[13px] text-on-surface outline-none focus:border-2 focus:border-primary"
          />
          <p className="mt-1 text-[11px] text-on-surface-variant">
            A página precisa ter o widget, informando a public_key e o identificador deste sistema no init().
          </p>
        </div>

        {erro && <p role="alert" className="rounded-2xl bg-error-container p-3 text-body-sm text-on-error-container">{erro}</p>}
        {validade && <p role="status" className="rounded-2xl bg-tertiary/10 p-3 text-body-sm text-tertiary">{validade}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={abrindo} onClick={onFechar}>Fechar</Button>
          <Button type="submit" disabled={abrindo || sistemas === null || vinculoIndisponivel}>
            {abrindo ? 'Autorizando…' : 'Abrir teste'}
          </Button>
        </div>
      </form>
    </div>
  )
}
