import { useState } from 'react'
import type { ReactNode } from 'react'

export function OpcoesAvancadas({ resumo, abrirSe, children }: { resumo: string; abrirSe: boolean; children: ReactNode }) {
  // Decidido só na montagem: voltar um valor ao padrão não fecha o bloco durante a edição.
  const [abrirInicial] = useState(abrirSe)
  return (
    <details open={abrirInicial} className="rounded-2xl border border-outline-variant p-3">
      <summary className="min-h-11 cursor-pointer">
        <span className="text-body-md font-bold text-on-surface">Opções avançadas</span>
        <span className="block text-label-md text-on-surface-variant">{resumo}</span>
      </summary>
      <div className="mt-2 space-y-4">{children}</div>
    </details>
  )
}
