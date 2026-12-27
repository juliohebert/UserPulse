import { useEffect, useRef, useState } from 'react'
import { get, put } from '../../services/api'
import type { Sistema } from '../../types'
import { Button } from '../../components/ui/Button'
import { Select } from '../../components/ui/Select'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { BOTAO_CENTRAL, corpoConfigCentral, formConfigCentral, medidaBotao, mesmaConfigCentral, recusaAjuda } from '../../utils/centralAjuda'
import type { FormConfigCentral, RetornoConfigCentral } from '../../utils/centralAjuda'

// UX-AJUDA-04 — posição do botão flutuante e modo das abas de um sistema. A permissão é decidida por quem renderiza
// (mesma do opt-in) e pelo backend. A prévia é um esquema; não carrega o widget.

const CONFLITO = 'Esta configuração foi alterada por outra pessoa ou em outra aba.'
const INCERTO = 'Não foi possível confirmar se a configuração foi salva. Confira o resultado antes de salvar novamente.'
const campo = 'w-full rounded-xl border border-outline-variant bg-surface-bright px-3 py-2 text-body-md focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

interface Props {
  sistema: Sistema
  bloqueado: boolean // outra ação/leitura da tela em andamento
  onSalvo: (retorno: RetornoConfigCentral) => void
  onRecarregado: (sistema: Sistema) => void
  onEstado: (estado: { sujo: boolean; ocupado: boolean }) => void
}

