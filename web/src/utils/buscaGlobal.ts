import type { AdminUser, ModuloPainel } from '../types'
import { podeGerenciarModulo, podeVisualizarModulo } from './permissions'

// Regras da busca global da Topbar. Só UX: o backend continua validando RBAC e tenant em cada GET.
export type TipoBusca = 'campanha' | 'tour' | 'jornada'

const MODULO_BUSCA: Record<TipoBusca, ModuloPainel> = { campanha: 'CAMPANHAS', tour: 'TOURS', jornada: 'JORNADAS' }

export function tiposBusca(user: AdminUser | null | undefined): TipoBusca[] {
  return (Object.keys(MODULO_BUSCA) as TipoBusca[]).filter(t => podeVisualizarModulo(user, MODULO_BUSCA[t]))
}

// Muda quando muda usuário, tenant, módulo visível ou nível (visualizar/gerenciar).
export function chaveAcessoBusca(user: AdminUser | null | undefined): string {
  const niveis = tiposBusca(user).map(t => `${t}=${podeGerenciarModulo(user, MODULO_BUSCA[t]) ? 'G' : 'V'}`)
  return `${user?.id ?? ''}:${user?.tenant.id ?? ''}:${niveis.join(',')}`
}

export function destinoBusca(user: AdminUser | null | undefined, tipo: TipoBusca, id: string): string {
  if (tipo === 'campanha') return `/campanhas/${id}/dashboard`
  if (tipo === 'tour') return `/tours/${id}/dashboard`
  return `/jornadas/${id}/${podeGerenciarModulo(user, 'JORNADAS') ? 'editar' : 'resultados'}`
}
