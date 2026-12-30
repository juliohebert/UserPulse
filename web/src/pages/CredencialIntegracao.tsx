import { useCallback, useEffect, useState } from 'react'
import { del, get, post } from '../services/api'
import { Button } from '../components/ui/Button'

// REG-06 — credencial do backend do host (e-mail da régua). O segredo só existe na resposta da geração.
// Some por completo com o recurso desligado e sem credencial.
interface Situacao { habilitado: boolean; envio_disponivel: boolean; integrado: boolean; criada_em: string | null }

export function CredencialIntegracao({ sistemaId }: { sistemaId: string }) {
  const rota = `/sistemas/${sistemaId}/credencial-integracao`
  const [situacao, setSituacao] = useState<Situacao | null>(null)
  const [segredo, setSegredo] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState<'gerar' | 'revogar' | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    try {
      setSituacao(await get<Situacao>(rota))
    } catch {
      setErro('Não foi possível consultar a credencial de integração.')
    }
  }, [rota])
  useEffect(() => { void carregar() }, [carregar])

  const executar = async (acao: 'gerar' | 'revogar') => {
    setOcupado(true)
    setErro(null)
    setSegredo(null)
    try {
      if (acao === 'gerar') setSegredo((await post<{ segredo: string }>(rota, {})).segredo)
      else await del(rota)
    } catch {
      setErro(acao === 'gerar' ? 'Não foi possível gerar a credencial.' : 'Não foi possível confirmar a revogação.')
    }
    setConfirmando(null)
    await carregar() // o estado exibido é sempre o do servidor
    setOcupado(false)
  }

  if (!situacao) return erro ? <p role="alert" className="text-label-sm text-error">{erro}</p> : null
  const { habilitado, envio_disponivel, integrado, criada_em } = situacao
  if (!habilitado && !criada_em) return null

  return (
    <section aria-label="E-mail da régua" className="min-w-0 space-y-2 rounded-xl border border-outline-variant p-4">
      <h4 className="text-label-md font-bold text-on-surface">E-mail da régua (integração do servidor)</h4>
      <p className="text-label-sm text-on-surface-variant">
        {criada_em ? `Credencial ativa, gerada em ${new Date(criada_em).toLocaleString('pt-BR')}.` : 'Nenhuma credencial ativa.'}{' '}
        {!envio_disponivel ? 'Envio de e-mail indisponível neste ambiente.'
          : integrado ? 'Integração confirmada: regras de e-mail deste sistema podem ser ativadas.'
            : 'Aguardando a primeira atestação de contato do seu servidor para liberar regras de e-mail.'}
      </p>
      {segredo && (
        <div className="space-y-1">
          <p className="text-label-sm text-on-surface">Copie agora: o segredo não será mostrado de novo. Use somente no servidor do seu sistema.</p>
          <input readOnly value={segredo} aria-label="Segredo da credencial" onFocus={e => e.target.select()} className="h-11 w-full rounded-lg border border-outline-variant bg-surface px-3 font-mono text-label-sm text-on-surface" />
        </div>
      )}
      {erro && <p role="alert" className="text-label-sm text-error">{erro}</p>}
      {confirmando && (
        <p role="status" className="text-label-sm text-on-surface">
          {confirmando === 'revogar' ? 'A integração para de funcionar e contatos já atestados deixam de receber.' : 'A credencial atual deixa de valer na hora, junto com os contatos atestados por ela.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {confirmando ? (
          <>
            <Button type="button" variant="gradient" disabled={ocupado} onClick={() => void executar(confirmando)}>
              {ocupado ? 'Aguarde...' : confirmando === 'revogar' ? 'Confirmar revogação' : 'Confirmar substituição'}
            </Button>
            <Button type="button" variant="ghost" disabled={ocupado} onClick={() => setConfirmando(null)}>Cancelar</Button>
          </>
        ) : (
          <>
            {habilitado && (
              <Button type="button" variant="ghost" disabled={ocupado} onClick={() => criada_em ? setConfirmando('gerar') : void executar('gerar')}>
                {criada_em ? 'Gerar nova' : 'Gerar credencial'}
              </Button>
            )}
            {criada_em && <Button type="button" variant="ghost" disabled={ocupado} onClick={() => setConfirmando('revogar')}>Revogar</Button>}
          </>
        )}
      </div>
    </section>
  )
}
