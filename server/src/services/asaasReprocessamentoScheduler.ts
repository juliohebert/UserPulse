import { reprocessarEventosAsaasPendentes } from './asaasClient'

// Mesmo padrão de downgradeScheduler.ts: setInterval interno, roda no boot,
// sem sobreposição dentro do processo. Entre réplicas, a repetição é segura
// (ver reprocessarEventosAsaasPendentes).
const INTERVALO_MS = 60 * 1000

let executando = false

function executarUmaVez(): void {
  if (executando) return
  executando = true
  reprocessarEventosAsaasPendentes()
    .catch(err => console.error('[asaas-reprocessamento] Erro ao buscar eventos pendentes:', err))
    .finally(() => { executando = false })
}

export function iniciarReprocessamentoAsaas(): void {
  executarUmaVez()
  setInterval(executarUmaVez, INTERVALO_MS)
}
