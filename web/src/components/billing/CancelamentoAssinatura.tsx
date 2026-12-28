import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { post, HttpError } from '../../services/api'
import type { CancelamentoResposta } from '../../types'
import { Button } from '../ui/Button'
import { formatDateCivil } from '../../utils/campanha'

// PGT-03B — cancelamento voluntário em "Minha Assinatura". A tela só mostra o
// que o backend comprovou: nada é "cancelado" sem situacao === 'confirmado', e
// verificar de novo nunca cria cobrança.

const card = 'w-full bg-surface p-6 rounded-3xl border border-outline-variant'
const linkSuporte = 'inline-flex min-h-10 items-center justify-center text-label-md font-bold text-primary underline'

function mensagemDeErro(e: unknown): string {
  return e instanceof HttpError && e.daApi
    ? e.message
    : 'Não recebemos a resposta. O pedido pode ter sido registrado: confira a situação nesta tela.'
}

interface Props {
  cancelamento: CancelamentoResposta | null
  indisponivel: string | null
  acessoAte: string | null
  /** Recarrega a situação do servidor, sem trocar a tela por spinner. */
  atualizar: () => Promise<unknown>
}

export function CancelamentoAssinatura({ cancelamento, indisponivel, acessoAte, atualizar }: Props) {
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [resposta, setResposta] = useState<CancelamentoResposta | null>(null)
  const tituloConfirmacao = useRef<HTMLHeadingElement>(null)
  const botaoCancelar = useRef<HTMLButtonElement>(null)
  const devolverFoco = useRef(false)
  const titulo = useRef<HTMLHeadingElement>(null)
  const focarResultado = useRef(false)

  // O botão acionado some ou é desabilitado: o foco vai ao título com o resultado.
  useEffect(() => {
    if (!enviando && focarResultado.current) { focarResultado.current = false; titulo.current?.focus() }
  }, [enviando])

  // Teclado: o foco entra na confirmação e volta ao botão ao desistir.
  useEffect(() => {
    if (confirmando) tituloConfirmacao.current?.focus()
    else if (devolverFoco.current) { devolverFoco.current = false; botaoCancelar.current?.focus() }
  }, [confirmando])

  const desistir = () => { devolverFoco.current = true; setConfirmando(false) }

  const enviar = async (rota: string, corpo: unknown) => {
    setEnviando(true)
    setErro(null)
    try {
      setResposta(await post<CancelamentoResposta>(rota, corpo))
    } catch (e) {
      setErro(mensagemDeErro(e))
    } finally {
      await atualizar()
      setConfirmando(false)
      focarResultado.current = true
      setEnviando(false)
    }
  }

  const data = formatDateCivil(cancelamento?.acessoAte ?? acessoAte)
  const aviso = erro && (
    <p role="alert" className="mt-3 p-3 bg-error-container text-on-error-container rounded-xl text-body-md">{erro}</p>
  )

  if (cancelamento) {
    const confirmado = cancelamento.situacao === 'confirmado'
    return (
      <section className={card} aria-labelledby="titulo-cancelamento">
        <h3 id="titulo-cancelamento" ref={titulo} tabIndex={-1} className="text-title-md font-bold text-on-surface">
          {confirmado ? 'Assinatura cancelada' : 'Cancelamento ainda não confirmado'}
        </h3>
        {(cancelamento.acessoAte ?? acessoAte) && (
          <p className="text-body-lg text-on-surface mt-2">
            {confirmado ? 'Seu período pago vai até ' : 'Período já pago até '}
            <strong>{data}</strong>{confirmado ? ', com acesso até o fim desse dia.' : '.'}
          </p>
        )}
        <p role="status" aria-live="polite" className="text-body-md text-on-surface-variant mt-2">{cancelamento.mensagem}</p>
        {confirmado ? (
          <p className="text-body-md text-on-surface-variant mt-2">
            Débitos de períodos anteriores continuam devidos. Para pedir reembolso ou voltar a assinar, fale com o suporte.
          </p>
        ) : cancelamento.referencia && (
          <p className="text-[12px] text-on-surface-variant mt-2">Pedido {cancelamento.referencia}.</p>
        )}
        {aviso}
        <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-3">
          {!confirmado && (
            <Button size="sm" fullWidthMobile disabled={enviando} aria-busy={enviando}
              onClick={() => enviar('/billing/cancelamento/verificar', {})}>
              {enviando ? 'Verificando…' : 'Verificar novamente'}
            </Button>
          )}
          <Link to="/suporte" className={linkSuporte}>Falar com o suporte</Link>
        </div>
      </section>
    )
  }

  if (indisponivel) {
    return (
      <section className={card} aria-labelledby="titulo-cancelamento">
        <h3 id="titulo-cancelamento" ref={titulo} tabIndex={-1} className="text-title-md font-bold text-on-surface">Cancelar assinatura</h3>
        <p className="text-body-md text-on-surface-variant mt-2">{indisponivel}</p>
        {aviso}
        <Link to="/suporte" className={linkSuporte}>Falar com o suporte</Link>
      </section>
    )
  }

  return (
    <section className={card} aria-labelledby="titulo-cancelamento">
      <h3 id="titulo-cancelamento" ref={titulo} tabIndex={-1} className="text-title-md font-bold text-on-surface">Cancelar assinatura</h3>
      <p className="text-body-md text-on-surface-variant mt-2">
        A renovação é interrompida e você continua com acesso até <strong className="text-on-surface">{data}</strong>, o fim do período já pago.
      </p>
      {aviso}
      {erro && <Link to="/suporte" className={linkSuporte}>Falar com o suporte</Link>}
      {/* resposta sem pendência: o backend desistiu sem alterar nada. */}
      {!erro && resposta?.situacao === 'nenhum' && (
        <p role="status" className="mt-3 text-body-md text-on-surface">{resposta.mensagem}</p>
      )}
      {!confirmando ? (
        <button
          ref={botaoCancelar} type="button" onClick={() => { setErro(null); setConfirmando(true) }}
          className="mt-3 inline-flex min-h-10 w-full sm:w-auto items-center justify-center rounded-full border-2 border-error px-5 py-2.5 text-label-md font-bold text-error"
        >
          Cancelar assinatura
        </button>
      ) : (
        <div
          role="group" aria-labelledby="titulo-confirmacao"
          onKeyDown={e => { if (e.key === 'Escape' && !enviando) desistir() }}
          className="mt-4 rounded-2xl border border-error/40 p-4"
        >
          <h4 id="titulo-confirmacao" ref={tituloConfirmacao} tabIndex={-1} className="text-title-md font-bold text-on-surface">
            Confirmar o cancelamento?
          </h4>
          <ul className="list-disc pl-5 mt-2 space-y-1 text-body-md text-on-surface-variant">
            <li>Acesso mantido até <strong className="text-on-surface">{data}</strong>.</li>
            <li>Cobranças de renovação ainda não vencidas são canceladas.</li>
            <li>Débitos de períodos anteriores continuam devidos e podem ser pagos em Cobranças em aberto.</li>
            <li>Reembolso não é automático: peça ao suporte.</li>
          </ul>
          <div className="mt-4 flex flex-col-reverse sm:flex-row gap-3">
            <Button variant="ghost" fullWidthMobile onClick={desistir} disabled={enviando}>Manter assinatura</Button>
            <Button variant="danger" fullWidthMobile disabled={enviando} aria-busy={enviando}
              onClick={() => enviar('/billing/cancelamento', { confirmar: true })}>
              {enviando ? 'Cancelando…' : 'Sim, cancelar assinatura'}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
