import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { get } from '../../services/api'
import type { JornadaResultados } from '../../types'
import { LoadingSpinner, ErrorState } from '../../components/ui/EmptyState'
import { useRetornoLista } from '../../hooks/useMemoriaLista'

const fmt = (n: number) => n.toLocaleString('pt-BR')
const fmtTaxa = (t: number | null) => (t === null ? 'n/d' : `${t.toLocaleString('pt-BR')}%`)

function Kpi({ icon, label, value, sub }: { icon: string, label: string, value: string, sub?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-outline-variant/30 bg-surface-container-lowest p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="truncate text-label-md font-bold text-on-surface-variant">{label}</p>
        <span className="material-symbols-outlined text-primary text-[20px]">{icon}</span>
      </div>
      <p className="truncate text-headline-md font-bold leading-none text-on-surface">{value}</p>
      {sub && <p className="mt-2 text-label-md text-on-surface-variant">{sub}</p>}
    </div>
  )
}

export function JornadaResultados() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const [dados, setDados] = useState<JornadaResultados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)

  // AbortController por id/tentativa: resposta de um id anterior nunca sobrescreve o atual (mesmo padrão da CentralAjuda).
  useEffect(() => {
    if (!id) return
    const ctrl = new AbortController()
    setCarregando(true)
    setErro(null)
    setDados(null)
    get<JornadaResultados>(`/jornadas/${id}/resultados`, { signal: ctrl.signal })
      .then(r => { if (!ctrl.signal.aborted) setDados(r) })
      .catch(e => { if (!ctrl.signal.aborted) setErro(e instanceof Error ? e.message : 'Erro ao carregar resultados.') })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false) })
    return () => ctrl.abort()
  }, [id, tentativa])

  const u = dados?.usuarios
  const semDados = !!dados && !!u && u.abriram === 0 && u.iniciaram === 0 && u.concluiram === 0
    && dados.pacotes.every(p => p.iniciaram === 0 && p.concluiram === 0) && !dados.pacotes_removidos

  return (
    <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
      <div className="mb-4 flex items-center gap-2">
        <button type="button" onClick={() => navigate('/jornadas', retornoLista)} className="text-label-md font-bold text-primary hover:underline">← Jornadas</button>
      </div>
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm">
        <div className="px-5 py-4 border-b border-outline-variant/30">
          <h3 className="text-title-lg font-bold text-on-surface">Resultados{dados ? ` — ${dados.jornada.titulo}` : ''}</h3>
          <p className="text-label-md text-on-surface-variant">Acumulado desde o início, em usuários distintos identificados (eventos sem identificação de usuário não entram).</p>
        </div>

        <div className="p-5 space-y-5">
          {carregando && <LoadingSpinner />}
          {!carregando && erro && <ErrorState message={erro} onRetry={() => setTentativa(t => t + 1)} />}
          {dados && u && (
            <>
              {semDados && (
                <div role="status" className="rounded-xl border border-outline-variant bg-surface-container-low p-3 text-body-md text-on-surface-variant">
                  Ainda não há resultados de usuários identificados para esta jornada. Podem existir eventos anônimos ou de outros tipos, que não entram nestes números.
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
                <Kpi icon="visibility" label="Abriram" value={fmt(u.abriram)} />
                <Kpi icon="play_arrow" label="Iniciaram" value={fmt(u.iniciaram)} sub={`${fmt(u.ainda_nao_concluiram)} ainda não concluíram`} />
                <Kpi icon="task_alt" label="Concluíram" value={fmt(u.concluiram)} />
                <Kpi icon="percent" label="Taxa de conclusão" value={fmtTaxa(u.taxa_conclusao)} sub="Iniciaram e concluíram ÷ iniciaram" />
              </div>

              {u.concluiram_sem_inicio_registrado > 0 && (
                <div role="status" className="rounded-xl border border-outline-variant bg-surface-container-low p-3 text-body-md text-on-surface-variant">
                  {fmt(u.concluiram_sem_inicio_registrado)} {u.concluiram_sem_inicio_registrado === 1 ? 'usuário concluiu' : 'usuários concluíram'} sem
                  evento de início registrado (pode ser histórico anterior ou ordem dos eventos). {u.concluiram_sem_inicio_registrado === 1 ? 'Ele conta' : 'Eles contam'} em
                  “Concluíram”, mas {u.concluiram_sem_inicio_registrado === 1 ? 'não entra' : 'não entram'} na taxa.
                </div>
              )}

              {/* Servidor antigo (rollback) não envia `feedback`: o bloco simplesmente não aparece. */}
              {dados.feedback && (
                <div className="rounded-2xl border border-outline-variant/30">
                  <div className="px-4 py-3 border-b border-outline-variant/30">
                    <h4 className="text-title-md font-bold text-on-surface">Avaliações ao concluir</h4>
                    <p className="text-label-md text-on-surface-variant">Opcional para o usuário; uma resposta por usuário, sem texto livre.</p>
                  </div>
                  {dados.feedback.total === 0 ? (
                    <p className="p-4 text-body-md text-on-surface-variant">
                      {dados.feedback.habilitado ? 'Ainda não há avaliações para esta jornada.' : 'A avaliação está desligada nesta jornada e ainda não há respostas. Ative em “Pedir avaliação ao concluir” no editor.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 p-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
                      <Kpi icon="reviews" label="Avaliações" value={fmt(dados.feedback.total)} sub={dados.feedback.habilitado ? undefined : 'Coleta desligada hoje'} />
                      {dados.feedback.por_valor.map(item => (
                        <Kpi key={item.valor} icon={item.valor === 'nao_ajudou' ? 'sentiment_dissatisfied' : item.valor === 'ajudou' ? 'sentiment_satisfied' : 'sentiment_very_satisfied'} label={item.rotulo} value={fmt(item.total)} />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-2xl border border-outline-variant/30">
                <div className="px-4 py-3 border-b border-outline-variant/30">
                  <h4 className="text-title-md font-bold text-on-surface">Por pacote</h4>
                </div>
                {dados.pacotes.length === 0 && !dados.pacotes_removidos ? (
                  <p className="p-4 text-body-md text-on-surface-variant">Esta jornada ainda não tem pacotes.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] text-left text-body-md">
                      <thead>
                        <tr className="border-b border-outline-variant/30 text-on-surface-variant">
                          <th className="px-4 py-2 font-semibold">Pacote</th>
                          <th className="px-4 py-2 text-right font-semibold">Iniciaram</th>
                          <th className="px-4 py-2 text-right font-semibold">Concluíram</th>
                          <th className="px-4 py-2 text-right font-semibold">Ainda não concluíram</th>
                          <th className="px-4 py-2 text-right font-semibold">Taxa</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dados.pacotes.map(p => (
                          <tr key={p.bloco_id} className="border-b border-outline-variant/30 last:border-0">
                            <td className="px-4 py-2 text-on-surface">
                              {p.titulo}
                              {!p.ativo && <span className="ml-2 text-label-md text-on-surface-variant">(inativo)</span>}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(p.iniciaram)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(p.concluiram)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(p.ainda_nao_concluiram)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmtTaxa(p.taxa_conclusao)}</td>
                          </tr>
                        ))}
                        {dados.pacotes_removidos && (
                          <tr className="text-on-surface-variant">
                            <td className="px-4 py-2">Pacotes removidos (histórico)</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(dados.pacotes_removidos.iniciaram)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(dados.pacotes_removidos.concluiram)}</td>
                            <td className="px-4 py-2 text-right tabular-nums">{fmt(dados.pacotes_removidos.ainda_nao_concluiram)}</td>
                            <td className="px-4 py-2 text-right">—</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="px-4 py-3 border-t border-outline-variant/30 text-label-md text-on-surface-variant">
                  “Concluíram” = todos os usuários que concluíram o pacote. “Ainda não concluíram” = iniciaram e não concluíram (não significa abandono).
                  “Taxa” considera só quem iniciou e concluiu ÷ iniciaram; por isso pode diferir de Concluíram ÷ Iniciaram quando há conclusão sem início registrado.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
