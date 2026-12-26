import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { get } from '../../services/api'
import type { McpDisponibilidade } from '../../types'

// Entrada para /configuracoes/integracao/mcp. Consulta a disponibilidade só quando a página que o contém é aberta;
// com o MCP indisponível (ou erro) não mostra nada.
export function LinkConexoesMcp({ className = '' }: { className?: string }) {
  const [disponivel, setDisponivel] = useState(false)

  useEffect(() => {
    let ativo = true
    get<McpDisponibilidade>('/mcp/disponibilidade')
      .then(d => { if (ativo) setDisponivel(d.disponivel) })
      .catch(() => {})
    return () => { ativo = false }
  }, [])

  if (!disponivel) return null
  return (
    <Link
      to="/configuracoes/integracao/mcp"
      className={`flex items-center gap-3 rounded-3xl border border-outline-variant bg-surface p-4 transition-colors hover:bg-surface-container-low ${className}`}
    >
      <span className="material-symbols-outlined text-[22px] text-primary">hub</span>
      <span className="min-w-0 flex-1">
        <span className="block text-body-md font-bold text-on-surface">Conexões MCP</span>
        <span className="block text-body-sm text-on-surface-variant">Conectar um cliente de IA e revogar acessos.</span>
      </span>
      <span className="material-symbols-outlined text-[20px] text-on-surface-variant">chevron_right</span>
    </Link>
  )
}
