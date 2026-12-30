// PGT-03A — processo auxiliar do e2e: sobe o servidor REAL (src/index.ts),
// desviando o Asaas (sandbox e produção) para o simulador local e bloqueando outro host.
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const simulador = process.env.PGT03_ASAAS_SIMULADO!
const fetchReal = globalThis.fetch
globalThis.fetch = (async (entrada: any, init?: RequestInit) => {
  const destino = new URL(String(entrada))
  if (destino.hostname === 'api-sandbox.asaas.com' || destino.hostname === 'api.asaas.com') {
    const headers = { ...(init?.headers as Record<string, string>), 'x-asaas-host': destino.hostname }
    return fetchReal(simulador + destino.pathname.replace(/^\/v3/, '') + destino.search, { ...init, headers })
  }
  if (destino.hostname !== '127.0.0.1') throw new Error('host externo bloqueado no e2e')
  return fetchReal(entrada, init)
}) as typeof fetch

const listen = http.Server.prototype.listen
http.Server.prototype.listen = function (this: http.Server, ...args: any[]) {
  this.once('listening', () => process.send!({ porta: (this.address() as AddressInfo).port }))
  return (listen as any).apply(this, args)
} as any

void import('../index')
