const CAMINHO_INTERACAO = /^\/interaction\/[A-Za-z0-9_-]{1,64}$/

// Retorno pós-login do consentimento MCP: único destino aceito é exatamente `/interaction/<uid>`. Decodifica uma vez
// só (dupla codificação sobra com "%" e é recusada); parâmetro repetido também é recusado. Qualquer outra coisa
// (URL absoluta, "//host", query, fragmento, "..") devolve null e o login segue o destino normal.
export function destinoRetornoMcp(search: string): string | null {
  const valores = new URLSearchParams(search).getAll('retorno')
  return valores.length === 1 && CAMINHO_INTERACAO.test(valores[0]) ? valores[0] : null
}

const ROTULO_ESCOPO: Record<string, string> = {
  'userpulse:connection:read': 'Estado da conexão',
  'userpulse:campaigns:read': 'Campanhas',
  'userpulse:campaigns:metrics:read': 'Métricas de campanhas',
}

export const rotuloEscopoMcp = (escopo: string) => ROTULO_ESCOPO[escopo] ?? escopo
