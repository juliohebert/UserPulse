import { limparEntregasVencidas } from '../lib/gravacaoEntrega'

// TOUR-RET01 — mesmo padrão dos schedulers existentes. Roda com a flag desligada para esvaziar o que restou.
const INTERVALO_MS = 10 * 60 * 1000

let executando = false

function executarUmaVez(): void {
  if (executando) return
  executando = true
  limparEntregasVencidas()
    .catch(err => console.error('[gravacao-entrega] Erro na limpeza:', err instanceof Error ? err.name : typeof err))
    .finally(() => { executando = false })
}

export function iniciarLimpezaGravacoes(): void {
  executarUmaVez()
  setInterval(executarUmaVez, INTERVALO_MS)
}