export function ConfigBotaoCentral({ sistema, bloqueado, onSalvo, onRecarregado, onEstado }: Props) {
  const [base, setBase] = useState(() => ({ form: formConfigCentral(sistema), token: sistema.atualizado_em }))
  const [form, setForm] = useState(base.form)
  const [ocupado, setOcupado] = useState(false)
  const [incerto, setIncerto] = useState(false)
  const [conflito, setConflito] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const emAcao = useRef(false)
  const alterado = !mesmaConfigCentral(form, base.form)
  const sujo = alterado || incerto || conflito !== null
  const travado = ocupado || incerto || conflito !== null

  useEffect(() => { onEstado({ sujo, ocupado }) }, [sujo, ocupado, onEstado])
  useEffect(() => () => onEstado({ sujo: false, ocupado: false }), [onEstado])

  const adotar = (s: Partial<Sistema> & { atualizado_em: string }) => {
    const atual = formConfigCentral(s)
    setBase({ form: atual, token: s.atualizado_em }); setForm(atual); setIncerto(false); setConflito(null)
  }

  // A lista pode mudar por outra ação da tela (opt-in, releitura). Mesmos valores: só o carimbo novo. Valores diferentes
  // com rascunho: conflito, nunca sobrescreve.
  useEffect(() => {
    if (incerto || conflito) return
    const doServidor = formConfigCentral(sistema)
    if (mesmaConfigCentral(doServidor, base.form)) {
      if (sistema.atualizado_em !== base.token) setBase({ form: base.form, token: sistema.atualizado_em })
    } else if (!alterado) adotar(sistema)
    else setConflito(CONFLITO)
    // Só reage a mudanças vindas de fora; o rascunho local não dispara a sincronização.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sistema])

  const editar = (parte: Partial<FormConfigCentral>) => { setAviso(null); setForm(f => ({ ...f, ...parte })) }

  const reler = async (): Promise<Sistema> => {
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const atual = (await get<Sistema[]>('/sistemas', { signal: controller.signal })).find(s => s.id === sistema.id)
      if (!atual?.atualizado_em) throw new Error('Resposta inválida.')
      return atual
    } finally { window.clearTimeout(limite) }
  }

  const salvar = async () => {
    if (emAcao.current || bloqueado || travado) return
    const r = corpoConfigCentral(form)
    if ('erro' in r) { setAviso({ tipo: 'erro', texto: r.erro }); return }
    emAcao.current = true; setOcupado(true); setAviso(null)
    try {
      const retorno = await put<RetornoConfigCentral>(`/ajuda/sistemas/${sistema.id}/central-config`, { ...r.valor, atualizado_em: base.token })
      onSalvo(retorno); adotar(retorno)
      setAviso({ tipo: 'sucesso', texto: 'Configuração salva.' })
    } catch (e) {
      const recusa = recusaAjuda(e)
      if (ehEdicaoConcorrente(e)) setConflito(recusa ?? CONFLITO)
      else if (recusa) setAviso({ tipo: 'erro', texto: recusa })
      else { setIncerto(true); setAviso({ tipo: 'erro', texto: INCERTO }) }
    } finally { emAcao.current = false; setOcupado(false) }
  }

  // Só leitura, sob clique: nunca reenvia.
  const conferir = async () => {
    if (emAcao.current) return
    emAcao.current = true; setOcupado(true)
    try {
      const atual = await reler()
      const doServidor = formConfigCentral(atual)
      onRecarregado(atual)
      if (mesmaConfigCentral(doServidor, form)) {
        adotar(atual); setAviso({ tipo: 'sucesso', texto: 'Conferido no servidor: a configuração está salva.' })
      } else if (mesmaConfigCentral(doServidor, base.form)) {
        setBase({ form: base.form, token: atual.atualizado_em }); setIncerto(false)
        setAviso({ tipo: 'erro', texto: 'O servidor mantém a configuração anterior. Seu rascunho continua aqui; salve novamente se quiser.' })
      } else {
        setIncerto(false); setConflito(CONFLITO); setAviso(null)
      }
    } catch (e) {
      setAviso({ tipo: 'erro', texto: `Não foi possível conferir. ${recusaAjuda(e) ?? 'Tente novamente.'}` })
    } finally { emAcao.current = false; setOcupado(false) }
  }

  const recarregar = async () => {
    const atual = await reler() // falha sobe para o diálogo; o rascunho fica
    onRecarregado(atual); adotar(atual); setAviso(null)
  }

  const esquerda = form.posicao === 'esquerda'
  const inferior = medidaBotao('inferior', form.inferior) ?? BOTAO_CENTRAL.inferior.padrao
  const lateral = medidaBotao('lateral', form.lateral) ?? BOTAO_CENTRAL.lateral.padrao
  // Esquema de uma tela de 360 × 640 px.
  const estiloBotao = { bottom: `${(inferior / 640) * 100}%`, [esquerda ? 'left' : 'right']: `${(lateral / 360) * 100}%` }

  return (
    <div className="border-b border-outline-variant/30 p-5">
      <h4 className="text-body-md font-bold text-on-surface">Botão de ajuda no widget</h4>
      <p className="text-label-md text-on-surface-variant">
        Vale para a Central ativa em sites integrados. Se o site usa <code>help_selector</code> (botão no cabeçalho dele), a posição não se aplica.
      </p>
      {conflito && <div className="mt-3"><AvisoEdicaoConcorrente mensagem={conflito} orientacao="Descarte o rascunho para ver a configuração atual." onRecarregar={recarregar} /></div>}

      <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_180px]">
        <fieldset disabled={travado} className="grid min-w-0 gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <span className="mb-1 block text-label-md font-bold text-on-surface-variant">Lado da tela</span>
              <Select ariaLabel="Lado da tela" value={form.posicao} disabled={travado}
                options={[{ value: 'direita', label: 'Direita' }, { value: 'esquerda', label: 'Esquerda' }]}
                onChange={v => editar({ posicao: v === 'esquerda' ? 'esquerda' : 'direita' })} />
            </div>
            {(['inferior', 'lateral'] as const).map(nome => (
              <label key={nome} className="block">
                <span className="mb-1 block text-label-md font-bold text-on-surface-variant">
                  Distância da {nome === 'inferior' ? 'base' : 'lateral'} (px)
                </span>
                <input type="number" inputMode="numeric" step={1} min={BOTAO_CENTRAL[nome].min} max={BOTAO_CENTRAL[nome].max}
                  className={campo} value={form[nome]} aria-invalid={medidaBotao(nome, form[nome]) === null}
                  onChange={e => editar(nome === 'inferior' ? { inferior: e.target.value } : { lateral: e.target.value })} />
                <span className="text-label-sm text-outline">De {BOTAO_CENTRAL[nome].min} a {BOTAO_CENTRAL[nome].max}. Padrão {BOTAO_CENTRAL[nome].padrao}.</span>
              </label>
            ))}
          </div>

          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-label-md font-bold text-on-surface-variant">Abas da Central</legend>
            {[
              { valor: false, rotulo: 'Mostrar todas as abas' },
              { valor: true, rotulo: 'Mostrar apenas as abas com conteúdo' },
            ].map(o => (
              <label key={String(o.valor)} className="flex items-center gap-2 text-body-md text-on-surface">
                <input type="radio" name={`abas-${sistema.id}`} checked={form.abasComConteudo === o.valor} onChange={() => editar({ abasComConteudo: o.valor })} />
                {o.rotulo}
              </label>
            ))}
            <p className="text-label-sm text-outline">Ao filtrar, as três seções são consultadas quando a pessoa abre a Ajuda. Seção que falhar ao carregar continua visível, com opção de tentar novamente.</p>
          </fieldset>
        </fieldset>

        <div role="img" aria-label={`Prévia: botão Ajuda no canto inferior ${esquerda ? 'esquerdo' : 'direito'}, a ${inferior} px da base e ${lateral} px da lateral.`}
          className="relative mx-auto aspect-[9/16] w-[180px] overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-low">
          <span aria-hidden="true" className="absolute inset-x-3 top-3 h-3 rounded bg-outline-variant/50" />
          <span aria-hidden="true" className="absolute inset-x-3 top-9 h-16 rounded bg-outline-variant/30" />
          <span aria-hidden="true" style={estiloBotao} className="absolute flex h-[22px] items-center gap-1 rounded-full bg-primary px-2 text-[10px] font-bold text-on-primary">
            <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0 fill-none stroke-current" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7v.5M12 17h.01" />
            </svg>Ajuda
          </span>
        </div>
      </div>

      <p className="mt-3 text-label-sm text-outline">
        O painel abre do mesmo lado do botão. Em telas pequenas o botão é mantido dentro da área visível. Se o widget não confirmar a Central a tempo, o botão aparece na posição padrão.
      </p>
      {aviso && (
        <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={`mt-3 rounded-xl p-2 text-label-md ${aviso.tipo === 'erro' ? 'bg-error-container text-on-error-container' : 'bg-tertiary/10 text-tertiary'}`}>{aviso.texto}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="md" variant="gradient" disabled={bloqueado || travado || !alterado} onClick={() => void salvar()}>{ocupado && !incerto ? 'Salvando…' : 'Salvar configuração'}</Button>
        <Button size="md" variant="ghost" disabled={travado}
          onClick={() => editar({ posicao: 'direita', inferior: String(BOTAO_CENTRAL.inferior.padrao), lateral: String(BOTAO_CENTRAL.lateral.padrao) })}>Usar posição padrão</Button>
        {incerto && <Button size="md" variant="secondary" disabled={ocupado} onClick={() => void conferir()}>{ocupado ? 'Conferindo…' : 'Conferir resultado'}</Button>}
      </div>
    </div>
  )
}
