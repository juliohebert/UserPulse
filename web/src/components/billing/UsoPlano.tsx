import { useEffect, useState } from 'react'
import { get } from '../../services/api'
import type { UsoPlanoResposta } from '../../types'
import { Button } from '../ui/Button'

const numero = (n: number) => n.toLocaleString('pt-BR')
const limite = (n: number | null) => (n == null ? 'sem limite' : numero(n))

// Painel somente informativo, com carregamento e erro próprios: nunca segura
// nem derruba o restante de Minha Assinatura.
export function UsoPlano() {
  const [uso, setUso] = useState<UsoPlanoResposta | null>(null)
  const [falhou, setFalhou] = useState(false)

  const carregar = () => {
    setFalhou(false)
    get<UsoPlanoResposta>('/billing/uso').then(setUso).catch(() => setFalhou(true))
  }

  useEffect(() => { carregar() }, [])

  return (
    <div className="w-full bg-surface p-6 rounded-3xl border border-outline-variant">
      <h3 className="text-title-md font-bold text-on-surface">Uso do plano</h3>
      {falhou ? (
        <div role="alert" className="mt-2 flex items-center gap-3 flex-wrap">
          <p className="text-body-md text-on-surface-variant">Não foi possível carregar o uso agora.</p>
          <Button size="sm" variant="ghost" onClick={carregar}>Tentar novamente</Button>
        </div>
      ) : !uso ? (
        <p role="status" className="mt-2 text-body-md text-on-surface-variant">Carregando uso…</p>
      ) : (
        <>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-3">
            <div>
              <dt className="text-label-sm text-on-surface-variant">
                Registros de eventos observados em {new Date(uso.periodo.inicio).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric', timeZone: 'UTC' })} (mês UTC)
              </dt>
              <dd className="text-title-md font-bold text-on-surface">{numero(uso.eventos.total)}</dd>
              <dd className="text-body-sm text-on-surface-variant">
                Campanhas {numero(uso.eventos.porOrigem.campanhas)} · Tours {numero(uso.eventos.porOrigem.tours)} · Jornadas {numero(uso.eventos.porOrigem.jornadas)} · Usuário {numero(uso.eventos.porOrigem.usuario)}
              </dd>
              <dd className="text-body-sm text-on-surface-variant">Limite configurado (referência): {limite(uso.eventos.limiteReferencia)}</dd>
            </div>
            <div>
              <dt className="text-label-sm text-on-surface-variant">Acessos em uso / capacidade</dt>
              <dd className="text-title-md font-bold text-on-surface">{numero(uso.usuarios.usados)} / {limite(uso.usuarios.limite)}</dd>
              <dd className="text-body-sm text-on-surface-variant">
                Usuários ativos: {numero(uso.usuarios.ativos)}. A capacidade inclui convites pendentes.
              </dd>
            </div>
            <div>
              <dt className="text-label-sm text-on-surface-variant">White label</dt>
              <dd className="text-title-md font-bold text-on-surface">{uso.whiteLabelPrevisto ? 'Previsto no plano' : 'Não previsto no plano'}</dd>
            </div>
          </dl>
          <p className="mt-3 text-body-sm text-on-surface-variant">
            Informativo: não representa consumo faturável, não gera cobrança nem bloqueio. Feedbacks não são contados à parte.
          </p>
        </>
      )}
    </div>
  )
}
