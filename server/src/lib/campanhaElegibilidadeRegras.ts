// Regras puras compartilhadas pela simulação de elegibilidade (REF-012). Sem Prisma, sem relógio implícito:
// o instante atual é sempre recebido. Cada função existia duplicada, idêntica, para a campanha avaliada e
// para as concorrentes; o comportamento é o mesmo de antes.

import { listaContemInsensitive } from './segmentacao'
import { chaveRegraExibicao } from './regrasExibicao'

// Mirrors the url_contem matching logic in widget.js checkMode()
export function matchesUrlContem(urlContem: string, testedUrl: string): boolean {
  let normalized = urlContem.trim()
  try { normalized = new URL(normalized).pathname } catch { /* keep as-is */ }

  if (!normalized.startsWith('/')) {
    return testedUrl.includes(normalized)
  }

  let testPathname: string
  try { testPathname = new URL(testedUrl).pathname } catch { testPathname = testedUrl }

  return testPathname === normalized || testPathname.startsWith(normalized + '/')
}

type RegraCasavel = { modo_identificacao?: string | null; tela?: string | null; url_contem?: string | null; data_cy?: string | null }

// Primeira regra que casa por tela/URL (checkModeRegra do widget). data_cy depende do DOM e nunca casa aqui.
export function regraCasada(regras: RegraCasavel[], tela: string | null, url: string): RegraCasavel | undefined {
  return regras.find(r => {
    const modo = r.modo_identificacao || 'sistema_tela'
    if (modo === 'sistema_tela') return r.tela === tela
    if (modo === 'url_contem') return !!r.url_contem && !!url && matchesUrlContem(r.url_contem, url)
    return false
  })
}

// Chave do escopo de reexibição (__up_regra). null = sem escopo por regra: campanha de 1 regra, nenhuma regra casada
// ou data_cy antes da casada (o DOM pode mudar qual é a primeira no widget; não afirmamos equivalência).
export function chaveEscopoReexibicao(regras: RegraCasavel[], tela: string | null, url: string): string | null {
  if (regras.length < 2) return null
  const casada = regraCasada(regras, tela, url)
  if (!casada || regras.slice(0, regras.indexOf(casada)).some(r => r.modo_identificacao === 'data_cy')) return null
  return chaveRegraExibicao(casada)
}

export interface SegmentacaoConclusao {
  segmentar_cliente_ids: string[]
  segmentar_unidade_ids: string[]
  segmentar_perfis: string[]
  segmentar_usuario_tipos: string[]
  segmentar_estados: string[]
}

export interface ContextoEventoUsuario {
  cliente_id: string | null
  unidade_id: string | null
  perfil: string | null
  usuario_tipo: string | null
  estado: string | null
}

// Conclusão compara o sistema sem diferenciar caixa. A conferência literal existe porque `mode: insensitive` do
// Prisma vira ILIKE no PostgreSQL, onde `_` e `%` podem agir como curinga.
export function mesmoSistema(doEvento: string | null | undefined, daCampanha: string): boolean {
  return typeof doEvento === 'string' && doEvento.toLowerCase() === daCampanha.toLowerCase()
}

// Um evento de conclusão só vale para a campanha se o contexto em que ocorreu respeita a segmentação dela
// (lista vazia = sem restrição; campo nulo no evento não satisfaz lista preenchida). Domínio não entra.
export function eventoConclusaoCompativel(seg: SegmentacaoConclusao, ev: ContextoEventoUsuario): boolean {
  return (
    (seg.segmentar_cliente_ids.length === 0 || (ev.cliente_id !== null && seg.segmentar_cliente_ids.includes(ev.cliente_id))) &&
    (seg.segmentar_unidade_ids.length === 0 || (ev.unidade_id !== null && seg.segmentar_unidade_ids.includes(ev.unidade_id))) &&
    (seg.segmentar_perfis.length === 0 || (ev.perfil !== null && listaContemInsensitive(seg.segmentar_perfis, ev.perfil))) &&
    (seg.segmentar_usuario_tipos.length === 0 || (ev.usuario_tipo !== null && listaContemInsensitive(seg.segmentar_usuario_tipos, ev.usuario_tipo))) &&
    (seg.segmentar_estados.length === 0 || (ev.estado !== null && listaContemInsensitive(seg.segmentar_estados, ev.estado)))
  )
}

// Interação mais recente entre visualização, resposta e confirmação (política reexibir_apos_dias).
// Devolve null quando o usuário nunca interagiu; dias inteiros arredondados para baixo.
export function ultimaInteracaoEmDias(
  datas: Array<Date | null | undefined>, agora: Date
): { maisRecente: Date; diasDesde: number } | null {
  const validas = datas.filter((d): d is Date => !!d)
  if (validas.length === 0) return null
  const maisRecente = new Date(Math.max(...validas.map(d => d.getTime())))
  const diasDesde = Math.floor((agora.getTime() - maisRecente.getTime()) / 86400000)
  return { maisRecente, diasDesde }
}
