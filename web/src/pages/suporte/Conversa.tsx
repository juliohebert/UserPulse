import { useState, type FormEvent } from 'react'
import { post } from '../../services/api'
import type { EventoChamado } from '../../types'
import { Button } from '../../components/ui/Button'
import { useProtecaoSaida } from '../../hooks/useProtecaoSaida'
import { criarEnvio, descreverMudanca, TEXTO_MAX, type FalhaEnvio, type Sincronia } from '../../utils/suporte'
import { Aviso, CAMPO_CLS, CARD_CLS, dataHora, useVivo } from './comum'

/** Histórico em ordem cronológica (a API devolve o mais recente primeiro). Texto puro: nunca HTML. */
export function Historico({ eventos, temAnteriores, carregando, onAnteriores }: {
  eventos: EventoChamado[]; temAnteriores: boolean; carregando: boolean; onAnteriores: () => void
}) {
  return (
    <section aria-label="Histórico do chamado" className="space-y-3">
      {temAnteriores && (
        <Button variant="ghost" onClick={onAnteriores} disabled={carregando} fullWidthMobile>Carregar anteriores</Button>
      )}
      <ol className="space-y-3">
        {[...eventos].reverse().map(e => {
          const autor = typeof e.autor === 'string' ? e.autor : `${e.autor.nome} (${e.lado === 'SAAS' ? 'equipe' : 'cliente'})`
          return e.tipo === 'MENSAGEM' ? (
            <li key={e.id} className={`${CARD_CLS} ${e.lado === 'SAAS' ? 'border-primary/40' : ''}`}>
              <p className="text-label-md text-on-surface-variant break-words">
                <span className="font-bold text-on-surface">{autor}</span> · <time dateTime={e.criado_em}>{dataHora(e.criado_em)}</time>
              </p>
              <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-body-md text-on-surface">{e.texto}</p>
            </li>
          ) : (
            <li key={e.id} className="px-2 text-label-md text-on-surface-variant break-words">
              {descreverMudanca(e.tipo, e.de, e.para)} · {autor} · {dataHora(e.criado_em)}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** `carimbo` só para o atendente (CAS). Após sucesso ou conflito o histórico é relido; nada é reenviado sozinho. */
export function Resposta({ caminho, carimbo, sincronia }: {
  caminho: string; carimbo?: string; sincronia: Sincronia
}) {
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [falha, setFalha] = useState<FalhaEnvio | null>(null)
  const [enviada, setEnviada] = useState(false)
  const [envio] = useState(() => criarEnvio())
  const vivo = useVivo()
  useProtecaoSaida(texto.trim() !== '', enviando)

  const bloqueado = sincronia.ocupado || sincronia.desatualizado

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    const limpo = texto.trim()
    if (!limpo || bloqueado) return
    // O botão segue travado até a releitura, para o próximo envio usar o carimbo atual.
    await sincronia.escrever(
      () => {
        setEnviando(true)
        setFalha(null)
        setEnviada(false)
        return envio.enviar(chave_criacao =>
          post(`${caminho}/mensagens`, { texto: limpo, chave_criacao, ...(carimbo ? { atualizado_em: carimbo } : {}) }))
      },
      r => {
        if (!r || !vivo.current) return false
        if (r.ok) {
          setTexto('')
          setEnviada(true)
          return true
        }
        setFalha(r.falha)
        return r.falha.tipo === 'edicao' || r.falha.tipo === 'chave'
      },
    )
    if (vivo.current) setEnviando(false)
  }

  return (
    <form onSubmit={enviar} className={`${CARD_CLS} space-y-3`}>
      <label className="block text-label-md font-bold text-on-surface">
        Sua resposta
        <textarea
          className={CAMPO_CLS}
          rows={5}
          maxLength={TEXTO_MAX}
          required
          value={texto}
          disabled={enviando}
          onChange={e => { setTexto(e.target.value); setEnviada(false) }}
        />
      </label>
      {falha && <Aviso>{falha.mensagem}</Aviso>}
      <p role="status" className="text-body-md text-on-surface-variant">{enviada ? 'Resposta enviada.' : ''}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        {falha?.tipo === 'chave' && (
          <Button type="button" variant="ghost" fullWidthMobile onClick={() => { envio.descartarChave(); setFalha(null) }}>
            Já conferi, enviar como nova
          </Button>
        )}
        <Button type="submit" fullWidthMobile disabled={bloqueado || !texto.trim() || falha?.tipo === 'chave'}>
          {enviando ? 'Enviando…' : 'Enviar resposta'}
        </Button>
      </div>
    </form>
  )
}
