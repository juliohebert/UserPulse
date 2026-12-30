import { enviarEmailsRegua, reguaEmailDisponivel, retomarEnfileiramentos } from '../lib/reguaEmail'

// REG-06B — mesmo padrão dos schedulers existentes (setInterval no processo, sem sobreposição).
const INTERVALO_MS = 60_000
let executando = false

async function rodada(): Promise<void> {
  await retomarEnfileiramentos()
  await enviarEmailsRegua()
}

function executarUmaVez(): void {
  if (executando) return
  executando = true
  rodada()
    .catch(err => console.error('[regua-email] rodada:', err instanceof Error ? err.name : 'erro'))
    .finally(() => { executando = false })
}

export function iniciarSchedulerReguaEmail(): void {
  if (!reguaEmailDisponivel()) return
  executarUmaVez()
  setInterval(executarUmaVez, INTERVALO_MS)
}
