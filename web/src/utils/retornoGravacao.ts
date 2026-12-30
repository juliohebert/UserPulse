import { HttpError } from '../services/api'

// TOUR-RET02 — espera, no editor, os passos enviados pelo gravador. Módulo puro (node:test). Só em memória.
// Contrato: docs/integracoes/contratos-widget.md.

export const INTERVALO_RETORNO_MS = 10_000
export const PENDENCIAS_MAX = 5
export const INTERVALO_ANTERIORES_MS = 60_000
// A emissão informa o prazo do link; a sessão do gravador dura mais 2 h a partir do resgate, feito dentro dele.
const SESSAO_GRAVADOR_MS = 2 * 60 * 60 * 1000

export interface PendenciaGravacao { id: string; sistemaId: string; rascunho: string; expiraEm: number }
export interface EntregaRecebida { id: string; sistemaId: string; passos: unknown[] }

export const pendenciaGravacao = (id: string, sistemaId: string, rascunho: string, linkExpiraEm: string): PendenciaGravacao =>
  ({ id, sistemaId, rascunho, expiraEm: Date.parse(linkExpiraEm) + SESSAO_GRAVADOR_MS })

export const caminhoEntrega = (p: Pick<PendenciaGravacao, 'id' | 'sistemaId'>) =>
  `/tours/gravacoes/${encodeURIComponent(p.id)}?sistema_id=${encodeURIComponent(p.sistemaId)}`

export function criarRetornoGravacao(agora: () => number = Date.now) {
  let pendencias: PendenciaGravacao[] = []
  let emVoo = false
  let geracao = 0
  let proximaDasAnteriores = 0

  const remover = (id: string) => { pendencias = pendencias.filter(p => p.id !== id) }

  return {
    registrar(nova: PendenciaGravacao) {
      pendencias = [...pendencias.filter(p => p.id !== nova.id), nova].slice(-PENDENCIAS_MAX)
    },
    /** Só fica o que é deste rascunho, deste sistema e ainda não venceu. */
    manter(rascunho: string, sistemaId: string | undefined) {
      pendencias = pendencias.filter(p => p.rascunho === rascunho && p.sistemaId === sistemaId && p.expiraEm > agora())
      return pendencias.length
    },
    /** Invalida a consulta em voo: a resposta atrasada não é entregue e a pendência continua. */
    cancelar() {
      geracao++
      emVoo = false
    },
    /**
     * Uma consulta por vez; entrega no máximo uma gravação, que sai das pendências. Consulta a mais recente e,
     * a cada minuto ou com `todas`, também as anteriores.
     */
    async verificar(buscar: (caminho: string) => Promise<{ passos: unknown[] }>, todas = false): Promise<EntregaRecebida | null> {
      // Antes do retorno por concorrência: o pedido de `todas` vale para o ciclo seguinte.
      if (todas) proximaDasAnteriores = 0
      if (emVoo) return null
      emVoo = true
      const minha = geracao
      try {
        pendencias = pendencias.filter(p => p.expiraEm > agora())
        const fila = [...pendencias].reverse()
        const incluirAnteriores = agora() >= proximaDasAnteriores
        if (incluirAnteriores) proximaDasAnteriores = agora() + INTERVALO_ANTERIORES_MS
        for (const pendencia of incluirAnteriores ? fila : fila.slice(0, 1)) {
          if (pendencia.expiraEm <= agora()) { remover(pendencia.id); continue }
          try {
            const { passos } = await buscar(caminhoEntrega(pendencia))
            if (minha !== geracao) return null
            remover(pendencia.id)
            return { id: pendencia.id, sistemaId: pendencia.sistemaId, passos }
          } catch (erro) {
            if (minha !== geracao) return null
            const status = erro instanceof HttpError ? erro.status : 0
            if (status === 401 || status === 403) { pendencias = []; return null }
            if (status === 400 || status === 410) remover(pendencia.id)
            // 404 = ainda não enviada; rede, 429 e 5xx tentam no próximo ciclo.
          }
        }
        return null
      } finally {
        if (minha === geracao) emVoo = false
      }
    },
  }
}
