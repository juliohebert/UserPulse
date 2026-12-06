import { CampanhaStatus } from '@prisma/client'

// Ciclo de vida de Campanha (status) — regras puras, sem banco. Extraído de
// controllers/campanhas.ts na REF-006 (ARQ-002/M7a); corpo idêntico ao original.

// ─── Fase 1 dos 3 status de Campanha ───────────────────────────────────────
// status é a fonte única de verdade do ciclo de vida (RASCUNHO nunca foi
// publicada; ATIVA publicada e elegível; INATIVA já publicada, desativada).
// `ativo` (coluna legada) continua sendo escrito em paralelo só por
// compatibilidade de deploy (nada aqui LÊ `ativo` pra decidir elegibilidade/
// limite/gating — só widget.ts/tenantGuards.ts, que agora leem `status`) —
// ver sincronizarAtivoComStatus.
export const TRANSICOES_STATUS_CAMPANHA: Record<CampanhaStatus, CampanhaStatus[]> = {
  RASCUNHO: ['ATIVA'],
  ATIVA: ['INATIVA'],
  INATIVA: ['ATIVA'],
}

// Função pura — só compara os dois valores contra o grafo de transições
// permitido, nunca toca no banco. Reenviar o mesmo status (no-op, ex.: salvar
// outros campos de uma campanha já ATIVA sem mexer no status) é sempre
// válido; qualquer transição fora do grafo (incluindo qualquer caminho de
// volta pra RASCUNHO) é bloqueada com uma mensagem pronta pra virar erro 400.
export function validarTransicaoStatusCampanha(atual: CampanhaStatus, novo: CampanhaStatus): string | null {
  if (atual === novo) return null
  if (TRANSICOES_STATUS_CAMPANHA[atual].includes(novo)) return null
  return `Transição de status inválida: ${atual} -> ${novo}.`
}

// Único ponto que decide o valor de `ativo` a partir de `status` — chamado em
// toda escrita (criar/atualizar/duplicar/remover) pra `ativo` nunca divergir
// de `status`. Fase 1: `ativo` ainda é gravado, mas deixou de ser lido por
// qualquer decisão de negócio.
export function sincronizarAtivoComStatus(status: CampanhaStatus): boolean {
  return status === 'ATIVA'
}

// Status com que TODA campanha nova nasce — usado tanto por criar() quanto
// por duplicar() (ver "Nova campanha e duplicações -> RASCUNHO" na regra),
// numa constante só pra nunca divergir entre os dois pontos de criação.
export const STATUS_INICIAL_CAMPANHA: CampanhaStatus = 'RASCUNHO'

// Decisão pura de remover() (DELETE /:id, sempre foi "inativar", nunca um
// hard-delete de verdade — ver comentário na rota) — nunca toca no banco.
// Reflete o mesmo grafo de TRANSICOES_STATUS_CAMPANHA (ATIVA->INATIVA é a
// única transição real aqui; RASCUNHO->INATIVA continua fora do grafo, então
// vira erro em vez de silenciosamente virar INATIVA), só com mensagens
// específicas de DELETE em vez do texto genérico de validarTransicaoStatusCampanha.
export type ResultadoRemoverCampanha =
  | { tipo: 'inativada' }
  | { tipo: 'ja_inativa' }
  | { tipo: 'erro'; mensagem: string }

export function resolverRemocaoCampanha(statusAtual: CampanhaStatus): ResultadoRemoverCampanha {
  if (statusAtual === 'RASCUNHO') {
    return { tipo: 'erro', mensagem: 'Campanha em rascunho não pode ser inativada.' }
  }
  if (statusAtual === 'INATIVA') {
    return { tipo: 'ja_inativa' }
  }
  return { tipo: 'inativada' }
}
