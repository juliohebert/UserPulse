import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'

interface Props {
  // 'editando' = o usuário voltou ao formulário e a chave anterior segue valendo.
  estado: 'incerta' | 'editando' | 'conflito'
  mensagem: string | null
  enviando: boolean
  onRepetir: () => void
  // Destrava o formulário: em 'incerta' mantém a chave; em 'conflito' libera um cadastro novo.
  onLiberar: () => void
}

const TEXTOS = {
  incerta: {
    titulo: 'A criação não foi confirmada',
    corpo: 'A campanha pode ter sido criada. Repetir o mesmo envio não cria outra. O formulário fica bloqueado até você decidir. Se sair ou recarregar a página, este envio se perde: confira antes os rascunhos na lista.',
    liberar: 'Voltar a editar',
    pergunta: 'Se o envio anterior tiver sido gravado, o próximo será recusado em vez de criar outra campanha. Se sair desta tela e criar de novo, poderá haver duas.',
  },
  editando: {
    titulo: 'Há um envio anterior sem confirmação',
    corpo: 'Se ele tiver sido gravado, o próximo envio será recusado em vez de criar outra campanha. Se sair desta tela, confira antes os rascunhos na lista.',
    liberar: null,
    pergunta: '',
  },
  conflito: {
    titulo: 'Um envio anterior já foi gravado',
    corpo: 'Este conteúdo não foi salvo. Confira os rascunhos na lista e edite a campanha criada. Criar uma nova agora resultará em duas.',
    liberar: 'Liberar novo cadastro',
    pergunta: 'O próximo envio criará outra campanha, além da que já foi gravada.',
  },
}

export function AvisoCadastroPendente({ estado, mensagem, enviando, onRepetir, onLiberar }: Props) {
  const [confirmando, setConfirmando] = useState(false)
  const avisoRef = useRef<HTMLDivElement>(null)
  const textos = TEXTOS[estado]

  // O envio parte do rodapé do formulário: leva foco e rolagem ao aviso.
  useEffect(() => { if (!enviando && estado !== 'editando') avisoRef.current?.focus() }, [estado, enviando])

  return (
    <>
      <div ref={avisoRef} tabIndex={-1} role="alert" className="mx-auto w-full max-w-[1128px] rounded-2xl bg-error-container p-4 text-on-error-container">
        <p className="flex items-start gap-2 text-body-md font-bold"><span aria-hidden="true" className="material-symbols-outlined text-[18px]">sync_problem</span>{textos.titulo}</p>
        {mensagem && <p className="mt-1 text-body-md font-bold break-words">{mensagem}</p>}
        <p className="mt-1 text-body-md">{textos.corpo}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {estado === 'incerta' && (
            <Button type="button" variant="primary" className="min-h-11" disabled={enviando} onClick={onRepetir}>
              {enviando ? 'Enviando...' : 'Tentar o mesmo envio'}
            </Button>
          )}
          <Link to="/campanhas" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-full border-2 border-[#0a1317] bg-surface px-5 py-2.5 text-label-md font-bold text-[#0a1317]">
            Ver campanhas em nova aba
          </Link>
          {textos.liberar && (
            <Button type="button" variant="ghost" className="min-h-11" disabled={enviando} onClick={() => setConfirmando(true)}>{textos.liberar}</Button>
          )}
        </div>
      </div>
      {confirmando && textos.liberar && (
        <ConfirmDialog
          title={`${textos.liberar}?`}
          description={textos.pergunta}
          confirmLabel={textos.liberar}
          variant="warning"
          onCancel={() => setConfirmando(false)}
          onConfirm={() => { setConfirmando(false); onLiberar() }}
        />
      )}
    </>
  )
}
