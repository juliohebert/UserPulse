import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { LoadingSpinner } from '../ui/EmptyState'
import { raizVaiParaApresentacao } from '../../utils/dominioPublico'

// Envolve o grupo de rotas do painel (ver App.tsx) — nunca as rotas públicas
// (apresentacao, login). Sem sessão válida, redireciona pra /login guardando
// a rota original em location.state.from, pra Login.tsx voltar pra lá depois.
export function RequireAuth() {
  const { user, loading, saiu } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner />
      </div>
    )
  }

  if (!user) {
    // Saída explícita: sempre /login, sem `from`. Único ponto que navega (Sidebar e Topbar só chamam logout()).
    if (saiu) return <Navigate to="/login" replace />
    // DOM-01: na raiz do domínio próprio, o visitante vê a apresentação em vez do login.
    if (raizVaiParaApresentacao(window.location.hostname, location.pathname, false)) {
      return <Navigate to="/apresentacao" replace />
    }
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return <Outlet />
}
