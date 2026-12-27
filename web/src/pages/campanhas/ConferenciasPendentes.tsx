// Alvos de Desativar/Encerrar sem resultado conhecido: a conferência é só leitura.
export function ConferenciasPendentes({ incertas, conferindo, onConferir }: {
  incertas: Array<{ id: string; nome: string }>
  conferindo: boolean
  onConferir: (id: string) => void
}) {
  if (incertas.length === 0) return null
  return (
    <ul className="space-y-1">
      {incertas.map(({ id, nome }) => (
        <li key={id} className="flex flex-wrap items-center gap-2 text-body-md">
          <span className="min-w-0 break-words">Resultado não confirmado em "{nome}".</span>
          <button type="button" onClick={() => onConferir(id)} disabled={conferindo} className="font-bold text-primary underline disabled:opacity-50">
            {conferindo ? 'Conferindo...' : 'Conferir status'}
          </button>
        </li>
      ))}
    </ul>
  )
}
