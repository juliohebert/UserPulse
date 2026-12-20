import { ConfirmacaoLeitura, Feedback } from '@prisma/client'

// Preparação e serialização do CSV de respostas de campanha (REF-008, ARQ-002/M7c). Funções puras:
// as consultas, o isolamento por tenant e os headers HTTP ficam em controllers/campanhas.ts.

export interface RespostaRow {
  id: string
  tipo: 'feedback' | 'confirmacao'
  data_hora: Date
  usuario_id: string | null
  usuario_nome: string | null
  usuario_email: string | null
  cliente_id: string | null
  cliente_nome: string | null
  unidade_id: string | null
  unidade_nome: string | null
  perfil: string | null
  usuario_tipo: string | null
  estado: string | null
  nota: number | null
  comentario: string | null
  telefone: string | null
  confirmacao_leitura: boolean
}

function ctxStr(ctx: unknown, key: string): string | null {
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return null
  const v = (ctx as Record<string, unknown>)[key]
  if (v == null || v === '') return null
  return String(v)
}

// SEC-001 — neutralização de CSV Formula Injection. O formato oficial do export usa ";": nele só o
// início do campo importa, porque o restante fica dentro da célula. Cobertura medida e limites em
// campanhaRespostasCsv.test.ts.
// Gatilhos: = + - @ e as variantes de largura total, mesmo precedidos de espaços ou caracteres
// invisíveis/de controle. Um número puro com sinal (-5, +5583999999999, -3,5) não é fórmula.
const NUMERO_PURO = /^[+-]?\d+(?:[.,]\d+)?$/
const INICIO_PERIGOSO = /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠])/u
// Defesa adicional para quem abre com vírgula ou tabulação (ex.: Excel com separador de lista ","):
// o campo é partido e o trecho seguinte vira uma célula, que pode atravessar as colunas seguintes.
// Por isso a regra NÃO depende do conteúdo do próprio campo: "=" sempre, + - @ sempre que colados ao
// próximo caractere. Afrouxar isto preservaria "@nome", mas deixaria a construção vir de outro campo.
const MEIO_PERIGOSO = /([,\t\r\n][\s\p{Cc}\p{Cf}"]*)(?=[=＝]|(?![+-]\d+(?:\.\d+)?(?:$|[,\t\r\n]))[+\-@＋－＠](?!\s|$))/gu
// + - @ seguidos de espaço (lista "- item") só quando há adiante, no mesmo campo, chamada de função,
// DDE ou referência externa. Mitigação parcial: não enxerga os outros campos.
const MEIO_COM_ESPACO = /([,\t\r\n][\s\p{Cc}\p{Cf}"]*)([+\-@＋－＠])(?=\s)/gu
const CONSTRUCAO_ATIVA = /[\p{L}\p{N}_.]\s*\(|\||![\p{L}$']/gu
// Telefone "+55 (83) 90000-0000": só dígitos, espaço, parênteses e hífen — não há como formar
// função, referência ou DDE. Vale apenas para a coluna Telefone.
const TELEFONE_INTERNACIONAL = /^\+\d{1,3} ?\(\d{2,3}\) ?\d{4,5}[- ]?\d{4}$/

export function neutralizarFormulaCsv(valor: string): string {
  if (NUMERO_PURO.test(valor)) return valor
  const colados = valor.replace(MEIO_PERIGOSO, "$1'")
  let ultimaAtiva = -1
  for (const m of colados.matchAll(CONSTRUCAO_ATIVA)) ultimaAtiva = m.index
  const meio = colados.replace(MEIO_COM_ESPACO, (trecho, antes: string, gatilho: string, pos: number) =>
    ultimaAtiva > pos + antes.length ? `${antes}'${gatilho}` : trecho)
  return INICIO_PERIGOSO.test(meio) ? `'${meio}` : meio
}

export function neutralizarTelefoneCsv(valor: string): string {
  return TELEFONE_INTERNACIONAL.test(valor) ? valor : neutralizarFormulaCsv(valor)
}

// Marca a coluna Telefone, única com regra própria de neutralização.
class Telefone { constructor(readonly valor: string) {} }

function csvEscape(val: unknown): string {
  let s: string
  if (val == null) s = ''
  else if (val instanceof Date) {
    s = val.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  } else if (val instanceof Telefone) {
    s = neutralizarTelefoneCsv(val.valor)
  } else if (typeof val === 'string') {
    // Só texto é neutralizado: números (nota) e datas saem como sempre.
    s = neutralizarFormulaCsv(val)
  } else {
    s = String(val)
  }
  if (s.includes(';') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

export type RespostaFiltros = {
  data_inicio: string
  data_fim: string
  cliente_id: string
  cliente_nome: string
  unidade_id: string
  unidade_nome: string
  perfil: string
  usuario_tipo: string
  estado: string
  nota: string
  nps: string
  tem_telefone: string
  busca: string
  // Por padrão o export de "Respostas" desconsidera contas internas
  // (contexto.usuario_tipo === 'SUPER_USUARIO') — mesma regra do dashboard
  // (ver semSuperUsuario em dashboard.ts). true = reincluir.
  incluir_super_usuario: boolean
}

// Mantido em sincronia com PERFIL_SUPER_USUARIO em dashboard.ts.
const PERFIL_SUPER_USUARIO_CSV = 'SUPER_USUARIO'

export function parseRespostaFiltros(q: Record<string, unknown>): RespostaFiltros {
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string).trim() : '')
  return {
    data_inicio: s('data_inicio'),
    data_fim: s('data_fim'),
    cliente_id: s('cliente_id'),
    cliente_nome: s('cliente_nome'),
    unidade_id: s('unidade_id'),
    unidade_nome: s('unidade_nome'),
    perfil: s('perfil'),
    usuario_tipo: s('usuario_tipo'),
    estado: s('estado'),
    nota: s('nota'),
    nps: s('nps'),
    tem_telefone: s('tem_telefone'),
    busca: s('busca'),
    incluir_super_usuario: q.incluir_super_usuario === 'true' || q.incluir_super_usuario === '1',
  }
}

export function montarRespostasRows(feedbacks: Feedback[], confirmacoes: ConfirmacaoLeitura[], f: RespostaFiltros): RespostaRow[] {
  const confirmacaoSet = new Set(confirmacoes.map(c => c.usuario_id).filter((v): v is string => !!v))
  const feedbackUsuarioIds = new Set(feedbacks.map(fb => fb.usuario_id).filter((v): v is string => !!v))

  const rows: RespostaRow[] = []

  for (const fb of feedbacks) {
    const ctx = fb.contexto
    const cli_id = ctxStr(ctx, 'cliente_id')
    const cli_nome = ctxStr(ctx, 'cliente_nome')
    const uni_id = ctxStr(ctx, 'unidade_id')
    const uni_nome = ctxStr(ctx, 'unidade_nome')
    const prf = ctxStr(ctx, 'Perfil')
    const usr_tipo = ctxStr(ctx, 'usuario_tipo')
    const est = ctxStr(ctx, 'Estado')

    if (f.cliente_id && cli_id !== f.cliente_id) continue
    if (f.cliente_nome && (cli_nome ?? '') !== f.cliente_nome) continue
    if (f.unidade_id && uni_id !== f.unidade_id) continue
    if (f.unidade_nome) {
      const uni_or_clinica = uni_nome ?? ctxStr(ctx, 'clinica_nome')
      if ((uni_or_clinica ?? '') !== f.unidade_nome) continue
    }
    if (f.perfil && prf !== f.perfil) continue
    if (f.usuario_tipo && usr_tipo !== f.usuario_tipo) continue
    // Contas internas: excluídas por padrão. Dado antigo sem usuario_tipo
    // (usr_tipo undefined/null) nunca casa, então continua no export.
    if (!f.incluir_super_usuario && usr_tipo === PERFIL_SUPER_USUARIO_CSV) continue
    if (f.estado && est !== f.estado) continue
    if (f.nps) {
      // fb.nota nunca é null aqui na prática (query já filtra
      // tipo_avaliacao: 'nps' acima) — guarda só pra satisfazer o tipo
      // (nota é opcional no schema desde a fundação csat/utilidade_destaque).
      if (fb.nota === null) continue
      if (f.nps === 'Promotor' && fb.nota < 9) continue
      if (f.nps === 'Neutro' && (fb.nota < 7 || fb.nota > 8)) continue
      if (f.nps === 'Detrator' && fb.nota > 6) continue
    }
    if (f.tem_telefone === 'sim' && !fb.telefone_contato?.trim()) continue
    if (f.tem_telefone === 'nao' && !!fb.telefone_contato?.trim()) continue
    if (f.busca) {
      const q = f.busca.toLowerCase()
      const hay = [
        fb.usuario_nome, fb.usuario_email,
        ctxStr(ctx, 'usuario_nome'), ctxStr(ctx, 'usuario_email'),
        fb.observacao, fb.telefone_contato,
      ].filter(Boolean).join(' ').toLowerCase()
      if (!hay.includes(q)) continue
    }

    rows.push({
      id: fb.id,
      tipo: 'feedback',
      data_hora: fb.criado_em,
      usuario_id: fb.usuario_id,
      usuario_nome: fb.usuario_nome,
      usuario_email: fb.usuario_email,
      cliente_id: cli_id,
      cliente_nome: cli_nome,
      unidade_id: uni_id,
      unidade_nome: uni_nome,
      perfil: prf,
      usuario_tipo: usr_tipo,
      estado: est,
      nota: fb.nota,
      comentario: fb.observacao,
      telefone: fb.telefone_contato,
      confirmacao_leitura: fb.usuario_id ? confirmacaoSet.has(fb.usuario_id) : false,
    })
  }

  // Confirmacoes-only (users who confirmed but left no feedback) — skipped when nota filter active
  if (!f.nota) {
    for (const c of confirmacoes) {
      if (c.usuario_id && feedbackUsuarioIds.has(c.usuario_id)) continue

      const ctx = c.contexto
      const cli_id = ctxStr(ctx, 'cliente_id')
      const cli_nome = ctxStr(ctx, 'cliente_nome')
      const uni_id = ctxStr(ctx, 'unidade_id')
      const uni_nome = ctxStr(ctx, 'unidade_nome')
      const prf = ctxStr(ctx, 'Perfil')
      const usr_tipo = ctxStr(ctx, 'usuario_tipo')
      const est = ctxStr(ctx, 'Estado')

      if (f.cliente_id && cli_id !== f.cliente_id) continue
      if (f.cliente_nome && (cli_nome ?? '') !== f.cliente_nome) continue
      if (f.unidade_id && uni_id !== f.unidade_id) continue
      if (f.unidade_nome) {
        const uni_or_clinica = uni_nome ?? ctxStr(ctx, 'clinica_nome')
        if ((uni_or_clinica ?? '') !== f.unidade_nome) continue
      }
      if (f.perfil && prf !== f.perfil) continue
      if (f.usuario_tipo && usr_tipo !== f.usuario_tipo) continue
      if (!f.incluir_super_usuario && usr_tipo === PERFIL_SUPER_USUARIO_CSV) continue
      if (f.estado && est !== f.estado) continue
      if (f.nps) continue           // confirmações não têm nota
      if (f.tem_telefone === 'sim') continue  // confirmações não têm telefone
      if (f.busca) {
        const q = f.busca.toLowerCase()
        const hay = [
          c.usuario_nome, c.usuario_email,
          ctxStr(ctx, 'usuario_nome'), ctxStr(ctx, 'usuario_email'),
        ].filter(Boolean).join(' ').toLowerCase()
        if (!hay.includes(q)) continue
      }

      rows.push({
        id: c.id,
        tipo: 'confirmacao',
        data_hora: c.criado_em,
        usuario_id: c.usuario_id,
        usuario_nome: c.usuario_nome,
        usuario_email: c.usuario_email,
        cliente_id: cli_id,
        cliente_nome: cli_nome,
        unidade_id: uni_id,
        unidade_nome: uni_nome,
        perfil: prf,
        usuario_tipo: usr_tipo,
        estado: est,
        nota: null,
        comentario: null,
        telefone: null,
        confirmacao_leitura: true,
      })
    }
  }

  rows.sort((a, b) => b.data_hora.getTime() - a.data_hora.getTime())
  return rows
}

export function gerarCsvRespostas(tituloCampanha: string, respostas: RespostaRow[]): string {
  const COLS = [
    'Campanha', 'Data/Hora', 'Usuário ID', 'Usuário', 'E-mail',
    'Cliente ID', 'Cliente', 'Unidade ID', 'Unidade',
    'Perfil', 'Tipo de usuário', 'Estado',
    'Nota', 'Comentário', 'Telefone', 'Confirmação de leitura',
  ]
  const header = COLS.map(csvEscape).join(';')

  const linhas = respostas.map(r => [
    tituloCampanha,
    r.data_hora,
    r.usuario_id,
    r.usuario_nome,
    r.usuario_email,
    r.cliente_id,
    r.cliente_nome,
    r.unidade_id,
    r.unidade_nome,
    r.perfil,
    r.usuario_tipo,
    r.estado,
    r.nota,
    r.comentario,
    r.telefone === null ? null : new Telefone(r.telefone),
    r.confirmacao_leitura ? 'Sim' : 'Não',
  ].map(csvEscape).join(';'))

  const csv = '﻿' + [header, ...linhas].join('\r\n')

  return csv
}
