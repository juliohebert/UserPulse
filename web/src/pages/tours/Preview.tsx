import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { get, post } from '../../services/api'
import type { AutorizacaoPreviaResposta, Sistema, TourExportEnvelope, TourGuiado } from '../../types'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'
import { Button } from '../../components/ui/Button'
import { comandoIniciarTour, comandoTestarSeletor, downloadJson } from '../../utils/tour'
import { useAuth } from '../../hooks/useAuth'
import { useAutorizacaoPrevia } from '../../hooks/useAutorizacaoPrevia'
import { inicioPorIntegracao, navegacaoVerificavel } from './tourForm.utils'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { mensagemLeituraApi } from '../../utils/erroApi'
import {
  avisoPreviaAberta, origensPermitidas, passosParaAutorizacao, prepararAberturaTour, sistemaDoTour, urlCadastrada,
} from '../../utils/autorizacaoPrevia'
import { podeGerenciarModulo, podeVisualizarModulo } from '../../utils/permissions'
import { ICONE_CONTIDO } from '../../components/ui/iconeContido'

const card = 'w-full bg-surface rounded-3xl border border-outline-variant overflow-hidden mb-5'
const codeChip = 'bg-surface-container px-1 py-0.5 rounded text-[12px] font-mono break-all'

export function TourPreview() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const { user } = useAuth()
  const [tour, setTour] = useState<TourGuiado | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exportando, setExportando] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [copiadoComando, setCopiadoComando] = useState(false)

  const load = () => {
    if (!id) return
    setLoading(true)
    setError(null)
    get<TourGuiado>(`/tours/${id}`)
      .then(setTour)
      .catch(e => setError(mensagemLeituraApi(e, 'a prévia do tour')))
      .finally(() => setLoading(false))
  }

  useEffect(load, [id])

  if (loading) return <div className="w-full px-4 lg:px-margin-desktop py-5 max-w-[1400px]"><LoadingSpinner /></div>
  if (error || !tour) {
    return (
      <div className="w-full px-4 lg:px-margin-desktop py-5 max-w-[1400px]">
        <ErrorState message={error ?? 'Tour guiado não encontrado.'} onRetry={load} />
      </div>
    )
  }

  // Espelho de UX: a autoridade é o backend (TOURS/GERENCIAR em POST /tours/autorizacao).
  const podeGerenciar = podeGerenciarModulo(user, 'TOURS')
  const editar = () => navigate(`/tours/${tour.id}/editar`, retornoLista)
  const comando = comandoIniciarTour(tour)
  const integracao = inicioPorIntegracao({ ativo: tour.ativo, permite_autonomo: tour.permite_autonomo ?? tour.ativo, gatilhos: tour.gatilhos ?? [] })

  const copiarComando = () => {
    navigator.clipboard.writeText(comando).catch(() => {})
    setCopiadoComando(true)
    setTimeout(() => setCopiadoComando(false), 2000)
  }

  const exportarJson = async () => {
    setExportando(true)
    setExportError(null)
    try {
      const envelope = await get<TourExportEnvelope>(`/tours/${tour.id}/exportar`)
      downloadJson(`${tour.slug}.json`, envelope)
    } catch (e) {
      setExportError(e instanceof Error ? e.message : 'Não foi possível exportar o tour.')
    } finally {
      setExportando(false)
    }
  }

  return (
    <section className="w-full px-4 lg:px-margin-desktop py-5 max-w-[1400px]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <div className="min-w-0">
          <h2 className="text-title-lg font-bold text-on-surface break-words">{tour.titulo}</h2>
          <p className="text-body-md text-on-surface-variant mt-0.5">
            {podeGerenciar
              ? 'Resumo e teste da última versão salva do tour.'
              : 'Resumo do tour. Testar e editar exigem permissão para Gerenciar Tours.'}
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button
            type="button"
            onClick={exportarJson}
            disabled={exportando}
            variant="ghost"
            iconLeft={(
              <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${exportando ? 'animate-spin' : ''}`}>
                {exportando ? 'progress_activity' : 'download'}
              </span>
            )}
          >
            Exportar JSON
          </Button>
          {podeGerenciar && (
            <Button type="button" onClick={editar}>
              Editar
            </Button>
          )}
        </div>
      </div>

      {exportError && (
        <div className="mb-5 p-3 bg-error-container text-on-error-container rounded-xl text-body-md flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px]">error</span>
          {exportError}
        </div>
      )}

      {podeGerenciar && <TestarNoSistemaCard key={tour.id} tour={tour} onEditar={editar} />}

      <div className={card}>
        <div className="px-5 py-4">
          <h3 className="text-title-lg font-bold text-on-surface">Slug do tour</h3>
          <p className="text-label-md text-outline mt-0.5 mb-3">
            Identificador do tour na integração. Também é usado internamente quando o tour é uma etapa de jornada.
          </p>
          <code className="inline-block max-w-full break-all px-3 py-2 bg-surface-container rounded-lg text-body-md font-mono text-on-surface">{tour.slug}</code>
        </div>

        {integracao === 'sem_manual' && (
          <p className="border-t border-outline-variant/30 px-5 py-4 text-body-md text-on-surface-variant">
            Este tour não pode ser iniciado por comando da integração: falta o gatilho “Manual (integração)”.
            {podeGerenciar ? ' Adicione-o em Editar → Exibição e distribuição e salve.' : ' Peça a alteração a quem gerencia Tours.'}
          </p>
        )}

        {integracao === 'disponivel' && (
          <details className="border-t border-outline-variant/30">
            <summary className="cursor-pointer px-5 py-4 text-body-md font-bold text-on-surface">
              Avançado: iniciar pela integração (uso real)
            </summary>
            <div className="mx-5 mb-4 flex items-start gap-2 rounded-xl border border-[#ffe082] bg-[#fff8e1] p-3 text-body-md text-[#e65100]">
              <span aria-hidden="true" className="material-symbols-outlined text-[18px]">warning</span>
              <p>
                <strong>Isto não é um teste.</strong> O comando inicia o tour de verdade: registra eventos e cliques nos
                resultados, e os passos podem agir na aplicação. Funciona mesmo se o tour já foi concluído ou pulado.
              </p>
            </div>
            <div className="bg-inverse-surface p-5 overflow-x-auto">
              <pre className="text-inverse-on-surface font-mono text-[13px] leading-relaxed whitespace-pre">{comando}</pre>
            </div>
            <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-label-md text-outline">
                Para a equipe técnica: chame a partir do sistema integrado, com o widget já carregado.
              </p>
              <Button type="button" variant="ghost" onClick={copiarComando}>
                {copiadoComando ? 'Copiado!' : 'Copiar comando'}
              </Button>
            </div>
          </details>
        )}
      </div>

      {/* Validação dos passos */}
      <ValidacaoPassosCard tour={tour} />
    </section>
  )
}

// Mesmo fluxo protegido do editor: autorização emitida a cada clique, sem ativar o tour nem registrar uso.
function TestarNoSistemaCard({ tour, onEditar }: { tour: TourGuiado; onEditar: () => void }) {
  const { user } = useAuth()
  const [sistemas, setSistemas] = useState<Sistema[] | null>(null)
  const [erroSistemas, setErroSistemas] = useState(false)
  const [tentativa, setTentativa] = useState(0)
  const [url, setUrl] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const { abrir, abrindo } = useAutorizacaoPrevia()

  useEffect(() => {
    let ativo = true
    setErroSistemas(false)
    get<Sistema[]>('/sistemas?ativo=true')
      .then(lista => {
        if (!ativo) return
        setSistemas(lista)
        const doTour = sistemaDoTour(lista, tour.sistema)
        if (doTour) setUrl(atual => atual || urlCadastrada(doTour))
      })
      .catch(() => { if (ativo) setErroSistemas(true) })
    return () => { ativo = false }
  }, [tour.sistema, tentativa])

  const sistema = sistemaDoTour(sistemas ?? [], tour.sistema)
  const origens = sistema ? origensPermitidas(sistema) : []
  const passos = passosParaAutorizacao(tour.passos ?? [])
  const semSeletor = passos.filter(p => !p.navegacao && !p.seletor.trim()).length

  const testar = async () => {
    setErro(null)
    setAviso(null)
    const preparo = prepararAberturaTour(
      { modo: 'previa', titulo: tour.titulo, descricao: tour.descricao ?? '', prioridade: tour.prioridade, passos },
      url,
      sistema,
      corpo => post<AutorizacaoPreviaResposta>('/tours/autorizacao', corpo),
    )
    if ('erro' in preparo) { setErro(preparo.erro); return }
    const resultado = await abrir(preparo)
    if (resultado.status === 'erro') setErro(resultado.mensagem)
    if (resultado.status === 'aberto') setAviso(avisoPreviaAberta(resultado.expira_em))
  }

  const problema = 'rounded-xl bg-error-container p-3 text-body-md text-on-error-container'
  const atalho = 'font-bold underline'
  const cadastroSistemas = podeVisualizarModulo(user, 'CONFIGURACOES')
    ? <Link to="/configuracoes/sistemas" className={atalho}>Abrir Sistemas</Link>
    : 'Peça a conferência à administração.'

  return (
    <div className={card}>
      <div className="px-5 py-4 border-b border-outline-variant/30">
        <h3 className="text-title-lg font-bold text-on-surface">Testar no sistema real</h3>
        <p className="text-body-md text-on-surface-variant mt-1">
          <strong>Modo teste:</strong> abre o tour na sua aplicação, em nova aba. Não exige ativação e o UserPulse não salva
          nem registra eventos, cliques ou conclusões. Os controles do tour não clicam nem enviam nada na aplicação. Você
          pode agir no item destacado para avançar: essa ação é real e pode salvar ou enviar dados.
        </p>
      </div>

      <form onSubmit={e => { e.preventDefault(); void testar() }} className="space-y-4 px-5 py-4 max-w-2xl" aria-busy={abrindo}>
        {passos.length === 0 && (
          <p className={problema}>
            Este tour não tem passos com título para testar.{' '}
            <button type="button" onClick={onEditar} className={atalho}>Editar passos</button>
          </p>
        )}
        {semSeletor > 0 && (
          <p className="text-body-md text-[#e65100]">
            Passos sem seletor: {semSeletor}. Eles não têm um elemento da tela para destacar.
          </p>
        )}

        {erroSistemas ? (
          <p role="alert" className={problema}>
            Não foi possível carregar os sistemas.{' '}
            <button type="button" onClick={() => setTentativa(n => n + 1)} className={atalho}>Tentar novamente</button>
          </p>
        ) : sistemas === null ? (
          <p role="status" className="text-body-md text-on-surface-variant">Carregando o sistema do tour…</p>
        ) : !sistema ? (
          <p className={problema}>
            Nenhum sistema ativo tem o identificador <code className={codeChip}>{tour.sistema}</code> deste tour.{' '}
            {cadastroSistemas}
          </p>
        ) : (
          <>
            <p className="text-body-md text-on-surface-variant">
              Sistema: <strong className="text-on-surface">{sistema.nome}</strong>{' '}
              (<code className={codeChip}>{sistema.identificador}</code>)
            </p>
            {origens.length === 0 ? (
              <p className={problema}>Este sistema não tem URL base nem domínios válidos cadastrados. {cadastroSistemas}</p>
            ) : (
              <div>
                <label htmlFor="testar-tour-url" className="mb-1.5 block text-label-md text-on-surface-variant">URL de destino</label>
                <input
                  id="testar-tour-url"
                  inputMode="url"
                  value={url}
                  onChange={e => { setUrl(e.target.value); setErro(null); setAviso(null) }}
                  disabled={abrindo}
                  placeholder={`${origens[0]}/…`}
                  aria-describedby="testar-tour-url-ajuda"
                  className="h-11 w-full rounded-lg border border-[#ced0d4] bg-white px-3 font-mono text-[13px] text-on-surface outline-none focus:border-2 focus:border-primary"
                />
                <p id="testar-tour-url-ajuda" className="mt-1 break-words text-[12px] text-on-surface-variant">
                  Informe a página onde o fluxo começa. Endereços permitidos: {origens.join(', ')}.
                  {tour.modo_identificacao === 'url_contem' && tour.url_contem ? ` Caminho configurado no tour: ${tour.url_contem}.` : ''}
                  {' '}A página precisa ter o widget, informando a public_key e o identificador deste sistema no init().
                </p>
              </div>
            )}
          </>
        )}

        {erro && <p role="alert" className={problema}>{erro}</p>}
        {aviso && <p role="status" className="rounded-xl bg-tertiary/10 p-3 text-body-md text-tertiary">{aviso}</p>}

        <Button type="submit" disabled={abrindo || !sistema || origens.length === 0 || passos.length === 0}>
          {abrindo ? 'Autorizando…' : erro ? 'Tentar novamente' : 'Testar no sistema real'}
        </Button>
        <p className="text-label-md text-outline">
          Para conferir o tour como etapa de uma jornada, use o teste da própria jornada.
        </p>
      </form>
    </div>
  )
}

// O elemento real só existe na aplicação integrada, não no admin — por isso
// esta seção só confere se sistema/tipo/seletor foram preenchidos, sem
// tentar localizar nada no DOM local.
function ValidacaoPassosCard({ tour }: { tour: TourGuiado }) {
  const [copiadoIndex, setCopiadoIndex] = useState<number | null>(null)
  const passos = tour.passos ?? []

  const copiarComandoPasso = (index: number, seletorTipo: string, seletor: string) => {
    navigator.clipboard.writeText(comandoTestarSeletor(seletorTipo, seletor)).catch(() => {})
    setCopiadoIndex(index)
    setTimeout(() => setCopiadoIndex(prev => (prev === index ? null : prev)), 2000)
  }

  return (
    <div className={card}>
      <div className="px-5 py-4 border-b border-outline-variant/30 flex items-center gap-3">
        <span className="material-symbols-outlined text-on-surface-variant">fact_check</span>
        <div>
          <h3 className="text-title-lg font-bold text-on-surface">Validação dos passos</h3>
          <p className="text-label-md text-outline mt-0.5">
            Confere se os seletores foram preenchidos — o elemento em si só existe na aplicação integrada, não é validado aqui.
          </p>
        </div>
      </div>

      {passos.length === 0 ? (
        <p className="px-5 py-4 text-body-md text-on-surface-variant">Este tour ainda não tem passos cadastrados.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-surface-container-low border-b border-outline-variant">
              <tr>
                {['#', 'Título', 'Tipo', 'Seletor', 'Status', ''].map(h => (
                  <th key={h} className="px-4 py-3 text-label-md text-on-surface-variant uppercase tracking-wider whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/30">
              {passos.map((p, i) => {
                const temItem = Boolean(p.seletor.trim())
                // MOTOR-01D2: na navegação o que se confere é a rota; o item da tela é opcional.
                const preenchido = p.navegacao ? navegacaoVerificavel(p.navegacao) : temItem
                return (
                  <tr key={p.id ?? i} className="hover:bg-surface-container-low/50 transition-colors">
                    <td className="px-4 py-3 align-top whitespace-nowrap text-[13px] text-on-surface-variant">{i + 1}</td>
                    <td className="px-4 py-3 align-top max-w-[220px]">
                      <span className="text-[13px] text-on-surface truncate block" title={p.titulo}>{p.titulo}</span>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <span className="text-[13px] text-on-surface-variant font-mono">{p.seletor_tipo}</span>
                      {p.seletor_tipo === 'css' && (
                        <span className="flex items-center gap-1 text-[11px] text-[#e65100] mt-1">
                          <span className="material-symbols-outlined text-[13px]">warning</span>
                          Prefira data-cy
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top max-w-[200px]">
                      {temItem ? (
                        <span className="text-[13px] font-mono text-on-surface truncate block" title={p.seletor}>{p.seletor}</span>
                      ) : (
                        <span className="text-[13px] text-outline italic">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        preenchido ? 'bg-tertiary/10 text-tertiary' : 'bg-error/10 text-error'
                      }`}>
                        <span className="material-symbols-outlined text-[12px]">{preenchido ? 'check_circle' : 'error'}</span>
                        {p.navegacao ? (preenchido ? 'Navegação' : 'Grave novamente') : preenchido ? 'Preenchido' : 'Vazio'}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!temItem}
                        onClick={() => copiarComandoPasso(i, p.seletor_tipo, p.seletor)}
                        title="Copiar comando que só localiza e destaca o elemento"
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-outline-variant text-[12px] font-bold text-on-surface-variant hover:bg-surface-container-high transition-colors disabled:opacity-40"
                      >
                        <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[14px]`}>{copiadoIndex === i ? 'check' : 'content_copy'}</span>
                        {copiadoIndex === i ? 'Copiado!' : 'Copiar diagnóstico'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
