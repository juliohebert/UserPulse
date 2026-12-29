import type { TenantAdminItem } from '../types'

export type Situacao = 'trial_ativo' | 'trial_vencido' | 'licenca_ativa' | 'licenca_vencida' | 'suspenso' | 'cancelado'

// Estado comercial derivado (status + datas) — complementar ao filtro de
// Status (valor bruto do enum). TRIAL usa trial_fim; ACTIVE usa licenca_fim;
// EXPIRED representa trial OU licença vencida (licenca_fim preenchido decide
// qual); SUSPENDED/CANCELED vêm direto do status, sem olhar data nenhuma.
// Datas ausentes nunca contam como "vencido" (sem trial_fim/licenca_fim
// definido = ainda sem prazo pra vencer).
export function classificarSituacao(tenant: Pick<TenantAdminItem, 'status' | 'trial_fim' | 'licenca_fim'>): Situacao {
  if (tenant.status === 'SUSPENDED') return 'suspenso'
  if (tenant.status === 'CANCELED') return 'cancelado'

  const venceu = (data: string | null) => data != null && new Date(data).getTime() < Date.now()

  if (tenant.status === 'TRIAL') return venceu(tenant.trial_fim) ? 'trial_vencido' : 'trial_ativo'
  if (tenant.status === 'ACTIVE') return venceu(tenant.licenca_fim) ? 'licenca_vencida' : 'licenca_ativa'
  // EXPIRED
  return tenant.licenca_fim ? 'licenca_vencida' : 'trial_vencido'
}

// Datas do resumo da lista: dados gravados, não previsão de quando o acesso
// termina (tolerância e cancelamento são decididos no backend). Suspenso e
// cancelado não exibem nenhuma no resumo; ficam só no detalhe.
export function prazosRelevantes(
  tenant: Pick<TenantAdminItem, 'status' | 'trial_fim' | 'licenca_fim' | 'proxima_cobranca'>,
): { rotulo: string; data: string }[] {
  const situacao = classificarSituacao(tenant)
  if (situacao === 'suspenso' || situacao === 'cancelado') return []
  const prazos: { rotulo: string; data: string | null }[] = []
  if (situacao === 'trial_ativo' || situacao === 'trial_vencido') prazos.push({ rotulo: 'Teste até', data: tenant.trial_fim })
  if (situacao === 'licenca_ativa' || situacao === 'licenca_vencida') prazos.push({ rotulo: 'Licença até', data: tenant.licenca_fim })
  prazos.push({ rotulo: 'Próxima cobrança', data: tenant.proxima_cobranca })
  return prazos.filter((p): p is { rotulo: string; data: string } => p.data != null)
}
