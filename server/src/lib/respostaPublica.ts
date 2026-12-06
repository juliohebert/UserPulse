// Sanitização das respostas públicas do widget. Extraída de controllers/widget.ts na REF-002
// (ARQ-002/M3) para ser compartilhada pelos handlers de campanhas, tours e jornadas sem
// dependência controller → controller; o corpo é idêntico ao original.
// tenant_id/codigo são identificadores internos/comerciais (fundação SaaS
// multi-tenant, ver schema.prisma) — nenhum dos dois deve aparecer numa
// resposta pública do widget. Em vez de reescrever cada select do Prisma
// campo a campo (arriscado: um campo esquecido quebraria o runtime do widget
// em produção, silenciosamente), esta função remove essas duas chaves de
// qualquer objeto/array antes do res.json(), em qualquer profundidade — cobre
// tanto o objeto de topo (Campanha/TourGuiado/Jornada) quanto qualquer objeto
// aninhado. Hoje só Tenant tem "codigo" (Campanha/TourGuiado/Jornada nunca
// carregam esse campo, então o strip é defensivo/sem efeito atual — nenhum
// desses modelos é consultado aqui), e a função não depende disso pra estar
// correta. Não remove nem altera nenhum outro campo.
const CHAVES_INTERNAS = new Set(['tenant_id', 'codigo', 'nome_interno'])

export function ocultarTenantId<T>(valor: T): T {
  if (Array.isArray(valor)) {
    return valor.map(item => ocultarTenantId(item)) as unknown as T
  }
  if (valor !== null && typeof valor === 'object' && !(valor instanceof Date)) {
    const resto: Record<string, unknown> = {}
    for (const [chave, v] of Object.entries(valor as Record<string, unknown>)) {
      if (CHAVES_INTERNAS.has(chave)) continue
      resto[chave] = ocultarTenantId(v)
    }
    return resto as unknown as T
  }
  return valor
}
