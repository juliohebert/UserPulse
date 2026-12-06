// Comparação de listas de segmentação compartilhada por controllers (widget público e
// simulador de elegibilidade de campanhas). Extraída de controllers/widget.ts na REF-001
// para eliminar a dependência controller → controller; o corpo é idêntico ao original.
// Comparação de perfil/tipo/estado: trim + caixa-insensível nos dois lados.
// O valor salvo pode ter vindo de colagem ("a, b" com espaços) e o host pode
// mandar "Profissional_Saude"/"profissional_saude" — o conjunto é comparado
// item a item (nunca a lista inteira como um único valor). Underscore é
// preservado. Cliente/unidade (IDs) seguem exatos.
export function listaContemInsensitive(lista: string[], valor?: string | null): boolean {
  if (!valor) return false
  const alvo = valor.trim().toLowerCase()
  if (!alvo) return false
  return lista.some(item => item.trim().toLowerCase() === alvo)
}

// ─── Segmentação de campanhas/jornadas (movida de controllers/widget.ts na REF-002) ───
export interface SegCtx {
  cliente_id?: string
  unidade_id?: string
  perfil?: string
  usuario_tipo?: string
  estado?: string
  dominio?: string
}

export interface SegCampanha {
  segmentar_cliente_ids: string[]
  segmentar_unidade_ids: string[]
  segmentar_perfis: string[]
  segmentar_usuario_tipos: string[]
  segmentar_estados: string[]
  // Opcional: Jornada reusa este mesmo tipo/passaSegmentacao mas não tem
  // coluna segmentar_dominios (só Campanha) — undefined aqui equivale a
  // "sem restrição de domínio", mesmo comportamento de uma lista vazia.
  segmentar_dominios?: string[]
}

// Lê perfil/estado de um objeto `contexto` aceitando as duas grafias (o widget
// normaliza para Perfil/Estado; clientes antigos/hosts diretos podem mandar
// minúscula). Maiúscula (canônica) vence se ambas vierem; trim aplicado.
export function lerCampoContexto(contexto: unknown, campo: 'perfil' | 'estado'): string | undefined {
  if (!contexto || typeof contexto !== 'object' || Array.isArray(contexto)) return undefined
  const c = contexto as Record<string, unknown>
  const canon = campo === 'perfil' ? 'Perfil' : 'Estado'
  for (const chave of [canon, campo]) {
    const v = c[chave]
    if (v != null && String(v).trim()) return String(v).trim()
  }
  return undefined
}

export function passaSegmentacao(campanha: SegCampanha, ctx: SegCtx): boolean {
  const check = (lista: string[], valor?: string) => {
    if (lista.length === 0) return true
    if (!valor) return false
    return lista.includes(valor)
  }
  const checkCI = (lista: string[], valor?: string) => {
    if (lista.length === 0) return true
    return listaContemInsensitive(lista, valor)
  }
  // Domínio sempre comparado em lowercase nos dois lados — nunca confia que
  // o valor salvo no admin já veio normalizado (defesa em profundidade, além
  // da normalização em campanhas.ts na gravação).
  const checkDominio = (lista: string[] | undefined, valor?: string) => {
    if (!lista || lista.length === 0) return true
    if (!valor) return false
    const alvo = valor.toLowerCase()
    return lista.some(d => d.toLowerCase() === alvo)
  }
  return (
    check(campanha.segmentar_cliente_ids, ctx.cliente_id) &&
    check(campanha.segmentar_unidade_ids, ctx.unidade_id) &&
    checkCI(campanha.segmentar_perfis, ctx.perfil) &&
    checkCI(campanha.segmentar_usuario_tipos, ctx.usuario_tipo) &&
    checkCI(campanha.segmentar_estados, ctx.estado) &&
    checkDominio(campanha.segmentar_dominios, ctx.dominio)
  )
}
