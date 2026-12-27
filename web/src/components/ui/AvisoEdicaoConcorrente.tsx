import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'

interface AvisoEdicaoConcorrenteProps {
  mensagem: string
  // Rota do mesmo editor: a nova aba lê a versão salva sem tocar no rascunho desta.
  // Ausente quando não há rota por item: a comparação é pela lista da própria tela.
  urlVersaoAtual?: string
  // Substitui a orientação de comparação quando a tela não tem link nem lista visível.
  orientacao?: string
  // Relê e substitui o rascunho. Se rejeitar, o rascunho fica como está e o diálogo permite tentar de novo.
  onRecarregar: () => Promise<void>
}

// Conflito de edição (CONS-02): não há sobrescrever nem merge.
export function AvisoEdicaoConcorrente({ mensagem, urlVersaoAtual, orientacao, onRecarregar }: AvisoEdicaoConcorrenteProps) {
  const [confirmando, setConfirmando] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const avisoRef = useRef<HTMLDivElement>(null)

  // O save pode ter partido de um campo lá embaixo (Enter): leva foco e rolagem ao aviso.
  useEffect(() => { avisoRef.current?.focus() }, [])

  const fechar = () => {
    setConfirmando(false)
    setErro(null)
    avisoRef.current?.focus()
  }

  const recarregar = async () => {
    setCarregando(true)
    setErro(null)
    try {
      await onRecarregar() // sucesso: o pai remove este aviso
    } catch {
      setErro('Não foi possível carregar a versão atual. Seu rascunho continua aqui. Tente novamente.')
    } finally {
      setCarregando(false)
    }
  }

  return (
    <>
    <div ref={avisoRef} tabIndex={-1} role="alert" className="mb-5 rounded-2xl bg-error-container p-4 text-on-error-container">
      <p className="flex items-start gap-2 text-body-md font-bold"><span aria-hidden="true" className="material-symbols-outlined text-[18px]">sync_problem</span>{mensagem}</p>
      <p className="mt-1 text-body-md">Seu rascunho continua na tela, mas não pode ser salvo sobre a versão nova. {orientacao ?? (urlVersaoAtual
        ? 'Compare em outra aba ou descarte e recarregue.'
        : 'Compare com a lista abaixo (ajuste o filtro se necessário) ou descarte e recarregue.')}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {urlVersaoAtual && (
          <Link to={urlVersaoAtual} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-[#0a1317] bg-surface px-5 py-2.5 text-label-md font-bold text-[#0a1317]">
            Abrir versão atual em nova aba
          </Link>
        )}
        <Button type="button" variant="danger" className="min-h-11" onClick={() => setConfirmando(true)}>Descartar e recarregar</Button>
      </div>
    </div>
    {/* Fora do role="alert" para o diálogo não ser reanunciado como parte do aviso. */}
    {confirmando && (
      <ConfirmDialog
        title="Descartar seu rascunho?"
        description="As alterações não salvas serão substituídas pela versão atual. Isso não pode ser desfeito."
        confirmLabel="Descartar e recarregar"
        cancelLabel="Manter rascunho"
        variant="warning"
        loading={carregando}
        erro={erro}
        onCancel={fechar}
        onConfirm={recarregar}
      />
    )}
    </>
  )
}
